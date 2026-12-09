#!/usr/bin/env node
'use strict';
/**
 * Reference static server for the production build. It exists so the CSP header
 * has a real delivery path for the static bundle instead of a promise in a doc:
 *
 *   npm run build -- --configuration production
 *   node security/serve-dist.cjs dist/tpms-web/browser production 4400
 *
 * A real deployment must set the same header at the host (nginx, Apache, a CDN
 * or a platform config). The exact header lines are in
 * docs/security/network-isolation.md and are generated from security/csp-policy.cjs.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { headers } = require('./csp-policy.cjs');

const root = path.resolve(process.argv[2] || 'dist/tpms-web/browser');
const mode = process.argv[3] || 'production';
const port = Number(process.argv[4] || process.env.PORT || 4400);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  const candidate = path.join(root, path.normalize(clean).replace(/^(\.\.[/\\])+/, ''));
  if (!candidate.startsWith(root)) return null;
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  return path.join(root, 'index.html');
}

const server = http.createServer((req, res) => {
  const file = resolveFile(req.url || '/');
  const responseHeaders = { ...headers(mode) };
  if (!file || !fs.existsSync(file)) {
    res.writeHead(404, responseHeaders);
    res.end('Not found');
    return;
  }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const immutable = /\.[0-9a-f]{8,}\.(js|css|woff2?|ttf|ico|png|svg)$/i.test(file);
  responseHeaders['Content-Type'] = type;
  responseHeaders['Cache-Control'] = immutable ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, responseHeaders);
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`serving ${root} on http://127.0.0.1:${port} with the ${mode} CSP header`);
  console.log(`Content-Security-Policy: ${headers(mode)['Content-Security-Policy']}`);
});
