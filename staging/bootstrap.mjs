#!/usr/bin/env node
/**
 * Standalone migration bootstrap for a NEW, EMPTY TPMS database.
 *
 *   node staging/bootstrap.mjs --db-url "postgresql://..." --confirmed yes
 *   node staging/bootstrap.mjs --driver pglite --confirmed yes --selftest
 *
 * What it guarantees, in order:
 *   1. the target is verified before anything runs: the production project ref,
 *      any non-loopback http URL and any service-role/secret key are refused;
 *   2. migrations are applied in dependency order (staging/migration-order.txt),
 *      not in filename order;
 *   3. it stops at the first error and leaves that file rolled back;
 *   4. a file already recorded in supabase_migrations.schema_migrations is
 *      skipped, so a re-run cannot apply it twice;
 *   5. each applied file is recorded in supabase_migrations.schema_migrations in
 *      the same shape the Supabase CLI writes (version = filename timestamp), so
 *      a later `supabase db push` sees these migrations as applied instead of
 *      re-applying them onto a non-empty schema;
 *   6. the schema is verified afterwards: 15 public tables, RLS on every one,
 *      the expected policy count, and the auth trigger present.
 *
 * It never touches data, never drops anything, and refuses to run without an
 * explicit confirmation flag.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stagingRefusal, isProductionTarget } from './guard.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const arg = (name, fallback = null) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const flag = name => process.argv.includes('--' + name);

/** Minimal RFC4180 parser for psql --csv output (quoted fields, doubled quotes). */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c === '\r') { /* ignore */ }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const EXPECTED_TABLES = 15;
const EXPECTED_POLICIES = 35;

const dbUrl = arg('db-url') || process.env.TPMS_STAGING_DB_URL || '';
const projectUrl = arg('project-url') || process.env.TPMS_STAGING_URL || '';
const confirmed = (arg('confirmed') || process.env.TPMS_STAGING_CONFIRMED || 'no') === 'yes';
const dryRun = flag('dry-run');
const driver = arg('driver', 'psql');

const migrationFiles = fs.readFileSync(path.join(here, 'migration-order.txt'), 'utf8')
  .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));

function fail(message) { console.error('REFUSED: ' + message); process.exit(2); }

// ── 1. verify the target before anything else ───────────────────────────────
const target = projectUrl || dbUrl;
if (target && isProductionTarget(target)) fail('that is the production project');
if (projectUrl) {
  const refusal = stagingRefusal(projectUrl, process.env.TPMS_STAGING_PUBLISHABLE_KEY);
  if (refusal) fail(refusal);
} else if (dbUrl && !/^postgres(ql)?:\/\//i.test(dbUrl)) {
  fail('--db-url must be a postgres:// connection string');
} else if (!dbUrl && driver !== 'pglite') {
  fail('no target given (--project-url or --db-url)');
}
if (process.env.TPMS_STAGING_PUBLISHABLE_KEY) {
  const keyRefusal = stagingRefusal('https://staging.invalid', process.env.TPMS_STAGING_PUBLISHABLE_KEY);
  if (keyRefusal && /secret|service-role|production/.test(keyRefusal)) fail(keyRefusal);
}
if (!dryRun && !confirmed) fail('TPMS_STAGING_CONFIRMED is not "yes": read the target project ref yourself, then confirm.');
if (driver === 'psql' && !dbUrl) fail('no --db-url (or TPMS_STAGING_DB_URL) given');

console.log(`target   ${projectUrl || '(local)'}`);
console.log(`driver   ${driver}`);
console.log(`order    ${migrationFiles.length} files from staging/migration-order.txt`);
if (dryRun) {
  for (const f of migrationFiles) console.log('would apply ' + f);
  process.exit(0);
}

// ── driver: one connection, one executor per file ──────────────────────────
let exec, query, close;
if (driver === 'pglite') {
  const pglitePath = process.env.PGLITE_PATH || '/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js';
  const { PGlite } = await import(pglitePath);
  // PGLITE_DIR keeps the database on disk so a re-run can prove the history skip.
  const dir = process.env.PGLITE_DIR;
  const db = dir ? new PGlite(dir) : new PGlite();
  exec = async sql => db.exec(sql);
  query = async (sql, params = []) => (await db.query(sql, params)).rows;
  close = async () => db.close();
} else {
  const psql = (sql, opts = {}) => execFileSync('psql', ['--no-psqlrc', '--quiet', '-v', 'ON_ERROR_STOP=1', '--dbname', dbUrl, ...(opts.csv ? ['--csv'] : ['--tuples-only', '--no-align']), '-c', sql], { encoding: 'utf8' });
  exec = async sql => { psql(sql); };
  // Rows come back keyed by column name, the same shape the PGlite driver returns.
  // The old version returned { line } and every caller reading row.n saw undefined.
  query = async sql => {
    const out = psql(sql, { csv: true });
    const rows = parseCsv(out);
    const header = rows.shift() || [];
    return rows.map(cells => Object.fromEntries(header.map((h, i) => [h, cells[i]])));
  };
  close = async () => undefined;
}

const HISTORY = 'supabase_migrations.schema_migrations';
const name = file => file.replace(/^\d+_/, '').replace(/\.sql$/, '');
// The Supabase CLI keys its history on the timestamp prefix. Three of the TPMS
// files share the prefix 20260902, so keying on the prefix alone would record
// one of them and silently lose the other two. A unique timestamp keeps the
// CLI's shape; a shared one is recorded as <timestamp>_<name> and reported,
// because a project whose history holds that form cannot use `supabase db push`
// blindly and must be deployed with this script.
const stamps = migrationFiles.map(f => f.split('_')[0]);
const duplicated = stamps.filter((v, i) => stamps.indexOf(v) !== i);
if (duplicated.length) {
  console.warn(`WARNING  these timestamps are shared by more than one migration: ${[...new Set(duplicated)].join(', ')}`);
  console.warn('         their history entries are recorded as <timestamp>_<name>; deploy this project with this script, not `supabase db push`.');
}
const version = file => (stamps.filter(v => v === file.split('_')[0]).length > 1 ? file.replace(/\.sql$/, '') : file.split('_')[0]);

try {
  // ── 2. the history table, in the shape the Supabase CLI uses ──────────────
  await exec('create schema if not exists supabase_migrations');
  await exec(`create table if not exists ${HISTORY} (version text primary key, statements text[], name text)`);
  // A hosted Supabase project already has auth.users. A plain Postgres does not,
  // and the RLS migration needs it, so the local shim is applied only when asked
  // for explicitly and never on a target that already has the auth schema.
  const hasAuth = (await query("select count(*)::int as n from information_schema.schemata where schema_name='auth'"))[0]?.n > 0;
  if (!hasAuth) {
    if (!flag('with-shims')) {
      fail('this target has no auth schema (it is a plain Postgres, not a Supabase project). Re-run with --with-shims to apply staging/shims/00_supabase_shims.sql locally. Never use --with-shims on a hosted project.');
    }
    await exec(fs.readFileSync(path.join(here, 'shims/00_supabase_shims.sql'), 'utf8'));
    console.log('applied  shims/00_supabase_shims.sql (local plain Postgres only)');
  }
  const applied = new Set((await query(`select version from ${HISTORY}`)).map(r => r.version));

  for (const file of migrationFiles) {
    if (applied.has(version(file))) { console.log(`skip     ${file} (already recorded)`); continue; }
    const sql = fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8');
    // Each migration file carries its own BEGIN/COMMIT, so a failure inside it
    // rolls that file back whole and nothing partial is left behind. A file
    // without one is reported, because then it cannot be atomic.
    if (!/^\s*(--[^\n]*\n\s*)*begin/im.test(sql)) console.warn(`WARNING  ${file} has no BEGIN; it cannot roll back as a unit`);
    try {
      await exec(sql);
      await exec(`insert into ${HISTORY} (version, name) values ('${version(file)}', '${name(file)}') on conflict (version) do nothing`);
      console.log(`applied  ${file}`);
    } catch (e) {
      try { await exec('rollback'); } catch { /* the file already rolled itself back */ }
      console.error(`FAILED   ${file}\n         ${String(e.message).split('\n')[0]}`);
      console.error('         stopped at the first error; nothing after this file was applied.');
      process.exit(1);
    }
  }

  // ── 3. verify the result ──────────────────────────────────────────────────
  const count = async sql => Number((await query(sql))[0]?.n ?? (await query(sql))[0]?.count ?? 0);
  const tables = await count("select count(*)::int as n from information_schema.tables where table_schema='public' and table_type='BASE TABLE'");
  const noRls = await count("select count(*)::int as n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity");
  const policies = await count("select count(*)::int as n from pg_policies where schemaname='public'");
  const trigger = await count("select count(*)::int as n from pg_trigger where tgname='on_auth_user_created'");
  const history = (await query(`select count(*)::int as n from ${HISTORY}`))[0]?.n;
  const problems = [];
  if (tables !== EXPECTED_TABLES) problems.push(`public tables ${tables}, expected ${EXPECTED_TABLES}`);
  if (noRls !== 0) problems.push(`${noRls} public table(s) without RLS`);
  if (policies !== EXPECTED_POLICIES) problems.push(`policies ${policies}, expected ${EXPECTED_POLICIES}`);
  if (trigger !== 1) problems.push('auth user trigger missing');
  console.log(`\ntables ${tables}/${EXPECTED_TABLES}  policies ${policies}/${EXPECTED_POLICIES}  rls gaps ${noRls}  history ${history}/${migrationFiles.length}`);
  if (problems.length) { console.error('VERIFY FAILED: ' + problems.join('; ')); process.exit(1); }
  console.log('bootstrap complete and verified');
} finally {
  await close();
}
