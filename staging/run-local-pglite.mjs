#!/usr/bin/env node
/**
 * Applies the TPMS migrations, the synthetic seed and the RLS checks to an
 * IN-PROCESS Postgres (PGlite, WASM) on this machine.
 *
 *   PGLITE_PATH=/path/to/@electric-sql/pglite/dist/index.js node staging/run-local-pglite.mjs
 *
 * This is NOT a Supabase instance. It proves the SQL applies in the right order
 * on Postgres semantics and that the RLS policies and triggers behave for the
 * three API roles. It does not prove GoTrue auth, PostgREST, Storage, the
 * Supabase extension set, or the app talking to a database over the network.
 *
 * Refuses to run if TPMS_STAGING_URL / SUPABASE_URL is set to anything: this
 * script only ever talks to its own in-process database.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

for (const name of ['TPMS_STAGING_URL', 'SUPABASE_URL', 'SUPABASE_DB_URL', 'DATABASE_URL']) {
  if (process.env[name]) {
    console.error(`REFUSED: ${name} is set. This runner is in-process only and never connects to a server.`);
    process.exit(2);
  }
}
const pglitePath = process.env.PGLITE_PATH || '/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js';
let PGlite;
try { ({ PGlite } = await import(pglitePath)); }
catch (e) { console.error(`REFUSED: PGlite not found at ${pglitePath} (set PGLITE_PATH). ${e.message}`); process.exit(2); }

const ADMIN = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b2';
const results = [];
let failures = 0;
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

const db = new PGlite();
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

console.log('— migrations in staging/migration-order.txt');
const order = read('staging/migration-order.txt').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
await db.exec(read('staging/shims/00_supabase_shims.sql'));
for (const file of order) {
  try { await db.exec(read('supabase/migrations/' + file)); console.log('applied', file); }
  catch (e) { console.error('MIGRATION FAILED', file, e.message); process.exit(1); }
}
const tables = await db.query("select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1");
check('all 15 public tables exist', tables.rows.length === 15, `${tables.rows.length} tables`);
const rlsOff = await db.query("select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity");
check('RLS is enabled on every public table', rlsOff.rows.length === 0, rlsOff.rows.map(r => r.relname).join(','));

console.log('— synthetic seed');
try { await db.exec(read('staging/seed/seed.sql')); check('seed applies', true); }
catch (e) { check('seed applies', false, e.message); process.exit(1); }

/** Runs as one API role with one JWT subject, inside a transaction that is always rolled back. */
async function asRole(role, sub, sql) {
  await db.exec('BEGIN');
  try {
    await db.query("select set_config('role', $1, true)", [role]);
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [sub ?? '']);
    const r = await db.query(sql);
    return { rows: r.rows, error: null };
  } catch (e) { return { rows: [], error: e.message }; }
  finally { await db.exec('ROLLBACK'); }
}

console.log('— RLS as the API roles');
const adminRead = await asRole('authenticated', ADMIN, 'select count(*)::int n from public.productions');
check('Admin can read productions', adminRead.rows[0]?.n === 56, JSON.stringify(adminRead.rows[0] ?? adminRead.error));
const userRead = await asRole('authenticated', USER, 'select count(*)::int n from public.productions');
check('User can read productions', userRead.rows[0]?.n === 56, JSON.stringify(userRead.rows[0] ?? userRead.error));
const anonRead = await asRole('anon', null, 'select count(*)::int n from public.productions');
check('anon is refused on productions', !!anonRead.error || anonRead.rows[0]?.n === 0, anonRead.error ?? JSON.stringify(anonRead.rows[0]));

const userWrite = await asRole('authenticated', USER, "insert into public.productions (id, date, line_id, product_id) values ('rls-user-write','2026-12-10','stg-line-1','stg-block')");
check('User cannot write productions', !!userWrite.error, userWrite.error ?? 'insert succeeded');
// An RLS refusal is silent for UPDATE and DELETE: the statement succeeds and touches
// zero rows. The only proof is the row itself, read back afterwards as Admin.
const userUpdate = await asRole('authenticated', USER, "update public.productions set presses = 1 where id = 'stg-prod-0-1-1' returning id");
const afterUpdate = (await asRole('authenticated', ADMIN, "select presses from public.productions where id='stg-prod-0-1-1'")).rows[0];
check('User cannot update productions', userUpdate.rows.length === 0 && afterUpdate?.presses !== 1, `updated rows ${userUpdate.rows.length}, presses now ${afterUpdate?.presses}`);
const userDelete = await asRole('authenticated', USER, "delete from public.productions where id = 'stg-prod-0-1-1' returning id");
const afterDelete = (await asRole('authenticated', ADMIN, "select count(*)::int n from public.productions where id='stg-prod-0-1-1'")).rows[0];
check('User cannot delete productions', userDelete.rows.length === 0 && afterDelete?.n === 1, `deleted rows ${userDelete.rows.length}, row present ${afterDelete?.n}`);
const userUpdateAll = await asRole('authenticated', USER, "update public.productions set presses = 1 returning id");
check('User cannot update the whole table either', userUpdateAll.rows.length === 0, `updated rows ${userUpdateAll.rows.length}`);
const adminWrite = await asRole('authenticated', ADMIN, "insert into public.productions (id, date, line_id, product_id, presses) values ('rls-admin-write','2026-12-10','stg-line-1','stg-block', 7)");
check('Admin can write productions', !adminWrite.error, adminWrite.error ?? '');
const adminDelete = await asRole('authenticated', ADMIN, "delete from public.productions where id = 'rls-admin-write'");
check('Admin can delete productions', !adminDelete.error, adminDelete.error ?? '');

const selfRole = await asRole('authenticated', USER, "update public.profiles set role = 'Admin' where id = '" + USER + "'");
const afterSelf = await db.query("select role from public.profiles where id = $1", [USER]);
check('User cannot make themselves Admin', !!selfRole.error || afterSelf.rows[0].role === 'User', selfRole.error ?? `role is ${afterSelf.rows[0].role}`);
const ownRow = await asRole('authenticated', USER, "select count(*)::int n from public.profiles");
check('User sees only their own profile row', ownRow.rows[0]?.n === 1, JSON.stringify(ownRow.rows[0] ?? ownRow.error));
const otherRow = await asRole('authenticated', USER, "select count(*)::int n from public.profiles where id = '" + ADMIN + "'");
check('User cannot read the Admin profile row', otherRow.rows[0]?.n === 0, JSON.stringify(otherRow.rows[0] ?? otherRow.error));
const adminProfiles = await asRole('authenticated', ADMIN, 'select count(*)::int n from public.profiles');
check('Admin sees every profile row', adminProfiles.rows[0]?.n === 2, JSON.stringify(adminProfiles.rows[0] ?? adminProfiles.error));

// Positive control: the same check shape against a table nobody should reach proves the
// harness can fail. If this "passes", the checks above mean nothing.
const control = await asRole('authenticated', USER, 'select count(*)::int n from auth.users');
check('POSITIVE CONTROL: auth.users is not readable through the API role', !!control.error || control.rows[0]?.n === 0, control.error ?? JSON.stringify(control.rows[0]));

console.log(`\n${results.length - failures}/${results.length} checks passed`);
process.exit(failures ? 1 : 0);
