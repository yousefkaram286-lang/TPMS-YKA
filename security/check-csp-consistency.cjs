#!/usr/bin/env node
'use strict';
/**
 * Proves every place the policy is delivered or documented carries the same
 * policy as security/csp-policy.cjs. Exits non-zero on any drift, so a
 * hand-edited angular.json, Karma config or doc snippet cannot quietly weaken
 * the boundary.
 *
 *   node security/check-csp-consistency.cjs
 *
 * Checked: angular.json serve configurations (full header set), the Karma
 * config (full header set), the static server, the deployment examples in
 * docs/security/network-isolation.md (nginx, Apache, _headers) and the isolated
 * policy block in the same doc.
 */
const fs = require('fs');
const path = require('path');
const csp = require('./csp-policy.cjs');

const repo = path.resolve(__dirname, '..');
const failures = [];
const rows = [];
const normalize = value => String(value ?? '').replace(/\s+/g, ' ').trim();

/**
 * Reads a file with its line endings normalized to \n.
 *
 * The checker runs on Windows and on Linux. A checkout with CRLF endings used to
 * fail the document-snippet checks for a reason that has nothing to do with the
 * policy - the regexes end at \n and left a \r behind - and a Windows path
 * separator used to break the "this file is generated" exclusions below.
 */
function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/** Repository-relative path in the form the checks compare against, on any OS. */
function posixPath(relative) {
  return relative.split(path.sep).join('/');
}

function check(label, actual, expected) {
  const ok = normalize(actual) === normalize(expected);
  rows.push({ label, ok });
  if (!ok) failures.push({ label, actual, expected });
}

// ---------------------------------------------------------------- angular.json
const angularJson = JSON.parse(readText(path.join(repo, 'angular.json')));
const serve = angularJson.projects['tpms-web'].architect.serve.configurations;
for (const [configuration, mode] of [['development', 'production'], ['production', 'production'], ['isolated', 'isolated']]) {
  const headers = serve[configuration]?.headers ?? {};
  for (const [name, value] of Object.entries(csp.headers(mode))) {
    check(`angular.json serve.${configuration}.headers[${name}]`, headers[name], value);
  }
}

// ---------------------------------------------------------------- karma
let karmaConfig = null;
require(path.join(repo, 'karma.safe.conf.cjs'))({ set: value => { karmaConfig = value; } });
const karmaHeaders = karmaConfig?.customHeaders ?? [];
const karmaHeader = name => karmaHeaders.find(header => header.name === name)?.value;
for (const [name, value] of Object.entries(csp.headers('karma'))) {
  check(`karma.safe.conf.cjs customHeaders[${name}]`, karmaHeader(name), value);
}
check('karma.safe.conf.cjs header match pattern', karmaHeaders.every(header => header.match === '.*'), true);

// ---------------------------------------------------------------- servers and scripts
const distServer = readText(path.join(repo, 'security/serve-dist.cjs'));
check('security/serve-dist.cjs uses the shared policy',
  /require\('\.\/csp-policy\.cjs'\)/.test(distServer) && /headers\(mode\)/.test(distServer), true);

const smokeTest = readText(path.join(repo, 'security/smoke-csp-header.cjs'));
check('security/smoke-csp-header.cjs compares the shared policy',
  /require\('\.\/csp-policy\.cjs'\)/.test(smokeTest) && /csp\.headers\(mode\)/.test(smokeTest), true);

const packageJson = JSON.parse(readText(path.join(repo, 'package.json')));
for (const script of ['start:isolated', 'serve:dist', 'verify:csp', 'verify:egress', 'verify:egress:selftest', 'smoke:csp', 'csp:hash', 'csp:sync', 'config:sync', 'check:release-config', 'probe:navigation']) {
  check(`package.json script ${script}`, typeof packageJson.scripts[script], 'string');
}

// ---------------------------------------------------------------- docs snippets
const docsPath = path.join(repo, 'docs/security/network-isolation.md');
const docs = readText(docsPath);
const productionPolicy = csp.contentSecurityPolicy('production');
const isolatedPolicy = csp.contentSecurityPolicy('isolated');

const snippets = [
  ['docs nginx example', /add_header Content-Security-Policy "([^"]+)"/, productionPolicy],
  ['docs Apache example', /Header always set Content-Security-Policy "([^"]+)"/, productionPolicy],
  ['docs _headers example', /Content-Security-Policy:\s*(default-src[^\n]*)/, productionPolicy],
  ['docs isolated policy block', /<!--\s*policy:isolated\s*-->\s*```[a-z]*\n([\s\S]*?)```/, isolatedPolicy]
];
for (const [label, pattern, expected] of snippets) {
  const match = pattern.exec(docs);
  if (!match) { check(label, '(snippet not found)', expected); continue; }
  check(label, match[1], expected);
}

// ---------------------------------------------------------------- generated artifacts
// Everything that has to repeat the policy is generated from it. Re-run the
// generator in memory and compare: a hand-edited artifact fails here.
const generator = require('./generate-policy-artifacts.cjs');
for (const [relativePath, build] of generator.TARGETS) {
  let onDisk;
  try { onDisk = readText(path.join(repo, relativePath)); }
  catch { onDisk = '(missing - run npm run csp:sync)'; }
  check(`generated ${relativePath}`, onDisk, build());
}

// The boot check and the Karma spec must read the generated policy, not a table
// of their own.
const bootCheck = readText(path.join(repo, 'src/main.testing.ts'));
check('src/main.testing.ts derives its expectations from the generated policy',
  /csp-policy\.generated\.json/.test(bootCheck) && !/^const EXACT:/m.test(bootCheck), true);
const karmaSpec = readText(path.join(repo, 'src/app/core/testing/csp-boundary.spec.ts'));
check('csp-boundary.spec.ts derives its expectations from the generated policy',
  /csp-policy\.generated\.json/.test(karmaSpec), true);

// ---------------------------------------------------------------- supabase app config
// One authoritative configuration. The URL lives in security/app-config.cjs, the
// application reads the generated copy, the policy's connect-src is built from
// the same constant, and a second hand-typed copy anywhere fails here. The
// publishable key must not appear in the repository at all.
const appConfig = require('./app-config.cjs');
const generatedAppConfigPath = path.join(repo, 'src/app/core/config/app-config.generated.ts');
const generatedAppConfig = fs.existsSync(generatedAppConfigPath) ? readText(generatedAppConfigPath) : '';
check('app-config.generated.ts carries the URL from security/app-config.cjs',
  (/export const SUPABASE_URL = '([^']*)'/.exec(generatedAppConfig) ?? [])[1] ?? '(missing)',
  appConfig.SUPABASE_URL);

const appConfigSync = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'generate-app-config.cjs'), '--check'], { encoding: 'utf8' });
check('app-config.generated.ts is the output of security/generate-app-config.cjs', appConfigSync.status, 0);

const supabaseService = readText(path.join(repo, 'src/app/core/services/supabase.service.ts'));
check('supabase.service.ts hard-codes no project URL', /https:\/\/[a-z0-9]+\.supabase\.co/.test(supabaseService), false);
check('supabase.service.ts hard-codes no key', /sb_publishable_|sb_secret_|REDACTED_SUPABASE_KEY/.test(supabaseService), false);

const duplicatedUrl = [];
for (const directory of ['src', 'security']) {
  const walk = current => {
    for (const entry of fs.readdirSync(path.join(repo, current), { withFileTypes: true })) {
      const relative = posixPath(path.join(current, entry.name));
      if (entry.isDirectory()) { walk(relative); continue; }
      if (!/\.(ts|js|cjs|json|html)$/.test(entry.name)) continue;
      if (relative === 'src/app/core/config/app-config.generated.ts') continue;
      if (relative === 'security/app-config.cjs') continue;
      // Generated from the policy, the checker itself, and one guard spec that
      // uses a Supabase-shaped URL as a blocked target on purpose.
      if (relative === 'src/app/core/testing/csp-policy.generated.json') continue;
      if (relative === 'security/check-csp-consistency.cjs') continue;
      if (relative === 'src/app/core/testing/network-guard.spec.ts') continue;
      const text = readText(path.join(repo, relative));
      if (text.includes('supabase.co')) duplicatedUrl.push(relative);
    }
  };
  walk(directory);
}
check('the Supabase URL appears only in security/app-config.cjs and its generated copy', duplicatedUrl.join(', '), '');

// The document must not ask for anything outside this origin: the policy forbids
// it, so a remote stylesheet or font in index.html is a request that can only
// fail and log a violation. This is how the Google Fonts links survived.
const indexHtml = readText(path.join(repo, 'src/index.html'));
const remoteReferences = (indexHtml.match(/https?:\/\/[^"'\s>]+/g) ?? []).filter(url => !url.startsWith('http://www.w3.org'));
check('index.html loads no asset from another origin', remoteReferences.join(', '), '');

const styleSources = ['src/styles.scss', 'src/styles/_variables.scss', 'src/styles/_forms.scss', 'src/styles/_buttons.scss', 'src/styles/_animations.scss']
  .filter(file => fs.existsSync(path.join(repo, file)))
  .filter(file => /@import\s+url\(\s*['"]?https?:/i.test(readText(path.join(repo, file))));
check('the stylesheets import no remote font or icon sheet', styleSources.join(', '), '');

// ---------------------------------------------------------------- report
for (const row of rows) console.log(`${row.ok ? 'OK  ' : 'FAIL'}  ${row.label}`);
if (failures.length) {
  console.error('\nCSP drift detected:');
  for (const failure of failures) {
    console.error(`- ${failure.label}\n    expected: ${normalize(failure.expected)}\n    actual:   ${normalize(failure.actual)}`);
  }
  process.exit(1);
}
console.log(`\nAll ${rows.length} CSP delivery checks agree with security/csp-policy.cjs.`);
console.log('\nproduction Content-Security-Policy (copy this into the host):\n');
console.log(productionPolicy);
console.log('\nisolated Content-Security-Policy:\n');
console.log(isolatedPolicy);
