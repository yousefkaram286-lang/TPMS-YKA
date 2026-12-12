'use strict';
// Static safety contract only. This never opens a database or executes SQL.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const repo = path.resolve(__dirname, '..');
// The file must live in the deferred folder, never in the applied one: a file in
// supabase/migrations is what `supabase db push` would apply to production.
const applied = path.join(repo, 'supabase/migrations');
if (fs.existsSync(applied) && fs.readdirSync(applied).some(n => n.endsWith('_maintenance_records.sql'))) {
  console.error('FAIL: the Maintenance migration is in supabase/migrations; move it to supabase/deferred-migrations');
  process.exit(1);
}
const names = fs.readdirSync(path.join(repo, 'supabase/deferred-migrations')).filter(n => n.endsWith('_maintenance_records.sql'));
assert.equal(names.length, 1);
const sql = fs.readFileSync(path.join(repo, 'supabase/deferred-migrations', names[0]), 'utf8');
const statements = sql.replace(/--[^\n]*/g, '');
const checks = {
  deferred: /DEFERRED \/ UNAPPLIED/.test(sql), transaction: /BEGIN;[\s\S]*COMMIT;/.test(statements),
  rls: /ALTER TABLE public\.maintenance_records ENABLE ROW LEVEL SECURITY/.test(statements),
  revoke: /REVOKE ALL ON TABLE public\.maintenance_records FROM anon, authenticated/.test(statements),
  minimalGrant: /GRANT SELECT, INSERT, UPDATE ON TABLE public\.maintenance_records TO authenticated/.test(statements),
  noDelete: !/GRANT[^;]*DELETE|FOR DELETE/.test(statements),
  adminInsert: /FOR INSERT TO authenticated\s+WITH CHECK \(public\.tpms_is_admin\(\)\)/.test(statements),
  adminUpdate: /FOR UPDATE TO authenticated\s+USING \(public\.tpms_is_admin\(\)\) WITH CHECK \(public\.tpms_is_admin\(\)\)/.test(statements),
  invoker: /SECURITY INVOKER SET search_path = ''/.test(statements) && !/SECURITY DEFINER/.test(statements),
  references: ['lines','shifts','machines'].every(t => statements.includes(`REFERENCES public.${t}(id) ON DELETE RESTRICT`)),
  historicalSession: !statements.includes('REFERENCES public.production_sessions')
    && statements.includes('FROM public.production_sessions s WHERE s.id=NEW.session_id')
    && statements.includes('IS DISTINCT FROM (OLD.session_id,OLD.line_id,OLD.shift_id,OLD.production_date)'),
  audit: /NEW\.history:=/.test(statements) && /OLD\.history/.test(statements) && /auth\.uid\(\)/.test(statements),
  version: /NEW\.version:=OLD\.version\+1/.test(statements),
  noCompositeUnique: !/UNIQUE\s*\(/.test(statements),
  noLegacyWrite: !/(?:UPDATE|DELETE FROM|ALTER TABLE)\s+public\.(?:productions|production_sessions|lines|machines|shifts|profiles)\b/i.test(statements),
  noFinancialColumns: !/^\s*(?:cost|price|total_cost|unit_cost|stock|inventory)\s+/im.test(statements),
  duration: /NEW\.ended_at-NEW\.started_at/.test(statements),
  machineLine: /id=NEW\.machine_id AND line_id=NEW\.line_id AND active/.test(statements),
  noAutomaticExecution: !/apply_migration|db push|db reset/.test(statements)
};
for (const [name, ok] of Object.entries(checks)) { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); assert.ok(ok, name); }
console.log(`${Object.keys(checks).length}/${Object.keys(checks).length} Maintenance schema safety checks passed; SQL NOT EXECUTED.`);
