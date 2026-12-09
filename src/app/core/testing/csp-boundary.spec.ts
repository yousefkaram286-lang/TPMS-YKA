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
 * Two controls keep that verdict honest:
 *   - a positive control sends one request from this page to the listener's
 *     same-origin control path and requires the listener to record it, so
 *     "the listener recorded nothing" cannot mean "the listener records nothing";
 *   - the run ends by polling the listener for a bounded window, so a request
 *     that leaves late is still caught instead of landing after a fixed sleep.
 *
 * Scope, stated plainly: this spec proves the browser can reach and be recorded
 * by the Karma listener, and that no transport reached the cross-port sink while
 * the served policy was in force. It does not by itself prove the cross-origin
 * sink is reachable from a browser. That positive control lives in
 * security/verify-egress.cjs, which loads a page whose policy explicitly allows
 * the sink and requires the listener to record both a request and its CSP
 * violation; security/verify-egress-selftest.cjs proves that verifier fails when
 * that control is broken.
 *
 * The policy is parsed by the shared parser in csp-validation.ts, the same one
 * the isolated boot check uses. A local parser here would be a second
 * implementation that could quietly disagree, and the previous one overwrote a
 * repeated directive with whichever came last.
 */
const SINK_RESET = '/__egress-sink/reset';
const SINK_HITS = '/__egress-sink/hits';
const SINK_CONTROL = '/__egress-sink/control';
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
interface Violation { effectiveDirective: string; violatedDirective: string; blockedURI: string }
type Settled = { kind: 'event' | 'timeout' | 'throw' | 'rejection'; detail: string };

async function sinkRequest(path: string): Promise<SinkState> {
  const response = await fetch(path, { cache: 'no-store' });
  return response.json() as Promise<SinkState>;
}

/**
 * Polls the listener until it records something or the window expires. The
 * window is a ceiling, not a sleep: a request that left the page is caught as
 * soon as it lands, and the poll keeps going for the whole window so a slow
 * request is not missed.
 */
async function pollHits(windowMs: number): Promise<SinkState> {
  const deadline = Date.now() + windowMs;
  let state = await sinkRequest(SINK_HITS);
  while (Date.now() < deadline && state.hits.length === 0) {
    await new Promise(resolve => setTimeout(resolve, 100));
    state = await sinkRequest(SINK_HITS);
  }
  return state;
}

/**
 * A srcdoc child inherits this page's policy but gets its own window, so the
 * page-level guard does not patch it. It is only usable once it has actually
 * loaded: readyState must be complete, body must exist, and a marker must
 * survive a round trip. Anything less fails here instead of producing six
 * untested transports.
 */
async function openChildDocument(): Promise<ChildDocument> {
  const frame = document.createElement('iframe');
  frame.setAttribute('srcdoc', '<!doctype html><html><body></body></html>');
  const loaded = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the srcdoc child document never fired load within 5000ms')), 5000);
    frame.onload = () => { clearTimeout(timer); resolve(); };
  });
  document.body.appendChild(frame);
  await loaded;

  const win = frame.contentWindow as (Window & typeof globalThis) | null;
  if (!win) throw new Error('child document is unavailable after load');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && (!win.document || win.document.readyState !== 'complete')) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  if (!win.document) throw new Error('child document has no document object after load');
  if (win.document.readyState !== 'complete') {
    throw new Error(`child document readyState is "${win.document.readyState}", not "complete"`);
  }
  if (!win.document.body) throw new Error('child document has no body element');

  const marker = win.document.createElement('div');
  marker.id = 'csp-child-marker';
  marker.textContent = 'marker';
  win.document.body.appendChild(marker);
  if (win.document.getElementById('csp-child-marker') !== marker) {
    throw new Error('the child document marker could not be read back, so the child cannot be used from this realm');
  }
  marker.remove();
  return { frame, win, doc: win.document };
}

/**
 * Runs one transport and resolves on its own terminal signal, or on the bounded
 * per-vector timeout. No fixed settle window decides the outcome.
 */
function settle(start: (finish: (kind: Settled['kind'], detail: string) => void) => void, timeoutMs = 4000): Promise<Settled> {
  return new Promise(resolve => {
    let done = false;
    const finish = (kind: Settled['kind'], detail: string): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ kind, detail });
    };
    const timer = setTimeout(() => finish('timeout', `no terminal signal within ${timeoutMs}ms`), timeoutMs);
    try {
      start(finish);
    } catch (error) {
      finish('throw', (error as Error).message);
    }
  });
}

// This spec fires eleven transports at a real socket and waits for each one to
// settle, so the 5s default is too tight for the work it does: on a loaded
// machine it timed out with the verdict still unknown. The assertions are
// unchanged; only the time allowed to reach them is.
jasmine.DEFAULT_TIMEOUT_INTERVAL = 30000;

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

    // Positive control, from this page to the listener. It goes over the same
    // origin the policy allows, so it does not weaken the policy under test; what
    // it proves is that a request leaving this browser is recorded by the
    // listener process rather than vanishing somewhere in between.
    await fetch(`${SINK_CONTROL}?secret=CONTROLSECRET`, { cache: 'no-store' }).catch(() => undefined);
    const control = await pollHits(4000);
    expect(control.hits.map(hit => hit.url.split('?')[0]))
      .withContext('positive control: the listener did not record the control request, so a zero-hit result would prove nothing')
      .toEqual([SINK_CONTROL]);

    await sinkRequest(SINK_RESET);

    const child = await openChildDocument();

    // A missing browser API would make the transport untested rather than
    // blocked, so it fails the spec instead of passing quietly.
    expect(typeof child.win.fetch).withContext('window.fetch must exist for the fetch transport to be tested').toBe('function');
    expect(typeof child.win.XMLHttpRequest).withContext('XMLHttpRequest must exist').toBe('function');
    expect(typeof child.win.WebSocket).withContext('WebSocket must exist').toBe('function');
    expect(typeof child.win.EventSource).withContext('EventSource must exist').toBe('function');
    expect(typeof child.win.Worker).withContext('Worker must exist').toBe('function');
    expect(typeof child.win.navigator.sendBeacon).withContext('navigator.sendBeacon must exist').toBe('function');

    // Violations are recorded with the fields needed to attribute one to a
    // specific vector: a generic connect-src entry may never validate a
    // different transport's failure.
    const violations: Violation[] = [];
    const onViolation = (event: Event): void => {
      const violation = event as SecurityPolicyViolationEvent;
      violations.push({
        effectiveDirective: violation.effectiveDirective,
        violatedDirective: violation.violatedDirective,
        blockedURI: violation.blockedURI
      });
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    child.doc.addEventListener('securitypolicyviolation', onViolation);
    const violationFor = (path: string, directive: string): Violation | undefined =>
      violations.find(entry => entry.blockedURI.includes(path) && (entry.effectiveDirective || entry.violatedDirective).includes(directive));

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
    // Each one resolves on its own terminal signal, and a failure is only read as
    // a CSP block when the browser logged the matching violation for that
    // vector's own URL.
    interface Vector { name: string; path: string; directive: string; start: (finish: (kind: Settled['kind'], detail: string) => void) => void }
    let beaconQueued: boolean | undefined;
    const vectors: Vector[] = [
      {
        name: 'fetch', path: '/fetch', directive: 'connect-src',
        start: finish => {
          child.win.fetch(`${sink}/fetch?secret=FETCHSECRET`, { mode: 'no-cors' })
            .then(() => finish('event', 'fetch resolved'), error => finish('rejection', String((error as Error).message)));
        }
      },
      {
        name: 'xhr', path: '/xhr', directive: 'connect-src',
        start: finish => {
          const xhr = new child.win.XMLHttpRequest();
          xhr.open('GET', `${sink}/xhr?secret=XHRSECRET`);
          xhr.onload = () => finish('event', 'loaded');
          xhr.onerror = () => finish('event', 'error');
          xhr.send();
        }
      },
      {
        name: 'websocket', path: '/ws', directive: 'connect-src',
        start: finish => {
          const socket = new child.win.WebSocket(`ws://127.0.0.1:${state.port}/ws?secret=WSSECRET`);
          socket.onopen = () => { finish('event', 'open'); socket.close(); };
          socket.onerror = () => finish('event', 'error');
        }
      },
      {
        name: 'eventsource', path: '/sse', directive: 'connect-src',
        start: finish => {
          const source = new child.win.EventSource(`${sink}/sse?secret=SSESECRET`);
          source.onopen = () => { finish('event', 'open'); source.close(); };
          source.onerror = () => { finish('event', 'error'); source.close(); };
        }
      },
      {
        name: 'beacon', path: '/beacon', directive: 'connect-src',
        start: finish => {
          beaconQueued = child.win.navigator.sendBeacon(`${sink}/beacon?secret=BEACONSECRET`, 'secret=BEACONSECRET');
          finish('event', `sendBeacon returned ${String(beaconQueued)}`);
        }
      },
      {
        name: 'worker', path: '/worker', directive: 'worker-src',
        start: finish => {
          const source = `fetch('${sink}/worker?secret=WORKERSECRET').then(() => postMessage('sent'), () => postMessage('blocked'));`;
          const worker = new child.win.Worker(child.win.URL.createObjectURL(new child.win.Blob([source], { type: 'text/javascript' })));
          worker.onmessage = event => {
            // The worker reports what happened to its own fetch: 'sent' means the
            // request left the worker, 'blocked: ...' means the worker's fetch was
            // refused. They are different claims and need different evidence.
            const data = String((event as MessageEvent).data);
            finish('event', data === 'sent' ? 'worker sent' : `worker blocked: ${data}`);
            worker.terminate();
          };
          worker.onerror = () => { finish('event', 'worker-error'); worker.terminate(); };
        }
      }
    ];

    const results = await Promise.all(vectors.map(async vector => ({ vector, settled: await settle(vector.start) })));

    // A failure is only a block with the browser's own violation for that exact
    // vector. The listener below remains the verdict; this is what stops a
    // browser-side failure from being read as proof the policy did its job.
    //
    // An error event is the same shape of claim: an XHR error, a WebSocket error,
    // an EventSource error, a worker that failed to start and a worker whose own
    // fetch was refused all look identical from the page. Each one needs the
    // violation that names its own target, and a worker's fetch refusal is a
    // connect-src decision about /worker, not a worker-src one.
    for (const { vector, settled } of results) {
      const workerFetchRefused = vector.name === 'worker' && settled.detail.startsWith('worker blocked');
      const errorEvent = settled.detail === 'error' && (vector.name === 'xhr' || vector.name === 'websocket' || vector.name === 'eventsource');
      const workerStartupFailed = settled.detail === 'worker-error';
      if (workerStartupFailed) {
        // Chrome reports a blocked worker against the worker's own blob URL
        // scheme, not against the path the worker would have fetched. The spec
        // creates exactly one worker, so a worker-src block on a blob is the
        // evidence for this instance; an unrelated worker-src entry would not be.
        const blobViolation = violations.find(entry =>
          (entry.effectiveDirective || entry.violatedDirective).includes('worker-src') && /^blob(:|$)/i.test(entry.blockedURI));
        expect(blobViolation)
          .withContext('worker.onerror fired and counts as a CSP block only with a worker-src violation for the worker\'s own blob URL')
          .toBeDefined();
        continue;
      }
      if (settled.kind !== 'throw' && settled.kind !== 'rejection' && !errorEvent && !workerFetchRefused) continue;
      const directive = workerFetchRefused ? 'connect-src' : vector.directive;
      expect(violationFor(vector.path, directive))
        .withContext(`${vector.name} reported "${settled.detail}" and counts as a CSP block only with a ${directive} violation naming ${vector.path}`)
        .toBeDefined();
    }

    // A worker that reports "sent" is a leak whatever the listener saw later.
    const workerResult = results.find(entry => entry.vector.name === 'worker');
    if (workerResult && workerResult.settled.detail === 'worker sent') {
      expect(workerResult.settled.detail).withContext('the worker reported that its fetch went out').toBe('worker blocked');
    }

    // sendBeacon's return value is checked, not assumed: false means the request
    // was never queued, and that is only a CSP block when the browser said so.
    if (beaconQueued === false) {
      expect(violationFor('/beacon', 'connect-src'))
        .withContext('sendBeacon returned false and no connect-src violation named /beacon, so this is not evidence of a CSP block')
        .toBeDefined();
    }

    document.removeEventListener('securitypolicyviolation', onViolation);
    child.doc.removeEventListener('securitypolicyviolation', onViolation);
    console.info(`[csp] violation evidence: ${violations.length ? violations.map(entry => `${entry.effectiveDirective || entry.violatedDirective} <- ${entry.blockedURI}`).join(' | ') : 'none'}`);

    // The verdict: poll the listener for a bounded window so a late request is
    // caught rather than landing after the spec has already looked.
    const after = await pollHits(2500);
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
