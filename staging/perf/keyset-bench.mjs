const { PGlite } = await import('/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js');
import fs from 'node:fs';
const root='/tmp/port';
const median = xs => [...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const D = "to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD')";
const n = 500000;
const db = new PGlite();
await db.exec(fs.readFileSync(root+'/staging/shims/00_supabase_shims.sql','utf8'));
for (const f of fs.readFileSync(root+'/staging/migration-order.txt','utf8').split('\n').filter(l=>l&&!l.startsWith('#'))) await db.exec(fs.readFileSync(root+'/supabase/migrations/'+f,'utf8'));
await db.exec(`insert into public.productions (id, session_id, date, shift_id, line_id, product_id, pieces_per_press, presses, produced)
  select 'p'||g, 's'||(g/4), ${D}, 'sh1', 'l1', 'p1', 10.5, 50+g%100, (50+g%100)*10.5 from generate_series(1, ${n}) g`);
await db.exec('analyze');

const FROM='2026-11-11', TO='2026-12-10', PAGE=1000;
async function offsetRead() {
  const rows=[];
  for (let offset=0;;offset+=PAGE) {
    const r = await db.query(`select id, date from public.productions where date between $1 and $2 order by date desc, id asc limit ${PAGE} offset ${offset}`, [FROM, TO]);
    rows.push(...r.rows);
    if (r.rows.length < PAGE) return rows.length;
  }
}
async function keysetRead() {
  const rows=[];
  let lastDate=null, lastId=null;
  for (;;) {
    const r = lastDate === null
      ? await db.query(`select id, date from public.productions where date between $1 and $2 order by date desc, id asc limit ${PAGE}`, [FROM, TO])
      : await db.query(`select id, date from public.productions where date between $1 and $2 and (date, id) < ($3, $4) order by date desc, id asc limit ${PAGE}`, [FROM, TO, lastDate, lastId]);
    rows.push(...r.rows);
    if (r.rows.length < PAGE) return rows.length;
    lastDate = r.rows[r.rows.length-1].date; lastId = r.rows[r.rows.length-1].id;
  }
}
const out = { rowsInWindow: null };
for (const [name, fn] of [['offset', offsetRead], ['keyset', keysetRead]]) {
  const times=[];
  for (let i=0;i<3;i++){ const t0=performance.now(); out.rowsInWindow = await fn(); times.push(performance.now()-t0); }
  out[name+'Ms'] = Math.round(median(times));
}
// with the prepared index on (date, id)
await db.exec(fs.readFileSync(root+'/staging/perf/20261211_dashboard_indexes.sql','utf8')).catch(e=>console.log('index note:', String(e.message).slice(0,80)));
await db.exec('analyze');
for (const [name, fn] of [['offsetIndexed', offsetRead], ['keysetIndexed', keysetRead]]) {
  const times=[];
  for (let i=0;i<3;i++){ const t0=performance.now(); out.rowsInWindow = await fn(); times.push(performance.now()-t0); }
  out[name+'Ms'] = Math.round(median(times));
}
console.log(JSON.stringify(out));
await db.close();
