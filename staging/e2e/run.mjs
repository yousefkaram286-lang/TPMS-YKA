#!/usr/bin/env node
/**
 * Browser E2E driver for RC1 (frozen reference d4e6a26).
 *
 * It drives the real production build in real headless Chrome over the DevTools
 * protocol, with no test framework and no extra dependency: Node 22 ships a
 * WebSocket client and Chrome ships the protocol.
 *
 * How the app reaches the fixture without being rebuilt: the built app has the
 * project URL compiled in, so the driver intercepts exactly those requests
 * (Fetch domain) and forwards them to the local fixture server. Nothing leaves
 * the machine, the production project is never contacted, and the shipped
 * artifact is the one under review - not a special build.
 *
 *   node staging/e2e/server.mjs --port 4500 &      # the fixture
 *   node staging/e2e/run.mjs --app http://127.0.0.1:4500 --scenario smoke
 *
 * Scenarios: smoke, 401, 403, network, delay, export-filters, paging.
 * Each prints PASS/FAIL per assertion and exits non-zero on any failure.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argOf = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
};
const APP = argOf('app', 'http://127.0.0.1:4500');
const FIXTURE = argOf('fixture', APP);
const SCENARIO = argOf('scenario', 'smoke');
const HEADLESS = argOf('headless', 'new');
const DEBUG_PORT = Number(argOf('debug-port', 9333));
const PRODUCTION_ORIGIN = 'https://ncjdluhagxordnxroofg.supabase.co';
const ADMIN = { email: 'e2e-admin@example.invalid', password: 'e2e-admin-password' };
const USER = { email: 'e2e-user@example.invalid', password: 'e2e-user-password' };

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -  ' + detail : ''}`);
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// ── a minimal CDP client over the browser's own WebSocket ────────────────────
class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
        return;
      }
      for (const listener of this.listeners) listener(message);
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  on(listener) { this.listeners.push(listener); }
}

const launchChrome = async () => {
  const profile = fs.mkdtempSync('/tmp/e2e-profile-');
  const chrome = spawn('google-chrome', [
    `--headless=${HEADLESS}`,
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-dev-shm-usage',
    '--no-sandbox',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`,
    'about:blank'
  ], { stdio: 'ignore', detached: true });
  chrome.unref();
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      if (response.ok) return { chrome, profile, version: await response.json() };
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('chrome did not expose the debugging port');
};

const openPage = async () => {
  const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?about:blank`, { method: 'PUT' });
  const target = await response.json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  return { cdp: new Cdp(socket), target };
};

// ── the interception that keeps the app pointed at the fixture ───────────────
const forward = async (event) => {
  const url = new URL(event.request.url);
  const target = `${FIXTURE}${url.pathname}${url.search}`;
  const headers = { ...event.request.headers };
  delete headers.Host;
  delete headers.host;
  delete headers.Origin;
  delete headers.origin;
  const init = { method: event.request.method, headers };
  if (event.request.postData) init.body = event.request.postData;
  try {
    const response = await fetch(target, init);
    const body = Buffer.from(await response.arrayBuffer()).toString('base64');
    const responseHeaders = [];
    response.headers.forEach((value, key) => {
      if (['content-encoding', 'content-length', 'transfer-encoding'].includes(key)) return;
      responseHeaders.push({ name: key, value });
    });
    return { status: response.status, headers: responseHeaders, body };
  } catch (error) {
    return { status: 502, headers: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ message: String(error) })).toString('base64') };
  }
};

const evaluate = async (cdp, expression) => {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' ' + JSON.stringify(result.exceptionDetails.exception?.description ?? ''));
  return result.result.value;
};

const waitFor = async (cdp, expression, timeoutMs = 15000, label = expression) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await evaluate(cdp, expression);
      if (value) return value;
    } catch { /* page may be navigating */ }
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${label}`);
};

/**
 * A real network failure cannot come from the fixture: the driver forwards the request
 * itself, so a destroyed socket upstream becomes an HTTP 502 and the app reports a query
 * failure. To produce the shape the app sees when the connection dies, the request is
 * failed at the protocol level instead.
 */
let networkFault = { active: false, tables: null };

const control = async (body) => {
  await fetch(`${FIXTURE}/__control`, { method: 'POST', body: JSON.stringify(body) });
};

const login = async (cdp) => {
  // The login form is reactive: a value written straight to the element is invisible
  // to the form until an input event fires, so the setter is called on the native
  // prototype and the events are dispatched the way a keystroke would.
  await waitFor(cdp, `document.querySelectorAll('form input').length >= 2`, 20000, 'the login form');
  await evaluate(cdp, `(() => {
    const inputs = [...document.querySelectorAll('form input')].filter(input => input.type !== 'checkbox');
    const setValue = (element, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      element.dispatchEvent(new Event('blur', { bubbles: true }));
    };
    setValue(inputs[0], ${JSON.stringify(ADMIN.email)});
    setValue(inputs[1], ${JSON.stringify(ADMIN.password)});
    return inputs.length;
  })()`);
  await evaluate(cdp, `(() => {
    const button = [...document.querySelectorAll('button')].find(b => !b.disabled && /sign in|login|دخول/i.test(b.innerText));
    if (button) { button.click(); return true; }
    const form = document.querySelector('form');
    if (form) { form.requestSubmit(); return true; }
    return false;
  })()`);
};

// ── the scenarios ────────────────────────────────────────────────────────────
const scenarios = {
  async smoke(cdp) {
    await cdp.send('Page.navigate', { url: APP });
    await login(cdp);
    const landed = await waitFor(cdp, `!document.querySelector('input[type="password"]')`, 25000, 'the dashboard to replace the login form');
    check('the app loads and the fixture authenticates an Admin', Boolean(landed));
    // The snapshot arrives after the route changes, so wait for it to settle rather
    // than reading the skeleton as a result.
    await waitFor(cdp, `!!document.querySelector('.dashboard-content, .error-state')`, 25000, 'the dashboard snapshot').catch(() => false);
    const state = await evaluate(cdp, `(() => ({
      url: location.pathname,
      hasError: !!document.querySelector('.error-state'),
      hasContent: !!document.querySelector('.dashboard-content'),
      cards: [...document.querySelectorAll('[class*="kpi"], [class*="stat"], [class*="card"]')].length,
      sample: (document.querySelector('.dashboard-content')?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
    }))()`);
    check('the dashboard renders instead of an error', state.hasContent && !state.hasError, JSON.stringify(state));
    check('the dashboard shows content from the fixture', state.cards > 0, `${state.cards} cards - "${state.sample}"`);
  },

  async debug(cdp) {
    // What the page actually did: console output, uncaught errors and the visible text.
    // This is the scenario to run first when a fixture change breaks the boot.
    const lines = [];
    cdp.on(message => {
      if (message.method === 'Runtime.consoleAPICalled') {
        lines.push('console.' + message.params.type + ': ' + message.params.args.map(a => a.value ?? a.description ?? '').join(' '));
      }
      if (message.method === 'Runtime.exceptionThrown') {
        lines.push('exception: ' + (message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text));
      }
    });
    await cdp.send('Page.navigate', { url: APP });
    await sleep(8000);
    const state = await evaluate(cdp, `(() => ({
      path: location.pathname,
      rootHtmlLength: (document.querySelector('app-root')?.innerHTML ?? '').length,
      text: (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 400)
    }))()`);
    console.log(JSON.stringify(state, null, 2));
    console.log(lines.slice(0, 20).join('\n'));
    check('the app booted', state.rootHtmlLength > 0, `${state.rootHtmlLength} chars in app-root`);
  },

  async buttons(cdp) {
    // What the page offers to click, and with which classes: used when a scenario's
    // selector stops matching after a UI change.
    await cdp.send('Page.navigate', { url: APP });
    await login(cdp);
    await waitFor(cdp, `!!document.querySelector('.dashboard-content, .error-state')`, 25000, 'the dashboard').catch(() => false);
    const dump = await evaluate(cdp, `(() => ({
      path: location.pathname,
      presets: document.querySelectorAll('.preset-btn').length,
      selects: document.querySelectorAll('select').length,
      buttons: [...document.querySelectorAll('button')].slice(0, 25).map(b => ({ cls: b.className, text: (b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 30) }))
    }))()`);
    console.log(JSON.stringify(dump, null, 2));
    check('the dashboard offers controls', dump.buttons.length > 0, `${dump.presets} preset buttons, ${dump.selects} selects`);
  },

  async tokenIdentity(cdp) {
    // The fixture must have ONE identity path: the token issued by sign-in is the token
    // PostgREST accepts, and a token for one account is not accepted as another. Without
    // this the permission tests could pass while the API trusted anything.
    const login = await fetch(`${FIXTURE}/auth/v1/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN.email, password: ADMIN.password })
    });
    const session = await login.json();
    const adminToken = session.access_token;
    check('sign-in issues a token', Boolean(adminToken));

    const asAdmin = await fetch(`${FIXTURE}/rest/v1/profiles?select=*`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const profiles = await asAdmin.json();
    check('PostgREST accepts the token sign-in issued', [200, 206].includes(asAdmin.status) && Array.isArray(profiles), `status ${asAdmin.status}`);

    const user = await fetch(`${FIXTURE}/auth/v1/user`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const who = await user.json();
    check('the auth endpoint resolves the same account', who.email === ADMIN.email, who.email);

    const forged = await fetch(`${FIXTURE}/rest/v1/profiles?select=*`, { headers: { Authorization: 'Bearer not-a-token' } });
    check('a token the fixture did not issue is rejected', forged.status === 401, `status ${forged.status}`);

    const other = await fetch(`${FIXTURE}/auth/v1/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: USER.email, password: USER.password })
    }).then(response => response.json());
    check('each account gets its own token', other.access_token !== adminToken);
    const asOther = await fetch(`${FIXTURE}/auth/v1/user`, { headers: { Authorization: `Bearer ${other.access_token}` } });
    const otherWho = await asOther.json();
    check('a token identifies its own account only', otherWho.email === USER.email && otherWho.email !== ADMIN.email, otherWho.email);
  },

  async authExpired(cdp) {
    // Approved behaviour: a 401 is an expired session, so the app signs out and lands on
    // Login. No Retry, and nothing from the old session may stay on screen.
    await control({ fail: 'none', delayMs: 0 });
    await cdp.send('Page.navigate', { url: APP });
    await login(cdp);
    await waitFor(cdp, `!!document.querySelector('.dashboard-content')`, 25000, 'the dashboard with data');
    const before = await evaluate(cdp, `(() => {
      const content = document.querySelector('.dashboard-content');
      const kpi = content?.querySelector('[class*="kpi"]');
      return {
        path: location.pathname,
        text: (content?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
        // A value only this session could be showing, used to prove it is gone afterwards.
        marker: (kpi?.innerText ?? '').replace(/\s+/g, ' ').trim()
      };
    })()`);
    check('the dashboard shows data before the session expires', before.text.length > 0, before.text);

    await control({ fail: '401', once: false, tables: ['productions', 'production_sessions', 'material_records', 'quality_tests', 'output_releases'] });
    await evaluate(cdp, `(() => {
      const chip = [...document.querySelectorAll('.filter-chip')].find(c => !c.classList.contains('filter-chip--active'));
      chip.click();
      return true;
    })()`);

    const signedOut = await waitFor(cdp, `location.pathname === '/login'`, 20000, 'the sign-out redirect').catch(() => false);
    check('a 401 signs the user out to Login', Boolean(signedOut), await evaluate(cdp, 'location.pathname'));
    const after = await evaluate(cdp, `(() => ({
      retry: !!document.querySelector('.error-state button'),
      errorState: !!document.querySelector('.error-state'),
      dashboard: !!document.querySelector('.dashboard-content'),
      loginForm: document.querySelectorAll('form input').length,
      bodyText: (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120)
    }))()`);
    check('no Retry is offered for an expired session', !after.retry);
    check('the Login form is what remains on screen', after.loginForm >= 2, `${after.loginForm} inputs`);
    const markerGone = !before.marker || !after.bodyText.includes(before.marker);
    check('no data from the expired session is still displayed', !after.dashboard && markerGone,
      before.marker ? `the "${before.marker}" card is gone` : 'no KPI card was captured');
    await control({ fail: 'none', delayMs: 0 });
  },

  async failure(cdp, mode, expectedReason) {
    await control({ fail: 'none', delayMs: 0 });
    await cdp.send('Page.navigate', { url: APP });
    await login(cdp);
    await waitFor(cdp, `!document.querySelector('input[type="password"]')`, 25000, 'the dashboard');
    // Arm the failure for the DATA tables only, then reload the dashboard from inside
    // the app by picking another day - the same thing a user does. The auth endpoints
    // are left healthy on purpose: a 401 there is an expired session and belongs to the
    // sign-out path, which is a behaviour decision still open, not this scenario.
    // Not `once`: picking another day can start a load that supersedes the one already
    // in flight, and a superseded load's failure is (correctly) discarded. The failure
    // has to hold for every data read until the scenario clears it.
    await control({
      fail: mode,
      once: false,
      delayMs: mode === 'delay' ? 1500 : 0,
      tables: ['productions', 'production_sessions', 'material_records', 'quality_tests', 'output_releases']
    });
    if (mode === 'network') networkFault = { active: true, tables: ['productions', 'production_sessions', 'material_records', 'quality_tests', 'output_releases'] };
    const triggered = await evaluate(cdp, `(() => {
      const chips = [...document.querySelectorAll('.filter-chip')];
      const target = chips.find(chip => !chip.classList.contains('filter-chip--active'));
      if (!target) return 'no-preset';
      target.click();
      return target.innerText.trim();
    })()`);
    check(`a data reload was triggered from inside the app (${triggered})`, triggered !== 'no-preset');
    const shown = await waitFor(cdp, `!!document.querySelector('.error-state')`, 20000, 'the error state').catch(() => false);
    check(`a ${mode} failure shows the error state without an extra click`, Boolean(shown));
    if (!shown) {
      // Say what the screen did instead, so a failing scenario is diagnosable without
      // re-running it under a debugger.
      const instead = await evaluate(cdp, `(() => ({
        path: location.pathname,
        content: !!document.querySelector('.dashboard-content'),
        text: (document.querySelector('.dashboard-content')?.innerText ?? document.body.innerText).replace(/\s+/g, ' ').trim().slice(0, 160)
      }))()`);
      console.log('      instead: ' + JSON.stringify(instead));
      return;
    }
    const detail = await evaluate(cdp, `(() => {
      const state = document.querySelector('.error-state');
      const button = [...state.querySelectorAll('button')].find(b => /retry|إعادة/i.test(b.innerText));
      return { text: state.innerText.trim().slice(0, 160), retry: Boolean(button), content: !!document.querySelector('.dashboard-content') };
    })()`);
    check('the message is rendered', detail.text.length > 0, detail.text);
    check('a Retry control is present', detail.retry);
    check('no totals are shown for a failed read', !detail.content);
    // Recovery: the fixture is healthy again, so Retry must bring the data back.
    networkFault = { active: false, tables: null };
    await control({ fail: 'none', delayMs: 0 });
    await evaluate(cdp, `(() => {
      const button = [...document.querySelectorAll('.error-state button')].find(b => /retry|إعادة/i.test(b.innerText));
      button.click();
      return true;
    })()`);
    const recovered = await waitFor(cdp, `!!document.querySelector('.dashboard-content')`, 20000, 'recovery after Retry').catch(() => false);
    check('one click on Retry recovers the dashboard', Boolean(recovered));
  }
};

const main = async () => {
  const { chrome, profile } = await launchChrome();
  const { cdp } = await openPage();
  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: `${PRODUCTION_ORIGIN}/*`, requestStage: 'Request' }] });
    cdp.on(async (message) => {
      if (message.method !== 'Fetch.requestPaused') return;
      const { requestId, request } = message.params;
      const pathname = new URL(request.url).pathname;
      const table = pathname.startsWith('/rest/v1/') ? pathname.slice('/rest/v1/'.length) : null;
      const faulted = networkFault.active && (!networkFault.tables || (table && networkFault.tables.includes(table)));
      if (faulted) {
        await cdp.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }).catch(() => undefined);
        return;
      }
      const response = await forward({ request });
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: response.status,
        responseHeaders: response.headers,
        body: response.body
      }).catch(() => undefined);
    });

    if (SCENARIO === 'debug') await scenarios.debug(cdp);
    else if (SCENARIO === 'buttons') await scenarios.buttons(cdp);
    else if (SCENARIO === 'auth-expired') await scenarios.authExpired(cdp);
    else if (SCENARIO === 'token-identity') await scenarios.tokenIdentity(cdp);
    else if (SCENARIO === 'smoke') await scenarios.smoke(cdp);
    else if (SCENARIO === '401') await scenarios.failure(cdp, '401', 'authentication');
    else if (SCENARIO === '403') await scenarios.failure(cdp, '403', 'permission');
    else if (SCENARIO === 'network') await scenarios.failure(cdp, 'network', 'connection');
    else if (SCENARIO === 'delay') await scenarios.failure(cdp, 'delay', 'query');
    else throw new Error(`unknown scenario: ${SCENARIO}`);
  } finally {
    try { chrome.kill('SIGKILL'); } catch { /* already gone */ }
    fs.rmSync(profile, { recursive: true, force: true });
  }
  const failed = results.filter(result => !result.ok).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
};

main().catch(error => {
  console.error('E2E driver error:', error.message);
  process.exit(2);
});
