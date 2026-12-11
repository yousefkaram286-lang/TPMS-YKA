/**
 * Single source of truth for the Content-Security-Policy response headers.
 *
 * The CSP response header is the security boundary for the isolated test
 * application. The JavaScript transport guard in
 * src/app/core/testing/network-guard.ts is defence in depth only: it cannot see
 * image, script, stylesheet, iframe or form transports.
 *
 * Every context the application runs in must serve the policy from this file:
 *   - `npm run start:isolated`  -> angular.json serve.isolated.headers (mirrored, checked by security/check-csp-consistency.cjs)
 *   - Karma (`npm run test:safe`) -> karma.safe.conf.cjs customHeaders
 *   - static production build   -> security/serve-dist.cjs, or the host config in docs/security/network-isolation.md
 *
 * CommonJS so a Karma config, a plain Node server and Node verification
 * scripts can all read the same strings.
 */
'use strict';

// The project URL has one home: security/app-config.cjs. The policy and the
// application both derive it from there, so they cannot point at different
// projects. security/check-csp-consistency.cjs fails when they drift.
const appConfig = require('./app-config.cjs');
const SUPABASE_URL = appConfig.SUPABASE_URL;
const SUPABASE_REALTIME_URL = appConfig.SUPABASE_REALTIME_URL;

/** Directives that close every browser transport that does not need to exist in an isolated test run. */
const ISOLATED_DIRECTIVES = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'"],
  'media-src': ["'self'"],
  'worker-src': ["'none'"],
  'child-src': ["'none'"],
  'frame-src': ["'none'"],
  'frame-ancestors': ["'none'"],
  'form-action': ["'none'"],
  // 'self', not 'none': src/index.html ships <base href="/"> and 'none' blocks the
  // app's own base tag. 'self' still prevents a base hijack to another origin.
  'base-uri': ["'self'"],
  'object-src': ["'none'"],
  'manifest-src': ["'self'"]
};

/**
 * Production keeps the two origins the shipped app genuinely needs: the
 * Supabase project (REST + realtime) and the Google Fonts stylesheets that
 * src/index.html still references (finding F2, not part of this change).
 * Everything else - frames, workers, plugins, form actions, object/base - is
 * closed exactly as in the isolated policy.
 */
const PRODUCTION_DIRECTIVES = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  // No script-src-attr at all: the shipped document has no inline event handler.
  // The policy used to carry 'unsafe-hashes' plus a hash for Angular's deferred
  // stylesheet handler (onload="this.media='all'"); the current production build
  // ships that stylesheet as <link rel="stylesheet" href="styles-*.css"
  // media="print" data-beasties-media="all"> with NO handler, and a second
  // unconditional stylesheet link, so the handler hash was a stale permission.
  // npm run csp:hash and npm run smoke:csp both check this against the actual
  // build and fail if a handler appears again, so the directive is only added
  // back when an artifact needs it (IV-09).
  // No web fonts: the application ships system font stacks, so nothing outside
  // this origin needs to be allowed for styles or fonts.
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'", SUPABASE_URL, SUPABASE_REALTIME_URL],
  'media-src': ["'self'"],
  'worker-src': ["'none'"],
  'child-src': ["'none'"],
  'frame-src': ["'none'"],
  'frame-ancestors': ["'none'"],
  'form-action': ["'self'"],
  'base-uri': ["'self'"],
  'object-src': ["'none'"],
  'manifest-src': ["'self'"]
};

/**
 * Karma serves its own runner page and the Angular test bundle from one origin.
 * The Angular test harness compiles templates at runtime, which needs
 * 'unsafe-eval' and inline bootstrap script, so script-src is weaker here than
 * in the isolated app. Every transport that matters for egress - connect-src,
 * img-src, frame-src, form-action, worker-src, font-src - stays closed, and the
 * suite asserts each one is enforced.
 */
const KARMA_DIRECTIVES = {
  ...ISOLATED_DIRECTIVES,
  'script-src': ["'self'", "'unsafe-inline'", "'unsafe-eval'"]
};

const COMMON_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY'
};

const POLICIES = {
  isolated: ISOLATED_DIRECTIVES,
  production: PRODUCTION_DIRECTIVES,
  karma: KARMA_DIRECTIVES
};

function serialize(directives) {
  return Object.entries(directives)
    .map(([name, values]) => (values.length ? `${name} ${values.join(' ')}` : name))
    .join('; ');
}

/** The `Content-Security-Policy` header value for a mode: isolated | production | karma. */
function contentSecurityPolicy(mode) {
  const directives = POLICIES[mode];
  if (!directives) throw new Error(`Unknown CSP mode: ${mode}`);
  return serialize(directives);
}

/** Full header map to send on every response for a mode. */
function headers(mode) {
  return { 'Content-Security-Policy': contentSecurityPolicy(mode), ...COMMON_HEADERS };
}

/** Parse a policy string back into a directive -> sources map, for verification. */
function parse(policy) {
  const result = {};
  for (const part of String(policy).split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    result[tokens[0].toLowerCase()] = tokens.slice(1);
  }
  return result;
}

module.exports = {
  SUPABASE_URL,
  SUPABASE_REALTIME_URL,
  POLICIES,
  COMMON_HEADERS,
  contentSecurityPolicy,
  headers,
  parse,
  modes: Object.keys(POLICIES)
};
