// Before/after on the SAME harness and data: the old Dashboard read (whole table,
// no date filter) versus what the Dashboard now issues (date range, read in 1000-row
// pages until a short page). Three repetitions each; median reported.
// Usage: PGLITE_PATH=... node staging/perf/bench-after.mjs 1000,10000,50000,100000,500000
const { PGlite } = await import(process.env.PGLITE_PATH || '/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js');
import fs from 'node:fs';
const root = new URL('../..', import.meta.url).pathname;
const sizes = (process.argv[2] || '10000,100000').split(',').map(Number);
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const time = async fn => { const t = performance.now(); const v = await fn(); return { ms: performance.now() - t, v }; };
for (const n of sizes) {
  const db = new PGlite();
  await db.exec(fs.readFileSync(root + '/staging/shims/00_supabase_shims.sql', 'utf8'));
  for (const f of fs.readFileSync(root + '/staging/migration-order.txt', 'utf8').split('\n').filter(l => l && !l.startsWith('#'))) await db.exec(fs.readFileSync(root + '/supabase/migrations/' + f, 'utf8'));
  await db.exec(`insert into public.productions (id, session_id, date, shift_id, line_id, product_id, pieces_per_press, presses, produced)
    select 'p'||g, 's'||(g/4), to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD'), 'sh1', 'l'||(1 + g%2), 'pr'||(1 + g%3), 10.5, 50 + g%100, (50 + g%100)*10.5
    from generate_series(1, ${n}) g`);
  await db.exec('analyze');
  const full = [], paged = [], rowsTransferred = [];
  for (let rep = 0; rep < 3; rep++) {
    full.push((await time(() => db.query('select * from productions'))).ms);
    const read = await time(async () => {
      let all = [];
      for (let page = 0; page < 100; page++) {
        const r = await db.query(`select * from productions where date between '2026-11-11' and '2026-12-10' order by date desc limit 1000 offset ${page * 1000}`);
        all = all.concat(r.rows);
        if (r.rows.length < 1000) break;
      }
      return all;
    });
    paged.push(read.ms);
    rowsTransferred.push(read.v.length);
  }
  console.log(JSON.stringify({ rows: n, fullTableReadMedianMs: Math.round(median(full)), rangedPagedReadMedianMs: Math.round(median(paged)), rowsInRange: rowsTransferred[0], pages: Math.ceil(rowsTransferred[0] / 1000) }));
  await db.close();
}
