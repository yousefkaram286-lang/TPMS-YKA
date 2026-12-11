# Browser E2E environment (RC1 reference: `d4e6a26`)

Two processes, no extra dependency, nothing that touches the real project:

```bash
node staging/e2e/server.mjs --port 4500 &            # the fixture + the built app
node staging/e2e/run.mjs --app http://127.0.0.1:4500 \
     --fixture http://127.0.0.1:4500 --scenario smoke
```

`server.mjs` serves the **existing production build** from `dist/tpms-web/browser`
and, on the same origin, a fixture of the two Supabase endpoints the app uses
(`/auth/v1` sign-in, `/rest/v1` table reads and writes). Same origin is what makes
this work without touching the frozen artifact: the app's compiled project URL is
`https://ncjdluhagxordnxroofg.supabase.co`, and `run.mjs` intercepts exactly those
requests in Chrome (DevTools `Fetch` domain) and answers them from the fixture. The
production project is never contacted and no rebuild is needed.

## Accounts (synthetic, fixture-only)

| Role | Email | Password |
|---|---|---|
| Admin | `e2e-admin@example.invalid` | `e2e-admin-password` |
| User | `e2e-user@example.invalid` | `e2e-user-password` |

Nothing here is a credential for anything real: the fixture issues its own tokens and
accepts only these two accounts.

## Data

Deterministic and invented: 2 lines, 2 products, 4 materials, 4 days
(2026-12-07 to 2026-12-10), and for every day × line × product a production, a
session, a material record, a quality test and a release. A filter that never reaches
the query is therefore visible in the numbers.

## Scenarios

| Scenario | What it drives |
|---|---|
| `debug` | boots the app and prints console output, uncaught errors and the visible text. Run this first when a fixture change breaks the boot. |
| `buttons` | dumps the controls the page offers, used when a selector stops matching. |
| `smoke` | login as Admin, the dashboard renders from the fixture instead of an error, and it shows content. |
| `auth-expired` | the approved 401 flow: sign-out to Login, no Retry, and no KPI card left over from the expired session. |
| `token-identity` | one identity path: the token sign-in issued is accepted by PostgREST and by the auth endpoint, a token the fixture did not issue is rejected, and each account's token resolves to its own account. |
| `403`, `network`, `delay` | a data read fails in that shape; the dashboard must show the message for THAT cause and a Retry, without a further click, then recover on one click. `delay` is a failure that arrives late, not a slow success. |
| `export-filters` | the Reports screen filtered by line and product, exported, and the PDF data checked against the fixture. |
| `paging` | history paging with a period change and an insert during the read. |

### Port 4300 is not available

The fixture refuses to start on 4300: that port is the application's own isolated dev
server (`npm run start:isolated`) and the default target of `verify:egress`. Taking it
would either lose the race or, worse, drive the dev server instead of the fixture. Use
4500 (the default) or pass `--port`.

`POST /__control` on the fixture arms a failure:

```bash
curl -X POST http://127.0.0.1:4500/__control -d '{"fail":"403","once":true}'
curl -X POST http://127.0.0.1:4500/__control -d '{"fail":"none"}'
```

`fail` is `none | 401 | 403 | network | delay`; `tables` limits it to named tables;
`delayMs` delays the read.

## State (head 8df5d36)

Passing, against the production build:

| Scenario | Result |
|---|---|
| `debug` | the app boots, lands on /login, app-root filled |
| `smoke` | 3 of 3 |
| `auth-expired` | 5 of 5 |
| `token-identity` | 6 of 6 |
| `403` | 6 of 6 |
| `network` | 6 of 6 - "The API or database connection failed." |
| `delay` | 6 of 6 - "The API or database query failed." |

Not written yet: `export-filters` and `paging` are named in the scenario list and in
`run.mjs`'s help, but their bodies are still to be implemented - they are the two checks
the resolution matrix lists as unverified, and they are not reported as passing.
