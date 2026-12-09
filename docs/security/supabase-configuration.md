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

## Revision 3: one key rule, checked in two places

### What counts as a key

`security/supabase-key.cjs` decides, and `classifySupabaseKey` in
`src/app/core/config/app-config.ts` makes the same decision in the browser. Both
test suites read `src/app/core/config/supabase-key-vectors.json`, so a rule added
on one side and missed on the other fails a test instead of shipping.

A value is accepted only when it is:

- an `sb_publishable_` key with at least 12 characters after the prefix, that is
  not a documented placeholder (`REDACTED_SUPABASE_KEY`,
  `sb_publishable_EXAMPLE_REPLACE_ME`, anything containing `EXAMPLE`,
  `REPLACE_ME`, `PLACEHOLDER` or `YOUR_KEY`); or
- a legacy three-part JWT whose payload decodes to a JSON object whose `role` is
  exactly `anon`.

Everything else is refused with a reason: no key, a placeholder, an
`sb_secret_` key, a JWT with `role: service_role`, a JWT with any other role, a
JWT with no `role` claim, a payload that does not decode, or a value in neither
form. Revision 2 accepted `sb_publishable_EXAMPLE_REPLACE_ME` and a JWT whose
payload said `{"role":"service_role"}`; both are now refused by the gate and by
the application.

The application refuses a secret or service-role key by throwing
`SupabaseConfigurationError`, and `src/main.ts` catches it and paints the
fail-closed panel. Before revision 3 that error escaped as an uncaught bootstrap
error and the page stayed blank.

### Which check validates which configuration

| check | validates |
| --- | --- |
| `npm run check:release-config` | build-time key from `TPMS_SUPABASE_PUBLISHABLE_KEY` or the generated file |
| `npm run check:release-config -- --runtime-config <file>` | the key inside the runtime config file the host will serve |
| `npm run check:release-config -- --dist <dir> --runtime-config <file>` | that the served `index.html` loads the runtime config script, that it loads it **before** the Angular bundle, that a build-time key was really compiled into the bundle, and that the build-time and runtime keys agree |
| `npm run verify:runtime-config -- --dist <dir>` | a real browser: no runtime config paints the fail-closed panel, a valid runtime key boots the same bundle, a service-role JWT or example key paints the panel |
| `npm run test:release-gate` | every rule above, run against the real gate entry point |
| `npm run test:safe` | the browser-side classification, from the same vector file |

`verify:runtime-config` is the runtime-injection test: case 1 and case 2 use the
same built bundle and differ only by the runtime file, so a pass proves the
injection was read rather than assumed.

### What these checks cannot prove

The gate validates the runtime file's content and the load order inside the
served `index.html`. It cannot prove that a particular host actually serves that
file, because the host's static-file configuration lives outside this repository.
`verify:runtime-config` proves the bundle honours the injection when the file is
served; it does not prove any specific deployment will serve it. Treat the host
configuration as a deployment review item, not as something this bundle
release-gates. Nothing here requires the publishable key to be committed: the
committed generated file carries an empty string, and both injection routes are
validated without it.

## Revision 4: the gate is bound to the artifact that is served

The gate used to accept `--runtime-config` on its own word. Three reproductions
showed what that meant: an external file holding a different (but valid) key from
the one dist serves passed; a `<script src="runtime-config.js">` inside an HTML
comment counted as a script tag; and a `dist/runtime-config.js` holding an
`sb_secret_` key was never inspected when `--runtime-config` was omitted.

Now:

- the served `index.html` is parsed structurally, with comments removed first, and
  attributes are read so `async`, `defer` and `type` can be judged;
- the runtime script's `src` is resolved to a real file inside `dist`, and that
  exact file is the one classified and hashed;
- the file passed through `--runtime-config` must be byte-identical to the served
  one, and its key must match;
- every `runtime-config.js` in `dist` is classified whether or not the option was
  given, and one the document never loads is a failure rather than a note;
- async, defer, `type="module"`, a remote `src`, and more than one runtime script
  are refused, because none of them proves execution before the Angular bundle;
- when a release carries no runtime artifacts at all the runtime route is printed
  as NOT VERIFIED and the PASS covers the build-time route only.

`npm run verify:runtime-config` remains the proof that the browser executes the
injected configuration: the same bundle boots with a valid runtime key and paints
the fail-closed panel with none, a service-role JWT, or a documented example.

## Revision 4: one validator means identical decisions

Node's base64 decoder ignores characters it does not recognise and invents
padding, so `header.eyJyb2xlIjoiYW5vbiJ9@.signature` decoded to a valid payload
in Node while the browser's `atob` rejected it. Both validators now check each
segment's base64url characters and length before decoding, and both inspect the
same segments (header and payload; the signature must be present but is not
decoded).

Beyond the hand-written vectors, `security/generate-key-corpus.cjs` generates
`src/app/core/config/supabase-key-corpus.json`: 81 deterministic mutations of a
valid key and a valid JWT, including the reproduced case, wrong roles, malformed
segments and placeholder names. The Node suite asserts the classifier matches the
recorded verdicts and that the file is what the generator produces; the browser
suite asserts the same verdicts. The two implementations now have to agree on 81
cases rather than on a short list somebody chose.

## Revision 5: the gate reads the runtime config, it does not run it

`readRuntimeConfig()` used `vm.runInNewContext`, and a sandbox is not a security
boundary: code inside it reached the Node process and could set
`process.exitCode` while the gate still printed PASS.

`security/runtime-config.cjs` now parses the file as data. It accepts exactly one
assignment of a flat object literal to `window.__TPMS_CONFIG__`, with identifier
or quoted keys and string, number, boolean or null values. Everything else is
refused with a reason: any expression, call, identifier value, template literal,
array, nested object, getter, spread, a second statement, or an assignment to
anything but that global. Nothing in the file is evaluated, so nothing in it can
reach `process`. `test:release-gate` runs eight malicious configs (reading
`process.env`, a call with a side effect, `process.exitCode` before and after the
assignment, a template literal, a getter, a nested object, a `require`) and each
one exits non-zero without printing PASS.

The script-tag scan no longer treats every `<script` in the document as live. The
contents of raw-text elements (script, style, textarea, title, xmp, iframe,
noembed, noframes, plaintext) and of inert containers (template, noscript) are
skipped, so a tag inside `<template>`, `<textarea>` or `<noscript>` is not a
script the browser will execute. Tests cover each of those contexts.
