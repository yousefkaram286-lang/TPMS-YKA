/** Test-only transport guard. Never imported by the production bootstrap. */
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
}
