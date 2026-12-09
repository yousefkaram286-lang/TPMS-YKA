#!/usr/bin/env node
'use strict';
/**
 * Negative regression tests for security/verify-egress.cjs.
 *
 * A gate that cannot fail proves nothing. This script runs the verifier against
 * pages it controls and asserts the verdict:
 *
 *   baseline      the canonical isolated policy, nothing sabotaged  -> PASS (exit 0)
 *   fetch | xhr | websocket | eventsource | beacon | worker         -> FAIL, the API is missing
 *   sync-throw    a vector throws a synchronous TypeError           -> FAIL
 *   no-event      a vector produces no browser event at all         -> FAIL
 *   control       the positive control page requests nothing        -> FAIL
 *   beacon-false  sendBeacon returns false with no violation        -> FAIL
 *   fetch-noviolation    fetch rejects with no violation            -> FAIL
 *   worker-noviolation   worker fails to start with no worker-src   -> FAIL
 *   cross-violation      a /fetch rejection while only /xhr violated -> FAIL
 *   xhr/ws/sse/image/script-error-noviolation  an error event with no
 *                        violation naming that vector            -> FAIL
 *   worker-startup-error | worker-fetch-noviolation             -> FAIL
 *   wrong-vector         an /xhr failure with only /sse violated -> FAIL
 *   worker-fetch-unprovable  worker-src allows the blob and connect-src refuses
 *                 the worker's fetch, which Chrome does not report as a page
 *                 violation                                        -> FAIL, NOT VERIFIED
 *   unprotected   the page is served with no CSP header at all      -> FAIL, and the
 *                 listener records all 12 requests, which is what makes the
 *                 zero-hit result of a protected run meaningful
 *
 *   npm run verify:egress:selftest            all cases
 *   npm run verify:egress:selftest -- --only fetch,no-event
 *
 * Exits non-zero when any case does not behave as required.
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const csp = require('./csp-policy.cjs');

const repo = path.resolve(__dirname, '..');
const verifier = path.join(repo, 'security', 'verify-egress.cjs');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
const only = String(arg('only', '')).split(',').map(value => value.trim()).filter(Boolean);
const baseSinkPort = Number(arg('sink-port', '9911'));
const baseDebugPort = Number(arg('debug-port', '9310'));

const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>egress selftest page</title></head>'
  + '<body><div id="selftest-ready">ready</div></body></html>';

const isolatedHeaders = csp.headers('isolated');
const unprotectedHeaders = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' };
const protectedHeaders = { ...isolatedHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' };
// A policy that lets a blob worker start and still refuses its fetch: this is the
// positive case the worker vector was missing.
const workerFetchHeaders = {
  ...protectedHeaders,
  'Content-Security-Policy': String(isolatedHeaders['Content-Security-Policy']).replace("worker-src 'none'", 'worker-src blob:')
};

const CASES = [
  { name: 'baseline', headers: protectedHeaders, expectExit: 0, expect: [] },
  { name: 'fetch', headers: protectedHeaders, sabotage: 'fetch', expectExit: 1, expect: ['API missing: window.fetch'] },
  { name: 'xhr', headers: protectedHeaders, sabotage: 'xhr', expectExit: 1, expect: ['API missing: window.XMLHttpRequest'] },
  { name: 'websocket', headers: protectedHeaders, sabotage: 'websocket', expectExit: 1, expect: ['API missing: window.WebSocket'] },
  { name: 'eventsource', headers: protectedHeaders, sabotage: 'eventsource', expectExit: 1, expect: ['API missing: window.EventSource'] },
  { name: 'beacon', headers: protectedHeaders, sabotage: 'beacon', expectExit: 1, expect: ['API missing: navigator.sendBeacon'] },
  { name: 'worker', headers: protectedHeaders, sabotage: 'worker', expectExit: 1, expect: ['API missing: window.Worker'] },
  { name: 'sync-throw', headers: protectedHeaders, sabotage: 'sync-throw', expectExit: 1, expect: ['threw synchronously'] },
  { name: 'no-event', headers: protectedHeaders, sabotage: 'no-event', expectExit: 1, expect: ['no terminal browser outcome'] },
  { name: 'control', headers: protectedHeaders, sabotage: 'control', expectExit: 1, expect: ['positive control'] },
  { name: 'beacon-false', headers: protectedHeaders, sabotage: 'beacon-false', expectExit: 1, expect: ['sendBeacon: threw with no matching CSP violation'] },
  { name: 'fetch-noviolation', headers: protectedHeaders, sabotage: 'fetch-noviolation', expectExit: 1, expect: ['fetch GET: threw with no matching CSP violation'] },
  { name: 'worker-noviolation', headers: protectedHeaders, sabotage: 'worker-noviolation', expectExit: 1, expect: ['blob worker fetch: threw with no matching CSP violation'] },
  { name: 'cross-violation', headers: protectedHeaders, sabotage: 'cross-violation', expectExit: 1, expect: ['fetch GET: threw with no matching CSP violation'] },
  { name: 'xhr-error-noviolation', headers: protectedHeaders, sabotage: 'xhr-error-noviolation', expectExit: 1, expect: ['XMLHttpRequest: threw with no matching CSP violation'] },
  { name: 'ws-error-noviolation', headers: protectedHeaders, sabotage: 'ws-error-noviolation', expectExit: 1, expect: ['WebSocket: threw with no matching CSP violation'] },
  { name: 'sse-error-noviolation', headers: protectedHeaders, sabotage: 'sse-error-noviolation', expectExit: 1, expect: ['EventSource: threw with no matching CSP violation'] },
  { name: 'image-error-noviolation', headers: protectedHeaders, sabotage: 'image-error-noviolation', expectExit: 1, expect: ['image beacon: threw with no matching CSP violation'] },
  { name: 'script-error-noviolation', headers: protectedHeaders, sabotage: 'script-error-noviolation', expectExit: 1, expect: ['script tag: threw with no matching CSP violation'] },
  { name: 'worker-startup-error', headers: protectedHeaders, sabotage: 'worker-startup-error', expectExit: 1, expect: ['blob worker fetch: threw with no matching CSP violation'] },
  // A worker whose fetch was refused cannot be proven from the page log, so this
  // case must end in NOT VERIFIED rather than in a block or a pass.
  { name: 'worker-fetch-noviolation', headers: protectedHeaders, sabotage: 'worker-fetch-noviolation', expectExit: 1, expect: ['blob worker fetch: NOT VERIFIED'] },
  { name: 'wrong-vector', headers: protectedHeaders, sabotage: 'wrong-vector', expectExit: 1, expect: ['XMLHttpRequest: threw with no matching CSP violation'] },
  // Chrome emits no page-level violation for a fetch refused inside a blob worker,
  // so a worker that starts and is then refused cannot be proven from here. The
  // gate must refuse to call it a block, which is what this case pins.
  { name: 'worker-fetch-unprovable', headers: workerFetchHeaders, expectExit: 1, expect: ['NOT VERIFIED: the worker started and its fetch was refused'], expectHits: 0 },
  { name: 'unprotected', headers: unprotectedHeaders, expectExit: 1, expect: ['the request left the page'], expectHits: 12 }
];

function serve(headers) {
  const server = http.createServer((request, response) => {
    response.writeHead(200, headers);
    response.end(PAGE);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function runVerifier(url, sabotage, sinkPort, debugPort, jsonPath) {
  return new Promise(resolve => {
    const args = [verifier, '--url', url, '--label', `selftest ${sabotage || 'baseline'}`, '--wait-for', '#selftest-ready',
      '--sink-port', String(sinkPort), '--debug-port', String(debugPort), '--json', jsonPath];
    if (sabotage) args.push('--sabotage', sabotage);
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('close', code => resolve({ code, output }));
  });
}

(async () => {
  const cases = only.length ? CASES.filter(testCase => only.includes(testCase.name)) : CASES;
  if (!cases.length) {
    console.error(`no such case; known cases: ${CASES.map(testCase => testCase.name).join(', ')}`);
    process.exit(2);
  }

  const server = await serve(protectedHeaders);
  const unprotected = await serve(unprotectedHeaders);
  const workerFetch = await serve(workerFetchHeaders);
  const protectedPort = server.address().port;
  const unprotectedPort = unprotected.address().port;
  const protectedUrl = `http://127.0.0.1:${protectedPort}/`;
  const unprotectedUrl = `http://127.0.0.1:${unprotectedPort}/`;

  const rows = [];
  let failed = 0;

  try {
    for (const [index, testCase] of cases.entries()) {
      const sinkPort = baseSinkPort + index;
      const debugPort = baseDebugPort + index;
      const jsonPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tpms-selftest-')), 'run.json');
      const url = testCase.name === 'unprotected' ? unprotectedUrl
        : testCase.name === 'worker-fetch-unprovable' ? `http://127.0.0.1:${workerFetch.address().port}/`
        : protectedUrl;
      const { code, output } = await runVerifier(url, testCase.sabotage, sinkPort, debugPort, jsonPath);

      const problems = [];
      if (code !== testCase.expectExit) problems.push(`exit ${code}, expected ${testCase.expectExit}`);
      for (const expected of testCase.expect) {
        if (!output.includes(expected)) problems.push(`output does not mention "${expected}"`);
      }
      let hits = null;
      try {
        const report = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        hits = Array.isArray(report.sinkHits) ? report.sinkHits.length : null;
      } catch (error) {
        problems.push(`no JSON report was written: ${error.message}`);
      }
      if (testCase.expectHits !== undefined) {
        if (hits !== testCase.expectHits) problems.push(`the listener recorded ${hits === null ? 'no report' : hits} request(s), expected ${testCase.expectHits}`);
      } else if (hits) {
        problems.push(`the listener recorded ${hits} request(s) on a protected page`);
      }
      rows.push({ name: testCase.name, code, hits, ok: problems.length === 0, problems });
      if (problems.length) failed += 1;
      console.log(`${problems.length ? 'FAIL' : 'ok  '}  ${testCase.name.padEnd(12)} exit ${code}, listener hits ${hits === null ? '?' : hits}${problems.length ? ` -- ${problems.join('; ')}` : ''}`);
    }
  } finally {
    server.close();
    unprotected.close();
    workerFetch.close();
  }

  console.log(`\n${rows.length - failed} of ${rows.length} negative-regression cases behaved as required`);
  console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`);
  process.exit(failed ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
