#!/usr/bin/env bash
# Transpiles the compiler-free specs and runs them under jasmine in plain node.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
"$repo/node_modules/.bin/esbuild" "$here/entry.mjs" \
  --bundle --platform=node --format=cjs --outfile="$here/bundle.cjs" \
  --alias:@angular/core="$here/core-stub.mjs" \
  --alias:@angular/core/testing="$here/core-testing-stub.mjs" \
  --external:zone.js --log-level=warning
node "$here/runner.cjs"
