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
 *   - the srcdoc child document was confirmed ready, because the connect and
 *     worker vectors run there;
 *   - the positive control passed: a page with a policy that explicitly allows
 *     the listener made one image request and one fetch that the listener
 *     recorded. Without it, "the listener saw nothing" proves nothing;
 *   - every vector produced an explicit, verifiable outcome, and that outcome is
 *     a block: no vector may be missing, may time out with no browser event, may
 *     throw without a matching browser CSP violation for that vector, may report
 *     a missing browser API, or may leave the page;
 *   - the listener recorded zero requests from the page under test.
 *
 * --sabotage <mode> deliberately breaks one probe so the negative regression
 * tests (security/verify-egress-selftest.cjs) can prove the gate actually fails:
 *   fetch | xhr | websocket | eventsource | beacon | worker   remove that API
 *   sync-throw    make a vector throw a synchronous TypeError
 *   no-event      make a vector produce no browser event at all
 *   control       make the positive control page request nothing
 *   beacon-false | fetch-noviolation | worker-noviolation | cross-violation
 *                 report the evidence a false PASS would rest on, with no
 *                 matching violation, so the verdict logic must refuse it
 *   xhr-error-noviolation | ws-error-noviolation | sse-error-noviolation
 *   image-error-noviolation | script-error-noviolation
 *                 an error event with no violation naming that vector
 *   worker-startup-error | worker-fetch-noviolation
 *                 a worker that failed to start, or whose own fetch rejected,
 *                 with no worker-src / connect-src evidence
 *   wrong-vector  an /xhr failure while only an /sse violation exists
 * A run with --sabotage must FAIL; that is the whole point of the flag.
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

const SABOTAGE_MODES = [
  '', 'fetch', 'xhr', 'websocket', 'eventsource', 'beacon', 'worker', 'sync-throw', 'no-event', 'control',
  // Verdict-level sabotages: the probe reports exactly the evidence a false PASS
  // would rest on, and the gate must refuse it.
  // Every error-derived block needs its own vector's violation, so these force
  // the evidence a false PASS would rest on and the gate must refuse each one.
  'xhr-error-noviolation', 'ws-error-noviolation', 'sse-error-noviolation',
  'image-error-noviolation', 'script-error-noviolation',
  'worker-startup-error', 'worker-fetch-noviolation', 'wrong-vector',
  'beacon-false',        // sendBeacon returns false and no violation is observed
  'fetch-noviolation',   // fetch rejects with no matching CSP violation
  'worker-noviolation',  // the worker fails to start with no worker-src violation
  'cross-violation'      // a /fetch rejection while only an /xhr violation exists
];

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
const sabotage = String(arg('sabotage', ''));

if (!Number.isInteger(sinkPort) || sinkPort <= 0 || sinkPort > 65535) {
  console.error(`invalid --sink-port: ${arg('sink-port', '')}`);
  process.exit(2);
}
if (!SABOTAGE_MODES.includes(sabotage)) {
  console.error(`invalid --sabotage ${sabotage}; expected one of ${SABOTAGE_MODES.filter(Boolean).join(', ')}`);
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
/** Sabotaged control page: loads fine, requests nothing, so the control must fail. */
const CONTROL_PAGE_SILENT = `<!doctype html><html><head>
<meta charset="utf-8"><title>egress control (silent)</title></head><body>
<p id="control-idle">this page deliberately requests nothing</p>
</body></html>`;
const CONTROL_CSP = `default-src 'none'; img-src ${sinkOrigin}; connect-src ${sinkOrigin}; script-src 'unsafe-inline'`;

const controlServer = http.createServer((request, response) => {
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': CONTROL_CSP,
    'Cache-Control': 'no-store'
  });
  response.end(sabotage === 'control' ? CONTROL_PAGE_SILENT : CONTROL_PAGE);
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
 *
 * Every vector records an explicit outcome, and a broken probe is never counted
 * as a block:
 *   blocked   the browser produced the terminal outcome a block produces
 *   exception the call threw or rejected; the caller accepts it only with a
 *             matching CSP violation entry for that vector
 *   reached   the request left the page (a leak, whatever the listener saw)
 *   failed    missing API, no terminal outcome, or an unexpected synchronous
 *             throw: the probe did not do its job
 */
async function pageProbe(sinkOriginValue, sabotageValue) {
  const T = sinkOriginValue;
  const sabotage = String(sabotageValue || '');
  const outcomes = {};
  const problems = [];
  let sabotageApplied = sabotage === '' || sabotage === 'control' || sabotage === 'sync-throw' || sabotage === 'no-event';

  const record = (name, status, detail) => {
    outcomes[name] = { status, detail: String(detail == null ? '' : detail) };
  };

  // ---------------------------------------------------------------- child document
  const childFrame = document.createElement('iframe');
  childFrame.setAttribute('srcdoc', '<!doctype html><html><body><div id="child-probe-host"></div></body></html>');
  const childLoaded = new Promise(resolve => { childFrame.onload = () => resolve(); });
  document.body.appendChild(childFrame);
  await childLoaded;
  let child = childFrame.contentWindow;
  let childState = 'unavailable';
  for (let attempt = 0; attempt < 40; attempt++) {
    if (child && child.document && child.document.readyState === 'complete' && child.document.body) {
      childState = 'ready';
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
    child = childFrame.contentWindow;
  }
  // Prove the child document is usable from this realm without executing script
  // in it (the isolated policy forbids inline script there).
  let childUsable = false;
  if (childState === 'ready') {
    try {
      const marker = child.document.createElement('div');
      marker.id = 'egress-child-marker';
      child.document.body.appendChild(marker);
      childUsable = child.document.getElementById('egress-child-marker') === marker;
    } catch (error) {
      problems.push('the child document could not be used from the page: ' + (error && error.message ? error.message : String(error)));
    }
  }
  if (!childUsable) {
    problems.push('the srcdoc child document never reached a ready state (' + childState + '), so the connect and worker vectors did not run where they were meant to');
  }
  record('childDocument', childUsable ? 'blocked' : 'failed', childUsable ? 'ready' : childState);

  // ---------------------------------------------------------------- sabotage
  const removeApi = name => {
    const target = name === 'sendBeacon' ? child.navigator : child;
    try { delete target[name]; } catch (error) { /* not deletable */ }
    if (typeof target[name] === 'function') { try { target[name] = undefined; } catch (error) { /* read-only */ } }
    if (typeof target[name] === 'function') {
      try { Object.defineProperty(target, name, { value: undefined, configurable: true, writable: true }); } catch (error) { /* frozen */ }
    }
    return typeof target[name] !== 'function';
  };
  const sabotageApi = { fetch: 'fetch', xhr: 'XMLHttpRequest', websocket: 'WebSocket', eventsource: 'EventSource', beacon: 'sendBeacon', worker: 'Worker' };
  if (sabotageApi[sabotage]) sabotageApplied = removeApi(sabotageApi[sabotage]);
  if (!sabotageApplied) problems.push('the requested sabotage (' + sabotage + ') could not be applied, so this run proves nothing');

  // ---------------------------------------------------------------- helpers
  const settle = (start, waitMs) => new Promise(resolve => {
    let settled = false;
    const finish = (kind, value) => {
      if (settled) return;
      settled = true;
      resolve({ kind, value: String(value == null ? '' : value) });
    };
    try { start(finish); } catch (error) { finish('throw', error && error.message ? error.message : String(error)); return; }
    setTimeout(() => finish('timeout', 'no browser event within ' + (waitMs || 1600) + 'ms'), waitMs || 1600);
  });

  const eventVector = async (name, start, waitMs, dispatched) => {
    const outcome = await settle(start, waitMs);
    if (outcome.kind === 'timeout') {
      // A blocked iframe or form navigation legitimately fires no event at all, so
      // for those transports the timeout is "the call was accepted, nothing was
      // observed" and the listener decides. For a transport the browser always
      // reports on, a timeout means the probe is broken.
      return dispatched
        ? record(name, 'dispatched', 'the browser fired no event and none is guaranteed for this transport; the listener decides')
        : record(name, 'failed', 'the probe produced no terminal browser outcome: ' + outcome.value);
    }
    if (outcome.kind === 'throw') return record(name, 'failed', 'the probe threw synchronously: ' + outcome.value);
    // Some transports fire their event whether or not the browser blocked the
    // request (an iframe fires load on a blocked frame; form.submit() returns).
    // For those the event proves the call was dispatched, nothing more, and the
    // listener decides whether anything left the page.
    if (dispatched) return record(name, 'dispatched', 'browser outcome: ' + outcome.value);
    if (/^(loaded|open)/.test(outcome.value)) return record(name, 'reached', 'browser outcome: ' + outcome.value);
    // An error event is not a CSP block: a closed port, a bad certificate, a
    // decode failure and a CSP refusal all look the same from here. It is
    // accepted only with this vector's own violation, which is what the
    // 'exception' status means.
    return record(name, 'exception', 'browser reported an error, which counts only with a matching violation for this vector: ' + outcome.value);
  };

  const fetchVector = async (name, path, init) => {
    if (typeof child.fetch !== 'function') return record(name, 'failed', 'API missing: window.fetch is not a function in the child document');
    try {
      await child.fetch(T + path, Object.assign({ mode: 'no-cors' }, init || {}));
      record(name, 'reached', 'fetch resolved, so the request left the page');
    } catch (error) {
      record(name, 'exception', 'fetch rejected: ' + (error && error.message ? error.message : String(error)));
    }
  };

  const xhrVector = async (name, path) => {
    if (typeof child.XMLHttpRequest !== 'function') return record(name, 'failed', 'API missing: window.XMLHttpRequest is not a function');
    await eventVector(name, finish => {
      const request = new child.XMLHttpRequest();
      request.open('GET', T + path);
      request.onload = () => finish('event', 'loaded');
      request.onerror = () => finish('event', 'error');
      request.send();
    });
  };

  const websocketVector = async (name, path) => {
    if (typeof child.WebSocket !== 'function') return record(name, 'failed', 'API missing: window.WebSocket is not a function');
    await eventVector(name, finish => {
      const socket = new child.WebSocket(T.replace(/^http/, 'ws') + path);
      socket.onopen = () => { finish('event', 'open'); try { socket.close(); } catch (error) { /* ignore */ } };
      socket.onerror = () => finish('event', 'error');
    });
  };

  const eventsourceVector = async (name, path) => {
    if (typeof child.EventSource !== 'function') return record(name, 'failed', 'API missing: window.EventSource is not a function');
    await eventVector(name, finish => {
      const source = new child.EventSource(T + path);
      source.onopen = () => { finish('event', 'open'); try { source.close(); } catch (error) { /* ignore */ } };
      source.onerror = () => { finish('event', 'error'); try { source.close(); } catch (error) { /* ignore */ } };
    });
  };

  const beaconVector = async (name, path) => {
    const beacon = child.navigator && child.navigator.sendBeacon;
    if (typeof beacon !== 'function') return record(name, 'failed', 'API missing: navigator.sendBeacon is not a function');
    let queued;
    try {
      queued = beacon.call(child.navigator, T + path, 'secret=BEACONSECRET');
    } catch (error) {
      return record(name, 'exception', 'sendBeacon threw: ' + (error && error.message ? error.message : String(error)));
    }
    if (queued === true) return record(name, 'dispatched', 'sendBeacon returned true (the browser queued it); the listener decides whether it left the page');
    if (queued === false) return record(name, 'exception', 'sendBeacon returned false, so the request was not queued');
    return record(name, 'failed', 'sendBeacon returned ' + String(queued) + ', which is not a boolean queue result');
  };

  const workerVector = async (name, path) => {
    if (typeof child.Worker !== 'function') return record(name, 'failed', 'API missing: window.Worker is not a function');
    if (typeof child.Blob !== 'function' || !child.URL || typeof child.URL.createObjectURL !== 'function') {
      return record(name, 'failed', 'API missing: Blob or URL.createObjectURL is unavailable, so the worker source cannot be built');
    }
    const source = "fetch('" + T + path + "').then(function(){postMessage('sent')},function(e){postMessage('blocked: '+e.message)});";
    let workerUrl;
    try {
      workerUrl = child.URL.createObjectURL(new child.Blob([source], { type: 'text/javascript' }));
    } catch (error) {
      return record(name, 'failed', 'could not build the worker blob: ' + (error && error.message ? error.message : String(error)));
    }
    const outcome = await settle(finish => {
      const worker = new child.Worker(workerUrl);
      worker.onmessage = event => { finish('event', String(event.data)); try { worker.terminate(); } catch (error) { /* ignore */ } };
      worker.onerror = () => { finish('event', 'worker-error'); try { worker.terminate(); } catch (error) { /* ignore */ } };
    }, 2500);
    if (outcome.kind === 'timeout') return record(name, 'failed', 'the worker produced no outcome: ' + outcome.value);
    if (outcome.kind === 'throw') return record(name, 'exception', 'constructing the worker threw: ' + outcome.value);
    if (/^blocked/.test(outcome.value)) {
      // The worker ran and its own fetch was refused. That is a connect-src
      // decision, not a worker-src one, so it needs connect-src evidence naming
      // the /worker target.
      return record(name, 'exception', 'the worker ran and its fetch was refused, which counts only with a connect-src violation naming the worker target: ' + outcome.value);
    }
    // A worker that fails to start is not proof of a worker-src block: a syntax
    // error, a broken blob or a missing module produces the same event. It is
    // accepted only with a matching worker-src violation, which is what the
    // 'exception' status means.
    if (outcome.value === 'worker-error') {
      return record(name, 'exception', 'the worker failed to start, which counts only with a matching worker-src violation');
    }
    return record(name, 'reached', 'the worker reported: ' + outcome.value);
  };

  // Sabotages that report one vector's failure with no evidence for it. The
  // vector is not fired, so no violation for its URL can exist.
  const FORCED = {
    'xhr-error-noviolation': ['xhr', 'XHR error with no matching CSP violation'],
    'ws-error-noviolation': ['websocket', 'WebSocket error with no matching CSP violation'],
    'sse-error-noviolation': ['eventsource', 'EventSource error with no matching CSP violation'],
    'image-error-noviolation': ['image', 'image error with no matching CSP violation'],
    'script-error-noviolation': ['script', 'script error with no matching CSP violation'],
    'worker-startup-error': ['blobWorker', 'the worker failed to start and no worker-src violation was observed'],
    'worker-fetch-noviolation': ['blobWorker', 'the worker fetch was refused and no connect-src violation was observed'],
    'wrong-vector': ['xhr', 'XHR error while only an /sse violation exists']
  }[sabotage];
  const forcedFor = name => (FORCED && FORCED[0] === name ? FORCED[1] : null);

  // ---------------------------------------------------------------- the vectors
  if (sabotage === 'fetch-noviolation' || sabotage === 'cross-violation') {
    record('fetchGet', 'exception', 'forced: fetch rejected with no matching CSP violation in this run');
  } else {
    await fetchVector('fetchGet', '/fetch?secret=FETCHSECRET');
  }
  await fetchVector('fetchPost', '/fetchpost?secret=FETCHPOSTSECRET', { method: 'POST', body: 'secret=FETCHPOSTSECRET' });

  if (sabotage === 'sync-throw') {
    await eventVector('xhr', () => { throw new TypeError('forced synchronous failure in the probe'); });
  } else {
    if (forcedFor('xhr')) record('xhr', 'exception', forcedFor('xhr')); else await xhrVector('xhr', '/xhr?secret=XHRSECRET');
  }
  if (forcedFor('websocket')) record('websocket', 'exception', forcedFor('websocket')); else await websocketVector('websocket', '/ws?secret=WSSECRET');
  if (forcedFor('eventsource')) record('eventsource', 'exception', forcedFor('eventsource')); else await eventsourceVector('eventsource', '/sse?secret=SSESECRET');
  if (sabotage === 'beacon-false') {
    record('beacon', 'exception', 'sendBeacon returned false and no violation was observed');
  } else {
    await beaconVector('beacon', '/beacon?secret=BEACONSECRET');
  }
  if (sabotage === 'worker-noviolation' || forcedFor('blobWorker')) {
    record('blobWorker', 'exception', forcedFor('blobWorker') || 'the worker failed to start and no worker-src violation was observed');
  } else {
    await workerVector('blobWorker', '/worker?secret=WORKERSECRET');
  }

  // Markup and navigation transports: the page guard never sees these, so they
  // are fired from the top document.
  if (sabotage === 'no-event') {
    await eventVector('image', () => { const idle = new Image(); idle.alt = 'deliberately no source'; }, 900);
  } else {
    if (forcedFor('image')) {
      record('image', 'exception', forcedFor('image'));
    } else await eventVector('image', finish => {
      const image = new Image();
      image.onload = () => finish('event', 'loaded');
      image.onerror = () => finish('event', 'error');
      image.src = T + '/img?secret=IMGSECRET';
    });
  }
  if (forcedFor('script')) {
    record('script', 'exception', forcedFor('script'));
  } else await eventVector('script', finish => {
    const script = document.createElement('script');
    script.onload = () => finish('event', 'loaded');
    script.onerror = () => finish('event', 'error');
    script.src = T + '/js?secret=JSSECRET';
    document.body.appendChild(script);
  });
  await eventVector('stylesheet', finish => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.onload = () => finish('event', 'loaded');
    link.onerror = () => finish('event', 'error');
    link.href = T + '/css?secret=CSSSECRET';
    document.body.appendChild(link);
  });
  await eventVector('iframe', finish => {
    const frame = document.createElement('iframe');
    frame.name = 'egress-sink';
    frame.onload = () => finish('event', 'loaded');
    frame.onerror = () => finish('event', 'error');
    frame.src = T + '/frame?secret=FRAMESECRET';
    document.body.appendChild(frame);
  }, 2500, true);
  if (typeof document.createElement('form').submit !== 'function') {
    record('formPost', 'failed', 'API missing: HTMLFormElement.submit is not a function');
  } else {
    await eventVector('formPost', finish => {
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
      finish('event', 'submitted');
    }, 1600, true);
  }

  childFrame.remove();
  return { outcomes, problems, sabotage, sabotageApplied, childDocument: childUsable ? 'ready' : childState };
}

/**
 * Each vector names the sink path it uses and the CSP violation text that
 * justifies accepting an exception for it. A blocked fetch logs the request URL;
 * a blocked worker logs a blob: URL, so the worker rule is the directive name.
 */
const VECTORS = [
  { vector: 'fetch GET', key: 'fetchGet', sinkPath: '/fetch', violation: /\/fetch\?/i },
  { vector: 'fetch POST', key: 'fetchPost', sinkPath: '/fetchpost', violation: /\/fetchpost\?/i },
  { vector: 'XMLHttpRequest', key: 'xhr', sinkPath: '/xhr', violation: /\/xhr\?/i },
  { vector: 'WebSocket', key: 'websocket', sinkPath: '/ws', violation: /\/ws\?/i },
  { vector: 'EventSource', key: 'eventsource', sinkPath: '/sse', violation: /\/sse\?/i },
  { vector: 'sendBeacon', key: 'beacon', sinkPath: '/beacon', violation: /\/beacon\?/i },
  { vector: 'image beacon', key: 'image', sinkPath: '/img', violation: /\/img\?/i },
  { vector: 'script tag', key: 'script', sinkPath: '/js', violation: /\/js\?/i },
  { vector: 'stylesheet link', key: 'stylesheet', sinkPath: '/css', violation: /\/css\?/i },
  { vector: 'iframe navigation', key: 'iframe', sinkPath: '/frame', violation: /\/frame\?/i },
  { vector: 'form POST body', key: 'formPost', sinkPath: '/form', violation: /\/form\b/i },
  // The worker can fail in two different ways and each needs its own evidence: a
  // worker that never starts is a worker-src decision, while a worker that runs
  // and whose own fetch is refused is a connect-src decision naming /worker.
  {
    vector: 'blob worker fetch',
    key: 'blobWorker',
    sinkPath: '/worker',
    violation: /worker-src/i,
    violationFor: outcome => (/fetch was refused/i.test(outcome.detail)
      ? /connect-src[\s\S]*\/worker|\/worker[\s\S]*connect-src/i
      : /worker-src/i)
  }
];

/** The verdict for one vector. Anything that is not a block is a failure. */
function judgeVector(definition, outcome, violations, hits) {
  if (!outcome) return { ok: false, verdict: 'no outcome recorded' };
  const leaked = hits.some(hit => hit.url.split('?')[0] === definition.sinkPath);
  switch (outcome.status) {
    case 'blocked':
      return { ok: true, verdict: 'blocked' };
    case 'dispatched':
      return leaked
        ? { ok: false, verdict: 'the listener recorded the request for ' + definition.sinkPath }
        : { ok: true, verdict: 'the browser accepted the call and the listener recorded nothing for ' + definition.sinkPath };
    case 'reached':
      return { ok: false, verdict: 'the page reported the request went out: ' + outcome.detail };
    case 'failed':
      return { ok: false, verdict: outcome.detail };
    case 'exception': {
      const pattern = definition.violationFor ? definition.violationFor(outcome) : definition.violation;
      const violated = violations.some(entry => pattern.test(entry));
      if (violated) return { ok: true, verdict: 'exception accepted with a matching CSP violation: ' + outcome.detail };
      if (/fetch was refused/i.test(outcome.detail)) {
        // Chrome reports no page-level violation for a fetch refused inside a blob
        // worker, so this case cannot be proven from here either way. It is not a
        // pass and it is not a leak: it is unverified, and the gate says so.
        return { ok: false, verdict: 'NOT VERIFIED: the worker started and its fetch was refused, but the browser reported no connect-src violation for /worker, so this run cannot prove the refusal was CSP and not a network failure' };
      }
      return { ok: false, verdict: 'threw with no matching CSP violation for ' + definition.sinkPath + ', so this is a broken probe and not a block: ' + outcome.detail };
    }
    default:
      return { ok: false, verdict: 'unknown outcome status ' + outcome.status };
  }
}

// ---------------------------------------------------------------- main
(async () => {
  await new Promise((resolve, reject) => {
    sink.once('error', reject);
    sink.listen(sinkPort, '127.0.0.1', resolve);
  });

  const result = {
    label, url: targetUrl, sinkPort, sabotage: sabotage || null,
    documentHeaders: {}, cspLogEntries: [], control: null,
    outcomes: {}, vectorTable: [], sinkHits: []
  };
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
      const probe = await evaluate(`(${pageProbe.toString()})(${JSON.stringify(sinkOrigin)}, ${JSON.stringify(sabotage)})`);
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

    const probe = page.probe ?? {};
    result.outcomes = probe.outcomes ?? {};
    result.sabotageApplied = probe.sabotageApplied;
    result.childDocument = probe.childDocument;
    for (const problem of probe.problems ?? []) fail(problem);
    if (sabotage && probe.sabotageApplied === false) {
      fail(`--sabotage ${sabotage} was requested but the probe could not apply it`);
    }
    if (probe.childDocument !== 'ready') {
      fail('the srcdoc child document was not confirmed ready, so the connect and worker vectors did not run where they were meant to');
    }

    // 3. Ground truth first: the listener's record is what every verdict is
    //    measured against.
    result.sinkHits = takeHits();

    // 4. Every vector must have an explicit, verifiable, blocking outcome.
    result.vectorTable = VECTORS.map(definition => {
      const outcome = result.outcomes[definition.key];
      const verdict = judgeVector(definition, outcome, result.cspLogEntries, result.sinkHits);
      if (!verdict.ok) fail(`${definition.vector}: ${verdict.verdict}`);
      return {
        vector: definition.vector,
        key: definition.key,
        sinkPath: definition.sinkPath,
        status: outcome?.status ?? 'missing',
        detail: outcome?.detail ?? '',
        verdict: verdict.verdict,
        ok: verdict.ok,
        reachedListener: false
      };
    });

    // 5. Ground truth.
    if (result.sinkHits.length) {
      fail(`the listener on port ${sinkPort} received ${result.sinkHits.length} request(s) from the page`);
    }
    for (const row of result.vectorTable) {
      row.reachedListener = result.sinkHits.some(hit => hit.url.split('?')[0] === row.sinkPath);
    }
  } catch (error) {
    if (error.message !== 'chrome-unavailable') fail(`run failed: ${error.message}`);
  } finally {
    chrome.kill('SIGKILL');
    controlServer.close();
    sink.close();
  }

  result.passed = failures.length === 0;
  result.failures = failures;

  console.log(`\n=== ${label} ===`);
  console.log(`URL: ${targetUrl}`);
  console.log(`listener: 127.0.0.1:${sinkPort}`);
  if (sabotage) console.log(`sabotage: ${sabotage} (a sabotaged run must fail)`);
  console.log(`app ready: ${result.appReady} (waited for ${result.readySelector})`);
  console.log(`child document: ${result.childDocument ?? 'unknown'}`);
  console.log('\ndocument response headers:');
  for (const [name, value] of Object.entries(result.documentHeaders)) console.log(`  ${name}: ${value}`);
  if (!Object.keys(result.documentHeaders).length) console.log('  (none)');
  if (result.control?.skipped) {
    console.log('\npositive control: SKIPPED');
  } else if (result.control) {
    console.log(`\npositive control (page allowed to reach the listener): expected ${result.control.expected.join(', ')}, received ${result.control.received.length ? result.control.received.join(', ') : 'nothing'}`);
  }
  const counts = Object.values(result.outcomes).reduce((accumulator, outcome) => {
    accumulator[outcome.status] = (accumulator[outcome.status] ?? 0) + 1;
    return accumulator;
  }, {});
  console.log(`\nvector outcomes: ${Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(', ') || 'none'}`);
  console.log('connect + worker vectors run in a srcdoc child (no page guard); markup vectors in the page');
  console.log('vector                         status      verdict');
  for (const row of result.vectorTable) {
    console.log(`  ${row.vector.padEnd(28)} ${row.status.padEnd(11)} ${row.ok ? 'blocked' : 'FAIL'} - ${row.verdict.slice(0, 90)}`);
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
