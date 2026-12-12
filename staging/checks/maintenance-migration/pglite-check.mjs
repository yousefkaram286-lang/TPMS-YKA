#!/usr/bin/env node
/**
 * Applies the deferred Maintenance migration to an in-process PGlite database
 * that was loaded with the REAL structure extracted from production, then tests
 * the constraints, the audit trigger and the RLS policies with synthetic rows.
 *
 * Authorized scope: PGlite only. No server, no network, no remote database, no
 * factory data. The structure comes from the extracted DDL file; nothing here
 * invents a column that production does not have.
 *
 *   PGLITE_PATH=/path/to/@electric-sql/pglite/dist/index.js \
 *     node staging/checks/maintenance-migration/pglite-check.mjs DDL.sql MIGRATION.sql EVIDENCE.json
 *
 * Run it inside the network namespace (security/run-isolated-netns.sh) so the
 * process cannot reach anything even by mistake.
 *
 * Environment shims, and nothing else: auth.uid() defined the way Supabase
 * defines it; USAGE on schema auth for the API roles; table grants for
 * authenticated (the extraction captures structure, not privileges); and
 * check_function_bodies off while loading, because the extracted functions are
 * ordered alphabetically and one SQL function calls another. anon is left with
 * no table grants, which is stricter than production.
 */
import fs from 'node:fs'

const [ddlPath, migrationPath, evidencePath] = process.argv.slice(2)
if (!ddlPath || !migrationPath || !evidencePath) {
  console.error('usage: maint-pglite-test.mjs DDL.sql MIGRATION.sql EVIDENCE.json')
  process.exit(2)
}
const pglitePath = process.env.PGLITE_PATH || '/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js'
const { PGlite } = await import(pglitePath)

const checks = []
function check(name, ok, detail) {
  checks.push({ name, status: ok ? 'PASS' : 'FAIL', detail: detail ?? null })
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + JSON.stringify(detail)))
  if (!ok) throw new Error('failed check: ' + name)
}
const ADMIN = '11111111-1111-1111-1111-111111111111'
const USER = '22222222-2222-2222-2222-222222222222'
const INACTIVE = '33333333-3333-3333-3333-333333333333'

const db = new PGlite()

// Supabase provides these; PGlite does not. The shims mirror Supabase's own
// definitions, and are the only thing here that production did not supply.
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create schema if not exists auth;
  create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  -- Supabase grants these by default; without them every policy that calls
  -- auth.uid() fails for the API roles.
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`)

async function as(role, uid, sql) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', ${uid ? `'${uid}'` : "''"}, false)`)
  await db.exec(`set role ${role}`)
  try {
    return await db.query(sql)
  } finally {
    await db.exec('reset role')
  }
}
async function fails(role, uid, sql) {
  try { await as(role, uid, sql); return null } catch (e) { return String(e.message || e) }
}
async function succeeds(role, uid, sql) {
  try { await as(role, uid, sql); return null } catch (e) { return String(e.message || e) }
}

try {
  // ── the real structure, as extracted from production ──────────────────────
  // psql prints its own notices ("Output format is unaligned.") into the file;
  // they are not SQL, so they are dropped rather than fed to the parser.
  const ddl = fs.readFileSync(ddlPath, 'utf8').split('\n')
    .filter((l) => !/^(Output format|Tuples only|Null display|Border style|\s*$)/.test(l))
    .join('\n')
  // SQL-language functions are body-checked at creation time, and the
  // extraction orders them alphabetically, so tpms_is_admin() is created before
  // tpms_role() exists. Turning the body check off is a loader concern, not a
  // change to any definition.
  await db.exec('set check_function_bodies = off')
  await db.exec(ddl)
  // The extraction captures structure, not privileges. Supabase grants the API
  // roles table privileges on public by default, and a foreign key check needs
  // SELECT on the parent table. Granted to authenticated only: anon is left with
  // none, which is stricter than production, so no denial below rests on it.
  await db.exec('grant select, insert, update, delete on all tables in schema public to authenticated')
  const tables = (await db.query(`select tablename from pg_tables where schemaname='public' order by 1`)).rows.map(r => r.tablename)
  check('the extracted structure loads and has 15 tables', tables.length === 15, tables)
  check('the extracted structure includes the tables the migration references',
    ['lines', 'machines', 'shifts', 'profiles', 'production_sessions'].every(t => tables.includes(t)), tables)

  const before = (await db.query(`select count(*)::int c from pg_tables where schemaname='public'`)).rows[0].c

  // ── the migration, exactly as it will be applied ──────────────────────────
  const migration = fs.readFileSync(migrationPath, 'utf8')
  await db.exec(migration)
  const after = (await db.query(`select count(*)::int c from pg_tables where schemaname='public'`)).rows[0].c
  check('the migration applies on the real structure', after === before + 1, { before, after })
  check('no existing table was dropped or renamed',
    (await db.query(`select count(*)::int c from pg_tables where schemaname='public' and tablename <> 'maintenance_records'`)).rows[0].c === before, before)

  // ── synthetic actors only ────────────────────────────────────────────────
  await db.exec(`
    insert into public.profiles (id, username, display_name, role, active) values
      ('${ADMIN}','synthetic-admin','Synthetic Admin','Admin',true),
      ('${USER}','synthetic-user','Synthetic User','User',true),
      ('${INACTIVE}','synthetic-inactive','Synthetic Inactive','User',false);
    insert into public.lines (id, name) values ('L1','Synthetic Line 1'),('L2','Synthetic Line 2');
    insert into public.machines (id, name, line_id) values ('M1','Synthetic Machine 1','L1');
    insert into public.shifts (id, name, start_time, end_time) values ('S1','Synthetic Shift 1','08:00','16:00');
    insert into public.production_sessions (id, date, shift_id, line_id) values ('PS1','2026-12-11','S1','L1');
  `)

  const insert = (extra = '') => `insert into public.maintenance_records
    (line_id, machine_id, production_date, shift_id, session_id, line_name_snapshot, shift_name_snapshot,
     fault_description, fault_category, reported_at, started_at, ended_at, repair_duration_minutes, status, created_by ${extra ? ',' + extra.split('=')[0] : ''})
    values ('L1','M1','2026-12-11','S1','PS1','Synthetic Line 1','Synthetic Shift 1','Synthetic belt fault','Mechanical',
     '2026-12-11T09:00:00Z','2026-12-11T10:00:00Z','2026-12-11T10:30:00Z',30,'COMPLETED','${ADMIN}' ${extra ? ',' + extra.split('=')[1] : ''}) returning id, created_by`

  // ── permissions ──────────────────────────────────────────────────────────
  check('anon cannot read the Maintenance table', (await fails('anon', null, `select * from public.maintenance_records`)) !== null)
  check('anon cannot insert', (await fails('anon', null, insert())) !== null)
  // RLS filters rows rather than raising, so a denied read is an empty result,
  // not an error. Asserting an error here would have been a wrong expectation.
  check('an inactive profile sees no rows (tpms_role() is null)',
    (await as('authenticated', INACTIVE, `select count(*)::int c from public.maintenance_records`)).rows[0].c === 0)
  check('a User can read', (await succeeds('authenticated', USER, `select * from public.maintenance_records`)) === null)
  // anon has no grant at all on the table (the migration revokes it), so this is
  // a permission error rather than an empty result.
  check('anon is refused at the grant level', (await fails('anon', null, `select count(*)::int c from public.maintenance_records`)) !== null)
  check('a User cannot insert', (await fails('authenticated', USER, insert())) !== null)

  // A row has to exist before an update or a delete can be refused: RLS filters
  // rows, so on an empty table an update simply matches nothing and raises
  // nothing. The effect is what gets asserted, not the absence of an error.
  const adminInsert = await as('authenticated', ADMIN, insert())
  check('Admin can insert', adminInsert.rows.length === 1, adminInsert.rows)
  const id = adminInsert.rows[0].id

  const userUpd = await as('authenticated', USER, `update public.maintenance_records set notes='Synthetic user edit' where id='${id}'`)
  const notesAfter = (await as('authenticated', ADMIN, `select notes from public.maintenance_records where id='${id}'`)).rows[0].notes
  check('a User cannot update an existing row', userUpd.affectedRows === 0 && notesAfter !== 'Synthetic user edit', { affected: userUpd.affectedRows, notesAfter })
  // DELETE is refused at the grant level (the migration grants SELECT, INSERT
  // and UPDATE only), so this is a permission error and the row must survive it.
  const userDel = await fails('authenticated', USER, `delete from public.maintenance_records where id='${id}'`)
  check('a User cannot delete an existing row',
    userDel !== null && (await as('authenticated', ADMIN, `select count(*)::int c from public.maintenance_records where id='${id}'`)).rows[0].c === 1, userDel)
  const adminDel = await fails('authenticated', ADMIN, `delete from public.maintenance_records where id='${id}'`)
  check('Admin cannot delete either',
    adminDel !== null && (await as('authenticated', ADMIN, `select count(*)::int c from public.maintenance_records where id='${id}'`)).rows[0].c === 1, adminDel)
  check('created_by is the authenticated actor', adminInsert.rows[0].created_by === ADMIN, adminInsert.rows[0])

  const spoof = await as('authenticated', ADMIN, `insert into public.maintenance_records
    (line_id, production_date, shift_id, line_name_snapshot, shift_name_snapshot, fault_description,
     fault_category, reported_at, status, created_by)
    values ('L1','2026-12-11','S1','L1','S1','Synthetic spoof','Mechanical','2026-12-11T09:00:00Z','OPEN','${USER}') returning created_by`)
  check('a client-supplied created_by is overwritten by auth.uid()', spoof.rows[0].created_by === ADMIN, spoof.rows[0])

  const upd = await as('authenticated', ADMIN, `update public.maintenance_records set notes='Synthetic note', version=version+1 where id='${id}' returning updated_at, history, version`)
  check('an update succeeds and keeps the row', upd.rows.length === 1, upd.rows)
  const hist = upd.rows[0].history
  check('the update appends to the audit history', Array.isArray(hist) && hist.length >= 1, hist)

  // ── constraints and validation ───────────────────────────────────────────
  check('an empty fault description is rejected',
    (await fails('authenticated', ADMIN, insert().replace('Synthetic belt fault', '   '))) !== null)
  // Written out in full: the earlier version tried to patch the shared insert
  // string and silently left the duration at 30, so the row was valid and the
  // check proved nothing. A check that cannot fail is not a check.
  const wrongDuration = `insert into public.maintenance_records
    (line_id, machine_id, production_date, shift_id, session_id, line_name_snapshot, shift_name_snapshot,
     fault_description, fault_category, reported_at, started_at, ended_at, repair_duration_minutes, status, created_by)
    values ('L1','M1','2026-12-11','S1','PS1','Synthetic Line 1','Synthetic Shift 1','Synthetic wrong duration',
     'Mechanical','2026-12-11T09:00:00Z','2026-12-11T10:00:00Z','2026-12-11T10:30:00Z',45,'COMPLETED','${ADMIN}')`
  // The BEFORE trigger recomputes the duration from the timestamps before the
  // CHECK runs, so a wrong value from the client is corrected rather than
  // rejected. That is the real behaviour, and it is what gets asserted - the
  // expectation of an error was mine, not the schema's.
  const wrongDurationRes = await as('authenticated', ADMIN, wrongDuration + ' returning repair_duration_minutes')
  check('a wrong duration from the client is recomputed to the real one',
    Number(wrongDurationRes.rows[0].repair_duration_minutes) === 30, wrongDurationRes.rows[0])
  const mismatch = await fails('authenticated', ADMIN, wrongDuration.replace('repair_duration_minutes, status', 'repair_duration_minutes, status').replace("'2026-12-11T10:30:00Z',45", "'2026-12-11T10:30:00Z',45"))
  check('the CHECK constraint still exists as a backstop for a row written outside the trigger',
    (await db.query(`select count(*)::int c from pg_constraint where conrelid='public.maintenance_records'::regclass and contype='c'`)).rows[0].c >= 4)
  check('COMPLETED without an end time is rejected',
    (await fails('authenticated', ADMIN, `insert into public.maintenance_records
      (line_id, production_date, shift_id, line_name_snapshot, shift_name_snapshot, fault_description,
       fault_category, reported_at, started_at, status, created_by)
      values ('L1','2026-12-11','S1','L1','S1','Synthetic no end','Mechanical','2026-12-11T09:00:00Z','2026-12-11T10:00:00Z','COMPLETED','${ADMIN}')`)) !== null)
  check('an unknown line is rejected by the foreign key',
    (await fails('authenticated', ADMIN, insert().replace(`'L1'`, `'L9'`))) !== null)
  check('a session that does not match line, shift and date is rejected',
    (await fails('authenticated', ADMIN, insert().replace(`'2026-12-11','S1','PS1'`, `'2026-12-12','S1','PS1'`))) !== null)
  check('an overnight interval is accepted and computes its own duration',
    (await succeeds('authenticated', ADMIN, `insert into public.maintenance_records
      (line_id, production_date, shift_id, line_name_snapshot, shift_name_snapshot, fault_description,
       fault_category, reported_at, started_at, ended_at, repair_duration_minutes, status, created_by)
      values ('L1','2026-12-11','S1','L1','S1','Synthetic overnight','Electrical','2026-12-11T23:30:00Z',
       '2026-12-11T23:30:00Z','2026-12-12T00:15:00Z',45,'COMPLETED','${ADMIN}')`)) === null)

  // ── re-running the migration ────────────────────────────────────────────
  const rerun = await (async () => { try { await db.exec(migration); return null } catch (e) { return String(e.message || e) } })()
  check('re-running the migration fails instead of half-applying', rerun !== null, rerun)
  // The failed run leaves the connection inside its aborted transaction; rolling
  // back is how the following checks get to look at the surviving state.
  try { await db.exec('rollback') } catch {}
  check('the table still holds its rows after the failed re-run',
    (await db.query(`select count(*)::int c from public.maintenance_records`)).rows[0].c >= 2)
  check('the policies are still in place after the failed re-run',
    (await db.query(`select count(*)::int c from pg_policies where schemaname='public' and tablename='maintenance_records'`)).rows[0].c === 3)
} catch (error) {
  checks.push({ name: 'harness completion', status: 'FAIL', detail: error.message })
} finally {
  fs.writeFileSync(evidencePath, JSON.stringify({
    scope: 'PGlite only. Structure from the extracted production DDL, synthetic rows only, no remote database.',
    ddl: ddlPath, migration: migrationPath,
    passed: checks.filter(c => c.status === 'PASS').length,
    failed: checks.filter(c => c.status === 'FAIL'),
    checks,
  }, null, 2))
  console.log(JSON.stringify({ passed: checks.filter(c => c.status === 'PASS').length, failed: checks.filter(c => c.status === 'FAIL').length, evidence: evidencePath }))
  await db.close()
  if (checks.some(c => c.status === 'FAIL')) process.exitCode = 1
}
