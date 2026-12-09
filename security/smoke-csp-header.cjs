#!/usr/bin/env node
'use strict';
/**
 * Deployment smoke test: fails when the served document is not carrying the
 * policy this repository defines. Use it as a release gate after a deploy, and
 * in CI against the deployed URL:
 *
 *   npm run smoke:csp -- --url https://tpms.example.com/ --mode production
 *
 * It exits non-zero when the header is missing, when any directive differs from
 * security/csp-policy.cjs, or when the common security headers are missing. It
 * is deliberately independent of the app: it only looks at the HTTP response, so
 * it catches a host or proxy that strips or rewrites the header.
 */
const csp = require('./csp-policy.cjs');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const url = arg('url', 'http://127.0.0.1:4400/');
const mode = arg('mode', 'production');
const timeoutMs = Number(arg('timeout', '15000'));

if (!csp.modes.includes(mode)) {
  console.error(`unknown --mode ${mode}; expected one of ${csp.modes.join(', ')}`);
  process.exit(2);
}

const expected = csp.headers(mode);
const normalize = value => String(value).replace(/\s+/g, ' ').trim();

(async () => {
  let response;
  try {
    response = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    console.error(`FAIL: could not fetch ${url}: ${error.message}`);
    process.exit(1);
  }

  const problems = [];
  for (const [name, value] of Object.entries(expected)) {
    const actual = response.headers.get(name);
    if (!actual) { problems.push(`${name} is missing`); continue; }
    if (normalize(actual) !== normalize(value)) {
      problems.push(`${name} does not match the ${mode} policy\n    served:   ${normalize(actual)}\n    expected: ${normalize(value)}`);
    }
  }

  const cspHeader = response.headers.get('content-security-policy') ?? '';
  for (const weak of ["'unsafe-eval'", '*']) {
    if (cspHeader.includes(weak)) problems.push(`the served policy contains ${weak}`);
  }

  console.log(`smoke test: ${url} (${response.status}) against the ${mode} policy`);
  if (problems.length) {
    console.log('RESULT: FAIL');
    for (const problem of problems) console.log(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`  content-security-policy: ${normalize(cspHeader)}`);
  console.log('RESULT: PASS');
})().catch(error => {
  console.error(`FAIL: ${error.message}`);
  process.exit(1);
});
