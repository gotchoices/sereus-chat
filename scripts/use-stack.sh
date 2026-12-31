#!/usr/bin/env bash
#
# chat/scripts/use-stack.sh — one place that sets which Sereus stack every consumer in
# this repo uses (@optimystic/*, @quereus/*, @serfab/*, p2p-fret, and the libp2p
# single-copy pins), so the core is never tested against one stack and shipped with
# another.
#
# Consumers (each package.json found here is rewritten together):
#   .              the workspace root: `resolutions` for packages/* and test/stack
#   apps/*         each app: `dependencies` and its own `resolutions` (apps are not
#                  workspace members; see docs/app-family.md) — except an app the root
#                  lists in its workspaces (apps/cli), which gets `dependencies` only
#   test/stack     workspace member: `dependencies`
#   packages/*     workspace members: `peerDependencies` (ranges) and `devDependencies`
#
# Modes:
#   npm    — EXACT published versions (the table below). The default.
#   local  — yarn `portal:` specs to the clones under ser/ (sereus, optimystic,
#            quereus, fret), for co-developing a stack package. Requires the clones
#            to be present and built (../pull-stack.sh). Peer ranges stay as they are.
#   overlay <name>... — npm, except the named stack packages (e.g. cadre-core cadre-client),
#            which come from tarballs built and packed from their ser/ clones' working trees
#            (scripts/pack-local.sh) into .local-packages/. A tarball, not a portal: installed by
#            copy, a package's peers resolve from the consumer's node_modules, and `resolutions`
#            pins every consumer to it, so there is one copy of each (cadre-core included, under
#            cadre-rn and the plugin). For working on a sereus branch before it is released;
#            `.local-packages/overlay.json` records which packages, and the clone's branch and
#            commit. `npm` drops the overlay. Re-run with --install after changing the clone.
#            SEREUS=<dir> takes sereus's packages from that checkout (a branch's worktree)
#            instead of ser/sereus.
#
# Only names already present in a consumer's dependency blocks are rewritten; an app
# that does not use @serfab/cadre-rn does not gain it. The ser block and the libp2p
# pins are written into every resolutions owner (the root and each app).
#
# Usage:
#   bash scripts/use-stack.sh                 # status: mode and specs per consumer
#   bash scripts/use-stack.sh npm|local       # rewrite every consumer
#   bash scripts/use-stack.sh overlay cadre-core cadre-client --install   # local tarballs for those two
#   bash scripts/use-stack.sh npm --install   # and run `yarn install` at the root and in each app,
#                                             # then the stack suite (test/stack/run.mjs)
#   bash scripts/use-stack.sh npm --install --no-check   # the same without the suite
#
# To adopt a newer stack: change the versions in PACKAGES (and COMPAT_PINS if the
# stack's libp2p line moved), run `npm --install` (which runs the stack suite, about ten
# minutes), then the core's tests, before touching an app. For iOS also run `pod install`.
#
# apps/mobile/metro.config.js reads the app's package.json to decide whether to alias
# the stack to local source, so it follows the mode with no second switch.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CMD="${1:-status}"
DO_INSTALL=0
DO_CHECK=1
OVERLAY=""
for arg in "${@:2}"; do
  case "$arg" in --install) DO_INSTALL=1 ;; --no-check) DO_CHECK=0 ;; -*) ;; *) OVERLAY="$OVERLAY $arg" ;; esac
done

case "$CMD" in
  local|npm|status) [ -z "$OVERLAY" ] || { echo "use-stack.sh: '$CMD' takes no package names" >&2; exit 2; } ;;
  overlay) [ -n "$OVERLAY" ] || { echo "use-stack.sh: overlay needs package names (e.g. cadre-core cadre-client)" >&2; exit 2; } ;;
  -h|--help) sed -n '2,44p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "use-stack.sh: unknown command '$CMD' (expected: local | npm | overlay <name>... | status)" >&2; exit 2 ;;
esac

ROOT="$ROOT" MODE="$CMD" OVERLAY="$OVERLAY" python3 - <<'PY' || exit $?
import collections, glob, json, os, sys

ROOT = os.environ['ROOT']
MODE = os.environ['MODE']
SER = os.path.dirname(ROOT)  # the ser/ folder holding the clones

# name : (clone path under ser/, exact version, pinned in resolutions: True, False, or
#         'overlay' — only while overlaid, for a package not on npm yet)
PACKAGES = collections.OrderedDict([
    ('@optimystic/db-core',                   ('optimystic/packages/db-core',                   '1.35.0', True)),
    ('@optimystic/db-p2p',                    ('optimystic/packages/db-p2p',                    '1.35.0', True)),
    ('@optimystic/db-p2p-storage-rn',         ('optimystic/packages/db-p2p-storage-rn',         '1.35.0', True)),
    ('@optimystic/db-p2p-storage-fs',         ('optimystic/packages/db-p2p-storage-fs',         '1.35.0', True)),
    ('@optimystic/db-p2p-storage-ns',         ('optimystic/packages/db-p2p-storage-ns',         '1.35.0', True)),
    ('@optimystic/db-p2p-storage-web',        ('optimystic/packages/db-p2p-storage-web',        '1.35.0', True)),
    ('@optimystic/quereus-plugin-crypto',     ('optimystic/packages/quereus-plugin-crypto',     '1.35.0', True)),
    ('@optimystic/quereus-plugin-optimystic', ('optimystic/packages/quereus-plugin-optimystic', '1.35.0', True)),
    ('@quereus/quereus',                      ('quereus/packages/quereus',                      '6.4.0', True)),
    ('@serfab/cadre-core',                    ('sereus/packages/cadre-core',                    '3.0.2', True)),
    ('@serfab/cadre-rn',                      ('sereus/packages/cadre-rn',                      '3.0.2', False)),
    ('@serfab/quereus-plugin-sereus',         ('sereus/packages/quereus-plugin-sereus',         '3.0.2', True)),
    ('p2p-fret',                              ('fret/packages/fret',                            '1.3.0',  True)),
    ('@serfab/cadre-client',                  ('sereus/packages/cadre-client',                  '3.0.2', True)),
    ('@serfab/cadre-notifier',                ('sereus/packages/cadre-notifier',                '3.0.2', True)),
    # cadre-notifier's dependency (sereus 3.0.1+): pinned so there is one copy.
    ('@serfab/cadre-task',                    ('sereus/packages/cadre-task',                    '3.0.2', True)),
])

# Not on npm yet: in either mode, a tarball packed from the local clone by scripts/pack-local.sh
# (a `file:` spec). A tarball, not a portal: installed by copy, the package's peer (cadre-core)
# resolves from the consumer's node_modules, not the clone's. Drop an entry (and its line in
# pack-local.sh) once a sereus release includes the package. Empty: everything is on npm.
LOCAL_ONLY = {}
SENTINEL = '@serfab/cadre-core'

# The overlay: named stack packages as tarballs from their clones' working trees (see the header).
OVERLAY_FILE = os.path.join(ROOT, '.local-packages', 'overlay.json')
def tarball_name(name):
    return name.lstrip('@').replace('/', '-') + '.tgz'
def resolve_short(short):
    matches = [n for n in PACKAGES if n == short or n.split('/')[-1] == short]
    if len(matches) != 1:
        sys.exit(f"use-stack.sh: '{short}' names {'no' if not matches else 'more than one'} stack package")
    return matches[0]
def git_info(clone_root):
    import subprocess
    def run(*args):
        r = subprocess.run(['git', '-C', clone_root, *args], capture_output=True, text=True)
        return r.stdout.strip()
    return {'branch': run('branch', '--show-current'), 'commit': run('rev-parse', '--short', 'HEAD'),
            'dirty': bool(run('status', '--porcelain', '--untracked-files=no'))}
def clone_root(c):
    return os.environ['SEREUS'] if c == 'sereus' and os.environ.get('SEREUS') else os.path.join(SER, c)
if MODE == 'overlay':
    names = [resolve_short(x) for x in os.environ['OVERLAY'].split()]
    clones = sorted({PACKAGES[n][0].split('/')[0] for n in names})
    manifest = {'packages': {n: {'clone': PACKAGES[n][0], 'tarball': tarball_name(n)} for n in names},
                'clones': {c: {**git_info(clone_root(c)), 'path': clone_root(c)} for c in clones}}
    os.makedirs(os.path.dirname(OVERLAY_FILE), exist_ok=True)
    with open(OVERLAY_FILE, 'w') as f:
        json.dump(manifest, f, indent=2)
        f.write('\n')
elif MODE in ('npm', 'local'):
    for stale in glob.glob(os.path.join(ROOT, '.local-packages', '*.tgz')) + glob.glob(OVERLAY_FILE):
        os.remove(stale)
if os.path.exists(OVERLAY_FILE):
    with open(OVERLAY_FILE) as f:
        OVERLAID = json.load(f)
    for n, entry in OVERLAID['packages'].items():
        LOCAL_ONLY[n] = entry['tarball']
else:
    OVERLAID = None

# Non-ser single-copy pins, written into every resolutions owner: one copy of each in
# a bundle, for type identity (`instanceof`, transport registration).
#   name : (local value, npm value)
COMPAT_PINS = collections.OrderedDict([
    ('@libp2p/interface',       ('npm:3.4.0',  'npm:3.4.0')),
    ('@libp2p/peer-id',         ('npm:6.0.19', 'npm:6.0.19')),
    # libp2p 3.5's: an older copy under circuit-relay-v2 does not typecheck against it (PeerMap).
    ('@libp2p/peer-collections', ('npm:7.0.36', 'npm:7.0.36')),
    ('@multiformats/multiaddr', ('13.0.3',     '13.0.3')),
    ('libp2p',                  ('npm:3.6.0',  'npm:3.6.0')),
    ('@noble/hashes',           ('npm:2.0.1',  'npm:2.2.0')),
])

def consumers():
    found = [('.', 'root')]
    # An app listed in the root's workspaces (apps/cli) is a member: the root's
    # resolutions govern it, so it gets dependencies only.
    members = set(load('.').get('workspaces', []))
    for pj in sorted(glob.glob(os.path.join(ROOT, 'apps', '*', 'package.json'))):
        rel = os.path.relpath(os.path.dirname(pj), ROOT)
        found.append((rel, 'member' if rel in members else 'app'))
    if os.path.exists(os.path.join(ROOT, 'test', 'stack', 'package.json')):
        found.append(('test/stack', 'member'))
    for pj in sorted(glob.glob(os.path.join(ROOT, 'packages', '*', 'package.json'))):
        found.append((os.path.relpath(os.path.dirname(pj), ROOT), 'package'))
    return found

def load(rel):
    with open(os.path.join(ROOT, rel, 'package.json')) as f:
        return json.load(f, object_pairs_hook=collections.OrderedDict)

def spec_for(rel, name, mode):
    clone, version, _ = PACKAGES[name]
    if name in LOCAL_ONLY:
        return 'file:' + os.path.relpath(os.path.join(ROOT, '.local-packages', LOCAL_ONLY[name]), os.path.join(ROOT, rel))
    if mode == 'local':
        return 'portal:' + os.path.relpath(os.path.join(SER, clone), os.path.join(ROOT, rel))
    return version

def mode_of(p):
    for block in ('dependencies', 'devDependencies', 'resolutions'):
        spec = (p.get(block) or {}).get(SENTINEL)
        if spec is not None:
            if str(spec).startswith('portal:'):
                return 'local'
            return 'overlay' if OVERLAID else 'npm'
    return '—'

if MODE == 'status':
    if OVERLAID:
        print('overlay: ' + ', '.join(OVERLAID['packages']) + ' from '
              + '; '.join(f"{c} {g['branch']}@{g['commit']}{' (uncommitted changes)' if g['dirty'] else ''}"
                          for c, g in OVERLAID['clones'].items()))
    for rel, kind in consumers():
        p = load(rel)
        print(f"{rel} ({kind}): {mode_of(p)}")
        for block in ('dependencies', 'devDependencies', 'peerDependencies', 'resolutions'):
            b = p.get(block) or {}
            names = [n for n in list(PACKAGES) + list(COMPAT_PINS) if n in b]
            for n in names:
                print(f"    {block:<17s} {n:<40s} {b[n]}")
    sys.exit(0)

for rel, kind in consumers():
    p = load(rel)
    for block in ('dependencies', 'devDependencies'):
        b = p.get(block)
        if not b:
            continue
        for name in PACKAGES:
            if name in b:
                spec = spec_for(rel, name, MODE)
                old = str(b[name])
                # A yarn patch (apps/mobile/.yarn/patches) is kept while its version is the one
                # being installed; a new version drops it, said aloud so the patch is re-checked.
                if old.startswith('patch:') and MODE != 'local':
                    if f"@npm%3A{spec}#" in old:
                        continue
                    print(f"{rel}: {name} {spec} drops its patch ({old.split('#')[-1]}); remove the patch file if the release carries the fix")
                b[name] = spec
    peers = p.get('peerDependencies')
    if peers and MODE in ('npm', 'overlay'):
        for name in PACKAGES:
            if name in peers:
                peers[name] = '^' + PACKAGES[name][1]
    if kind in ('root', 'app'):
        res = p.get('resolutions') or collections.OrderedDict()
        rest = collections.OrderedDict(
            (k, v) for k, v in res.items() if k not in PACKAGES and k not in COMPAT_PINS)
        new = collections.OrderedDict()
        for name, (_, _, in_res) in PACKAGES.items():
            if in_res is True or (in_res == 'overlay' and name in LOCAL_ONLY):
                spec = spec_for(rel, name, MODE)
                old = str(res.get(name, ''))
                # The same rule as for dependencies above: a plain resolution would override the
                # patched dependency, so the patch is kept here too while its version stays.
                new[name] = old if old.startswith('patch:') and MODE != 'local' and f"@npm%3A{spec}#" in old else spec
        for name, (local_val, npm_val) in COMPAT_PINS.items():
            new[name] = local_val if MODE == 'local' else npm_val
        new.update(rest)
        p['resolutions'] = new
    with open(os.path.join(ROOT, rel, 'package.json'), 'w') as f:
        json.dump(p, f, indent=2, ensure_ascii=False)
        f.write('\n')
    print(f"{rel}: {MODE}")
PY

if [ "$CMD" != status ] && [ "$DO_INSTALL" = 1 ]; then
  bash "$ROOT/scripts/pack-local.sh" || exit $?
  # A repacked tarball keeps its name and changes its bytes: let yarn take the new checksum.
  export YARN_CHECKSUM_BEHAVIOR=update
  echo "==> yarn install (root)"
  (cd "$ROOT" && yarn install) || exit $?
  for app in "$ROOT"/apps/*/; do
    [ -f "$app/package.json" ] || continue
    echo "==> yarn install ($(basename "$app"))"
    (cd "$app" && yarn install) || exit $?
  done
  echo "For iOS also run: (cd apps/mobile/ios && pod install)"
  if [ "$DO_CHECK" = 1 ]; then
    echo "==> stack suite (test/stack/run.mjs; --no-check skips it)"
    (cd "$ROOT" && node test/stack/run.mjs) || exit $?
  fi
fi
