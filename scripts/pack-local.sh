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

# "<clone> <package dir> <tarball>" per overlaid package.
entries=$(python3 -c '
import json, sys
m = json.load(open(sys.argv[1]))
for e in m["packages"].values():
    print(e["clone"].split("/")[0], e["clone"], e["tarball"])
' "$MANIFEST")

built=""
while read -r clone dir tarball; do
  [ -n "$clone" ] || continue
  [ -f "$SER/$dir/package.json" ] || { echo "missing $SER/$dir (clone $clone beside chat; ser/pull-stack.sh)" >&2; exit 1; }
  case " $built " in
    *" $clone "*) ;;
    *) echo "==> build $clone ($(git -C "$SER/$clone" branch --show-current)@$(git -C "$SER/$clone" rev-parse --short HEAD))"
       (cd "$SER/$clone" && yarn build >/dev/null)
       built="$built $clone" ;;
  esac
  echo "==> pack $dir"
  (cd "$SER/$dir" && yarn pack --out "$OUT/$tarball" >/dev/null)
  echo "    $OUT/$tarball"
done <<< "$entries"
