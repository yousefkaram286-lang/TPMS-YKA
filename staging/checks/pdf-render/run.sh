#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
out="${1:-/tmp/pdf-render}"
mkdir -p "$out"
"$repo/node_modules/.bin/esbuild" "$here/render.mjs" --bundle --platform=node --format=esm \
  --outfile="$repo/.pdf-bundle.mjs" --alias:@angular/core="$here/core-stub.mjs" \
  --alias:@angular/core/testing="$here/core-stub.mjs" \
  --external:jspdf --external:jspdf-autotable --external:chart.js --log-level=warning
node "$repo/.pdf-bundle.mjs" "$out" "${2:-en}"
rm -f "$repo/.pdf-bundle.mjs"
for f in "$out"/*.pdf; do pdftoppm -png -r 100 -f 1 -l 1 "$f" "${f%.pdf}"; done
ls -la "$out"
