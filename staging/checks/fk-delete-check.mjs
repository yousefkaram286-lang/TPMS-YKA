const { PGlite } = await import('/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js');
import fs from 'node:fs';
const root='/tmp/port';
const db = new PGlite();
await db.exec(fs.readFileSync(root+'/staging/shims/00_supabase_shims.sql','utf8'));
for (const f of fs.readFileSync(root+'/staging/migration-order.txt','utf8').split('\n').filter(l=>l&&!l.startsWith('#'))) await db.exec(fs.readFileSync(root+'/supabase/migrations/'+f,'utf8'));
console.log('public tables', (await db.query(`select count(*)::int c from pg_tables where schemaname='public'`)).rows[0].c);
console.log('constraints by type', JSON.stringify((await db.query(`select contype, count(*)::int c from pg_constraint where connamespace='public'::regnamespace group by 1 order by 1`)).rows));
// positive control: can we even attempt a delete on a referenced row? create two lines and one production, then delete the line
await db.exec(`insert into public.lines (id,name,active) values ('L1','Line 1',true),('L2','Line 2',true)`);
await db.exec(`insert into public.products (id,name,name_ar,type,pieces_per_press,active) values ('P1','Block','بلوك','BLOCK',10.5,true)`);
await db.exec(`insert into public.production_sessions (id,date,shift_id,line_id) values ('S1','2026-12-10','sh1','L1')`);
await db.exec(`insert into public.productions (id,session_id,date,shift_id,line_id,product_id,pieces_per_press,presses,produced) values ('PR1','S1','2026-12-10','sh1','L1','P1',10.5,10,105)`);
try {
  await db.exec(`delete from public.lines where id='L1'`);
  const orphan = await db.query(`select count(*)::int c from public.productions where line_id='L1'`);
  console.log('DELETE of a line that has a production: SUCCEEDED. productions still pointing at it:', orphan.rows[0].c);
} catch (e) {
  console.log('DELETE of a linked line was blocked:', String(e.message).slice(0,120));
}
await db.close();
