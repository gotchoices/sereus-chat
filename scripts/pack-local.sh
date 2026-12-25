#!/usr/bin/env bash
#
# chat/scripts/pack-local.sh — build and pack the stack packages the overlay names
# (.local-packages/overlay.json, written by `scripts/use-stack.sh overlay <name>...`) from their
# ser/ clones' working trees into .local-packages/, where use-stack.sh points every consumer
# (`file:` tarballs). Nothing to do without an overlay.
#
# A tarball, not a portal or link: installed by copy, a package's peer dependency (cadre-core)
# resolves from the app's own node_modules. Through a link it would resolve from the clone's, a
# second copy (two CadreNode types, `instanceof` failing across them).
#
# Each clone is built once, whole (`yarn build` at its root, every workspace in dependency
# order), so a named package's in-clone dependencies are fresh too. After changing the clone:
# `bash scripts/use-stack.sh overlay <name>... --install` does this and the installs.
#
#   bash scripts/pack-local.sh

set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SER="$(cd "$ROOT/.." && pwd)"
OUT="$ROOT/.local-packages"
MANIFEST="$OUT/overlay.json"
[ -f "$MANIFEST" ] || exit 0

# "<clone> <clone root> <package dir> <tarball>" per overlaid package; the clone root is the one
# use-stack.sh recorded (ser/<clone>, or the SEREUS checkout it was given).
entries=$(python3 -c '
import json, os, sys
m = json.load(open(sys.argv[1]))
for e in m["packages"].values():
    clone, rest = e["clone"].split("/", 1)
    root = m["clones"][clone].get("path") or os.path.join(sys.argv[2], clone)
    print(clone, root, os.path.join(root, rest), e["tarball"])
' "$MANIFEST" "$SER")

built=""
while read -r clone root dir tarball; do
  [ -n "$clone" ] || continue
  [ -f "$dir/package.json" ] || { echo "missing $dir (clone $clone beside chat; ser/pull-stack.sh)" >&2; exit 1; }
  case " $built " in
    *" $clone "*) ;;
    *) echo "==> build $clone at $root ($(git -C "$root" branch --show-current)@$(git -C "$root" rev-parse --short HEAD))"
       (cd "$root" && yarn build >/dev/null)
       built="$built $clone" ;;
  esac
  echo "==> pack $dir"
  (cd "$dir" && yarn pack --out "$OUT/$tarball" >/dev/null)
  echo "    $OUT/$tarball"
done <<< "$entries"
