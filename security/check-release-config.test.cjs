#!/usr/bin/env node
'use strict';
/**
 * Regression tests for the release gate.
 *
 * Every case that a reviewer called a false pass is here, and each one asserts
 * that the gate exits non-zero. The gate is run as a child process with the same
 * command a release engineer would type, so these tests exercise the real entry
 * point rather than a helper it calls.
 *
 *   npm run test:release-gate
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const appConfig = require('./app-config.cjs');
const { classify } = require('./supabase-key.cjs');

const repo = path.resolve(__dirname, '..');
const gate = path.join(__dirname, 'check-release-config.cjs');
const vectors = JSON.parse(fs.readFileSync(path.join(repo, 'src/app/core/config/supabase-key-vectors.json'), 'utf8'));
const SERVICE_ROLE_JWT = 'header.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature';
const ANON_JWT = 'header.eyJyb2xlIjoiYW5vbiJ9.signature';
const GOOD_KEY = 'sb_publishable_test_key_for_unit_tests_only';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'release-gate-'));

let failures = 0;
let checks = 0;
function check(name, condition, detail) {
  checks += 1;
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

function runGate(args, envKey) {
  const env = { ...process.env };
  if (envKey === undefined) delete env[appConfig.PUBLISHABLE_KEY_ENV];
  else env[appConfig.PUBLISHABLE_KEY_ENV] = envKey;
  const result = spawnSync(process.execPath, [gate, ...args], { env, encoding: 'utf8', cwd: repo });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

function makeDist(name, options = {}) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  const bundle = path.join(dir, 'main-ABC123.js');
  fs.writeFileSync(bundle, `const url = '${appConfig.SUPABASE_URL}';\n`);
  const runtimeTag = '<script src="runtime-config.js"></script>\n';
  const bundleTag = '<script src="main-ABC123.js" type="module"></script>\n';
  const order = options.runtimeAfterBundle ? bundleTag + runtimeTag : runtimeTag + bundleTag;
  const head = options.noRuntimeTag ? bundleTag : order;
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html><body>${head}</body></html>`);
  if (!options.noRuntimeFile) {
    fs.writeFileSync(path.join(dir, 'runtime-config.js'), `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${options.runtimeKey || GOOD_KEY}' };\n`);
  }
  if (options.buildKeyInBundle) fs.appendFileSync(bundle, `const key = '${options.buildKeyInBundle}';\n`);
  return dir;
}

function runtimeFile(name, body) {
  const file = path.join(TMP, name);
  fs.writeFileSync(file, body);
  return file;
}

console.log('supabase-key classifier against the shared vectors');
for (const vector of vectors) {
  const verdict = classify(vector.key);
  check(
    `${JSON.stringify(vector.key).slice(0, 46)} -> ok=${vector.ok} kind=${vector.kind}`,
    verdict.ok === vector.ok && verdict.kind === vector.kind,
    `got ok=${verdict.ok} kind=${verdict.kind} reason=${verdict.reason}`
  );
}

console.log('build-time configuration');
let result = runGate([], GOOD_KEY);
check('a real publishable key passes', result.code === 0, result.out);
result = runGate([], '');
check('no key at all fails', result.code === 1 && /no Supabase publishable key/.test(result.out), result.out);
result = runGate([], SERVICE_ROLE_JWT);
check('a service-role JWT fails', result.code === 1 && /service_role|service-role/.test(result.out), result.out);
result = runGate([], 'header.eyJyb2xlIjoiYW5vbiJ9.signature');
check('a legacy anon JWT passes', result.code === 0, result.out);
result = runGate([], 'sb_publishable_EXAMPLE_REPLACE_ME');
check('the documented example key fails', result.code === 1 && /placeholder/.test(result.out), result.out);
result = runGate([], 'REDACTED_SUPABASE_KEY');
check('the REDACTED placeholder fails', result.code === 1 && /placeholder/.test(result.out), result.out);
result = runGate([], 'sb_secret_never_in_a_browser');
check('a secret key fails', result.code === 1 && /secret/.test(result.out), result.out);
result = runGate([], 'header.@@@not-base64@@@.signature');
check('a malformed JWT fails', result.code === 1 && /malformed/.test(result.out), result.out);
result = runGate([], 'header.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.signature');
check('a JWT with an unknown role fails', result.code === 1 && /unknown-role/.test(result.out), result.out);

console.log('runtime configuration');
const runtimeGood = runtimeFile('runtime-config.good.js', `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${GOOD_KEY}' };\n`);
const runtimeServiceRole = runtimeFile('runtime-config.service-role.js', `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${SERVICE_ROLE_JWT}' };\n`);
const runtimeExample = runtimeFile('runtime-config.example.js', `window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_EXAMPLE_REPLACE_ME' };\n`);

const distRuntime = makeDist('runtime-ok', { runtimeKey: GOOD_KEY });
result = runGate(['--dist', distRuntime, '--runtime-config', runtimeGood], '');
check('a runtime-only key passes and needs no committed key', result.code === 0, result.out);
check('the gate reports the runtime script loads first', /runtime config before the Angular bundle/.test(result.out), result.out);

result = runGate(['--dist', distRuntime, '--runtime-config', runtimeServiceRole], '');
check('a service-role key in the runtime config fails', result.code === 1 && /service_role|service-role/.test(result.out), result.out);

result = runGate(['--dist', distRuntime, '--runtime-config', runtimeExample], '');
check('an example key in the runtime config fails', result.code === 1 && /placeholder/.test(result.out), result.out);

const distNoTag = makeDist('no-tag', { noRuntimeTag: true });
result = runGate(['--dist', distNoTag, '--runtime-config', runtimeGood], '');
check('a served index.html without the runtime script fails', result.code === 1 && /does not load a runtime-config\.js/.test(result.out), result.out);

const distLate = makeDist('late-tag', { runtimeAfterBundle: true });
result = runGate(['--dist', distLate, '--runtime-config', runtimeGood], '');
check('a runtime script after the bundle fails', result.code === 1 && /after the Angular bundle/.test(result.out), result.out);

const distNoFile = makeDist('no-file', { noRuntimeFile: true });
result = runGate(['--dist', distNoFile, '--runtime-config', runtimeGood], '');
check('a missing served runtime-config.js is reported, not assumed present', /no runtime-config\.js is present/.test(result.out), result.out);

const distBadServed = makeDist('bad-served', { runtimeKey: SERVICE_ROLE_JWT });
result = runGate(['--dist', distBadServed, '--runtime-config', runtimeGood], '');
check('a served runtime-config.js with a service-role key fails', result.code === 1, result.out);

const distBuild = makeDist('build-key', { buildKeyInBundle: GOOD_KEY });
result = runGate(['--dist', distBuild], GOOD_KEY);
check('a build-time key present in the bundle passes', result.code === 0, result.out);

const distDropped = makeDist('dropped');
result = runGate(['--dist', distDropped], GOOD_KEY);
check('a build that dropped the injected key fails', result.code === 1 && /dropped the injection/.test(result.out), result.out);

const runtimeOther = runtimeFile('runtime-config.other.js', `window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_a_different_real_key_here' };\n`);
result = runGate(['--runtime-config', runtimeOther], GOOD_KEY);
check('a build key and a runtime key that disagree fail', result.code === 1 && /disagree/.test(result.out), result.out);

const runtimeBadUrl = runtimeFile('runtime-config.bad-url.js', `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${GOOD_KEY}', supabaseUrl: 'https://elsewhere.example' };\n`);
result = runGate(['--runtime-config', runtimeBadUrl], GOOD_KEY);
check('a runtime config pointing at another project fails', result.code === 1 && /one project, one URL/.test(result.out), result.out);

const runtimeEmpty = runtimeFile('runtime-config.empty.js', 'window.__TPMS_CONFIG__ = {};\n');
result = runGate(['--runtime-config', runtimeEmpty], '');
check('a runtime config with no key fails', result.code === 1 && /runtime key in/.test(result.out), result.out);

const runtimeBroken = runtimeFile('runtime-config.broken.js', 'window.__TPMS_CONFIG__ = {;\n');
result = runGate(['--runtime-config', runtimeBroken], GOOD_KEY);
check('an unparsable runtime config fails', result.code === 1 && /could not be evaluated/.test(result.out), result.out);

fs.rmSync(TMP, { recursive: true, force: true });
console.log('');
console.log(`${checks - failures}/${checks} release-gate checks passed`);
if (failures) {
  console.log('RESULT: FAIL');
  process.exit(1);
}
console.log('RESULT: PASS');
