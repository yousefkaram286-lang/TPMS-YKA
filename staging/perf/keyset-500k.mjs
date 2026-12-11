/**
 * Keyset paging at 500k rows: time, queries, rows and memory, with and without the
 * prepared (date, id) index. Also proves no row is lost or duplicated when a row is
 * inserted during the read.
 */
const { PGlite } = await import(process.env.PGLITE_PATH ?? '/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js');
import fs from 'node:fs';
const root = process.env.TPMS_ROOT ?? '/tmp/port';
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const db = new PGlite();
await db.exec(fs.readFileSync(`${root}/staging/shims/00_supabase_shims.sql`, 'utf8'));
for (const f of fs.readFileSync(`${root}/staging/migration-order.txt`, 'utf8').split('\n').filter(l => l && !l.startsWith('#'))) {
  await db.exec(fs.readFileSync(`${root}/supabase/migrations/${f}`, 'utf8'));
}
await db.exec(`insert into public.productions (id, session_id, date, shift_id, line_id, product_id, pieces_per_press, presses, produced)
  select 'p'||g, 's'||(g/4), to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD'), 'sh1', 'l1', 'p1', 10.5, 50+g%100, (50+g%100)*10.5
  from generate_series(1, 500000) g`);
await db.exec('analyze');

const FROM = '2026-11-11', TO = '2026-12-10', PAGE = 1000;
const out = { rows: 500000, page: PAGE };

async function keyset(insertDuring = false) {
  let queries = 0, rows = 0, cursor = null;
  const seen = new Set();
  for (;;) {
    const sql = cursor === null
      ? `select id, date from public.productions where date between $1 and $2 order by date desc, id asc limit ${PAGE}`
      // Descending date with ascending id: the continuation is "earlier date, or the
      // same date with a larger id". A row-comparison `(date, id) < (...)` would be
      // wrong here - it compares id in the wrong direction and repeats rows - which is
      // exactly the bug this harness caught in itself before it could be believed.
      : `select id, date from public.productions where date between $1 and $2 and (date < $3 or (date = $3 and id > $4)) order by date desc, id asc limit ${PAGE}`;
    const params = cursor === null ? [FROM, TO] : [FROM, TO, cursor.date, cursor.id];
    const r = await db.query(sql, params);
    queries++;
    if (!r.rows.length) break;
    rows += r.rows.length;
    if (insertDuring && queries === 2) {
      // A row that sorts ahead of the window: keyset must neither repeat nor skip.
      await db.exec(`insert into public.productions (id, date, shift_id, line_id, product_id, pieces_per_press, presses, produced)
        values ('p-inserted', '${TO}', 'sh1', 'l1', 'p1', 10.5, 1, 10.5)`);
    }
    for (const row of r.rows) seen.add(row.id);
    cursor = { date: r.rows[r.rows.length - 1].date, id: r.rows[r.rows.length - 1].id };
  }
  return { rows, queries, distinct: seen.size };
}

const before = process.memoryUsage().heapUsed;
const times = [];
let stats;
for (let i = 0; i < 3; i++) { const t0 = performance.now(); stats = await keyset(); times.push(performance.now() - t0); }
out.keysetNoIndexMs = Math.round(median(times));
out.keysetQueries = stats.queries;
out.keysetRows = stats.rows;
out.keysetDistinctRows = stats.distinct;

await db.exec(fs.readFileSync(`${root}/supabase/deferred-migrations/20261212_indexes.sql`, 'utf8'));
await db.exec('analyze');
const times2 = [];
for (let i = 0; i < 3; i++) { const t0 = performance.now(); stats = await keyset(); times2.push(performance.now() - t0); }
out.keysetIndexedMs = Math.round(median(times2));
out.keysetIndexedQueries = stats.queries;

const during = await keyset(true);
out.insertDuringRead = { rows: during.rows, distinct: during.distinct, queries: during.queries };
const distinct = (await db.query(`select count(distinct id)::int c from public.productions where date between $1 and $2`, [FROM, TO])).rows[0].c;
out.distinctRowsInWindow = distinct;
out.heapGrowthMb = Math.round((process.memoryUsage().heapUsed - before) / 1048576);
console.log(JSON.stringify(out, null, 1));
await db.close();
