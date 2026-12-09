#!/usr/bin/env node
'use strict';
/**
 * Prints the `script-src-attr` value the production build needs.
 *
 * Angular's production build defers the critical stylesheet with
 *   <link rel="stylesheet" media="print" onload="this.media='all'">
 * An inline event handler is only allowed when its hash is listed together with
 * 'unsafe-hashes'. Without it the handler is blocked and the application renders
 * UNSTYLED. Run this after every production build and paste the result into the
 * production policy (security/csp-policy.cjs) and into the host configuration.
 *
 *   npm run build -- --configuration production
 *   npm run csp:hash
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const indexPath = process.argv[2] || path.resolve(__dirname, '../dist/tpms-web/browser/index.html');
if (!fs.existsSync(indexPath)) {
  console.error(`no build found at ${indexPath}; run "npm run build -- --configuration production" first`);
  process.exit(1);
}

const html = fs.readFileSync(indexPath, 'utf8');
const handlers = [];
const pattern = /\son(?:load|error|click|change|input|submit)\s*=\s*"([^"]*)"/gi;
let match;
while ((match = pattern.exec(html)) !== null) handlers.push(match[1]);

if (!handlers.length) {
  console.log('no inline event handlers in the build: the production policy does not need script-src-attr');
  process.exit(0);
}

const sources = handlers.map(handler => {
  const hash = crypto.createHash('sha256').update(handler).digest('base64');
  return { handler, hash: `sha256-${hash}` };
});

for (const source of sources) console.log(`handler: ${source.handler}\n  hash:  ${source.hash}`);
console.log(`\nscript-src-attr 'unsafe-hashes' ${sources.map(source => `'${source.hash}'`).join(' ')}`);
