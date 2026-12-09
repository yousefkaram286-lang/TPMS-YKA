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
 *   - no publishable key is configured at build time
 *     (TPMS_SUPABASE_PUBLISHABLE_KEY / the generated file) and none is served at
 *     runtime;
 *   - a configured key is a documented placeholder, an sb_secret_ key, a legacy
 *     JWT with role=service_role, any role other than anon, or a payload that does
 *     not decode (see security/supabase-key.cjs);
 *   - the build-time key and the served runtime key disagree.
 *
 * With --dist it also binds the gate to the artifact that will actually be served:
 *   - the served index.html is parsed structurally, with HTML comments removed
 *     first, so a script tag inside a comment is not a script tag;
 *   - every script whose src resolves to runtime-config.js is resolved to a real
 *     file inside the dist directory, and that exact file is the one inspected;
 *   - the file passed through --runtime-config must be byte-identical to the
 *     served one, not merely a file that happens to hold another valid key;
 *   - a runtime-config.js anywhere in dist is inspected even when
 *     --runtime-config is omitted;
 *   - async or defer loading, a module-type runtime script, a remote runtime
 *     script, and more than one runtime script are all refused, because the
 *     ordering they produce cannot be proven from the build;
 *   - the runtime script must come before the Angular bundle in the document;
 *   - a runtime-config.js that dist contains but index.html never loads is
 *     refused rather than ignored.
 *
 * What it cannot do is prove that a deployment host serves the file: that lives
 * in the host's own configuration. When a release carries no runtime artifacts
 * at all, the runtime route is reported as NOT VERIFIED instead of being folded
 * into a PASS, and the build-time route is what the PASS covers.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { parseRuntimeConfig } = require('./runtime-config.cjs');
const appConfig = require('./app-config.cjs');
const { classify } = require('./supabase-key.cjs');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function mask(key) {
  return key ? `${key.slice(0, 14)}... (${key.length} characters)` : '(missing)';
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * Script tags from a served document, structurally.
 *
 * Comments are removed first: a regex over the raw document treats
 * `<!-- <script src="runtime-config.js"></script> -->` as a live script. The
 * contents of raw-text elements (script, style, textarea, title, xmp, iframe,
 * noembed, noframes, plaintext) and of inert containers (template, noscript) are
 * skipped, because a parser that scans them finds script tags the browser never
 * executes. Attributes are parsed so async, defer and type can be judged, and
 * `index` records document order.
 */
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
const INERT_ELEMENTS = new Set(['template', 'noscript']);

function parseAttributes(text) {
  const attrs = {};
  const attrPattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let attr;
  while ((attr = attrPattern.exec(text))) {
    attrs[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4] ?? '';
  }
  return attrs;
}

function parseScriptTags(html) {
  const source = html.replace(/<!--[\s\S]*?-->/g, '');
  const tags = [];
  let index = 0;
  while (index < source.length) {
    const open = source.indexOf('<', index);
    if (open < 0) break;
    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(source.slice(open, open + 40));
    if (!nameMatch) { index = open + 1; continue; }
    const name = nameMatch[1].toLowerCase();
    const tagEnd = source.indexOf('>', open);
    if (tagEnd < 0) break;
    const raw = source.slice(open, tagEnd + 1);
    const attrs = parseAttributes(raw.slice(1 + name.length, raw.length - 1));
    const selfClosing = /\/>$/.test(raw);
    if (!selfClosing && (RAW_TEXT_ELEMENTS.has(name) || INERT_ELEMENTS.has(name))) {
      // The browser treats these contents as text (raw text elements) or as a
      // separate inert document (template, noscript with scripting enabled).
      const close = new RegExp(`</${name}\\s*>`, 'gi');
      close.lastIndex = tagEnd + 1;
      const found = close.exec(source);
      index = found ? close.lastIndex : source.length;
    } else {
      index = tagEnd + 1;
    }
    if (name === 'script') tags.push({ index: open, attrs });
  }
  return tags;
}

const RUNTIME_BASENAME = /^runtime-config\.js$/i;

function isRuntimeSrc(src) {
  const clean = String(src || '').split('?')[0].split('#')[0];
  return RUNTIME_BASENAME.test(path.posix.basename(clean));
}

/** Resolves a served script src to a file inside dist, or null when it cannot be. */
function resolveServed(dist, src) {
  const clean = String(src || '').split('?')[0].split('#')[0];
  if (!clean) return null;
  if (/^[a-z]+:\/\//i.test(clean) || clean.startsWith('//')) return null;
  const relative = clean.replace(/^\/+/, '');
  const candidate = path.resolve(dist, relative);
  const root = path.resolve(dist);
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) return null;
  return candidate;
}

/**
 * The runtime config file is read as data, never executed: security/runtime-config.cjs
 * parses one static object literal assignment and refuses everything else.
 */
function readRuntimeConfig(file) {
  return parseRuntimeConfig(fs.readFileSync(file, 'utf8'), path.basename(file));
}

const repo = path.resolve(__dirname, '..');
const dist = arg('dist', '');
const runtimeConfigPath = arg('runtime-config', '');
const generatedPath = path.join(repo, 'src/app/core/config/app-config.generated.ts');
const problems = [];
const notes = [];
let runtimeRouteVerified = false;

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

let external = null;
if (runtimeConfigPath) {
  if (!fs.existsSync(runtimeConfigPath)) {
    problems.push(`--runtime-config ${runtimeConfigPath} does not exist`);
  } else {
    try {
      external = { ...readRuntimeConfig(runtimeConfigPath), file: runtimeConfigPath, sha256: sha256(runtimeConfigPath) };
      const verdict = classify(external.key);
      if (!verdict.ok) problems.push(`runtime key in ${runtimeConfigPath}: ${verdict.reason} [${verdict.kind}]`);
      if (external.url && external.url !== appConfig.SUPABASE_URL) {
        problems.push(`the runtime config points at ${external.url} but security/app-config.cjs says ${appConfig.SUPABASE_URL}: one project, one URL`);
      }
    } catch (error) {
      problems.push(`--runtime-config ${runtimeConfigPath} could not be read: ${error.message}`);
    }
  }
}

if (buildKey && external && external.key && buildKey !== external.key) {
  problems.push('the build-time key and the runtime key disagree: the runtime key wins in the browser, so the release would authenticate with a key nobody checked against the build');
}

if (!buildKey && !(external && external.key)) {
  problems.push(`no Supabase publishable key is configured: set ${appConfig.PUBLISHABLE_KEY_ENV} and run "npm run config:sync", or pass --runtime-config with a file that sets window.${appConfig.RUNTIME_GLOBAL}.supabasePublishableKey`);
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
        else files.push(full);
      }
    };
    walk(dist);
    const textFiles = files.filter(file => /\.(js|html|json|txt)$/i.test(file));
    const contents = textFiles.map(file => fs.readFileSync(file, 'utf8'));
    // A build-time key has to be compiled into the bundle itself. A stray
    // runtime-config.js in the output directory is a different mechanism and
    // must not satisfy this check.
    const bundleContents = textFiles
      .filter(file => !RUNTIME_BASENAME.test(path.basename(file)))
      .map(file => fs.readFileSync(file, 'utf8'));

    if (!contents.some(text => text.includes(appConfig.SUPABASE_URL))) {
      problems.push(`the built bundle in ${dist} does not contain the Supabase URL ${appConfig.SUPABASE_URL}`);
    }
    if (buildKey && !(external && external.key) && !bundleContents.some(text => text.includes(buildKey))) {
      problems.push(`the built bundle in ${dist} does not contain the build-time publishable key, so the build dropped the injection`);
    }

    // Every runtime-config.js in the output is inspected, whether or not the
    // caller passed one: a secret key sitting in dist is a leak in the artifact
    // that will be served, and no option should be needed to catch it.
    const distRuntimeFiles = files.filter(file => RUNTIME_BASENAME.test(path.basename(file)));
    const servedRuntimeKeys = new Map();
    for (const file of distRuntimeFiles) {
      try {
        const config = readRuntimeConfig(file);
        const verdict = classify(config.key);
        servedRuntimeKeys.set(path.relative(dist, file), { key: config.key, verdict });
        if (!verdict.ok) problems.push(`runtime-config.js in dist at ${path.relative(dist, file)}: ${verdict.reason} [${verdict.kind}]`);
      } catch (error) {
        problems.push(`runtime-config.js in dist at ${path.relative(dist, file)} could not be read: ${error.message}`);
      }
    }

    const indexPath = path.join(dist, 'index.html');
    if (!fs.existsSync(indexPath)) {
      problems.push(`${indexPath} does not exist, so the served document cannot be checked`);
    } else {
      const tags = parseScriptTags(fs.readFileSync(indexPath, 'utf8'));
      const runtimeTags = tags.filter(tag => isRuntimeSrc(tag.attrs.src));
      const bundleTag = tags.find(tag => tag.attrs.src && /(^|\/)main[-.][^/]*\.js$/i.test(tag.attrs.src));

      if (runtimeTags.length > 1) {
        problems.push(`the served index.html loads ${runtimeTags.length} runtime config scripts: only one may define window.${appConfig.RUNTIME_GLOBAL}, and which one wins is not something this gate can prove`);
      }

      const runtimeTag = runtimeTags[0];
      if (!runtimeTag) {
        if (distRuntimeFiles.length) {
          problems.push(`dist contains ${distRuntimeFiles.map(file => path.relative(dist, file)).join(', ')} but the served index.html never loads it, so it is served without effect`);
        } else if (runtimeConfigPath) {
          problems.push('the served index.html does not load a runtime-config.js script, so the runtime key would never reach the application');
        } else {
          notes.push(`runtime route: NOT VERIFIED (this release carries no runtime config: no script in index.html and no runtime-config.js in dist; only the build-time key was validated)`);
        }
      } else {
        const src = runtimeTag.attrs.src;
        if ('async' in runtimeTag.attrs) problems.push('the runtime config script is loaded with async, so it can execute after the Angular bundle: the ordering is not proven');
        if ('defer' in runtimeTag.attrs) problems.push('the runtime config script is loaded with defer, so its execution order is not proven');
        const type = String(runtimeTag.attrs.type || '').toLowerCase();
        if (type && type !== 'text/javascript') {
          problems.push(`the runtime config script has type="${type}", so it is not a classic script and its execution order is not proven`);
        }
        if (/^[a-z]+:\/\//i.test(src) || src.startsWith('//')) {
          problems.push(`the runtime config script is loaded from ${src}, which is outside this build, so the served configuration cannot be verified locally`);
        } else if (bundleTag && runtimeTag.index > bundleTag.index) {
          problems.push('the served index.html loads the runtime config script after the Angular bundle, so the application reads window.__TPMS_CONFIG__ before it exists');
        } else if (!bundleTag) {
          problems.push('the served index.html has no recognisable Angular bundle script, so the runtime script\'s ordering could not be proven');
        }

        const servedPath = resolveServed(dist, src);
        if (!servedPath) {
          problems.push(`the runtime config script src "${src}" does not resolve to a file inside ${dist}`);
        } else if (!fs.existsSync(servedPath)) {
          problems.push(`the served index.html references "${src}" but ${path.relative(dist, servedPath)} is not present in dist, so the served configuration cannot be verified locally (NOT VERIFIED)`);
        } else {
          const served = servedRuntimeKeys.get(path.relative(dist, servedPath));
          if (served && served.verdict.ok) {
            runtimeRouteVerified = true;
            notes.push(`the served runtime config is ${path.relative(dist, servedPath)} (sha256 ${sha256(servedPath)}), loaded before the Angular bundle`);
          }
          if (external && external.sha256 !== sha256(servedPath)) {
            problems.push(`--runtime-config ${external.file} (sha256 ${external.sha256}) is not the file that dist serves (${path.relative(dist, servedPath)}, sha256 ${sha256(servedPath)}): the gate would approve a file that is not the one the browser loads`);
          }
          if (external && served && external.key && served.key && external.key !== served.key) {
            problems.push('the external runtime config and the served runtime config hold different keys');
          }
        }
      }
    }
    console.log(`checked ${files.length} built file(s) under ${dist}`);
  }
}

console.log(`Supabase URL: ${appConfig.SUPABASE_URL || '(missing)'}`);
console.log(`build-time key: ${buildKey ? `${mask(buildKey)} [${buildVerdict ? buildVerdict.kind : 'unchecked'}]` : '(none)'}`);
console.log(`external runtime config: ${runtimeConfigPath ? (external && external.key ? `${mask(external.key)} [${classify(external.key).kind}] ${runtimeConfigPath}` : '(unusable)') : '(no --runtime-config given)'}`);
console.log(`runtime route: ${runtimeRouteVerified ? 'verified against the file dist serves' : 'NOT VERIFIED'}`);
for (const note of notes) console.log(`note: ${note}`);
if (problems.length) {
  console.log('RESULT: FAIL');
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exit(1);
}
console.log(dist && !runtimeRouteVerified ? 'RESULT: PASS (build-time route only; runtime route NOT VERIFIED)' : 'RESULT: PASS');
