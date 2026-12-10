// Usage: PGLITE_PATH=... node staging/perf/bench.mjs 1000,10000,50000,100000,500000
// Measures the query shapes the Dashboard and the reports actually issue, against
// the real migrations, before and after staging/perf/20261211_dashboard_indexes.sql.
const { PGlite } = await import(process.env.PGLITE_PATH || '/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js');
import fs from 'node:fs';
const root = new URL('../..', import.meta.url).pathname;
const sizes = (process.argv[2] || '1000,10000,50000').split(',').map(Number);
const INDEX_SQL = fs.readFileSync(root + '/staging/perf/20261211_dashboard_indexes.sql', 'utf8');
const t = async (db, label, sql) => { const s = performance.now(); const r = await db.query(sql); const ms = performance.now() - s; return { label, ms: Math.round(ms * 10) / 10, rows: r.rows.length, first: r.rows[0] }; };
for (const n of sizes) {
  const db = new PGlite();
  await db.exec(fs.readFileSync(root + '/staging/shims/00_supabase_shims.sql', 'utf8'));
  for (const f of fs.readFileSync(root + '/staging/migration-order.txt', 'utf8').split('\n').filter(l => l && !l.startsWith('#'))) await db.exec(fs.readFileSync(root + '/supabase/migrations/' + f, 'utf8'));
  // N production rows spread over 24 months, plus matching sessions/materials/quality/releases at N/4.
  await db.exec(`insert into public.productions (id, session_id, date, shift_id, line_id, product_id, pieces_per_press, presses, produced)
    select 'p'||g, 's'||(g/4), to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD'), 'sh1', 'l'||(1 + g%2), 'pr'||(1 + g%3), 10.5, 50 + g%100, (50 + g%100)*10.5
    from generate_series(1, ${n}) g`);
  await db.exec(`insert into public.production_sessions (id, date, shift_id, line_id) select 's'||g, to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD'), 'sh1', 'l'||(1+g%2) from generate_series(0, ${Math.floor(n / 4)}) g`);
  await db.exec(`insert into public.material_records (id, date, line_id, mix_count, materials) select 'm'||g, to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD'), 'l'||(1+g%2), 2, '[]'::jsonb from generate_series(1, ${Math.floor(n / 4)}) g`);
  await db.exec(`insert into public.quality_tests (id, date, product_id, product_name, test_date, samples) select 'q'||g, to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD'), 'pr1', 'P', to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD'), '[]'::jsonb from generate_series(1, ${Math.floor(n / 4)}) g`);
  await db.exec(`insert into public.output_releases (id, release_date, released_quantity, data_source) select 'r'||g, to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD'), 100, 'MANUAL_ENTRY' from generate_series(1, ${Math.floor(n / 4)}) g`);
  await db.exec('analyze');
  const before = [];
  before.push(await t(db, 'dashboard read: select * from productions', 'select * from productions'));
  before.push(await t(db, 'date range: 30 days of productions', "select * from productions where date between '2026-11-11' and '2026-12-10'"));
  before.push(await t(db, 'aggregate: sum(produced) over 30 days', "select sum(produced) as s from productions where date between '2026-11-11' and '2026-12-10'"));
  before.push(await t(db, 'paged: 50 rows ordered by date desc', 'select * from productions order by date desc limit 50 offset 0'));
  await db.exec(INDEX_SQL);
  await db.exec('analyze');
  const after = [];
  after.push(await t(db, 'dashboard read: select * from productions', 'select * from productions'));
  after.push(await t(db, 'date range: 30 days of productions', "select * from productions where date between '2026-11-11' and '2026-12-10'"));
  after.push(await t(db, 'aggregate: sum(produced) over 30 days', "select sum(produced) as s from productions where date between '2026-11-11' and '2026-12-10'"));
  after.push(await t(db, 'paged: 50 rows ordered by date desc', 'select * from productions order by date desc limit 50 offset 0'));
  const size = (await db.query("select pg_size_pretty(pg_total_relation_size('public.productions')) as s")).rows[0].s;
  console.log(JSON.stringify({ rows: n, productionsSize: size, before, after }));
  await db.close();
}
