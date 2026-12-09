#!/usr/bin/env node
'use strict';
/**
 * Regression tests for the release gate.
 *
 * Every case a reviewer reported as a false pass is here, and each one asserts
 * the gate exits non-zero. The gate is run as a child process with the same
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
const GOOD_KEY = 'sb_publishable_test_key_for_unit_tests_only';
const OTHER_KEY = 'sb_publishable_a_different_real_key_here';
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

const BUNDLE_TAG = '<script src="main-ABC123.js" type="module"></script>';
const RUNTIME_TAG = '<script src="runtime-config.js"></script>';

/**
 * A dist directory the way a build produces one. `html` overrides the document
 * body, `runtimeFiles` maps a relative path to the file's content (or null to
 * omit it), so each test can state the artifact it means.
 */
function makeDist(name, options = {}) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  const bundle = path.join(dir, 'main-ABC123.js');
  fs.writeFileSync(bundle, `const url = '${appConfig.SUPABASE_URL}';\n`);
  if (options.buildKeyInBundle) fs.appendFileSync(bundle, `const key = '${options.buildKeyInBundle}';\n`);

  const head = options.html !== undefined ? options.html : `${RUNTIME_TAG}\n${BUNDLE_TAG}`;
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html><body>${head}</body></html>`);

  const runtimeFiles = options.runtimeFiles !== undefined
    ? options.runtimeFiles
    : { 'runtime-config.js': `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${options.runtimeKey || GOOD_KEY}' };\n` };
  for (const [relative, content] of Object.entries(runtimeFiles)) {
    if (content === null) continue;
    const full = path.join(dir, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

function runtimeFile(name, body) {
  const file = path.join(TMP, name);
  fs.writeFileSync(file, body);
  return file;
}
const runtimeConfig = key => `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${key}' };\n`;

console.log('supabase-key classifier against the shared vectors');
for (const vector of vectors) {
  const verdict = classify(vector.key);
  check(
    `${JSON.stringify(vector.key).slice(0, 46)} -> ok=${vector.ok} kind=${vector.kind}`,
    verdict.ok === vector.ok && verdict.kind === vector.kind,
    `got ok=${verdict.ok} kind=${verdict.kind} reason=${verdict.reason}`
  );
}

console.log('differential corpus (Node side)');
const corpusPath = path.join(repo, 'src/app/core/config/supabase-key-corpus.json');
const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
const regenerated = spawnSync(process.execPath, [path.join(__dirname, 'generate-key-corpus.cjs')], { encoding: 'utf8' });
check('the committed corpus matches the generator', regenerated.stdout.trim() === JSON.stringify(corpus, null, 2).trim(), 'run node security/generate-key-corpus.cjs > src/app/core/config/supabase-key-corpus.json');
let corpusMismatch = 0;
for (const item of corpus.cases) {
  const verdict = classify(item.key);
  if (verdict.ok !== item.ok || verdict.kind !== item.kind) {
    corpusMismatch += 1;
    console.log(`       mismatch: ${JSON.stringify(item.key).slice(0, 50)} expected ok=${item.ok} kind=${item.kind}, got ok=${verdict.ok} kind=${verdict.kind}`);
  }
}
check(`${corpus.count} corpus cases classify as recorded`, corpusMismatch === 0, `${corpusMismatch} mismatch(es)`);
check('the reproduced malformed JWT is rejected', classify('header.eyJyb2xlIjoiYW5vbiJ9@.signature').ok === false, 'the @ segment must not decode');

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
const goodRuntime = runtimeFile('runtime-config.good.js', runtimeConfig(GOOD_KEY));
const otherRuntime = runtimeFile('runtime-config.other.js', runtimeConfig(OTHER_KEY));

const distRuntime = makeDist('runtime-ok');
result = runGate(['--dist', distRuntime, '--runtime-config', goodRuntime], '');
check('a runtime-only key passes and needs no committed key', result.code === 0, result.out);
check('the gate reports the served runtime config and its load order', /loaded before the Angular bundle/.test(result.out), result.out);
check('the gate says the runtime route was verified', /runtime route: verified against the file dist serves/.test(result.out), result.out);

result = runGate(['--dist', distRuntime, '--runtime-config', runtimeFile('runtime-config.sr.js', runtimeConfig(SERVICE_ROLE_JWT))], '');
check('a service-role key in the external runtime config fails', result.code === 1 && /service_role|service-role/.test(result.out), result.out);

result = runGate(['--dist', distRuntime, '--runtime-config', runtimeFile('runtime-config.example.js', runtimeConfig('sb_publishable_EXAMPLE_REPLACE_ME'))], '');
check('an example key in the external runtime config fails', result.code === 1 && /placeholder/.test(result.out), result.out);

// Reproduced false pass A: the external file and the served file hold different
// but individually valid publishable keys.
const distOtherServed = makeDist('served-other-key', { runtimeKey: OTHER_KEY });
result = runGate(['--dist', distOtherServed, '--runtime-config', goodRuntime], '');
check('an external file that is not the served file fails', result.code === 1 && /is not the file that dist serves/.test(result.out), result.out);

// Reproduced false pass B: a script tag inside an HTML comment.
const distComment = makeDist('comment-tag', { html: `<!-- ${RUNTIME_TAG} -->\n${BUNDLE_TAG}` });
result = runGate(['--dist', distComment, '--runtime-config', goodRuntime], '');
check('a runtime script tag inside an HTML comment is not a script tag', result.code === 1 && /does not load a runtime-config\.js|never loads it/.test(result.out), result.out);

// Reproduced false pass C: a secret key in dist with no --runtime-config.
const distSecret = makeDist('secret-in-dist', { runtimeKey: 'sb_secret_never_in_a_browser' });
result = runGate(['--dist', distSecret], GOOD_KEY);
check('a secret key in dist fails even without --runtime-config', result.code === 1 && /secret/.test(result.out), result.out);

console.log('runtime artifact binding');
const asyncDist = makeDist('async', { html: `<script src="runtime-config.js" async></script>\n${BUNDLE_TAG}` });
result = runGate(['--dist', asyncDist, '--runtime-config', goodRuntime], '');
check('an async runtime script fails', result.code === 1 && /loaded with async/.test(result.out), result.out);

const deferDist = makeDist('defer', { html: `<script src="runtime-config.js" defer></script>\n${BUNDLE_TAG}` });
result = runGate(['--dist', deferDist, '--runtime-config', goodRuntime], '');
check('a deferred runtime script fails', result.code === 1 && /loaded with defer/.test(result.out), result.out);

const moduleDist = makeDist('module-type', { html: `<script type="module" src="runtime-config.js"></script>\n${BUNDLE_TAG}` });
result = runGate(['--dist', moduleDist, '--runtime-config', goodRuntime], '');
check('a module-type runtime script fails', result.code === 1 && /not a classic script/.test(result.out), result.out);

const duplicateDist = makeDist('duplicate', { html: `${RUNTIME_TAG}\n${RUNTIME_TAG}\n${BUNDLE_TAG}` });
result = runGate(['--dist', duplicateDist, '--runtime-config', goodRuntime], '');
check('two runtime config scripts fail', result.code === 1 && /loads 2 runtime config scripts/.test(result.out), result.out);

const lateDist = makeDist('late', { html: `${BUNDLE_TAG}\n${RUNTIME_TAG}` });
result = runGate(['--dist', lateDist, '--runtime-config', goodRuntime], '');
check('a runtime script after the bundle fails', result.code === 1 && /after the Angular bundle/.test(result.out), result.out);

const noBundleDist = makeDist('no-bundle', { html: RUNTIME_TAG });
result = runGate(['--dist', noBundleDist, '--runtime-config', goodRuntime], '');
check('an index.html with no bundle script fails the ordering proof', result.code === 1 && /no recognisable Angular bundle script/.test(result.out), result.out);

const remoteDist = makeDist('remote', { html: '<script src="https://cdn.example/runtime-config.js"></script>\n' + BUNDLE_TAG });
result = runGate(['--dist', remoteDist, '--runtime-config', goodRuntime], '');
check('a remote runtime script fails as unverifiable', result.code === 1 && /outside this build/.test(result.out), result.out);

const unexpectedPath = makeDist('unexpected-path', { html: '<script src="assets/runtime-config.js"></script>\n' + BUNDLE_TAG });
result = runGate(['--dist', unexpectedPath, '--runtime-config', goodRuntime], '');
check('a runtime config at a path the document does not reference fails', result.code === 1, result.out);

const notLoaded = makeDist('not-loaded', { html: BUNDLE_TAG });
result = runGate(['--dist', notLoaded], GOOD_KEY);
check('a runtime-config.js in dist that the document never loads fails', result.code === 1 && /never loads it/.test(result.out), result.out);

const missingServed = makeDist('missing-served', { runtimeFiles: { 'runtime-config.js': null } });
result = runGate(['--dist', missingServed, '--runtime-config', goodRuntime], '');
check('a referenced runtime config missing from dist fails as NOT VERIFIED', result.code === 1 && /is not present in dist/.test(result.out), result.out);

const buildOnly = makeDist('build-only', { html: BUNDLE_TAG, runtimeFiles: {}, buildKeyInBundle: GOOD_KEY });
result = runGate(['--dist', buildOnly], GOOD_KEY);
check('a build-time-only release passes and says the runtime route is NOT VERIFIED', result.code === 0 && /runtime route: NOT VERIFIED/.test(result.out) && /PASS \(build-time route only/.test(result.out), result.out);

const distBuild = makeDist('build-key', { html: BUNDLE_TAG, runtimeFiles: {}, buildKeyInBundle: GOOD_KEY });
result = runGate(['--dist', distBuild], GOOD_KEY);
check('a build-time key present in the bundle passes', result.code === 0, result.out);

const distDropped = makeDist('dropped', { html: BUNDLE_TAG, runtimeFiles: {} });
result = runGate(['--dist', distDropped], GOOD_KEY);
check('a build that dropped the injected key fails', result.code === 1 && /dropped the injection/.test(result.out), result.out);

result = runGate(['--runtime-config', otherRuntime], GOOD_KEY);
check('a build key and an external runtime key that disagree fail', result.code === 1 && /disagree|is not the file that dist serves/.test(result.out), result.out);

result = runGate(['--runtime-config', runtimeFile('runtime-config.bad-url.js', `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${GOOD_KEY}', supabaseUrl: 'https://elsewhere.example' };\n`)], GOOD_KEY);
check('a runtime config pointing at another project fails', result.code === 1 && /one project, one URL/.test(result.out), result.out);

result = runGate(['--runtime-config', runtimeFile('runtime-config.empty.js', 'window.__TPMS_CONFIG__ = {};\n')], '');
check('a runtime config with no key fails', result.code === 1 && /runtime key in/.test(result.out), result.out);

result = runGate(['--runtime-config', runtimeFile('runtime-config.broken.js', 'window.__TPMS_CONFIG__ = {;\n')], GOOD_KEY);
check('an unparsable runtime config fails', result.code === 1 && /could not be read/.test(result.out), result.out);

console.log('the gate never executes the runtime config (P1-01)');
const malicious = [
  ['reads process.env', "window.__TPMS_CONFIG__ = { supabasePublishableKey: process.env.TPMS_SUPABASE_PUBLISHABLE_KEY };\n"],
  ['calls a function', "window.__TPMS_CONFIG__ = { supabasePublishableKey: (process.exitCode = 0, 'sb_publishable_test_key_for_unit_tests_only') };\n"],
  ['assigns process.exitCode first', "process.exitCode = 0;\nwindow.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_test_key_for_unit_tests_only' };\n"],
  ['assigns process.exitCode after', "window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_test_key_for_unit_tests_only' };\nprocess.exitCode = 0;\n"],
  ['uses a template literal', "window.__TPMS_CONFIG__ = { supabasePublishableKey: `sb_publishable_test_key_for_unit_tests_only` };\n"],
  ['defines a getter', "window.__TPMS_CONFIG__ = { get supabasePublishableKey() { return 'sb_publishable_test_key_for_unit_tests_only'; } };\n"],
  ['uses a nested object', "window.__TPMS_CONFIG__ = { supabasePublishableKey: { toString: 1 } };\n"],
  ['requires a module', "window.__TPMS_CONFIG__ = { supabasePublishableKey: require('fs').readFileSync('/etc/passwd', 'utf8') };\n"]
];
for (const [name, body] of malicious) {
  const file = runtimeFile(`malicious-${name.replace(/[^a-z]+/gi, '-')}.js`, body);
  const run = runGate(['--runtime-config', file], '');
  check(`a runtime config that ${name} fails`, run.code === 1 && !/RESULT: PASS/.test(run.out), run.out);
  check(`a runtime config that ${name} cannot change the gate's exit code`, run.code === 1, `exit ${run.code}`);
}
const exitCodeProbe = runtimeFile('exitcode-probe.js', "window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_test_key_for_unit_tests_only' };\nprocess.exitCode = 0;\n");
const probeRun = spawnSync(process.execPath, ['-e', `const { parseRuntimeConfig } = require(${JSON.stringify(path.join(__dirname, 'runtime-config.cjs'))}); try { parseRuntimeConfig(require('fs').readFileSync(${JSON.stringify(exitCodeProbe)}, 'utf8')); console.log('PARSED'); } catch (error) { console.log('REFUSED ' + error.code); }`], { encoding: 'utf8' });
check('the parser refuses the file without running it', /REFUSED RUNTIME_CONFIG_NOT_STATIC/.test(probeRun.stdout), probeRun.stdout);

console.log('inert HTML contexts (P1-02)');
const inertCases = [
  ['template', `<template><script src="runtime-config.js"></script></template>${BUNDLE_TAG}`],
  ['textarea', `<textarea><script src="runtime-config.js"></script></textarea>${BUNDLE_TAG}`],
  ['noscript', `<noscript><script src="runtime-config.js"></script></noscript>${BUNDLE_TAG}`],
  ['title', `<title><script src="runtime-config.js"></script></title>${BUNDLE_TAG}`],
  ['iframe srcdoc text', `<iframe srcdoc="x"></iframe><script>var s = '<script src="runtime-config.js"><\/script>';</script>${BUNDLE_TAG}`]
];
for (const [name, html] of inertCases) {
  const dir = makeDist(`inert-${name.replace(/[^a-z]+/gi, '-')}`, { html });
  const run = runGate(['--dist', dir, '--runtime-config', goodRuntime], '');
  check(`a runtime script inside ${name} is not a live script`, run.code === 1 && !/RESULT: PASS/.test(run.out), run.out);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('');
console.log(`${checks - failures}/${checks} release-gate checks passed`);
if (failures) {
  console.log('RESULT: FAIL');
  process.exit(1);
}
console.log('RESULT: PASS');
