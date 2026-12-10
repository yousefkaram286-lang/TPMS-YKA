#!/usr/bin/env node
/**
 * The guard against pointing anything at the production project.
 *
 * It refuses, loudly and with a non-zero exit:
 *   - the production project ref or URL, in any form (http, ws, with or without a path)
 *   - a URL that is not https, or that carries a service-role/secret key
 *   - a staging run that has no explicit staging project ref set
 *
 * Used by the runners and runnable by hand before a migration:
 *   node staging/guard.mjs --url https://<ref>.supabase.co
 *   node staging/guard.mjs --selftest      (proves the guard can refuse)
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { SUPABASE_PROJECT_REF, SUPABASE_URL, REDACTED_PLACEHOLDER } = require(path.resolve(here, '../security/app-config.cjs'));

export const PRODUCTION_REF = SUPABASE_PROJECT_REF;
export const PRODUCTION_URL = SUPABASE_URL;

/** True when the value names the production project, however it is spelled. */
export function isProductionTarget(value) {
  if (!value) return false;
  const text = String(value).trim().toLowerCase();
  if (text.includes(PRODUCTION_REF)) return true;
  if (text.includes(REDACTED_PLACEHOLDER.toLowerCase())) return true;
  // A bare ref, a ref with a trailing dot or slash, or the project's own hostname.
  return text.replace(/^https?:\/\//, '').replace(/^wss?:\/\//, '').split(/[/?#]/)[0].split('.')[0] === PRODUCTION_REF;
}

/** Returns null when the target is usable for staging, or the reason it is refused. */
export function stagingRefusal(url, key) {
  if (!url) return 'no staging URL given';
  if (isProductionTarget(url)) return 'that is the production project';
  let parsed;
  try { parsed = new URL(url); } catch { return 'not a URL: ' + url; }
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    return 'staging must be https (http only on loopback), got ' + parsed.protocol;
  }
  if (key) {
    if (isProductionTarget(key)) return 'the key is the production key';
    const k = String(key);
    if (k.startsWith('sb_secret_') || k.startsWith('service_role')) return 'a secret/service-role key must never reach a browser or a runner';
    const payload = k.split('.')[1];
    if (payload) {
      try {
        const claims = JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
        if (claims.role === 'service_role') return 'the key is a service_role JWT';
        if (claims.ref && claims.ref === PRODUCTION_REF) return 'the key belongs to the production project';
      } catch { /* not a JWT: a publishable key, which is fine */ }
    }
  }
  return null;
}

// Only act as a CLI when run directly; importing this module (bootstrap.mjs does)
// must not execute a check or exit the process.
const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
const args = invokedDirectly ? process.argv.slice(2) : [];
if (invokedDirectly && args[0] === '--selftest') {
  const cases = [
    ['production URL', 'https://' + PRODUCTION_REF + '.supabase.co', true],
    ['production URL with path', 'https://' + PRODUCTION_REF + '.supabase.co/rest/v1/', true],
    ['production ref bare', PRODUCTION_REF, true],
    ['production realtime', 'wss://' + PRODUCTION_REF + '.supabase.co/realtime/v1', true],
    ['production URL uppercase', ('HTTPS://' + PRODUCTION_REF.toUpperCase() + '.SUPABASE.CO'), true],
    ['staging project', 'https://stagingref000000000000.supabase.co', false],
    ['local supabase', 'http://127.0.0.1:54321', false]
  ];
  let bad = 0;
  for (const [name, url, shouldRefuse] of cases) {
    const refused = stagingRefusal(url, null) !== null;
    // A local http URL is refused for the scheme, which is also a refusal, so only
    // the production cases are asserted to be refused for being production.
    const production = isProductionTarget(url);
    const ok = production === shouldRefuse && (shouldRefuse ? refused : !refused);
    if (!ok) bad++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: production=${production} refused=${refused}`);
  }
  const keyRefusal = stagingRefusal('https://stagingref000000000000.supabase.co', 'sb_secret_abcdef');
  const keyOk = keyRefusal !== null;
  if (!keyOk) bad++;
  console.log(`${keyOk ? 'PASS' : 'FAIL'}  a secret key is refused (${keyRefusal})`);
  console.log(bad ? `\n${bad} guard case(s) FAILED` : '\nguard behaves as intended');
  process.exit(bad ? 1 : 0);
}

if (!invokedDirectly) { /* imported as a module */ }
else {
const i = args.indexOf('--url');
const url = i >= 0 ? args[i + 1] : process.env.TPMS_STAGING_URL;
const j = args.indexOf('--key');
const key = j >= 0 ? args[j + 1] : process.env.TPMS_STAGING_PUBLISHABLE_KEY;
const refusal = stagingRefusal(url, key);
if (refusal) { console.error('REFUSED: ' + refusal); process.exit(1); }
console.log('OK: ' + url + ' is not the production project (' + PRODUCTION_REF + ')');
}
