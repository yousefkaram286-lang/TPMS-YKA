#!/usr/bin/env node
'use strict';
/**
 * Controlled probe for the one thing the CSP cannot stop: top-level navigation.
 *
 *   node security/probe-navigation.cjs [--port 9914] [--chrome <path>]
 *
 * It serves a page under the real isolated policy (security/csp-policy.cjs, mode
 * `isolated`), lets the page try two things at a listener on another origin, and
 * reports which one the browser allowed:
 *
 *   - an <img> to the listener   -> must be blocked by the policy
 *   - location.href to the listener -> reaches the listener
 *
 * The second result is the documented limitation, not a defect in this probe: a
 * response-header CSP governs what a document loads and submits, not where the
 * browsing context itself may be sent, and Chrome does not implement
 * `navigate-to`. The OS/container layer (security/run-isolated-netns.sh) is the
 * control for that path.
 *
 * Exit 0 means the limitation reproduced exactly as documented: the image was
 * blocked and the navigation arrived. Exit 1 means the situation changed (the
 * navigation was blocked, so the docs overstate the gap, or the image arrived,
 * so the policy was not in force and the probe proves nothing).
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const csp = require('./csp-policy.cjs');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const port = Number(arg('port', '9914'));
const chromeBinary = arg('chrome', process.env.CHROME_BIN || '/usr/bin/google-chrome');
const timeoutMs = Number(arg('timeout', '25000'));
const sinkOrigin = `http://127.0.0.1:${port}`;

const hits = [];
const sink = http.createServer((request, response) => {
  hits.push(request.url.split('?')[0]);
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end('<!doctype html><title>sink</title><p>sink</p>');
});

const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>navigation probe</title></head>'
  + '<body><p>navigation probe</p><script src="/probe.js"></script></body></html>';

const SCRIPT = `var image = new Image();
image.src = ${JSON.stringify(`${sinkOrigin}/img`)} + '?secret=NAVPROBEIMG';
document.body.appendChild(image);
setTimeout(function () { location.href = ${JSON.stringify(`${sinkOrigin}/nav`)} + '?secret=NAVPROBENAV'; }, 800);
`;

const app = http.createServer((request, response) => {
  const headers = { ...csp.headers('isolated'), 'Cache-Control': 'no-store' };
  if (request.url.startsWith('/probe.js')) {
    response.writeHead(200, { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' });
    response.end(SCRIPT);
    return;
  }
  response.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' });
  response.end(PAGE);
});

const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});

(async () => {
  await listen(app);
  const appPort = app.address().port;
  await new Promise((resolve, reject) => { sink.once('error', reject); sink.listen(port, '127.0.0.1', resolve); });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tpms-navprobe-'));
  const chrome = spawn(chromeBinary, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--virtual-time-budget=6000', `--user-data-dir=${profile}`, '--dump-dom',
    `http://127.0.0.1:${appPort}/probe.html`
  ], { stdio: 'ignore' });

  const exited = await Promise.race([
    new Promise(resolve => chrome.once('exit', code => resolve(code ?? 0))),
    new Promise(resolve => setTimeout(() => resolve('timeout'), timeoutMs))
  ]);
  if (exited === 'timeout') chrome.kill('SIGKILL');
  await new Promise(resolve => setTimeout(resolve, 300));

  const imageBlocked = !hits.includes('/img');
  const navigationArrived = hits.includes('/nav');

  console.log(`page served with the isolated policy on 127.0.0.1:${appPort}`);
  console.log(`listener on 127.0.0.1:${port} recorded: ${hits.length ? hits.join(', ') : '(nothing)'}`);
  console.log(`chrome: ${chromeBinary} (${exited === 'timeout' ? 'killed after timeout' : `exit ${exited}`})`);
  console.log('');
  console.log(`  <img> to the listener        ${imageBlocked ? 'BLOCKED by the policy' : 'ARRIVED - the policy was not in force'}`);
  console.log(`  location.href to the listener ${navigationArrived ? 'ARRIVED - top-level navigation is not constrained by CSP' : 'BLOCKED - the documented limitation did not reproduce'}`);

  sink.close();
  app.close();

  if (imageBlocked && navigationArrived) {
    console.log('\nRESULT: PASS - the limitation reproduced as documented. CSP is not egress isolation;');
    console.log('        the OS/container layer (security/run-isolated-netns.sh) is the control for navigation.');
    process.exit(0);
  }
  console.log('\nRESULT: FAIL');
  if (!imageBlocked) console.log('  - the image reached the listener, so the policy was not enforced and the probe proves nothing');
  if (!navigationArrived) console.log('  - the navigation did not arrive; docs/security/network-isolation.md now overstates the gap');
  process.exit(1);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
