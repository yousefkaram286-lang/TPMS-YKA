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

/** A secret key must never reach the browser: refuse it instead of using it. */
function isSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload?.role === 'service_role';
    } catch {
      return false;
    }
  }
  return false;
}

function isPublishableKey(key: string): boolean {
  if (key.startsWith('sb_publishable_')) return true;
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload?.role === 'anon';
    } catch {
      return false;
    }
  }
  return false;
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
  if (key === PLACEHOLDER_KEY) {
    return unusable('the Supabase publishable key is still the REDACTED_SUPABASE_KEY placeholder, which is not a key');
  }
  if (isSecretKey(key)) {
    throw new SupabaseConfigurationError('the configured Supabase key is a secret or service-role key: a secret key must never be shipped to the browser');
  }
  if (!isPublishableKey(key)) {
    return unusable('the configured Supabase key is not a publishable key (expected a value starting with sb_publishable_)');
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
