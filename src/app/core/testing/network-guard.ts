/**
 * Test-only transport guard.
 *
 * DEFENCE IN DEPTH, NOT THE SECURITY BOUNDARY. The boundary for the isolated
 * application is the Content-Security-Policy response header (see
 * security/csp-policy.cjs); a JavaScript patch cannot see image, script,
 * stylesheet, iframe or form transports, so it must never be described as a
 * network boundary. This module only raises the cost of an accidental outbound
 * call made through JavaScript from the page or from a worker, and it is never
 * imported by the production bootstrap.
 */
export function isSupabaseUrl(value: string): boolean {
  try {
    const host = new URL(value, window.location.href).hostname.toLowerCase();
    return /(^|\.)supabase\.(co|com|in|net)$/.test(host);
  } catch { return false; }
}

declare global {
  interface Window {
    __tpmsNetworkGuardInstalled?: boolean;
    __tpmsBlockedRequests?: string[];
  }
}

/**
 * Source of the guard installed inside a wrapped worker: same rules as the page
 * guard, then the original worker script is loaded. Kept as a standalone
 * function so it can be serialised into the worker source verbatim.
 */
function workerScopeGuard(scriptUrl: string): void {
  const scope = self as unknown as {
    location: Location;
    fetch: typeof fetch;
    XMLHttpRequest?: typeof XMLHttpRequest;
    WebSocket?: typeof WebSocket;
    EventSource?: typeof EventSource;
    importScripts?: (...urls: string[]) => void;
  };
  const isLocal = (value: string): boolean => {
    try {
      const target = new URL(value, scope.location.href);
      const own = new URL(scriptUrl, scope.location.href);
      return target.hostname === own.hostname && target.port === own.port
        && ['http:', 'https:', 'ws:', 'wss:'].includes(target.protocol);
    } catch { return false; }
  };
  const check = (value: string): void => {
    if (!isLocal(value)) throw new Error('Outbound Supabase requests are blocked in isolated tests (worker scope).');
  };
  const nativeFetch = scope.fetch.bind(scope);
  scope.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    try { check(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url); }
    catch (error) { return Promise.reject(error); }
    return nativeFetch(input, init);
  }) as typeof fetch;
  const proto = scope.XMLHttpRequest?.prototype;
  if (proto) {
    const nativeOpen = proto.open;
    proto.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: any[]): void {
      check(String(url));
      (nativeOpen as any).call(this, method, url, ...rest);
    } as typeof nativeOpen;
  }
  for (const key of ['WebSocket', 'EventSource'] as const) {
    const Native = scope[key];
    if (Native) {
      (scope as any)[key] = new Proxy(Native, {
        construct(target, args) {
          check(String(args[0]));
          return Reflect.construct(target, args);
        }
      });
    }
  }
  if (scope.importScripts) {
    const nativeImport = scope.importScripts.bind(scope);
    scope.importScripts = (...urls: string[]) => {
      urls.forEach(check);
      nativeImport(...urls);
    };
  }
  (scope as any).importScripts(scriptUrl);
}

/** Worker source that installs the in-worker guard before loading `scriptUrl`. */
export function guardedWorkerSource(scriptUrl: string): string {
  return `(${workerScopeGuard.toString()})(${JSON.stringify(scriptUrl)});`;
}

export function installSupabaseNetworkGuard(): void {
  if (window.__tpmsNetworkGuardInstalled) return;
  window.__tpmsNetworkGuardInstalled = true;
  window.__tpmsBlockedRequests = [];
  const check = (value: string): void => {
    const target = new URL(value, window.location.href);
    const local = target.hostname === location.hostname && target.port === location.port
      && ['http:', 'https:', 'ws:', 'wss:'].includes(target.protocol);
    // Block aliases/custom domains too: tests may contact only their own local server.
    if (isSupabaseUrl(value) || !local) {
      window.__tpmsBlockedRequests!.push(new URL(value, window.location.href).origin);
      throw new Error('Outbound Supabase requests are blocked in isolated tests.');
    }
  };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try { check(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url); }
    catch (error) { return Promise.reject(error); }
    return nativeFetch(input, init);
  };
  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: any[]): void {
    check(String(url));
    (nativeOpen as any).call(this, method, url, ...rest);
  } as typeof nativeOpen;
  for (const key of ['WebSocket', 'EventSource'] as const) {
    const Native = window[key];
    if (Native) {
      (window as any)[key] = new Proxy(Native, {
        construct(target, args) {
          check(String(args[0]));
          return Reflect.construct(target, args);
        }
      });
    }
  }
  if (navigator.sendBeacon) {
    const nativeBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      check(String(url));
      return nativeBeacon(url, data);
    };
  }
  // Worker and ServiceWorker scopes. The CSP already sets worker-src 'none' for
  // the isolated app, so these paths are closed at the boundary; this keeps the
  // guard from silently allowing a transport if that directive is ever relaxed.
  const NativeWorker = window.Worker;
  if (NativeWorker) {
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args) {
        const scriptUrl = String(args[0]);
        const workerScript = new URL(scriptUrl, location.href);
        if (workerScript.protocol !== 'http:' && workerScript.protocol !== 'https:') {
          // blob:/data: sources cannot be read synchronously, so no in-worker
          // guard can be installed in front of them.
          throw new Error('Workers whose source cannot be wrapped are blocked in isolated tests.');
        }
        check(scriptUrl);
        const guardedUrl = URL.createObjectURL(new Blob([guardedWorkerSource(scriptUrl)], { type: 'text/javascript' }));
        return Reflect.construct(target, [guardedUrl, ...args.slice(1)]);
      }
    });
  }
  const NativeSharedWorker = (window as any).SharedWorker;
  if (NativeSharedWorker) {
    (window as any).SharedWorker = new Proxy(NativeSharedWorker, {
      construct(_target, args) {
        check(String(args[0]));
        throw new Error('SharedWorker is not supported in isolated tests.');
      }
    });
  }
  if (navigator.serviceWorker?.register) {
    navigator.serviceWorker.register = (() => {
      throw new Error('Service workers are blocked in isolated tests.');
    }) as typeof navigator.serviceWorker.register;
  }
}
