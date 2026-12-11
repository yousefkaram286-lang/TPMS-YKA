# Performance results — first measurements

Measured 2026-12-10 in-process (PGlite, Postgres semantics) against the real
migrations from `supabase/migrations` applied in `staging/migration-order.txt`
order. Harness: `staging/perf/bench.mjs`. Every number below is a single
measured run on this machine, not an average: read them as magnitudes and ratios,
not as a service level.

These are database timings. They do **not** include the network hop, PostgREST,
row serialisation into JSON over HTTP, or Angular rendering. A real dashboard
load on staging will be slower than any number here.

## The finding: the Dashboard reads whole tables

`DashboardService.loadAll()` fetches **ten whole tables** with `select('*')` and no
date filter — productions, production_sessions, material_records, quality_tests,
output_releases, products, shifts, lines, materials, unit_costs — and only then
filters by date in memory (`filterData`, `dashboard.service.ts:276`). So the cost
of opening the Dashboard grows with the total history in the factory, not with the
period being viewed.

## `select * from productions` (the Dashboard's biggest read)

| rows | table size | before | after index migration |
| --- | --- | --- | --- |
| 1,000 | 320 kB | 30.5 ms | 14.5 ms |
| 10,000 | 1.8 MB | 148 ms | 125 ms |
| 50,000 | 8.2 MB | 651 ms | 640 ms |
| 100,000 | 16 MB | 1,378 ms | 1,310 ms |
| 500,000 | 80 MB | 7,103 ms | 6,733 ms |

Indexes barely move this, and that is the point: a full table read cannot be
indexed away. At 500,000 rows the productions read alone costs about 7 seconds
before any of the other nine tables, any JSON transfer, or any rendering.

## The other query shapes (same data, before -> after index migration)

| shape | 10,000 | 50,000 | 100,000 | 500,000 |
| --- | --- | --- | --- | --- |
| date range, 30 days (`where date between ...`) | 8.0 -> 4.9 ms | 26.6 -> 23.9 ms | 63.2 -> 51.6 ms | 306.7 -> 250.9 ms |
| aggregate `sum(produced)` over 30 days | 1.8 -> 0.5 ms | 4.3 -> 2.7 ms | 12.7 -> 4.1 ms | 37.2 -> 6.0 ms |
| page of 50 ordered by date desc | 2.2 -> 1.8 ms | 8.6 -> 3.1 ms | 11.1 -> 5.4 ms | 43.8 -> 1.9 ms |

So the date-filtered shapes are cheap once filtered in the database: at 500,000
rows a 30-day aggregate is 6 ms and a page is 1.9 ms. The 250 ms on the range
query is mostly the 20,000 rows it returns; the aggregate and the page show the
query engine doing the work, not moving data.

## What this implies (next step, not yet done)

The win is not an index; it is to stop sending the whole table. The fix, in
`DashboardService.loadAll()` and the services behind it: pass the selected date
range down as `.gte('date', from).lte('date', to)` on the five period tables and
aggregate where the numbers are only needed as totals. That changes what crosses
the network, not what is computed: every KPI and factory rule (efficiency, the
390-minute base) stays exactly as it is. It needs its own tests before it lands,
so it is the next performance item rather than something done blind here.

## Prepared, not applied

`staging/perf/20261211_dashboard_indexes.sql` — indexes on the date columns and on
`productions.session_id`. It lives **outside** `supabase/migrations` on purpose, so
no push or bootstrap picks it up. It changes query plans only: no column, no
constraint, no formula, no stored value.

Apply it only after the date-filter change, when the measurements show it helps.
On the numbers above it is worth having for the aggregate (6x at 500k) and the
paged read (23x at 500k), and it is close to irrelevant for a full table read.

---

# Second pass: the Dashboard now reads only the selected range

`DashboardService.loadAll(range)` passes the period down to the five period
services, which filter in the database (`.gte(from).lte(to)`) and read the result in
1000-row pages (`fetchAllRows`, `core/utils/fetch-all.util.ts`). The master tables
are small and are still read whole. `filterData`, every KPI and every factory rule
are unchanged code operating on the same rows.

## Why pages, and not just a filtered query

Supabase/PostgREST caps a response at a default number of rows. A filtered query
that asks for "everything in the range" can therefore come back truncated, and any
total computed from it would be wrong without any error. `fetchAllRows` walks the
query in pages until a page comes back short, and throws rather than returning a
partial set if the row count passes a 500,000-row ceiling.

## A real defect this found

Paging on a non-unique sort key (`order by date desc` alone) repeated rows between
pages. At 500,000 rows, summing the paged result gave 2,043,635 presses and
21,458,167.5 produced, while the database's own aggregate said 2,043,425 and
21,455,962.5 — 210 presses and 2,205 units of production that do not exist. Adding a
unique tiebreaker (`order by date desc, id asc`) made the paged totals identical to
the SQL aggregate. Every period query now orders by its date column **and id**.

## Before / after on the same harness and data (median of 3 runs)

`staging/perf/bench-after.mjs`: the old read (`select * from productions`, no filter)
versus what the Dashboard issues now (30-day range, 1000-row pages until a short
page).

| rows in table | old full read | new ranged, paged read | speed-up | rows transferred | pages |
| --- | --- | --- | --- | --- | --- |
| 1,000 | 19 ms | 2 ms | 9.5x | 59 | 1 |
| 10,000 | 131 ms | 7 ms | 18.7x | 419 | 1 |
| 50,000 | 650 ms | 37 ms | 17.6x | 2,069 | 3 |
| 100,000 | 1,246 ms | 89 ms | 14x | 4,109 | 5 |
| 500,000 | 6,625 ms | 1,082 ms | 6.1x | 20,549 | 21 |

The gain shrinks as the table grows because the amount of *data in the period*
grows with the table in this synthetic set (every row is spread over 24 months, so a
30-day window holds more rows at 500k). In a real factory the period holds roughly
the same number of rows whatever the archive size, so the 500k row is the
conservative case, not the typical one.

## KPI equality, checked by value

At 500,000 rows, summing the rows the Dashboard now receives (20,549 rows in the
30-day range) reproduces the database's own aggregate exactly: produced
21,455,962.5 and presses 2,043,425, equal to the SQL sums. `filterData`, `calcStats`
and every report formula are unchanged.

## Not comparable, and not measured

- These are database timings in-process: no network, no PostgREST, no JSON, no
  Angular rendering. They are not browser or end-to-end numbers.
- Medians of three runs, no P95 (three samples do not support one).
- Only the productions table was measured end to end; the other four period tables
  now use the same code path but were not separately benchmarked.
- Production History, Material History, Quality History, Output Release History and
  Notifications are **baselined only** (next section). They are unchanged, and their
  reads are still whole-table.

## Reports: same harness, report period only (commit 2c21d36)

`staging/perf/reports-bench.mjs`. The five period tables (productions,
production_sessions, material_records, quality_tests, output_releases) are filled at
n and n/4 rows respectively, spread over 24 months. "Full read" is what the Reports
screen did before: `select *` on all five, no filter. "Ranged, paged" is what it does
now: a 30-day window per table, `order by <date> desc, id asc`, 1000-row pages until a
short page.

| rows | full read of the five tables | report-period read | speed-up |
| --- | --- | --- | --- |
| 50,000 | 1,066 ms | 65 ms | 16.4x |
| 500,000 | 11,122 ms | 1,702 ms | 6.5x |

Figures are unchanged by design, and a spec proves it: `reports.service.spec.ts` builds
the same report from the full row set and from the pre-filtered row set and asserts
identical KPIs, rows and empty flag. A second spec asserts the report's from/to is
passed to all five period services.

## History screens and Notifications: baseline, not yet changed

`staging/perf/history-bench.mjs`. These five screens read whole tables today: no date
filter exists on them, and the filter boxes search in the browser. Median of 3 runs,
in-process.

| screen | tables read | rows at 500k | full read at 500k | at 50k |
| --- | --- | --- | --- | --- |
| Production History | productions + production_sessions | 625,001 | 8,704 ms | 839 ms |
| Material History | material_records | 125,000 | 1,117 ms | 105 ms |
| Quality History | quality_tests | 125,000 | 1,665 ms | 165 ms |
| Output Release History | output_releases | 125,000 | 1,095 ms | 89 ms |
| Notifications | quality_tests + material_records | 250,000 | 2,782 ms | 244 ms |

None of the five computes a total, KPI or report figure from the list it displays.
Production's produced/presses totals and Materials' cost total read the entry form, not
the history list. Any pagination added to these screens stays in the component: no
figure is ever computed from a page.

Making these reads range-scoped needs a date filter on each screen, and the default
window decides which records the list shows. That is the user's call, not a
performance decision, so these reads are unchanged pending it.

## What keyset paging would cost (measured, for the IV-12 decision)

`staging/perf/keyset-bench.mjs`. 500,000 production rows over 24 months, a 30-day
window holding 29,315 rows, page size 1000, median of three runs, in-process.

| read | without the prepared index | with `20261211_dashboard_indexes.sql` |
| --- | --- | --- |
| offset paging (what the app does today) | 1,075 ms | 363 ms |
| keyset paging (seek by last `date, id`) | 1,229 ms | 127 ms |

So keyset is not free: with no index it is slightly slower than offset paging, because
every seek scans the window again. With the prepared `(date, id)` index it is 2.9x
faster than the indexed offset read, and 8.5x faster than today's unindexed offset
read.

What keyset would buy is not only speed: it removes the shifting-window problem, where
a row inserted ahead of the current offset makes a multi-page read skip a row. The
cost is that every period read changes shape, and a page can no longer be requested by
"page 3" alone - it needs the last row it saw.

Neither index nor keyset is applied. The index is only worth applying together with a
decision on the paging shape, and both wait on the user.

## Keyset paging at 500k, as implemented (2026-12-11)

`staging/perf/keyset-500k.mjs`. 500,000 production rows over 24 months, a 30-day window,
page size 1000, median of three runs, in-process Postgres with the real migrations.

| measure | without indexes | with `20261212_indexes.sql` |
| --- | --- | --- |
| full read of the window | 891 ms | 109 ms |
| queries issued | 22 | 22 |
| rows returned | 20,549 | 20,549 |
| distinct ids returned | 20,549 | 20,549 |
| heap growth | 8 MB | - |

The read is 22 queries because the window holds 20,549 rows at 1000 per page, plus the
empty page that proves the end. `distinct ids == rows returned` is the no-duplicate
check; the window held 20,550 rows by the end because the insert test added one.

Insert during the read: a row was inserted into the same window after the second page.
The read still returned 20,549 rows, all distinct - the inserted row sorts ahead of the
cursor, so it is not picked up mid-read and nothing already read is repeated. That is
the property offset paging cannot offer.

A bug this harness caught in itself, worth recording because it is the classic keyset
mistake: the first version used the row comparison `(date, id) < (lastDate, lastId)`,
which compares `id` in the same direction as `date`. With `date` descending and `id`
ascending that repeats rows - it returned 78,770 rows for a 20,550-row window. The
predicate has to be `date < lastDate or (date = lastDate and id > lastId)`, which is
what `keysetFilter` builds for PostgREST.
