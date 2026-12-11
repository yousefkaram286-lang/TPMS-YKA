/**
 * Runs the deferred relationship constraints against an in-process Postgres and
 * checks the seven cases the work order names. Exits non-zero if any case fails,
 * so a green run means the constraints do what the matrix says they do.
 */
const { PGlite } = await import('/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js');
import fs from 'node:fs';
const root = process.env.TPMS_ROOT || '/tmp/port';

const db = new PGlite();
await db.exec(fs.readFileSync(`${root}/staging/shims/00_supabase_shims.sql`, 'utf8'));
for (const f of fs.readFileSync(`${root}/staging/migration-order.txt`, 'utf8').split('\n').filter(l => l && !l.startsWith('#'))) {
  await db.exec(fs.readFileSync(`${root}/supabase/migrations/${f}`, 'utf8'));
}
// Seed master data and one operating day, before the constraints are added.
await db.exec(`
  insert into public.lines (id,name,active) values ('L1','Line 1',true),('L2','Line 2',true);
  insert into public.products (id,name,name_ar,type,pieces_per_press,active) values ('P1','Block','بلوك','BLOCK',10.5,true),('P2','Solid','سولد','SOLID',64,true);
  insert into public.shifts (id,name,start_time,end_time,active) values ('S1','Morning','06:00','14:00',true);
  insert into public.machines (id,name,line_id,active) values ('M1','Machine 1','L1',true);
  insert into public.materials (id,name,unit,active) values ('MAT1','Cement','kg',true);
  insert into public.production_sessions (id,date,shift_id,line_id) values ('PS1','2026-12-10','S1','L1');
  insert into public.productions (id,session_id,date,shift_id,line_id,machine_id,product_id,pieces_per_press,presses,produced)
    values ('PR1','PS1','2026-12-10','S1','L1','M1','P1',10.5,10,105),('PR2','PS1','2026-12-10','S1','L1',null,'P2',64,5,320);
  insert into public.line_products (id,line_id,product_id) values ('LP1','L1','P1');
  insert into public.product_machine_configs (id,product_id,machine_id,pieces_per_press) values ('PMC1','P1','M1',10.5);
  insert into public.unit_costs (id,material_id,unit_cost,unit) values ('UC1','MAT1',2,'kg');
  insert into public.recipes (id,product_id,items) values ('R1','P1','[]'::jsonb);
`);
await db.exec(fs.readFileSync(`${root}/supabase/deferred-migrations/20261212_relationship_constraints.sql`, 'utf8'));

let failures = 0;
const ok = (name, pass, detail) => { console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); if (!pass) failures++; };
const blocked = async (sql) => { try { await db.exec(sql); return null; } catch (e) { return e.message; } };

// 1. delete a line that a production references
let err = await blocked(`delete from public.lines where id='L1'`);
ok('delete a linked line is refused', !!err && /foreign key/i.test(err), err ? '' : 'delete succeeded');
// 2. delete a product that has history
err = await blocked(`delete from public.products where id='P1'`);
ok('delete a product with history is refused', !!err && /foreign key/i.test(err));
// 3. delete a machine or a shift that is in use
err = await blocked(`delete from public.machines where id='M1'`);
ok('delete a used machine is refused', !!err && /foreign key/i.test(err));
err = await blocked(`delete from public.shifts where id='S1'`);
ok('delete a used shift is refused', !!err && /foreign key/i.test(err));
// 4. insert a row that points at a reference that does not exist
err = await blocked(`insert into public.productions (id,date,shift_id,line_id,product_id,presses,produced) values ('PRX','2026-12-11','S1','NOPE','P1',1,1)`);
ok('insert with a missing line is refused', !!err && /foreign key/i.test(err));
// 5. the same submission twice, and a retry with the same key
await db.exec(`insert into public.output_releases (id,release_date,line_id,product_id,released_quantity,data_source,idempotency_key) values ('OR1','2026-12-10','L1','P1',100,'MANUAL_ENTRY','key-1')`);
err = await blocked(`insert into public.output_releases (id,release_date,line_id,product_id,released_quantity,data_source,idempotency_key) values ('OR2','2026-12-10','L1','P1',100,'MANUAL_ENTRY','key-1')`);
ok('a second submit with the same idempotency key is refused', !!err && /duplicate key|unique/i.test(err));
await db.exec(`insert into public.output_releases (id,release_date,line_id,product_id,released_quantity,data_source,idempotency_key) values ('OR3','2026-12-10','L1','P2',250,'MANUAL_ENTRY','key-2')`);
ok('a genuinely different release on the same date and line is allowed', true);
// 6. two sessions for the same line, shift and day are still allowed (no constraint)
await db.exec(`insert into public.production_sessions (id,date,shift_id,line_id) values ('PS2','2026-12-10','S1','L1')`);
ok('a second session for the same date, line and shift is still allowed', true, '(no unique constraint was added)');
// 7. deactivation still works, and history stays readable
await db.exec(`update public.lines set active=false where id='L1'`);
const stillThere = (await db.query(`select count(*)::int c from public.productions where line_id='L1'`)).rows[0].c;
ok('deactivating a referenced line works and leaves its history intact', stillThere === 2, `productions=${stillThere}`);
// 8. a mapping row follows its parent, and history does not
await db.exec(`insert into public.lines (id,name,active) values ('L3','Line 3',true)`);
await db.exec(`insert into public.line_products (id,line_id,product_id) values ('LP3','L3','P2')`);
await db.exec(`delete from public.lines where id='L3'`);
const maps = (await db.query(`select count(*)::int c from public.line_products where id='LP3'`)).rows[0].c;
ok('deleting an unused line removes its mapping', maps === 0);
// 9. direct SQL bypasses the UI guard and is still refused - that is the point
err = await blocked(`delete from public.productions where id='PR1'`);
ok('deleting a production row directly is allowed (history is the leaf)', !err);
err = await blocked(`delete from public.lines where id='L1'`);
ok('after deleting one production the line is still protected by the other', !!err);
await db.close();
console.log(failures === 0 ? '\nALL SCENARIOS PASSED' : `\n${failures} SCENARIO(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
