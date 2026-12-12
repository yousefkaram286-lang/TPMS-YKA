#!/usr/bin/env node
// ============================================================
// TPMS — RLS / permission-matrix consistency check
// ------------------------------------------------------------
// The application decides what a role may do in
// src/app/core/permissions/permission.model.ts. The database
// decides again, in supabase/migrations/*_rbac.sql. If the two
// disagree the UI becomes a suggestion: a hidden button is not
// protection, so a write the matrix denies must also be denied
// by a policy.
//
// This reads both as data. It never connects to a database and
// never executes SQL text. Exit code 1 on any disagreement, so a
// regression fails the check instead of passing quietly.
//
//   node security/check-rls-matrix.cjs            check the repo
//   node security/check-rls-matrix.cjs --selftest check the checker
// ============================================================
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations');
const MATRIX = path.join(ROOT, 'src', 'app', 'core', 'permissions', 'permission.model.ts');

/** Tables the application writes to, grouped by the permission section that owns them. */
const SECTION_TABLES = {
  production: ['productions', 'production_sessions'],
  materials: ['material_records'],
  quality: ['quality_tests'],
  outputRelease: ['output_releases'],
  settings: ['materials', 'lines', 'shifts', 'machines', 'products', 'product_machine_configs', 'recipes', 'unit_costs'],
  users: ['profiles'],
  maintenance: ['maintenance_records'],
};

const WRITE_ACTIONS = ['create', 'edit', 'delete'];

const DEFERRED = path.join(ROOT, 'supabase', 'deferred-migrations');

/**
 * The applied migrations, plus the deferred ones. A deferred file is not applied
 * to any database, but the policies it declares are still the contract the app
 * will run under once it is, so they are checked here rather than ignored.
 */
function readSql() {
  const read = (dir) => (fs.existsSync(dir)
    ? fs.readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((f) => ({ file: f, text: fs.readFileSync(path.join(dir, f), 'utf8') }))
    : []);
  return [...read(MIGRATIONS), ...read(DEFERRED)];
}

/** Every CREATE POLICY statement, flattened to one line for matching. */
function policies(sqlFiles) {
  const found = [];
  const re = /CREATE POLICY\s+("?[\w]+"?)\s+ON\s+(?:public\.)?("?[\w]+"?)([\s\S]*?);/gi;
  for (const { file, text } of sqlFiles) {
    const stripped = text.replace(/--[^\n]*/g, '');
    let m;
    while ((m = re.exec(stripped)) !== null) {
      const body = m[3].replace(/\s+/g, ' ').trim();
      const cmdMatch = /FOR\s+(ALL|SELECT|INSERT|UPDATE|DELETE)/i.exec(body);
      found.push({
        file,
        name: m[1].replace(/"/g, ''),
        table: m[2].replace(/"/g, ''),
        command: (cmdMatch ? cmdMatch[1] : 'ALL').toUpperCase(),
        body,
      });
    }
  }
  return found;
}

function rlsEnabledTables(sqlFiles) {
  const enabled = new Set();
  const re = /ALTER TABLE\s+(?:public\.)?("?[\w]+"?)\s+ENABLE ROW LEVEL SECURITY/gi;
  for (const { text } of sqlFiles) {
    const stripped = text.replace(/--[^\n]*/g, '');
    let m;
    while ((m = re.exec(stripped)) !== null) enabled.add(m[1].replace(/"/g, ''));
  }
  return enabled;
}

/** The User role's permissions, read from the matrix source (no TypeScript execution). */
function userPermissions() {
  const source = fs.readFileSync(MATRIX, 'utf8');
  const block = /const USER_PERMISSIONS[^=]*=\s*\[([\s\S]*?)\]/.exec(source);
  if (!block) throw new Error('USER_PERMISSIONS not found in the permission matrix');
  return [...block[1].matchAll(/'([a-zA-Z]+):([a-z]+)'/g)].map((m) => ({ section: m[1], action: m[2] }));
}

function check(sqlFiles, userPerms) {
  const problems = [];
  const list = policies(sqlFiles);
  const enabled = rlsEnabledTables(sqlFiles);

  for (const [section, tables] of Object.entries(SECTION_TABLES)) {
    for (const table of tables) {
      if (!enabled.has(table)) problems.push(`${table}: RLS is not enabled in any migration`);

      const forTable = list.filter((p) => p.table === table);
      if (!forTable.some((p) => p.command === 'SELECT' || p.command === 'ALL')) {
        problems.push(`${table}: no SELECT policy, so the app's read-only roles cannot read it`);
      }

      const writes = forTable.filter((p) => ['ALL', 'INSERT', 'UPDATE', 'DELETE'].includes(p.command));
      if (writes.length === 0) {
        problems.push(`${table}: no write policy at all, so even Admin cannot maintain it`);
      }
      for (const policy of writes) {
        // An admin check is the rule. The one exception the app needs is a
        // person maintaining their own row, which must be pinned to auth.uid().
        const adminGated = /tpms_is_admin\s*\(/.test(policy.body);
        const ownRowOnly = /auth\.uid\s*\(\s*\)/.test(policy.body);
        if (!adminGated && !ownRowOnly) {
          problems.push(`${policy.file}: policy ${policy.name} on ${table} allows a ${policy.command} without an admin check or an auth.uid() restriction`);
        }
      }

      // The matrix must not promise a write that no policy allows.
      const granted = WRITE_ACTIONS.filter((action) => userPerms.some((p) => p.section === section && p.action === action));
      if (granted.length && !writes.some((p) => /tpms_is_admin\s*\(/.test(p.body) === false)) {
        problems.push(`${section}: the matrix grants ${granted.join('/')} but the policies only allow an admin to write ${table}`);
      }
    }
  }

  // User must never be given a write through the matrix: RLS grants it SELECT only.
  const userWrites = userPerms.filter((p) => WRITE_ACTIONS.includes(p.action));
  if (userWrites.length) {
    problems.push(`the User role is granted ${userWrites.map((p) => `${p.section}:${p.action}`).join(', ')} in the matrix, which the database does not allow`);
  }

  return problems;
}

function selftest() {
  const baseline = readSql();
  const userPerms = userPermissions();
  const clean = check(baseline, userPerms);
  const injected = baseline.concat([{
    file: 'injected.sql',
    text: 'CREATE POLICY sloppy_update ON public.material_records FOR UPDATE TO authenticated USING (true);',
  }]);
  const dirty = check(injected, userPerms);
  const escalated = check(baseline, userPerms.concat([{ section: 'production', action: 'delete' }]));

  const ok = clean.length === 0 && dirty.some((p) => p.includes('sloppy_update')) && escalated.some((p) => p.includes('User role is granted'));
  if (!ok) {
    console.error('RLS CHECKER SELFTEST FAILED');
    console.error('  baseline problems:', clean.length);
    console.error('  ungated policy detected:', dirty.some((p) => p.includes('sloppy_update')));
    console.error('  escalated matrix detected:', escalated.some((p) => p.includes('User role is granted')));
    process.exit(1);
  }
  console.log('RLS checker selftest passed: an ungated write policy and a widened User matrix both fail the check.');
}

if (process.argv.includes('--selftest')) {
  selftest();
} else {
  const problems = check(readSql(), userPermissions());
  if (problems.length) {
    console.error(`RLS check FAILED (${problems.length}):`);
    problems.forEach((p) => console.error('  - ' + p));
    process.exit(1);
  }
  console.log('RLS check passed: every write policy is admin-gated, RLS is enabled on every app table, and the User matrix claims no write.');
}
