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
| `smoke` | login as Admin, the dashboard renders from the fixture instead of an error, and it shows content. |
| `401`, `403`, `network`, `delay` | a data read fails in that shape and the dashboard must show the message and Retry without a further click, then recover on one click. |
| `export-filters` | the Reports screen filtered by line and product, exported, and the PDF data checked against the fixture. |
| `paging` | history paging with a period change and an insert during the read. |

`POST /__control` on the fixture arms a failure:

```bash
curl -X POST http://127.0.0.1:4500/__control -d '{"fail":"403","once":true}'
curl -X POST http://127.0.0.1:4500/__control -d '{"fail":"none"}'
```

`fail` is `none | 401 | 403 | network | delay`; `tables` limits it to named tables;
`delayMs` delays the read.

## State

- `debug` and `smoke` pass.
- The failure scenarios do not yet pass, and the reason is worth knowing: a **401 on a
  data read signs the user out** (the app treats it as an expired session and lands on
  `/login`), so the dashboard error surface is reached by 403, network and query
  failures, not by 401. The scenarios need to fail the data tables only, after login,
  and trigger the reload from inside the app rather than by reloading the page. That is
  the next piece of work, and the finding itself belongs in the matrix.
