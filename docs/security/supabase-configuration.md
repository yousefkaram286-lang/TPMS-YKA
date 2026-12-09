# Supabase configuration

The application needs two things to talk to Supabase: the project URL and a
publishable key. They are handled differently, on purpose.

## The project URL has one home

`security/app-config.cjs` holds the project reference, and everything else derives
from it:

- `security/csp-policy.cjs` builds the production `connect-src` from it, so the
  Content-Security-Policy and the client cannot point at different projects;
- `security/generate-app-config.cjs` writes it into
  `src/app/core/config/app-config.generated.ts`, the only copy the application
  reads.

`npm run verify:csp` fails when those three disagree, when the generated file is
stale, or when the URL appears anywhere else in `src/` or `security/`.

## The publishable key is injected, never committed

No key is in Git. The generated file is committed with an empty key, and the key
arrives one of two ways.

**Runtime injection** (preferred for a deployment that already has a host):

1. the host serves a file `runtime-config.js` next to `index.html`, containing
   `window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_...' };`
2. the host adds `<script src="runtime-config.js"></script>` to the served
   `index.html`, for example with nginx `sub_filter` on `</head>`.

An inline `<script>` cannot be used: `script-src 'self'` blocks it, and it should
not be loosened for this. An external same-origin file is allowed and keeps the
policy intact. `security/runtime-config.example.js` is a template with a fake key.

**Build-time injection**:

```bash
export TPMS_SUPABASE_PUBLISHABLE_KEY='sb_publishable_...'
npm run config:sync      # writes the key into app-config.generated.ts
npm run build -- --configuration production
```

A build-injected key makes `app-config.generated.ts` dirty in Git. Do not commit
it; `security/check-csp-consistency.cjs` treats a key in that file as drift when
the environment variable is not set.

## What happens when the key is missing

The application refuses to start and says why. `src/main.ts` checks the
configuration before bootstrap and paints a panel (`#tpms-config-failure`) naming
both injection routes. `SupabaseService.client` throws
`SupabaseConfigurationError` with the same reason rather than building a client
around a placeholder, so a build that cannot authenticate fails loudly at load
instead of at the first sign-in with an opaque error.

Three values are refused outright:

- `REDACTED_SUPABASE_KEY`, the placeholder the authentic snapshot carried: it is
  not a key, and continuing with it would mean silently broken authentication;
- `sb_secret_...` keys and JWTs whose role is `service_role`: a secret key must
  never be shipped to a browser, and the app throws rather than using one;
- anything that is not a publishable key (not `sb_publishable_...` and not an
  `anon` JWT).

## Release gate

```bash
npm run check:release-config -- --dist dist/tpms-web/browser
```

Exits non-zero when the URL is missing, when no publishable key is configured, when
the key is a placeholder or a secret, or when the built bundle does not contain the
URL and the configured key (which catches a build that dropped the injection). It
makes no network call: whether the key works against the live project is a
deployment question.

## The isolated test application

`src/main.testing.ts` does not read this configuration at all. It provides
`ReadOnlyFixtureClient` through `src/app/testing/app.testing.config.ts`, so
`npm run test:safe` and `npm run start:isolated` need no key and make no live
Supabase connection. The network guard and the CSP header keep that true.
