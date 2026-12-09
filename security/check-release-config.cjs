#!/usr/bin/env node
'use strict';
/**
 * Release gate for the Supabase configuration.
 *
 *   npm run check:release-config
 *   npm run check:release-config -- --dist dist/tpms-web/browser
 *
 * Exits non-zero when the release cannot authenticate:
 *   - the project URL is missing from security/app-config.cjs;
 *   - no publishable key is configured, either in the environment
 *     (TPMS_SUPABASE_PUBLISHABLE_KEY) or in the generated file;
 *   - the configured key is the REDACTED_SUPABASE_KEY placeholder, or is a secret
 *     or service-role key (a secret key must never be shipped to the browser);
 *   - with --dist, the built bundle does not contain the URL, or does not contain
 *     the configured key (so a build that silently dropped the injection fails
 *     here instead of at the first sign-in).
 *
 * It says nothing about whether the key works against the live project: that is
 * a deployment question, and this check makes no network call.
 */
const fs = require('fs');
const path = require('path');
const appConfig = require('./app-config.cjs');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const repo = path.resolve(__dirname, '..');
const dist = arg('dist', '');
const generatedPath = path.join(repo, 'src/app/core/config/app-config.generated.ts');
const problems = [];

const envKey = String(process.env[appConfig.PUBLISHABLE_KEY_ENV] || '').trim();
const generated = fs.existsSync(generatedPath) ? fs.readFileSync(generatedPath, 'utf8') : '';
const generatedKey = (/SUPABASE_PUBLISHABLE_KEY\s*=\s*'([^']*)'/.exec(generated) ?? [])[1] ?? '';
const generatedUrl = (/SUPABASE_URL\s*=\s*'([^']*)'/.exec(generated) ?? [])[1] ?? '';
const key = envKey || String(generatedKey).trim();

if (!appConfig.SUPABASE_URL) problems.push('the Supabase project URL is missing from security/app-config.cjs');
if (generatedUrl && generatedUrl !== appConfig.SUPABASE_URL) {
  problems.push(`the generated config points at ${generatedUrl} but security/app-config.cjs says ${appConfig.SUPABASE_URL}: run "npm run config:sync"`);
}
if (!key) {
  problems.push(`no Supabase publishable key is configured: set ${appConfig.PUBLISHABLE_KEY_ENV} and run "npm run config:sync", or inject window.${appConfig.RUNTIME_GLOBAL}.supabasePublishableKey at runtime`);
}
if (key === appConfig.REDACTED_PLACEHOLDER) problems.push('the configured key is the REDACTED_SUPABASE_KEY placeholder, which is not a key');
if (/^sb_secret_/.test(key)) problems.push('the configured key is a Supabase secret key: a secret key must never be shipped to the browser');
if (key && !/^sb_publishable_/.test(key) && !/^ey/.test(key)) {
  problems.push('the configured key is not a Supabase publishable key (expected a value starting with sb_publishable_)');
}

if (dist) {
  if (!fs.existsSync(dist)) {
    problems.push(`--dist ${dist} does not exist`);
  } else {
    const files = [];
    const walk = directory => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(js|html|json|txt)$/i.test(entry.name)) files.push(full);
      }
    };
    walk(dist);
    const contents = files.map(file => fs.readFileSync(file, 'utf8'));
    if (!contents.some(text => text.includes(appConfig.SUPABASE_URL))) {
      problems.push(`the built bundle in ${dist} does not contain the Supabase URL ${appConfig.SUPABASE_URL}`);
    }
    if (key && !contents.some(text => text.includes(key))) {
      problems.push(`the built bundle in ${dist} does not contain the configured publishable key, so the build dropped the injection`);
    }
    console.log(`checked ${files.length} built file(s) under ${dist}`);
  }
}

console.log(`Supabase URL: ${appConfig.SUPABASE_URL || '(missing)'}`);
console.log(`publishable key: ${key ? `configured (${key.slice(0, 14)}..., ${key.length} characters)` : '(missing)'}`);
if (problems.length) {
  console.log('RESULT: FAIL');
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exit(1);
}
console.log('RESULT: PASS');
