import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  PUBLISHABLE_KEY_ENV_VAR,
  RUNTIME_CONFIG_GLOBAL
} from './app-config.generated';

/**
 * How the application learns where Supabase is and which publishable key to use.
 *
 * The URL comes from security/app-config.cjs through the generated file, which is
 * the only copy of it the application reads; security/csp-policy.cjs builds the
 * connect-src from the same file, so the policy and the client cannot point at
 * different projects.
 *
 * The key never sits in Git. Two injection routes are supported:
 *   runtime  window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_...' }
 *            set by a runtime-config.js the host serves next to index.html
 *   build    TPMS_SUPABASE_PUBLISHABLE_KEY in the environment when
 *            `npm run config:sync` runs before the build
 *
 * With neither, the application refuses to start rather than running with a
 * placeholder key: a build that cannot authenticate is a broken release, and it
 * must say so instead of failing later with an opaque error.
 */

export interface RuntimeConfig {
  supabasePublishableKey?: string;
}

declare global {
  interface Window {
    __TPMS_CONFIG__?: RuntimeConfig;
  }
}

export class SupabaseConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SupabaseConfigurationError';
  }
}

export interface SupabaseConfiguration {
  url: string;
  key: string;
  configured: boolean;
  /** Why the configuration is unusable, empty when it is usable. */
  reason: string;
}

/** The key the authentic snapshot carried. It is never a usable configuration. */
const PLACEHOLDER_KEY = 'REDACTED_SUPABASE_KEY';

export const SUPABASE_PROJECT_URL = SUPABASE_URL;
export const PUBLISHABLE_KEY_ENV = PUBLISHABLE_KEY_ENV_VAR;
export const RUNTIME_CONFIG_NAME = RUNTIME_CONFIG_GLOBAL;

function runtimeConfig(): RuntimeConfig | undefined {
  return typeof window === 'undefined' ? undefined : window.__TPMS_CONFIG__;
}

export type KeyKind =
  | 'missing'
  | 'placeholder'
  | 'secret'
  | 'service-role'
  | 'unknown-role'
  | 'malformed'
  | 'publishable'
  | 'legacy-anon';

export interface KeyVerdict {
  ok: boolean;
  kind: KeyKind;
  reason: string;
}

const PLACEHOLDERS = [
  'REDACTED_SUPABASE_KEY',
  'EXAMPLE_REPLACE_ME',
  'REPLACE_ME',
  'YOUR_KEY',
  'YOUR_PUBLISHABLE_KEY',
  'CHANGEME',
  'CHANGE_ME',
  'TODO'
];

function isPlaceholderKey(key: string): boolean {
  const upper = key.toUpperCase();
  if (PLACEHOLDERS.includes(upper)) return true;
  return /EXAMPLE|REPLACE_ME|PLACEHOLDER|YOUR[_-]?KEY/.test(upper);
}

/**
 * The one decision about a key value, in the browser.
 *
 * security/supabase-key.cjs makes the same decision before a release is
 * approved, and both are pinned to src/app/core/config/supabase-key-vectors.json
 * by their test suites, so a rule added to one side cannot be missed on the
 * other without a test going red.
 *
 * Only a real publishable key passes: an sb_publishable_ value that is not a
 * documented placeholder, or a legacy JWT whose payload role is exactly anon.
 */
export function classifySupabaseKey(rawKey: string): KeyVerdict {
  const key = String(rawKey == null ? '' : rawKey).trim();
  if (!key) return { ok: false, kind: 'missing', reason: 'no publishable key is configured' };
  if (isPlaceholderKey(key)) {
    return { ok: false, kind: 'placeholder', reason: 'the configured key is a documented placeholder or example, not a key' };
  }
  if (key.startsWith('sb_secret_')) {
    return { ok: false, kind: 'secret', reason: 'the configured key is a Supabase secret key: a secret key must never be shipped to the browser' };
  }
  if (key.startsWith('sb_publishable_')) {
    if (key.slice('sb_publishable_'.length).length < 12) {
      return { ok: false, kind: 'malformed', reason: 'the sb_publishable_ key is too short to be a real key' };
    }
    return { ok: true, kind: 'publishable', reason: '' };
  }
  const parts = key.split('.');
  if (parts.length === 3) {
    let payload: any;
    try {
      // Same rule as security/supabase-key.cjs: the segment is checked before it
      // is decoded, so a character Node's decoder would silently drop and atob
      // would reject is rejected on both sides.
      if (!parts[0]) throw new Error('the header segment is empty');
      if (!parts[2]) throw new Error('the signature segment is empty');
      // Exactly the segments security/supabase-key.cjs inspects: header and
      // payload. The signature segment is required to be present but is not
      // decoded, so both sides accept and reject the same keys.
      for (const [segment, what] of [[parts[0], 'header'], [parts[1], 'payload']] as Array<[string, string]>) {
        if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error(`the ${what} segment contains characters that are not base64url`);
        if (segment.length % 4 === 1) throw new Error(`the ${what} segment has a base64url length that cannot decode`);
      }
      const body = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = body + '='.repeat((4 - (body.length % 4)) % 4);
      payload = JSON.parse(atob(padded));
    } catch (error) {
      return { ok: false, kind: 'malformed', reason: `the JWT payload cannot be decoded: ${String(error)}` };
    }
    if (!payload || typeof payload !== 'object') {
      return { ok: false, kind: 'malformed', reason: 'the JWT payload is not an object' };
    }
    if (payload.role === 'service_role') {
      return { ok: false, kind: 'service-role', reason: 'the JWT role is service_role: a service-role key bypasses row-level security and must never reach the browser' };
    }
    if (payload.role === 'anon') return { ok: true, kind: 'legacy-anon', reason: '' };
    if (payload.role === undefined) {
      return { ok: false, kind: 'unknown-role', reason: 'the JWT has no role claim, so it is not a publishable key' };
    }
    return { ok: false, kind: 'unknown-role', reason: `the JWT role is ${JSON.stringify(payload.role)}, which is not anon` };
  }
  return { ok: false, kind: 'malformed', reason: 'the value is neither an sb_publishable_ key nor a three-part JWT' };
}

/** The key to use, runtime injection first, build-time injection second. */
export function resolvePublishableKey(runtime: RuntimeConfig | undefined = runtimeConfig()): string {
  const injected = typeof runtime?.supabasePublishableKey === 'string' ? runtime.supabasePublishableKey.trim() : '';
  if (injected) return injected;
  return String(SUPABASE_PUBLISHABLE_KEY || '').trim();
}

export function resolveSupabaseConfiguration(runtime: RuntimeConfig | undefined = runtimeConfig()): SupabaseConfiguration {
  const url = String(SUPABASE_URL || '').trim();
  const key = resolvePublishableKey(runtime);
  const unusable = (reason: string): SupabaseConfiguration => ({ url, key, configured: false, reason });

  if (!url) {
    return unusable('the Supabase project URL is missing from security/app-config.cjs');
  }
  if (!key) {
    return unusable(`the Supabase publishable key is not configured: set window.${RUNTIME_CONFIG_GLOBAL}.supabasePublishableKey at runtime, or ${PUBLISHABLE_KEY_ENV_VAR} before "npm run config:sync" at build time`);
  }
  const verdict = classifySupabaseKey(key);
  if (verdict.kind === 'secret' || verdict.kind === 'service-role') {
    throw new SupabaseConfigurationError(verdict.reason);
  }
  if (!verdict.ok) {
    if (verdict.kind === 'placeholder' && key === PLACEHOLDER_KEY) {
      return unusable('the Supabase publishable key is still the REDACTED_SUPABASE_KEY placeholder, which is not a key');
    }
    return unusable(verdict.reason);
  }
  return { url, key, configured: true, reason: '' };
}

/** A configured client, or a clear refusal. Never a client built from a placeholder. */
export function createSupabaseClient(
  factory: (url: string, key: string, options?: Record<string, unknown>) => SupabaseClient = createClient,
  runtime: RuntimeConfig | undefined = runtimeConfig()
): SupabaseClient {
  const configuration = resolveSupabaseConfiguration(runtime);
  if (!configuration.configured) {
    throw new SupabaseConfigurationError(configuration.reason);
  }
  // Single shared client. Auth persistence is handled by the Supabase SDK:
  // session stored in localStorage (shared across tabs of the same browser
  // profile), auto-refreshed, and picked up from the URL for OAuth flows.
  return factory(configuration.url, configuration.key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });
}
