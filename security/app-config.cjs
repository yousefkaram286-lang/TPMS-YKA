'use strict';
/**
 * Single source of truth for the Supabase project the application talks to.
 *
 * The project URL is public and belongs in the repository: the browser needs it,
 * and the Content-Security-Policy connect-src is built from it. Nothing else may
 * repeat it. security/csp-policy.cjs reads the URL from here, and
 * security/generate-app-config.cjs writes it into
 * src/app/core/config/app-config.generated.ts, which is the only copy the
 * application reads. security/check-csp-consistency.cjs fails when any of those
 * three disagree.
 *
 * The publishable key is NOT here. It is injected at runtime through
 * window.__TPMS_CONFIG__ (see docs/security/supabase-configuration.md) or at
 * build time through the environment variable named below, and the generated
 * file is committed with an empty key so no key ever sits in Git. A secret or
 * service-role key must never reach the browser: src/app/core/config/app-config.ts
 * refuses one.
 */
const SUPABASE_PROJECT_REF = 'ugcbygophwfhdhvcfmhi';
const SUPABASE_URL = `https://${SUPABASE_PROJECT_REF}.supabase.co`;
const SUPABASE_REALTIME_URL = `wss://${SUPABASE_PROJECT_REF}.supabase.co`;

/** Build-time injection variable for the publishable key. Never commit its value. */
const PUBLISHABLE_KEY_ENV = 'TPMS_SUPABASE_PUBLISHABLE_KEY';
/** Runtime injection global read before the app boots. */
const RUNTIME_GLOBAL = '__TPMS_CONFIG__';

/** The key the authentic snapshot carried, kept here only so it can be recognised and refused. */
const REDACTED_PLACEHOLDER = 'REDACTED_SUPABASE_KEY';

module.exports = {
  SUPABASE_PROJECT_REF,
  SUPABASE_URL,
  SUPABASE_REALTIME_URL,
  PUBLISHABLE_KEY_ENV,
  RUNTIME_GLOBAL,
  REDACTED_PLACEHOLDER
};
