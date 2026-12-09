import { guardedWorkerSource } from './network-guard';
import generatedPolicy from './csp-policy.generated.json';
import { parsePolicy, policyProblems } from './csp-validation';

/**
 * Proves the security boundary is a real response header, and that no transport
 * leaves the page while it is in force.
 *
 * The verdict does not depend on timing or on browser events: every transport is
 * fired at a listener that runs in the Karma Node process (see karma.safe.conf.cjs)
 * and records what actually arrives. The spec then asks that listener what it
 * received through a same-origin endpoint. A blocked request that produces no
 * securitypolicyviolation event is still blocked; a request that got out is
 * recorded even if the page reports nothing.
 *
 * The policy is parsed by the shared parser in csp-validation.ts, the same one
 * the isolated boot check uses. A local parser here would be a second
 * implementation that could quietly disagree, and the previous one overwrote a
 * repeated directive with whichever came last.
 */
const SINK_RESET = '/__egress-sink/reset';
const SINK_HITS = '/__egress-sink/hits';
interface GeneratedPolicy { karma: { policy: string; directives: Record<string, string[]> } }

/**
 * The canonical Karma policy, generated from security/csp-policy.cjs. The spec
 * keeps no directive table of its own: it compares what the server sent with
 * what the single source of truth says, so the two cannot drift.
 */
const CANONICAL_KARMA: Record<string, string[]> =
  (generatedPolicy as unknown as GeneratedPolicy).karma.directives;

interface SinkState { hits: Array<{ method: string; url: string; body: string }>; operational: boolean; port: number }
interface ChildDocument { frame: HTMLIFrameElement; win: Window & typeof globalThis; doc: Document }

async function sinkRequest(path: string): Promise<SinkState> {
  const response = await fetch(path, { cache: 'no-store' });
  return response.json() as Promise<SinkState>;
}

/** A srcdoc child inherits this page's policy but gets its own window, so the page-level guard does not patch it. */
async function openChildDocument(): Promise<ChildDocument> {
  const frame = document.createElement('iframe');
  frame.setAttribute('srcdoc', '<!doctype html><html><body></body></html>');
  const loaded = new Promise<void>(resolve => { frame.onload = () => resolve(); });
  document.body.appendChild(frame);
  await loaded;
  const win = frame.contentWindow as (Window & typeof globalThis) | null;
  if (!win) throw new Error('child document is unavailable');
  for (let attempt = 0; attempt < 40 && (!win.document || win.document.readyState !== 'complete'); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return { frame, win, doc: win.document };
}

// This spec fires eleven transports at a real socket and waits for each one to
// settle, so the 5s default is too tight for the work it does: on a loaded
// machine it timed out with the verdict still unknown. The assertions are
// unchanged; only the time allowed to reach them is.
jasmine.DEFAULT_TIMEOUT_INTERVAL = 20000;

describe('CSP response-header boundary', () => {
  let policy = '';
  let directives: Record<string, string[]> = {};
  let duplicates: string[] = [];

  beforeAll(async () => {
    const response = await fetch(location.href, { method: 'HEAD', cache: 'no-store' });
    policy = (response.headers.get('content-security-policy') ?? '').toLowerCase();
    const parsed = parsePolicy(policy);
    directives = parsed.directives;
    duplicates = parsed.duplicates;
  });

  it('is served as an HTTP response header, not a meta tag', () => {
    expect(policy).not.toBe('');
    expect(document.querySelector('meta[http-equiv="Content-Security-Policy" i]')).toBeNull();
  });

  it('serves exactly the canonical policy from security/csp-policy.cjs', () => {
    expect(policy).not.toBe('');
    expect(directives).toEqual(CANONICAL_KARMA);
    expect(Object.values(directives).flat()).not.toContain('*');
  });

  it('serves every directive once, with no repeated directive to hide a weaker value', () => {
    expect(duplicates).withContext('a repeated directive is not merged silently: browsers keep one of the two')
      .toEqual([]);
    expect(policyProblems(policy, CANONICAL_KARMA)).withContext('the served policy must be at least as strict as the canonical one').toEqual([]);
  });

  it('rejects a policy that names connect-src twice instead of keeping one of the values', () => {
    const doubled = `${policy}; connect-src https://external.example`;
    const parsed = parsePolicy(doubled);
    expect(parsed.duplicates).withContext('the repeat must be recorded, not silently overwritten').toContain('connect-src');
    expect(parsed.directives['connect-src']).withContext('the parser keeps the first value and reports the repeat; it never picks silently').toEqual(directives['connect-src']);
    expect(policyProblems(doubled, CANONICAL_KARMA).join(' ')).toContain('connect-src appears more than once');
  });

  it('rejects a policy that drops a directive or widens one', () => {
    const weakened = policy.replace(/connect-src[^;]*/i, 'connect-src *');
    const problems = policyProblems(weakened, CANONICAL_KARMA).join(' ');
    expect(problems).toContain('connect-src allows *');
  });

  it('delivers no request to a listener on another port, for any transport', async () => {
    const state = await sinkRequest(SINK_RESET);
    expect(state.operational)
      .withContext('the egress listener must be able to record a request, otherwise an empty result proves nothing')
      .toBeTrue();
    const sink = `http://127.0.0.1:${state.port}`;

    const child = await openChildDocument();

    // A missing browser API would make the transport untested rather than
    // blocked, so it fails the spec instead of passing quietly.
    expect(typeof child.win.fetch).withContext('window.fetch must exist for the fetch transport to be tested').toBe('function');
    expect(typeof child.win.XMLHttpRequest).withContext('XMLHttpRequest must exist').toBe('function');
    expect(typeof child.win.WebSocket).withContext('WebSocket must exist').toBe('function');
    expect(typeof child.win.EventSource).withContext('EventSource must exist').toBe('function');
    expect(typeof child.win.Worker).withContext('Worker must exist').toBe('function');
    expect(typeof child.win.navigator.sendBeacon).withContext('navigator.sendBeacon must exist').toBe('function');

    // Reported evidence only: the browser events are logged, never asserted as a
    // verdict. A blocked request that produces no event is still blocked, and the
    // verdict below comes from the listener.
    const violations: string[] = [];
    const onViolation = (event: Event): void => { violations.push((event as SecurityPolicyViolationEvent).effectiveDirective); };
    document.addEventListener('securitypolicyviolation', onViolation);

    // Markup and navigation transports: the page guard never sees these.
    const image = new Image();
    image.src = `${sink}/img?secret=IMGSECRET`;
    document.body.appendChild(image);

    const script = document.createElement('script');
    script.src = `${sink}/js?secret=JSSECRET`;
    document.body.appendChild(script);

    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = `${sink}/css?secret=CSSSECRET`;
    document.body.appendChild(stylesheet);

    const frame = document.createElement('iframe');
    frame.name = 'egress-sink-frame';
    frame.src = `${sink}/frame?secret=FRAMESECRET`;
    document.body.appendChild(frame);

    const form = document.createElement('form');
    form.method = 'POST';
    form.action = `${sink}/form`;
    form.target = 'egress-sink-frame';
    const field = document.createElement('input');
    field.type = 'hidden';
    field.name = 'secret';
    field.value = 'FORMSECRET';
    form.appendChild(field);
    document.body.appendChild(form);
    form.submit();

    // Transports the page guard does patch, fired from a document it does not.
    // A synchronous throw is only acceptable when the browser logged the matching
    // violation; an unexpected exception is a broken probe, not a block.
    const attempts: Array<{ name: string; directive: string; start: () => void }> = [
      { name: 'fetch', directive: 'connect-src', start: () => { void child.win.fetch(`${sink}/fetch?secret=FETCHSECRET`, { mode: 'no-cors' }).catch(() => undefined); } },
      { name: 'xhr', directive: 'connect-src', start: () => { const xhr = new child.win.XMLHttpRequest(); xhr.open('GET', `${sink}/xhr?secret=XHRSECRET`); xhr.onerror = () => undefined; xhr.send(); } },
      { name: 'websocket', directive: 'connect-src', start: () => { const socket = new child.win.WebSocket(`ws://127.0.0.1:${state.port}/ws?secret=WSSECRET`); socket.onerror = () => undefined; } },
      { name: 'eventsource', directive: 'connect-src', start: () => { const source = new child.win.EventSource(`${sink}/sse?secret=SSESECRET`); source.onerror = () => source.close(); } },
      { name: 'beacon', directive: 'connect-src', start: () => { child.win.navigator.sendBeacon(`${sink}/beacon?secret=BEACONSECRET`, 'secret=BEACONSECRET'); } },
      {
        name: 'worker', directive: 'worker-src', start: () => {
          const source = `fetch('${sink}/worker?secret=WORKERSECRET').then(() => postMessage('sent'), () => postMessage('blocked'));`;
          const worker = new child.win.Worker(child.win.URL.createObjectURL(new child.win.Blob([source], { type: 'text/javascript' })));
          worker.onmessage = () => worker.terminate();
          worker.onerror = () => worker.terminate();
        }
      }
    ];
    const thrown: Array<{ name: string; directive: string; message: string }> = [];
    for (const attempt of attempts) {
      try { attempt.start(); } catch (error) { thrown.push({ name: attempt.name, directive: attempt.directive, message: (error as Error).message }); }
    }

    // Fixed settle window, not a race: blocked requests never arrive, and a
    // request that did get out arrives in milliseconds.
    await new Promise(resolve => setTimeout(resolve, 2000));

    document.removeEventListener('securitypolicyviolation', onViolation);
    console.info(`[csp] securitypolicyviolation directives observed: ${violations.length ? Array.from(new Set(violations)).join(', ') : 'none'}`);

    for (const error of thrown) {
      expect(violations)
        .withContext(`${error.name} threw "${error.message}", which is only a block when the browser logged a ${error.directive} violation`)
        .toContain(error.directive);
    }

    const after = await sinkRequest(SINK_HITS);
    const received = after.hits.map(hit => `${hit.method} ${hit.url}${hit.body ? ` body=${hit.body}` : ''}`);
    expect(received).withContext(`listener on port ${state.port} received requests`).toEqual([]);

    child.frame.remove();
    frame.remove();
    image.remove();
    script.remove();
    stylesheet.remove();
    form.remove();
  });

  it('still reports the guard as installed, as defence in depth only', () => {
    expect(window.__tpmsNetworkGuardInstalled).toBeTrue();
    expect(guardedWorkerSource).withContext('the guarded worker source exists but is not the boundary').toBeTruthy();
  });
});
