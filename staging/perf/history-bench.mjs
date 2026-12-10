const { PGlite } = await import(process.env.PGLITE_PATH);
import fs from 'node:fs';
const root='/tmp/port';
const median = xs => [...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const D = "to_char(date '2026-12-10' - (g % 730), 'YYYY-MM-DD')";
const inserts = n => [
  `insert into public.productions (id, session_id, date, shift_id, line_id, product_id, pieces_per_press, presses, produced)
   select 'p'||g, 's'||(g/4), ${D}, 'sh1', 'l1', 'p1', 10.5, 50+g%100, (50+g%100)*10.5 from generate_series(1, ${n}) g`,
  `insert into public.production_sessions (id, date, shift_id, line_id) select 's'||g, ${D}, 'sh1', 'l1' from generate_series(0, ${Math.floor(n/4)}) g`,
  `insert into public.material_records (id, date, line_id, mix_count, materials) select 'm'||g, ${D}, 'l1', 2, '[]'::jsonb from generate_series(1, ${Math.floor(n/4)}) g`,
  `insert into public.quality_tests (id, date, product_id, product_name, test_date, samples) select 'q'||g, ${D}, 'p1', 'P', ${D}, '[]'::jsonb from generate_series(1, ${Math.floor(n/4)}) g`,
  `insert into public.output_releases (id, release_date, released_quantity, data_source) select 'r'||g, ${D}, 100, 'MANUAL_ENTRY' from generate_series(1, ${Math.floor(n/4)}) g`,
];
const reads = {
  productionHistory: [`select * from productions order by date desc, id asc`, `select * from production_sessions order by date desc, id asc`],
  materialHistory: [`select * from material_records order by date desc, id asc`],
  qualityHistory: [`select * from quality_tests order by test_date desc, id asc`],
  releaseHistory: [`select * from output_releases order by release_date desc, id asc`],
  notifications: [`select * from quality_tests`, `select * from material_records`],
};
for (const n of [50000, 500000]) {
  const db = new PGlite();
  await db.exec(fs.readFileSync(root+'/staging/shims/00_supabase_shims.sql','utf8'));
  for (const f of fs.readFileSync(root+'/staging/migration-order.txt','utf8').split('\n').filter(l=>l&&!l.startsWith('#'))) await db.exec(fs.readFileSync(root+'/supabase/migrations/'+f,'utf8'));
  for (const sql of inserts(n)) await db.exec(sql);
  await db.exec('analyze');
  const out={rows:n};
  for (const [name,qs] of Object.entries(reads)) {
    const t=[];
    for (let r=0;r<3;r++){ const t0=performance.now(); let rows=0; for (const q of qs){ const x=await db.query(q); rows+=x.rows.length; } t.push(performance.now()-t0); out[name+'_rows']=rows; }
    out[name+'_ms']=Math.round(median(t));
  }
  // 90-day window for the same reads, for the bounded alternative
  for (const [name,qs] of Object.entries(reads)) {
    const t=[];
    for (let r=0;r<3;r++){ const t0=performance.now(); for (const q of qs) await db.query(q.replace(/order by|$/, m=>m)); t.push(0); }
  }
  console.log(JSON.stringify(out));
  await db.close();
}
