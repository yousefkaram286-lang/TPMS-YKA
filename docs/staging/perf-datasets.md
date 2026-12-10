# Performance datasets for the Dashboard and Reports question

The open question this answers: the Dashboard reads whole tables from the
database and filters in the browser. Nobody has measured that at realistic
volume. These three sizes are enough to see the shape of the curve.

| Dataset | Productions | Material records | Quality tests | Releases | Sessions | What it answers |
|---|---|---|---|---|---|---|
| S | 1,000 | 500 | 250 | 250 | 250 | About three months of one line: should feel instant |
| M | 20,000 | 10,000 | 5,000 | 5,000 | 5,000 | About two years of the whole factory |
| L | 100,000 | 50,000 | 25,000 | 25,000 | 25,000 | Five years plus growth: the stress case |

## How to generate a dataset

    -- Repeat the seeded day N times, shifting the date and ids.
    -- Run per dataset, on staging only.
    insert into public.productions (id, session_id, date, shift_id, line_id, machine_id, supervisor, product_id, pieces_per_press, presses, produced)
    select 'perf-prod-' || g, 'perf-session-' || (g / 3), to_char(date '2026-01-01' + (g % 365), 'YYYY-MM-DD'),
           'stg-shift-day', 'stg-line-1', 'stg-machine-1', 'Perf', 'stg-product-20', 12, 150, 1800
    from generate_series(1, 20000) g;

The other tables follow the same shape; the exact generator is deliberately left
to the person running it, because the ids must stay inside the staging project.

## What to record

For each dataset, three numbers and the device they were measured on:

1. Time from opening the Dashboard to the first painted KPI, cold (empty cache).
2. Time for the same load warm.
3. Time to switch the date preset, which should not touch the database at all.

Record them in a table like this and hand it back:

| Dataset | Cold load | Warm load | Preset switch | Device / browser |
|---|---|---|---|---|
| S | | | | |
| M | | | | |
| L | | | | |

## The decision the numbers feed

If L stays acceptable, the whole-table read is fine and nothing changes. If it
does not, the fix is a server-side date window on the reads, which changes how
the Dashboard loads data and is therefore the owner's call, not a quiet refactor.
