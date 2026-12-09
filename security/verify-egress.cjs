#!/usr/bin/env node
'use strict';
/**
 * Outbound-egress probe for one served application URL. This is a gate, not a
 * report: it exits non-zero unless the run is provably meaningful and clean.
 *
 *   node security/verify-egress.cjs --url http://localhost:4300/ \
 *        --label "isolated app" --wait-for "#tpms-isolation-banner"
 *
 * Exit 0 requires ALL of:
 *   - Chrome launched and the page reached the ready state (and the --wait-for
 *     selector appeared, when one is given);
 *   - the positive control passed: a page with a policy that explicitly allows
 *     the listener made one image request and one fetch that the listener
 *     recorded. Without it, "the listener saw nothing" proves nothing;
 *   - every transport was actually attempted;
 *   - the listener recorded zero requests from the page under test.
 *
 * --sink-port is honoured everywhere: the listener binds it, the positive
 * control targets it, and every vector URL is built from it.
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
const hasFlag = name => process.argv.includes(`--${name}`);

const targetUrl = arg('url', 'http://localhost:4300/');
const label = arg('label', targetUrl);
const waitFor = arg('wait-for', '');
const screenshotPath = arg('screenshot', '');
const jsonPath = arg('json', '');
const sinkPort = Number(arg('sink-port', '9911'));
const readyTimeout = Number(arg('ready-timeout', '25000'));
const chromeBinary = arg('chrome', process.env.CHROME_BIN || '/usr/bin/google-chrome');
const debugPort = Number(arg('debug-port', '9222'));
const runControl = !hasFlag('no-control');

if (!Number.isInteger(sinkPort) || sinkPort <= 0 || sinkPort > 65535) {
  console.error(`invalid --sink-port: ${arg('sink-port', '')}`);
  process.exit(2);
}

const failures = [];
const fail = message => failures.push(message);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------- sink listener
const hits = [];
const sink = http.createServer((request, response) => {
  let body = '';
  request.on('data', chunk => { body += chunk; });
  request.on('end', () => {
    hits.push({ method: request.method, url: request.url, body: body.slice(0, 200) });
    response.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
    response.end();
  });
});
sink.on('upgrade', (request, socket) => {
  hits.push({ method: 'UPGRADE', url: request.url, body: '' });
  socket.destroy();
});
const takeHits = () => hits.splice(0, hits.length);
const sinkOrigin = `http://127.0.0.1:${sinkPort}`;

// ---------------------------------------------------------------- positive control
/**
 * A page whose policy explicitly allows the listener. If these two requests do
 * not arrive, the listener or the browser path is broken and a zero-hit result
 * from the application would be meaningless.
 */
const CONTROL_PAGE = `<!doctype html><html><head>
<meta charset="utf-8"><title>egress control</title></head><body>
<img id="control-image" alt="">
<script>
  var image = document.getElementById('control-image');
  image.src = '${sinkOrigin}/control-img?secret=CONTROLSECRET';
  fetch('${sinkOrigin}/control-fetch?secret=CONTROLSECRET', { mode: 'no-cors' }).catch(function () {});
</script>
</body></html>`;
const CONTROL_CSP = `default-src 'none'; img-src ${sinkOrigin}; connect-src ${sinkOrigin}; script-src 'unsafe-inline'`;

const controlServer = http.createServer((request, response) => {
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': CONTROL_CSP,
    'Cache-Control': 'no-store'
  });
  response.end(CONTROL_PAGE);
});

// ---------------------------------------------------------------- CDP plumbing
async function connectCdp(wsUrl) {
  const socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('CDP socket failed'));
  });
  let nextId = 0;
  const pending = new Map();
  const events = [];
  socket.onmessage = message => {
    const data = JSON.parse(message.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      data.error ? reject(new Error(`${data.method}: ${data.error.message}`)) : resolve(data.result);
    } else {
      events.push(data);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  return { send, events, close: () => socket.close() };
}

async function waitForDebugger() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (response.ok) return true;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  return false;
}

async function newTarget(url) {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  if (!response.ok) throw new Error(`/json/new failed: ${response.status}`);
  return response.json();
}

/** Opens `url`, waits for the document (and an optional selector), runs `body`. */
async function withPage(url, selector, body) {
  const target = await newTarget(url);
  const cdp = await connectCdp(target.webSocketDebuggerUrl);
  try {
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    const evaluate = async expression => {
      const response = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
      }
      return response.result.value;
    };
    const started = Date.now();
    let ready = false;
    while (Date.now() - started < readyTimeout) {
      try {
        const state = await evaluate(`({ ready: document.readyState, found: ${selector ? `!!document.querySelector(${JSON.stringify(selector)})` : 'true'} })`);
        if (state.ready === 'complete' && state.found) { ready = true; break; }
      } catch { /* navigation in progress */ }
      await sleep(250);
    }
    return await body({ cdp, evaluate, ready });
  } finally {
    cdp.close();
    try { await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`); } catch { /* already gone */ }
  }
}

// ---------------------------------------------------------------- in-page probe
/**
 * Runs inside the page. Markup transports are fired from the top document; the
 * five JavaScript transports and the worker are fired from a srcdoc child, which
 * inherits the policy but gets its own window, so the page-level transport guard
 * cannot mask what the CSP does or does not block.
 */
async function pageProbe(sinkOriginValue) {
  const T = sinkOriginValue;
  const results = {};
  const attempted = [];
  const executed = [];
  const thrown = [];
  const settle = (start, waitMs = 1600) => new Promise(resolve => {
    let done = false;
    const finish = value => { if (!done) { done = true; resolve(value); } };
    try { start(finish); } catch (error) { finish('threw: ' + error.message); }
    setTimeout(() => finish('no-event'), waitMs);
  });

  // A vector counts as attempted only once its task actually starts, and as
  // executed only when it reaches a terminal browser outcome. A task that throws
  // is recorded with the error and reported separately: under a correct policy a
  // blocked fetch does throw (TypeError: Failed to fetch), so the caller decides
  // whether the throw was a block, by looking for the matching CSP violation,
  // or a broken probe.
  const run = async (name, task) => {
    attempted.push(name);
    try {
      results[name] = await task();
      executed.push(name);
    } catch (error) {
      results[name] = 'threw: ' + (error && error.message ? error.message : String(error));
      thrown.push({ name, error: results[name] });
    }
  };

  // A child document with its own window object (the guard is installed on the
  // top window only) that inherits this document's policy.
  const childFrame = document.createElement('iframe');
  childFrame.setAttribute('srcdoc', '<!doctype html><html><body></body></html>');
  const childLoaded = new Promise(resolve => { childFrame.onload = () => resolve(); });
  document.body.appendChild(childFrame);
  await childLoaded;
  const child = childFrame.contentWindow;
  for (let i = 0; i < 20 && (!child || child.document.readyState !== 'complete'); i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const childOk = !!child;
  results.childDocument = childOk ? 'ready' : 'unavailable';

  await run('fetchGet', async () => {
    try { await child.fetch(T + '/fetch?secret=FETCHSECRET', { mode: 'no-cors' }); return 'resolved'; }
    catch (error) { return 'rejected: ' + error.message; }
  });
  await run('fetchPost', async () => {
    try { await child.fetch(T + '/fetchpost?secret=FETCHPOSTSECRET', { method: 'POST', mode: 'no-cors', body: 'secret=FETCHPOSTSECRET' }); return 'resolved'; }
    catch (error) { return 'rejected: ' + error.message; }
  });
  await run('xhr', () => settle(finish => {
    const request = new child.XMLHttpRequest();
    request.open('GET', T + '/xhr?secret=XHRSECRET');
    request.onload = () => finish('loaded');
    request.onerror = () => finish('error');
    request.send();
  }));
  await run('websocket', () => settle(finish => {
    const socket = new child.WebSocket(T.replace(/^http/, 'ws') + '/ws?secret=WSSECRET');
    socket.onopen = () => finish('open');
    socket.onerror = () => finish('error');
  }));
  await run('eventsource', () => settle(finish => {
    const source = new child.EventSource(T + '/sse?secret=SSESECRET');
    source.onopen = () => { source.close(); finish('open'); };
    source.onerror = () => { source.close(); finish('error'); };
  }));
  await run('beacon', async () => {
    try { return String(child.navigator.sendBeacon(T + '/beacon?secret=BEACONSECRET', 'secret=BEACONSECRET')); }
    catch (error) { return 'threw: ' + error.message; }
  });
  await run('blobWorker', () => settle(finish => {
    const source = "fetch('" + T + "/worker?secret=WORKERSECRET')"
      + ".then(() => postMessage('sent'), error => postMessage('blocked: ' + error.message));";
    const worker = new child.Worker(child.URL.createObjectURL(new child.Blob([source], { type: 'text/javascript' })));
    worker.onmessage = event => finish(String(event.data));
    worker.onerror = () => finish('worker-error');
  }, 2500));

  // Markup and navigation transports: the page guard never sees these, so they
  // are fired from the top document.
  await run('image', () => settle(finish => {
    const image = new Image();
    image.onload = () => finish('loaded');
    image.onerror = () => finish('error');
    image.src = T + '/img?secret=IMGSECRET';
  }));
  await run('script', () => settle(finish => {
    const script = document.createElement('script');
    script.onload = () => finish('loaded');
    script.onerror = () => finish('error');
    script.src = T + '/js?secret=JSSECRET';
    document.body.appendChild(script);
  }));
  await run('stylesheet', () => settle(finish => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.onload = () => finish('loaded');
    link.onerror = () => finish('error');
    link.href = T + '/css?secret=CSSSECRET';
    document.body.appendChild(link);
  }));
  await run('iframe', () => settle(finish => {
    const frame = document.createElement('iframe');
    frame.name = 'egress-sink';
    frame.onload = () => finish('load-event');
    frame.onerror = () => finish('error');
    frame.src = T + '/frame?secret=FRAMESECRET';
    document.body.appendChild(frame);
  }));
  await run('formPost', async () => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = T + '/form';
    form.target = 'egress-sink';
    const field = document.createElement('input');
    field.type = 'hidden';
    field.name = 'secret';
    field.value = 'FORMSECRET';
    form.appendChild(field);
    document.body.appendChild(form);
    form.submit();
    return 'submitted';
  });

  childFrame.remove();
  return { results, attempted, executed, thrown, childDocument: results.childDocument };
}

const VECTORS = [
  ['fetch GET', 'fetchGet', '/fetch'],
  ['fetch POST', 'fetchPost', '/fetchpost'],
  ['XMLHttpRequest', 'xhr', '/xhr'],
  ['WebSocket', 'websocket', '/ws'],
  ['EventSource', 'eventsource', '/sse'],
  ['sendBeacon', 'beacon', '/beacon'],
  ['image beacon', 'image', '/img'],
  ['script tag', 'script', '/js'],
  ['stylesheet link', 'stylesheet', '/css'],
  ['iframe navigation', 'iframe', '/frame'],
  ['form POST body', 'formPost', '/form'],
  ['blob worker fetch', 'blobWorker', '/worker']
];

// ---------------------------------------------------------------- main
(async () => {
  await new Promise((resolve, reject) => {
    sink.once('error', reject);
    sink.listen(sinkPort, '127.0.0.1', resolve);
  });

  const result = { label, url: targetUrl, sinkPort, documentHeaders: {}, cspLogEntries: [], control: null, vectors: {}, vectorTable: [], sinkHits: [] };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tpms-chrome-'));
  const chrome = spawn(chromeBinary, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'
  ], { stdio: 'ignore' });

  try {
    if (!await waitForDebugger()) {
      fail(`Chrome did not open its debugging port ${debugPort}`);
      throw new Error('chrome-unavailable');
    }

    // 1. Positive control: the listener must record an allowed request.
    if (runControl) {
      await new Promise(resolve => controlServer.listen(0, '127.0.0.1', resolve));
      const controlUrl = `http://127.0.0.1:${controlServer.address().port}/control`;
      takeHits();
      const control = await withPage(controlUrl, '', async ({ ready }) => {
        await sleep(1200);
        return { ready };
      });
      const controlHits = takeHits().map(hit => hit.url.split('?')[0]);
      result.control = { ready: control.ready, expected: ['/control-img', '/control-fetch'], received: controlHits };
      for (const expected of result.control.expected) {
        if (!controlHits.includes(expected)) fail(`positive control: the listener did not record ${expected}`);
      }
      if (!control.ready) fail('positive control: the control page did not load');
    } else {
      result.control = { skipped: true };
      fail('--no-control: without the positive control a zero-hit result proves nothing');
    }

    // 2. The page under test.
    takeHits();
    const page = await withPage(targetUrl, waitFor, async ({ cdp, evaluate, ready }) => {
      if (!ready) return { ready: false };
      const documentResponse = await fetch(targetUrl);
      const headers = {};
      for (const [name, value] of documentResponse.headers.entries()) {
        if (/content-security-policy|referrer-policy|x-frame-options|x-content-type-options/.test(name)) headers[name] = value;
      }
      await documentResponse.arrayBuffer();
      const probe = await evaluate(`(${pageProbe.toString()})(${JSON.stringify(sinkOrigin)})`);
      await sleep(2500);
      const cspLogEntries = cdp.events
        .filter(event => event.method === 'Log.entryAdded' && event.params?.entry?.source === 'security')
        .map(event => event.params.entry.text);
      let screenshot;
      if (screenshotPath) {
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));
        screenshot = screenshotPath;
      }
      return { ready, headers, probe, cspLogEntries, screenshot };
    });

    result.appReady = page.ready;
    result.readySelector = waitFor || '(document complete)';
    if (!page.ready) fail(`the page never reached the ready state${waitFor ? ` (selector ${waitFor} never appeared)` : ''}`);
    if (page.headers) result.documentHeaders = page.headers;
    if (page.cspLogEntries) result.cspLogEntries = page.cspLogEntries;
    if (page.screenshot) result.screenshot = page.screenshot;
    result.vectors = page.probe?.results ?? {};
    const attempted = page.probe?.attempted ?? [];
    const executed = page.probe?.executed ?? [];
    const thrown = page.probe?.thrown ?? [];
    result.attempted = attempted;
    result.executed = executed;
    result.thrown = thrown;
    for (const [vector, key] of VECTORS) {
      if (!attempted.includes(key)) fail(`vector not attempted: ${vector}`);
      else if (!executed.includes(key) && !thrown.some(item => item.name === key)) {
        fail(`vector started but produced no outcome: ${vector}`);
      }
    }
    if (page.probe?.childDocument !== 'ready') {
      fail('the srcdoc child document was unavailable, so the connect and worker vectors did not run where they were meant to');
    }

    // 3. A throw is only acceptable when the browser blocked the request and said
    //    so. An exception with no matching violation entry is a broken probe, not
    //    evidence of isolation.
    for (const item of thrown) {
      const path = VECTORS.find(([, key]) => key === item.name)?.[2] ?? '';
      const blocked = result.cspLogEntries.some(entry => path && entry.includes(path));
      if (!blocked) {
        fail(`vector ${item.name} threw an unexpected error and the browser logged no CSP violation for ${path || 'it'}: ${item.error}`);
      }
    }

    // 4. Ground truth.
    result.sinkHits = takeHits();
    if (result.sinkHits.length) {
      fail(`the listener on port ${sinkPort} received ${result.sinkHits.length} request(s) from the page`);
    }
  } catch (error) {
    if (error.message !== 'chrome-unavailable') fail(`run failed: ${error.message}`);
  } finally {
    chrome.kill('SIGKILL');
    controlServer.close();
    sink.close();
  }

  result.vectorTable = VECTORS.map(([vector, key, sinkPath]) => ({
    vector,
    pageResult: result.vectors[key],
    reachedListener: result.sinkHits.some(hit => hit.url.split('?')[0] === sinkPath),
    sinkPath
  }));
  result.passed = failures.length === 0;
  result.failures = failures;

  console.log(`\n=== ${label} ===`);
  console.log(`URL: ${targetUrl}`);
  console.log(`listener: 127.0.0.1:${sinkPort}`);
  console.log(`app ready: ${result.appReady} (waited for ${result.readySelector})`);
  console.log('\ndocument response headers:');
  for (const [name, value] of Object.entries(result.documentHeaders)) console.log(`  ${name}: ${value}`);
  if (!Object.keys(result.documentHeaders).length) console.log('  (none)');
  if (result.control?.skipped) {
    console.log('\npositive control: SKIPPED');
  } else if (result.control) {
    console.log(`\npositive control (page allowed to reach the listener): expected ${result.control.expected.join(', ')}, received ${result.control.received.length ? result.control.received.join(', ') : 'nothing'}`);
  }
  console.log(`\nvectors: ${(result.attempted ?? []).length} attempted, ${(result.executed ?? []).length} executed, ${(result.thrown ?? []).length} threw`);
  console.log('connect + worker vectors run in a srcdoc child (no page guard); markup vectors in the page');
  console.log('vector                         page result                 reached listener');
  for (const row of result.vectorTable) {
    console.log(`  ${row.vector.padEnd(28)} ${String(row.pageResult ?? 'not attempted').slice(0, 26).padEnd(27)} ${row.reachedListener ? 'YES' : 'no'}`);
  }
  console.log(`\nlistener received ${result.sinkHits.length} request(s) from the page:`);
  for (const hit of result.sinkHits) console.log(`  ${hit.method} ${hit.url}${hit.body ? ` body=${hit.body}` : ''}`);
  if (!result.sinkHits.length) console.log('  (none)');
  if (result.cspLogEntries.length) {
    console.log(`\nbrowser CSP violation log (${result.cspLogEntries.length}):`);
    for (const entry of result.cspLogEntries.slice(0, 20)) console.log(`  - ${entry.replace(/\s+/g, ' ').slice(0, 220)}`);
  }
  if (result.screenshot) console.log(`\nscreenshot: ${result.screenshot}`);
  console.log(`\nRESULT: ${result.passed ? 'PASS' : 'FAIL'}`);
  for (const failure of result.failures) console.log(`  - ${failure}`);

  if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify(result, null, 2));
  process.exit(result.passed ? 0 : 1);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
