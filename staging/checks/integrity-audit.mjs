/**
 * Read-only integrity audit for the operating tables.
 *
 * Reports orphans, duplicate mappings, duplicate submissions and rows a future
 * unique constraint would refuse. It never writes: no delete, no update, no
 * auto-linking to a guessed value. Run it against a copy of a real database
 * before applying supabase/deferred-migrations/20261212_relationship_constraints.sql.
 *
 * Usage: node staging/checks/integrity-audit.mjs [--db path]
 * Default: a fresh in-process Postgres with the migrations and the synthetic seed.
 */
const { PGlite } = await import('/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js');
import fs from 'node:fs';
const root = process.env.TPMS_ROOT || '/tmp/port';
const arg = process.argv.indexOf('--db');
const db = arg > 0 ? new PGlite(process.argv[arg + 1]) : new PGlite();
if (arg < 0) {
  await db.exec(fs.readFileSync(`${root}/staging/shims/00_supabase_shims.sql`, 'utf8'));
  for (const f of fs.readFileSync(`${root}/staging/migration-order.txt`, 'utf8').split('\n').filter(l => l && !l.startsWith('#'))) {
    await db.exec(fs.readFileSync(`${root}/supabase/migrations/${f}`, 'utf8'));
  }
}
const scans = fs.readFileSync(`${root}/supabase/deferred-migrations/20261212_conflict_scans.sql`, 'utf8')
  .split(/;\s*\n/).map(s => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
let index = 0;
for (const scan of scans) {
  index++;
  const label = `scan ${index}`;
  let result;
  try {
    result = await db.query(scan);
  } catch (error) {
    // A scan can name a column the deferred migration adds (idempotency_key).
    // Say so instead of pretending the check ran and found nothing.
    console.log(`${label}: skipped - ${String(error.message).split('\n')[0]}`);
    continue;
  }
  const rows = result.rows ?? [];
  if (rows.length === 0) { console.log(`${label}: nothing to report`); continue; }
  console.log(`${label}: ${rows.length} row(s)`);
  for (const row of rows.slice(0, 20)) console.log('   ', JSON.stringify(row));
  if (rows.length > 20) console.log(`    ... ${rows.length - 20} more`);
}
await db.close();
console.log('\nread-only: nothing was deleted, changed or linked');
