#!/usr/bin/env node
'use strict';
/**
 * Release gate for the Supabase configuration.
 *
 *   npm run check:release-config
 *   npm run check:release-config -- --dist dist/tpms-web/browser
 *   npm run check:release-config -- --dist dist/tpms-web/browser \
 *       --runtime-config deploy/runtime-config.js
 *
 * Exits non-zero when the release cannot authenticate, or would authenticate
 * with something that must never reach a browser:
 *   - the project URL is missing from security/app-config.cjs;
 *   - no publishable key is configured, at build time
 *     (TPMS_SUPABASE_PUBLISHABLE_KEY / the generated file) or at runtime
 *     (--runtime-config);
 *   - a configured key is a documented placeholder (REDACTED_SUPABASE_KEY,
 *     sb_publishable_EXAMPLE_REPLACE_ME, ...);
 *   - a configured key is an sb_secret_ key;
 *   - a configured key is a legacy JWT whose payload role is service_role, or
 *     any role other than anon, or a payload that does not decode;
 *   - the build-time key and the runtime key disagree;
 *   - with --dist: the bundle lacks the project URL, or lacks a build-time key
 *     that was supposed to be compiled in (a build that silently dropped the
 *     injection), or the served index.html does not load the runtime config
 *     script at all, or loads it after the Angular bundle (so the application
 *     reads window.__TPMS_CONFIG__ before it exists).
 *
 * It says nothing about whether the key works against the live project: that is
 * a deployment question, and this check makes no network call.
 *
 * The key rules live in security/supabase-key.cjs, the same rules the browser
 * applies in src/app/core/config/app-config.ts. Both are pinned to
 * src/app/core/config/supabase-key-vectors.json by their tests.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const appConfig = require('./app-config.cjs');
const { classify } = require('./supabase-key.cjs');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function mask(key) {
  return key ? `${key.slice(0, 14)}... (${key.length} characters)` : '(missing)';
}

/** The runtime config file is plain JS that assigns window.__TPMS_CONFIG__. */
function readRuntimeConfig(file) {
  const source = fs.readFileSync(file, 'utf8');
  const sandbox = { window: {}, self: undefined, globalThis: undefined };
  sandbox.self = sandbox.window;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: file, timeout: 1000 });
  const config = sandbox.window.__TPMS_CONFIG__ || {};
  const key = typeof config.supabasePublishableKey === 'string' ? config.supabasePublishableKey.trim() : '';
  const url = typeof config.supabaseUrl === 'string' ? config.supabaseUrl.trim() : '';
  return { key, url, keys: Object.keys(config) };
}

const repo = path.resolve(__dirname, '..');
const dist = arg('dist', '');
const runtimeConfigPath = arg('runtime-config', '');
const generatedPath = path.join(repo, 'src/app/core/config/app-config.generated.ts');
const problems = [];
const notes = [];

const envKey = String(process.env[appConfig.PUBLISHABLE_KEY_ENV] || '').trim();
const generated = fs.existsSync(generatedPath) ? fs.readFileSync(generatedPath, 'utf8') : '';
const generatedKey = (/SUPABASE_PUBLISHABLE_KEY\s*=\s*'([^']*)'/.exec(generated) ?? [])[1] ?? '';
const generatedUrl = (/SUPABASE_URL\s*=\s*'([^']*)'/.exec(generated) ?? [])[1] ?? '';
const buildKey = envKey || String(generatedKey).trim();

if (!appConfig.SUPABASE_URL) problems.push('the Supabase project URL is missing from security/app-config.cjs');
if (generatedUrl && generatedUrl !== appConfig.SUPABASE_URL) {
  problems.push(`the generated config points at ${generatedUrl} but security/app-config.cjs says ${appConfig.SUPABASE_URL}: run "npm run config:sync"`);
}

let buildVerdict = null;
if (buildKey) {
  buildVerdict = classify(buildKey);
  if (!buildVerdict.ok) problems.push(`build-time key (${appConfig.PUBLISHABLE_KEY_ENV} / generated file): ${buildVerdict.reason} [${buildVerdict.kind}]`);
}

let runtime = null;
let runtimeVerdict = null;
if (runtimeConfigPath) {
  if (!fs.existsSync(runtimeConfigPath)) {
    problems.push(`--runtime-config ${runtimeConfigPath} does not exist`);
  } else {
    try {
      runtime = readRuntimeConfig(runtimeConfigPath);
    } catch (error) {
      problems.push(`--runtime-config ${runtimeConfigPath} could not be evaluated: ${error.message}`);
    }
    if (runtime) {
      runtimeVerdict = classify(runtime.key);
      if (!runtimeVerdict.ok) {
        problems.push(`runtime key in ${runtimeConfigPath}: ${runtimeVerdict.reason} [${runtimeVerdict.kind}]`);
      }
      if (runtime.url && runtime.url !== appConfig.SUPABASE_URL) {
        problems.push(`the runtime config points at ${runtime.url} but security/app-config.cjs says ${appConfig.SUPABASE_URL}: one project, one URL`);
      }
    }
  }
}

if (!buildKey && !(runtime && runtime.key)) {
  problems.push(`no Supabase publishable key is configured: set ${appConfig.PUBLISHABLE_KEY_ENV} and run "npm run config:sync", or pass --runtime-config with a file that sets window.${appConfig.RUNTIME_GLOBAL}.supabasePublishableKey`);
}

if (buildKey && runtime && runtime.key && buildKey !== runtime.key) {
  problems.push('the build-time key and the runtime key disagree: the runtime key wins in the browser, so the release would authenticate with a key nobody checked against the build');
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
    // A build-time key has to be compiled into the bundle itself. A stray
    // runtime-config.js in the output directory is a different mechanism and
    // must not satisfy this check.
    const bundleContents = files
      .filter(file => !/(^|[\\/])runtime-config\.js$/i.test(file))
      .map(file => fs.readFileSync(file, 'utf8'));
    if (!contents.some(text => text.includes(appConfig.SUPABASE_URL))) {
      problems.push(`the built bundle in ${dist} does not contain the Supabase URL ${appConfig.SUPABASE_URL}`);
    }
    if (buildKey && !(runtime && runtime.key) && !bundleContents.some(text => text.includes(buildKey))) {
      problems.push(`the built bundle in ${dist} does not contain the build-time publishable key, so the build dropped the injection`);
    }

    const indexPath = path.join(dist, 'index.html');
    if (!fs.existsSync(indexPath)) {
      problems.push(`${indexPath} does not exist, so the served document cannot be checked`);
    } else {
      const html = fs.readFileSync(indexPath, 'utf8');
      const runtimeScript = /<script[^>]+src="[^"]*runtime-config\.js"/i.exec(html);
      const bundleScript = /<script[^>]+src="[^"]*main[^"]*\.js"/i.exec(html);
      if (runtime && runtime.key) {
        if (!runtimeScript) {
          problems.push(`the served index.html does not load a runtime-config.js script, so the runtime key would never reach the application`);
        } else if (bundleScript && runtimeScript.index > bundleScript.index) {
          problems.push('the served index.html loads the runtime config script after the Angular bundle, so the application reads window.__TPMS_CONFIG__ before it exists');
        } else if (!bundleScript) {
          notes.push('the served index.html has no recognisable Angular bundle script, so the load order could not be compared');
        } else {
          notes.push('the served index.html loads the runtime config before the Angular bundle');
        }
        const served = files.find(file => /(^|[\\/])runtime-config\.js$/i.test(file));
        if (!served) {
          notes.push(`no runtime-config.js is present in ${dist}; the host must serve it next to index.html, and the served copy is what the browser reads`);
        } else {
          const servedVerdict = classify(readRuntimeConfig(served).key);
          if (!servedVerdict.ok) problems.push(`the runtime-config.js inside ${dist} is unusable: ${servedVerdict.reason} [${servedVerdict.kind}]`);
        }
      } else if (runtimeScript && !runtime) {
        notes.push('the served index.html loads a runtime-config.js; pass --runtime-config to validate what it will contain');
      }
    }
    console.log(`checked ${files.length} built file(s) under ${dist}`);
  }
}

console.log(`Supabase URL: ${appConfig.SUPABASE_URL || '(missing)'}`);
console.log(`build-time key: ${buildKey ? `${mask(buildKey)} [${buildVerdict ? buildVerdict.kind : 'unchecked'}]` : '(none)'}`);
console.log(`runtime key: ${runtimeConfigPath ? (runtime && runtime.key ? `${mask(runtime.key)} [${runtimeVerdict ? runtimeVerdict.kind : 'unchecked'}]` : '(missing from the file)') : '(no --runtime-config given)'}`);
for (const note of notes) console.log(`note: ${note}`);
if (problems.length) {
  console.log('RESULT: FAIL');
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exit(1);
}
console.log('RESULT: PASS');
