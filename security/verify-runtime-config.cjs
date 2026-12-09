#!/usr/bin/env node
'use strict';
/**
 * Runtime-injection test: the other half of the configuration story.
 *
 * A build-time key check can pass while the runtime route is broken, so this
 * test serves the real production bundle the way a host would and asks a real
 * browser what happened:
 *
 *   case 1  no runtime config        -> the fail-closed panel is painted
 *   case 2  a valid publishable key   -> the application boots (no panel)
 *   case 3  a service-role JWT        -> the fail-closed panel is painted
 *
 * Case 2 against case 1 is the proof the injection was actually read: the same
 * bundle, unchanged, behaves differently only because of the runtime file.
 *
 *   node security/verify-runtime-config.cjs --dist dist/tpms-web/browser
 *
 * Exit 0 only when every case behaves as required. Chrome is driven with
 * --dump-dom, so the verdict is the served document the browser produced.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const repo = path.resolve(__dirname, '..');
const dist = path.resolve(arg('dist', path.join(repo, 'dist/tpms-web/browser')));
const port = Number(arg('port', '4455'));
const chromeBinary = arg('chrome', process.env.CHROME_BIN || '/usr/bin/google-chrome');
const GOOD_KEY = 'sb_publishable_test_key_for_unit_tests_only';
const SERVICE_ROLE_JWT = 'header.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature';

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error(`no index.html in ${dist}: build first`);
  process.exit(2);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tpms-runtime-'));
const served = path.join(work, 'browser');
fs.cpSync(dist, served, { recursive: true });

const indexHtml = fs.readFileSync(path.join(served, 'index.html'), 'utf8');
const bundleTag = /<script[^>]+src="[^"]*main[^"]*\.js"[^>]*><\/script>/i.exec(indexHtml);
if (!bundleTag) {
  console.error('the built index.html has no recognisable Angular bundle script, so the runtime script cannot be placed before it');
  process.exit(2);
}
const withRuntime = indexHtml.replace(bundleTag[0], `<script src="runtime-config.js"></script>\n  ${bundleTag[0]}`);
fs.writeFileSync(path.join(served, 'index.html'), withRuntime);

const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function dumpDom() {
  const profile = fs.mkdtempSync(path.join(work, 'profile-'));
  const result = spawnSync(chromeBinary, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    `--user-data-dir=${profile}`, '--virtual-time-budget=8000', '--dump-dom',
    `http://127.0.0.1:${port}/`
  ], { encoding: 'utf8', timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
  return `${result.stdout || ''}`;
}

async function runCase(name, runtimeBody, expectation) {
  const runtimePath = path.join(served, 'runtime-config.js');
  if (runtimeBody === null) {
    if (fs.existsSync(runtimePath)) fs.unlinkSync(runtimePath);
  } else {
    fs.writeFileSync(runtimePath, runtimeBody);
  }
  const dom = await dumpDom();
  const panelPainted = /id="tpms-config-failure"/.test(dom);
  const booted = /data-tpms-booted="true"/.test(dom);
  const title = (/<title>([^<]*)<\/title>/i.exec(dom) ?? [])[1] ?? '';
  const ok = expectation === 'boot' ? (!panelPainted && booted) : (panelPainted && !booted);
  const detail = `panel=${panelPainted} booted=${booted} title="${title.trim()}" domBytes=${dom.length}`;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}: expected ${expectation}; ${detail}`);
  if (!ok) failures.push(`${name}: expected the application to ${expectation === 'boot' ? 'boot' : 'fail closed'}, got ${detail}`);
  if (!dom.length) failures.push(`${name}: the browser produced no document at all`);
  if (expectation === 'boot' && !booted) failures.push(`${name}: the application did not set the boot marker, so a missing panel is not proof it started`);
  return { name, expectation, panelPainted, title: title.trim(), ok };
}

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, 'serve-dist.cjs'), served, 'production', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let serverOutput = '';
  server.stdout.on('data', chunk => { serverOutput += chunk; });
  server.stderr.on('data', chunk => { serverOutput += chunk; });
  await sleep(1200);

  console.log(`runtime configuration test against ${dist}`);
  console.log(`served copy: ${served} (index.html loads runtime-config.js before the bundle)`);
  try {
    await runCase('no runtime config', null, 'fail closed');
    await runCase('valid publishable key injected at runtime', `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${GOOD_KEY}' };\n`, 'boot');
    await runCase('service-role JWT injected at runtime', `window.__TPMS_CONFIG__ = { supabasePublishableKey: '${SERVICE_ROLE_JWT}' };\n`, 'fail closed');
    await runCase('documented example key injected at runtime', `window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_EXAMPLE_REPLACE_ME' };\n`, 'fail closed');
  } catch (error) {
    failures.push(`run failed: ${error.message}`);
  } finally {
    server.kill('SIGKILL');
  }

  if (!serverOutput.includes('serving')) failures.push(`the reference server did not start: ${serverOutput.trim().slice(0, 300)}`);
  fs.rmSync(work, { recursive: true, force: true });

  console.log('');
  console.log(`RESULT: ${failures.length ? 'FAIL' : 'PASS'}`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(failures.length ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
