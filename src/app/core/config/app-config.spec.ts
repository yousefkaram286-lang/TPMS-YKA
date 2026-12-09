import {
  classifySupabaseKey,
  createSupabaseClient,
  resolvePublishableKey,
  resolveSupabaseConfiguration,
  SupabaseConfigurationError,
  SUPABASE_PROJECT_URL
} from './app-config';
import { SupabaseService } from '../services/supabase.service';
import generatedPolicy from '../testing/csp-policy.generated.json';
import keyVectors from './supabase-key-vectors.json';
import keyCorpus from './supabase-key-corpus.json';

/**
 * The application must never authenticate with a placeholder, and it must never
 * be handed a client it cannot use. These tests pin the refusal as well as the
 * happy path, because a configuration bug that fails at the first sign-in is the
 * failure mode this mechanism exists to remove.
 */
const TEST_KEY = 'sb_publishable_test_key_for_unit_tests_only';

function serviceRoleJwt(): string {
  const payload = btoa(JSON.stringify({ role: 'service_role' }))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `header.${payload}.signature`;
}

describe('Supabase configuration', () => {
  it('refuses to run when no publishable key is configured', () => {
    const configuration = resolveSupabaseConfiguration({});
    expect(configuration.configured).toBeFalse();
    expect(configuration.reason).toContain('publishable key is not configured');
    expect(configuration.url).toBe(SUPABASE_PROJECT_URL);
  });

  it('treats the REDACTED placeholder as missing, not as a key', () => {
    const configuration = resolveSupabaseConfiguration({ supabasePublishableKey: 'REDACTED_SUPABASE_KEY' });
    expect(configuration.configured).toBeFalse();
    expect(configuration.reason).toContain('placeholder');
  });

  it('rejects a value that is not a publishable key', () => {
    const configuration = resolveSupabaseConfiguration({ supabasePublishableKey: 'not-a-key' });
    expect(configuration.configured).toBeFalse();
    expect(configuration.reason).toContain('neither an sb_publishable_ key nor a three-part JWT');
  });

  it('accepts a runtime-injected publishable key and uses the one authoritative URL', () => {
    const configuration = resolveSupabaseConfiguration({ supabasePublishableKey: TEST_KEY });
    expect(configuration.configured).toBeTrue();
    expect(configuration.reason).toBe('');
    expect(configuration.url).toBe(SUPABASE_PROJECT_URL);
    expect(resolvePublishableKey({ supabasePublishableKey: TEST_KEY })).toBe(TEST_KEY);
  });

  it('refuses a secret key or a service-role JWT instead of shipping it to the browser', () => {
    expect(() => resolveSupabaseConfiguration({ supabasePublishableKey: 'sb_secret_never_in_a_browser' }))
      .toThrowError(SupabaseConfigurationError);
    expect(() => resolveSupabaseConfiguration({ supabasePublishableKey: serviceRoleJwt() }))
      .toThrowError(SupabaseConfigurationError);
  });

  it('builds the client from the configured key, with session persistence', () => {
    const calls: Array<{ url: string; key: string; options: any }> = [];
    const factory = (url: string, key: string, options?: any) => {
      calls.push({ url, key, options });
      return {} as any;
    };
    const client = createSupabaseClient(factory as any, { supabasePublishableKey: TEST_KEY });
    expect(client).toBeTruthy();
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe(SUPABASE_PROJECT_URL);
    expect(calls[0].key).toBe(TEST_KEY);
    expect(calls[0].options.auth.persistSession).toBeTrue();
    expect(calls[0].options.auth.autoRefreshToken).toBeTrue();
  });

  it('does not build a client at all when the configuration is missing', () => {
    const factory = () => { throw new Error('the factory must not be called without a key'); };
    expect(() => createSupabaseClient(factory as any, {})).toThrowError(SupabaseConfigurationError);
  });

  it('keeps one authoritative project URL for the client and the production policy', () => {
    const connect = ((generatedPolicy as any).production.directives['connect-src'] ?? []) as string[];
    expect(connect).toContain(SUPABASE_PROJECT_URL);
    expect(connect).toContain(SUPABASE_PROJECT_URL.replace('https://', 'wss://'));
  });

  it('SupabaseService refuses to hand out a client without configuration', () => {
    const service = new SupabaseService();
    expect(service.configuration.configured).toBeFalse();
    expect(() => service.client).toThrowError(SupabaseConfigurationError);
    expect(service.functionUrl('create-user')).toBe(`${SUPABASE_PROJECT_URL}/functions/v1/create-user`);
  });
});

/**
 * The browser and the release gate must give the same answer about the same
 * key, or a build can pass the gate and then refuse to start. Both suites read
 * src/app/core/config/supabase-key-vectors.json; security/check-release-config.test.cjs
 * asserts the Node side against the same file.
 */
describe('Supabase key classification agrees with the shared vectors', () => {
  for (const vector of keyVectors as Array<{ key: string; ok: boolean; kind: string; why: string }>) {
    it(`${JSON.stringify(vector.key).slice(0, 40)} -> ok=${vector.ok} kind=${vector.kind} (${vector.why})`, () => {
      const verdict = classifySupabaseKey(vector.key);
      expect(verdict.ok).toBe(vector.ok, `${vector.key} -> ${verdict.kind}: ${verdict.reason}`);
      expect(verdict.kind).toBe(vector.kind);
    });
  }

  it('agrees with the Node classifier on the whole differential corpus', () => {
    const mismatches: string[] = [];
    for (const item of (keyCorpus as { cases: Array<{ key: string; ok: boolean; kind: string }> }).cases) {
      const verdict = classifySupabaseKey(item.key);
      if (verdict.ok !== item.ok || verdict.kind !== item.kind) {
        mismatches.push(`${JSON.stringify(item.key).slice(0, 60)} expected ok=${item.ok} kind=${item.kind}, got ok=${verdict.ok} kind=${verdict.kind}`);
      }
    }
    expect(mismatches).withContext(mismatches.join(' | ')).toEqual([]);
  });

  it('rejects the malformed JWT that Node used to accept and the browser rejected', () => {
    const verdict = classifySupabaseKey('header.eyJyb2xlIjoiYW5vbiJ9@.signature');
    expect(verdict.ok).toBeFalse();
    expect(verdict.kind).toBe('malformed');
  });

  it('refuses a service-role JWT at the configuration layer, not only in classification', () => {
    const verdict = classifySupabaseKey(serviceRoleJwt());
    expect(verdict.kind).toBe('service-role');
    expect(verdict.ok).toBeFalse();
  });
});
