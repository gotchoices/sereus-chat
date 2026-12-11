#!/usr/bin/env bash
# chat/scripts/pack-cadron.sh — pack what a cadre-host machine needs to run the notifier before a
# sereus release includes it: cadre-host and cadre-notifier, built from the ser/sereus clone's
# current branch (normally `notifier`). The rest of the stack comes from npm (2.3.0).
#
#   bash scripts/pack-cadron.sh            → .local-packages/cadron/serfab-cadre-{host,notifier}.tgz
#
# Then follow docs/cadron-notifier-upgrade.md on the machine.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SEREUS="$(dirname "$ROOT")/sereus"
OUT="$ROOT/.local-packages/cadron"
[ -d "$SEREUS/packages/cadre-notifier" ] || { echo "no cadre-notifier in $SEREUS (check out its notifier branch)" >&2; exit 1; }
branch="$(git -C "$SEREUS" branch --show-current)"
commit="$(git -C "$SEREUS" rev-parse --short HEAD)"
dirty="$(git -C "$SEREUS" status --porcelain --untracked-files=no | head -1)"
echo "==> sereus $branch@$commit${dirty:+ (uncommitted changes)}"
mkdir -p "$OUT"
(cd "$SEREUS" && yarn install >/dev/null && yarn build >/dev/null)
for pkg in cadre-notifier cadre-host; do
  (cd "$SEREUS/packages/$pkg" && yarn pack --out "$OUT/serfab-$pkg.tgz" >/dev/null)
  echo "    $OUT/serfab-$pkg.tgz"
done
echo "$branch@$commit${dirty:+ dirty}" > "$OUT/SOURCE"
