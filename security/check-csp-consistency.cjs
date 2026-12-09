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

function check(label, actual, expected) {
  const ok = normalize(actual) === normalize(expected);
  rows.push({ label, ok });
  if (!ok) failures.push({ label, actual, expected });
}

// ---------------------------------------------------------------- angular.json
const angularJson = JSON.parse(fs.readFileSync(path.join(repo, 'angular.json'), 'utf8'));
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
const distServer = fs.readFileSync(path.join(repo, 'security/serve-dist.cjs'), 'utf8');
check('security/serve-dist.cjs uses the shared policy',
  /require\('\.\/csp-policy\.cjs'\)/.test(distServer) && /headers\(mode\)/.test(distServer), true);

const smokeTest = fs.readFileSync(path.join(repo, 'security/smoke-csp-header.cjs'), 'utf8');
check('security/smoke-csp-header.cjs compares the shared policy',
  /require\('\.\/csp-policy\.cjs'\)/.test(smokeTest) && /csp\.headers\(mode\)/.test(smokeTest), true);

const packageJson = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
for (const script of ['start:isolated', 'serve:dist', 'verify:csp', 'verify:egress', 'smoke:csp', 'csp:hash', 'csp:sync', 'probe:navigation']) {
  check(`package.json script ${script}`, typeof packageJson.scripts[script], 'string');
}

// ---------------------------------------------------------------- docs snippets
const docsPath = path.join(repo, 'docs/security/network-isolation.md');
const docs = fs.readFileSync(docsPath, 'utf8');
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
  try { onDisk = fs.readFileSync(path.join(repo, relativePath), 'utf8'); }
  catch { onDisk = '(missing - run npm run csp:sync)'; }
  check(`generated ${relativePath}`, onDisk, build());
}

// The boot check and the Karma spec must read the generated policy, not a table
// of their own.
const bootCheck = fs.readFileSync(path.join(repo, 'src/main.testing.ts'), 'utf8');
check('src/main.testing.ts derives its expectations from the generated policy',
  /csp-policy\.generated\.json/.test(bootCheck) && !/^const EXACT:/m.test(bootCheck), true);
const karmaSpec = fs.readFileSync(path.join(repo, 'src/app/core/testing/csp-boundary.spec.ts'), 'utf8');
check('csp-boundary.spec.ts derives its expectations from the generated policy',
  /csp-policy\.generated\.json/.test(karmaSpec), true);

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
