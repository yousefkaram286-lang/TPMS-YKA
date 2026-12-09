'use strict';
/**
 * One key validator for the release gate.
 *
 * The browser refuses a bad key at runtime (src/app/core/config/app-config.ts),
 * but that is too late: by then the key is already in the bundle a visitor can
 * read. This module is the same decision, made before a build can be approved,
 * and it is the one the Node gate uses. The browser validator is pinned to the
 * same answers by src/app/core/config/supabase-key-vectors.json, which both test
 * suites read, so the two cannot drift without a test failing.
 *
 * classify(rawKey) returns { ok, kind, reason }:
 *   ok true only for a real publishable key: an sb_publishable_ value that is not
 *   a documented placeholder, or a legacy JWT whose payload role is exactly anon.
 *   Everything else is a refusal, with a reason a release engineer can act on.
 */
const PLACEHOLDERS = [
  'REDACTED_SUPABASE_KEY',
  'EXAMPLE_REPLACE_ME',
  'REPLACE_ME',
  'YOUR_KEY',
  'YOUR_PUBLISHABLE_KEY',
  'CHANGEME',
  'CHANGE_ME',
  'TODO'
];

// Buffer's base64 decoder silently ignores characters it does not recognise and
// invents padding, so 'eyJyb2xlIjoiYW5vbiJ9@' decoded to a valid payload in Node
// while the browser's atob rejected it. Both implementations now validate the
// segment before decoding, which is what makes their verdicts identical.
const B64URL = /^[A-Za-z0-9_-]+$/;

function decodeSegment(part, what) {
  if (!B64URL.test(part)) throw new Error(`the ${what} segment contains characters that are not base64url`);
  if (part.length % 4 === 1) throw new Error(`the ${what} segment has a base64url length that cannot decode`);
  const padded = part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function decodeJwtPayload(part) {
  return JSON.parse(decodeSegment(part, 'payload'));
}

function isPlaceholder(key) {
  const upper = key.toUpperCase();
  if (PLACEHOLDERS.includes(upper)) return true;
  // A documented example is a placeholder wherever it appears: an example key
  // that reaches a release is a key nobody configured.
  return /EXAMPLE|REPLACE_ME|PLACEHOLDER|YOUR[_-]?KEY/.test(upper);
}

function classify(rawKey) {
  const key = String(rawKey == null ? '' : rawKey).trim();
  if (!key) {
    return { ok: false, kind: 'missing', reason: 'no publishable key is configured' };
  }
  if (isPlaceholder(key)) {
    return { ok: false, kind: 'placeholder', reason: 'the configured key is a documented placeholder or example, not a key' };
  }
  if (key.startsWith('sb_secret_')) {
    return { ok: false, kind: 'secret', reason: 'the configured key is a Supabase secret key: a secret key must never be shipped to the browser' };
  }
  if (key.startsWith('sb_publishable_')) {
    const body = key.slice('sb_publishable_'.length);
    if (body.length < 12) {
      return { ok: false, kind: 'malformed', reason: 'the sb_publishable_ key is too short to be a real key' };
    }
    return { ok: true, kind: 'publishable', reason: '' };
  }
  const parts = key.split('.');
  if (parts.length === 3) {
    let payload;
    try {
      if (!parts[0]) throw new Error('the header segment is empty');
      if (!parts[2]) throw new Error('the signature segment is empty');
      decodeSegment(parts[0], 'header');
      payload = decodeJwtPayload(parts[1]);
    } catch (error) {
      return { ok: false, kind: 'malformed', reason: `the JWT payload cannot be decoded: ${error.message}` };
    }
    if (!payload || typeof payload !== 'object') {
      return { ok: false, kind: 'malformed', reason: 'the JWT payload is not an object' };
    }
    const role = payload.role;
    if (role === 'service_role') {
      return { ok: false, kind: 'service-role', reason: 'the JWT role is service_role: a service-role key bypasses row-level security and must never reach the browser' };
    }
    if (role === 'anon') {
      return { ok: true, kind: 'legacy-anon', reason: '' };
    }
    if (role === undefined) {
      return { ok: false, kind: 'unknown-role', reason: 'the JWT has no role claim, so it is not a publishable key' };
    }
    return { ok: false, kind: 'unknown-role', reason: `the JWT role is ${JSON.stringify(role)}, which is neither anon nor a known publishable role` };
  }
  return { ok: false, kind: 'malformed', reason: 'the value is neither an sb_publishable_ key nor a three-part JWT' };
}

module.exports = { classify, isPlaceholder, PLACEHOLDERS, decodeSegment, B64URL };
