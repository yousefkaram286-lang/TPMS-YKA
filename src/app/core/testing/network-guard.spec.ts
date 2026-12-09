import { installSupabaseNetworkGuard, isSupabaseUrl } from './network-guard';

describe('isolated Supabase network boundary', () => {
  beforeAll(() => installSupabaseNetworkGuard());
  it('recognizes HTTP and realtime Supabase hosts, not local fixtures', () => {
    expect(isSupabaseUrl('https://synthetic.supabase.co/rest/v1/products')).toBeTrue();
    expect(isSupabaseUrl('wss://synthetic.supabase.co/realtime/v1')).toBeTrue();
    expect(isSupabaseUrl('http://localhost:4300/dashboard')).toBeFalse();
  });
  it('blocks fetch reads and writes before a request is sent', async () => {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      await expectAsync(fetch('https://synthetic.supabase.co/rest/v1/products', { method }))
        .toBeRejectedWithError(/blocked in isolated tests/);
    }
  });
  it('blocks custom live-service aliases as well as standard Supabase domains', async () => {
    await expectAsync(fetch('https://database.example.invalid/rest/v1/products'))
      .toBeRejectedWithError(/blocked in isolated tests/);
  });
  it('blocks XHR, realtime sockets, event streams and beacons', () => {
    expect(() => new XMLHttpRequest().open('GET', 'https://synthetic.supabase.co/rest/v1/products')).toThrowError(/blocked/);
    expect(() => new WebSocket('wss://synthetic.supabase.co/realtime/v1')).toThrowError(/blocked/);
    expect(() => new EventSource('https://synthetic.supabase.co/events')).toThrowError(/blocked/);
    expect(() => navigator.sendBeacon('https://synthetic.supabase.co/rest/v1/products')).toThrowError(/blocked/);
  });
});
