#!/usr/bin/env node
'use strict';
/**
 * Deployment smoke test: fails when the served document is not carrying the
 * policy this repository defines. Use it as a release gate after a deploy, and
 * in CI against the deployed URL:
 *
 *   npm run smoke:csp -- --url https://tpms.example.com/ --mode production
 *
 * It exits non-zero when:
 *   - the response is not HTTP 200 (a 404 or a 500 that happens to carry the
 *     right headers is a broken deployment, not a passing one);
 *   - the content type is not text/html;
 *   - the body is not the application document (no <app-root>, or it looks like
 *     an error page), so a proxy or error page cannot pass as the app;
 *   - the header is missing, any directive differs from security/csp-policy.cjs,
 *     or the script-src-attr handler hash is wrong;
 *   - the common security headers are missing;
 *   - the served policy contains 'unsafe-eval' or a wildcard.
 * It is deliberately independent of the app: it only looks at the HTTP response,
 * so it catches a host or proxy that strips or rewrites the header.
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
  const body = await response.text();

  if (response.status !== 200) {
    problems.push(`the document returned HTTP ${response.status}: a valid policy on an error or redirect page is not a working deployment`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!/text\/html/i.test(contentType)) {
    problems.push(`the document content type is "${contentType || '(none)'}", not text/html`);
  }
  if (!/<app-root[\s>]/i.test(body)) {
    problems.push('the response body has no <app-root> element, so it is not the application document (error page, proxy page or a static file)');
  }
  if (/<title>[^<]*(404|500|error|not found)/i.test(body)) {
    problems.push('the response body looks like an error page');
  }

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

  // The handler hash is tied to the build. A wrong one leaves the production app
  // unstyled while every other directive still matches, so it gets its own message.
  const attributeOf = policy => {
    const match = /script-src-attr([^;]*)/i.exec(policy);
    return match ? match[1].trim().toLowerCase() : '';
  };
  const servedAttribute = attributeOf(cspHeader);
  const expectedAttribute = attributeOf(expected['Content-Security-Policy'] ?? '');
  if (expectedAttribute && servedAttribute !== expectedAttribute) {
    problems.push(`script-src-attr is "${servedAttribute || '(absent)'}", expected "${expectedAttribute}": the handler hash does not match this build`);
  }

  console.log(`smoke test: ${url} (HTTP ${response.status}, ${contentType || 'no content type'}, ${body.length} bytes) against the ${mode} policy`);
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
