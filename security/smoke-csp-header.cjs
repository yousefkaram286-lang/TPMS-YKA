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
 *     or the common security headers are missing;
 *   - the served policy contains 'unsafe-eval' or a wildcard;
 *   - the inline event-handler hash does not match the handlers actually present
 *     in the served HTML.
 *
 * The handler hash is computed here from the served document, not copied from
 * security/csp-policy.cjs. A hash that only matches the repository's static
 * policy would pass while the deployed build shipped a different handler and
 * rendered unstyled, so the check is: extract every inline on* attribute from the
 * served HTML, hash each one exactly as CSP does, and require script-src-attr to
 * carry exactly those hashes (with 'unsafe-hashes', without which a hash is
 * ignored for an attribute). A missing, stale or unexpected hash fails, and so
 * does a document that ships handlers while the policy names none.
 *
 * It is deliberately independent of the app: it only looks at the HTTP response,
 * so it catches a host or proxy that strips or rewrites the header.
 */
const crypto = require('crypto');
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

/** The hash CSP computes for an inline event handler: sha256 of the attribute text, base64. */
function handlerHash(source) {
  return 'sha256-' + crypto.createHash('sha256').update(source, 'utf8').digest('base64');
}

/** Every inline on* attribute in the served HTML, with the exact source text CSP hashes. */
function inlineHandlers(html) {
  const handlers = [];
  const pattern = /\son([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let match;
  while ((match = pattern.exec(html))) {
    const raw = match[2] !== undefined ? match[2] : match[3];
    const source = raw
      .replace(/&quot;/g, '"')
      .replace(/&#0*39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    handlers.push({ attribute: `on${match[1]}`, source, hash: handlerHash(source) });
  }
  return handlers;
}

/** The script-src-attr token list from a policy string. */
function scriptSrcAttr(policy) {
  const match = /(?:^|;)\s*script-src-attr([^;]*)/i.exec(policy);
  return match ? match[1].trim().split(/\s+/).filter(Boolean) : null;
}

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

  // ------------------------------------------------------------ inline handlers
  const handlers = inlineHandlers(body);
  const servedTokens = scriptSrcAttr(cspHeader);
  const expectedTokens = scriptSrcAttr(expected['Content-Security-Policy'] ?? '');
  const servedHashes = (servedTokens ?? []).filter(token => /^'sha256-/i.test(token)).map(token => token.replace(/'/g, ''));
  const servedUnsafeHashes = (servedTokens ?? []).some(token => token.toLowerCase() === "'unsafe-hashes'");

  if (handlers.length) {
    if (!servedTokens) {
      problems.push(`the served document has ${handlers.length} inline event handler(s) but the policy has no script-src-attr, so every one of them is blocked`);
    } else if (!servedUnsafeHashes) {
      problems.push("script-src-attr has no 'unsafe-hashes', so its hashes are ignored for event-handler attributes");
    }
    for (const handler of handlers) {
      if (!servedHashes.includes(handler.hash)) {
        problems.push(`the served document's ${handler.attribute} handler "${handler.source}" hashes to ${handler.hash}, which script-src-attr does not list (served: ${servedHashes.join(' ') || '(none)'})`);
      }
    }
    for (const hash of servedHashes) {
      if (!handlers.some(handler => handler.hash === hash)) {
        problems.push(`script-src-attr lists ${hash}, which matches no inline handler in the served document: the policy is stale or the build changed`);
      }
    }
  } else if (servedHashes.length) {
    problems.push(`script-src-attr lists ${servedHashes.length} handler hash(es) but the served document has no inline event handlers: the requirement is stale`);
  }

  if (expectedTokens && servedTokens && normalize(servedTokens.join(' ')) !== normalize(expectedTokens.join(' '))) {
    problems.push(`script-src-attr is "${servedTokens.join(' ')}", expected "${expectedTokens.join(' ')}": the handler hash does not match this build`);
  }

  console.log(`smoke test: ${url} (HTTP ${response.status}, ${contentType || 'no content type'}, ${body.length} bytes) against the ${mode} policy`);
  console.log(`inline event handlers in the served document: ${handlers.length}`);
  for (const handler of handlers) console.log(`  ${handler.attribute}="${handler.source}" -> ${handler.hash}`);
  console.log(`script-src-attr served: ${servedTokens ? servedTokens.join(' ') : '(none)'}`);
  const matched = handlers.filter(handler => servedHashes.includes(handler.hash)).length;
  console.log(`handler hash check: ${handlers.length ? `${matched} of ${handlers.length} served handler(s) hash to a value the policy lists` : 'no inline handlers in the document'}`);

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
