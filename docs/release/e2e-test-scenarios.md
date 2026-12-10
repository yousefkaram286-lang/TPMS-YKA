# E2E test scenarios — what has actually been run

Every row states what was executed, on what, and what it does **not** prove.
"Browser" means headless Chrome driving the real application. Nothing here is a
unit test standing in for an end-to-end run.

| # | Scenario | How it was run | Result | What it does not prove |
| --- | --- | --- | --- | --- |
| 1 | Save a production record, reload the page, read it back | Browser, writable in-memory fixture (`?fixture=volume&writable=1`) | PASS. Store 56 -> 57 rows; saved row presses 123, pieces/press 12, produced 1476, date 2026-12-09; still present after a full reload; Dashboard total moved 13,379 -> 14,855, exactly +1,476 | The fixture store is synthetic (sessionStorage). Proves the app re-reads its data layer and recomputes totals; not that Supabase persisted anything |
| 2 | Dashboard and reports reflect a saved record | Browser, same fixture | PASS for the Dashboard total. Reports reflect the fixture data (12 exports) but were not value-matched after a save | Not run against a saved-then-exported sequence for every report type |
| 3 | Materials with null, zero and a real quantity | Seed data + report render (Arabic and English Materials report) | PARTIAL. Null prints as a dash, zero prints 0 / ٠, real quantities print. Verified visually and in extracted text | Not exercised through the materials entry form in the browser |
| 4 | Quality, samples and results | Fixture rows with PASS and FAIL samples; Quality report in both languages | PASS for display and totals (168 assessed, 134 passed, 34 failed, 79.8%) | Sample entry form not driven in the browser |
| 5 | Output release | Seed and fixture rows; Complete report totals | PARTIAL. Data and totals render | Release entry form not driven in the browser |
| 6 | Duplicate prevention | Database layer (PGlite) | NOT VERIFIED as a rule: the schema has **no unique constraint** on any business key, so duplicate prevention is application-level only and was not exercised | Needs a browser test of the duplicate path, and a decision about a database constraint |
| 7 | Delete blocked when links exist | Code-level guard only | NOT VERIFIED end to end | Needs a browser test on a linked record |
| 8 | Admin and User permissions, UI and API | Database layer (PGlite RLS runner, 17/17) | PASS at the database: User reads but cannot insert/update/delete (verified by reading the row back), cannot raise their own role, sees only their own profile; Admin full CRUD; anon nothing | Not verified through a browser session: the isolated app has a fixed Admin session and a synthetic User sign-in was deliberately not built. Real browser permission testing needs staging |
| 9 | User can read and export only what is authorised | — | NOT VERIFIED. Report export permissions are code-level only | Needs staging with two real accounts |
| 10 | Network and save failure, then retry | Browser, failing table (`&fail=productions`) | PASS. The app showed "Failed to persist the production session. No production data was saved.", wrote zero rows, and the retry on a healthy target wrote the record (presses 77, produced 924) | A real network failure (timeout, 5xx) was simulated by a failing table, not by a dropped connection |
| 11 | Persistence after page reload | Browser | PASS (same run as #1) | See #1 |
| 12 | PDF matched to the saved records | Browser export + the app's own store, same range | PASS for English Production: store 56 rows, produced 282,226, presses 7,476; PDF cards and summary print 282,226 / 7,476; four 9 Dec rows match field by field (10.5/80/840, 64/85/5,440, 10.5/91/955.5, 64/96/6,144) | One report type, one range, one dataset. Arabic and the other five types were not value-matched |

## Calculation integrity after the read-architecture change

The Dashboard now loads only the selected period, in pages. Proof that the numbers
did not move: at 500,000 production rows the rows the Dashboard receives sum to
21,455,962.5 produced and 2,043,425 presses, identical to the database's own
aggregate; `filterData`, `calcStats` and every report formula are unchanged. No KPI,
total, cost, quality figure or factory rule (efficiency, 390-minute base) was
touched. A defect found on the way — offset paging on a non-unique sort key
repeating rows and inflating totals by 210 presses — is fixed and covered by
`fetch-all.util.spec.ts` and the ordering change.

## Still to run (in priority order)

1. Arabic reports and the other five types value-matched against the store.
2. Duplicate prevention and delete-blocked, in the browser, with a decision on
   whether the database should enforce the uniqueness.
3. User-permission flows in a browser, on staging, with two real accounts.
4. A real network failure (offline / 5xx), not a failing table.
