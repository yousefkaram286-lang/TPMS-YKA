/**
 * Localization check that runs without the Angular compiler.
 *
 * Asserts that the two catalogs carry the same keys, that no key has an empty
 * value, that a key used in a template exists, and that no aria-label is a
 * hard-coded English literal (which is what a screen reader reads out in Arabic).
 */
import fs from 'node:fs';
import path from 'node:path';

const repo = process.env.TPMS_ROOT || path.resolve(new URL('../..', import.meta.url).pathname);
const read = file => fs.readFileSync(path.join(repo, file), 'utf8').replace(/\r\n/g, '\n');

function catalog(file) {
  const text = read(file);
  const entries = new Map();
  // Keys appear both single- and double-quoted in the catalogs.
  for (const match of text.matchAll(/^\s*(?:'([^']+)'|"([^"]+)"):\s*(?:'((?:[^'\\]|\\.)*)'|"([^"]*)"|`([^`]*)`)/gm)) {
    entries.set(match[1] ?? match[2], match[3] ?? match[4] ?? match[5] ?? '');
  }
  return entries;
}

const en = catalog('src/app/core/i18n/en.ts');
const ar = catalog('src/app/core/i18n/ar.ts');
const failures = [];

const onlyEn = [...en.keys()].filter(key => !ar.has(key));
const onlyAr = [...ar.keys()].filter(key => !en.has(key));
if (onlyEn.length) failures.push(`keys only in en: ${onlyEn.join(', ')}`);
if (onlyAr.length) failures.push(`keys only in ar: ${onlyAr.join(', ')}`);

for (const [key, value] of en) if (!String(value).trim()) failures.push(`empty English value: ${key}`);
for (const [key, value] of ar) if (!String(value).trim()) failures.push(`empty Arabic value: ${key}`);

// Keys used in templates and components must exist in both catalogs.
const sources = [];
const walk = dir => {
  for (const entry of fs.readdirSync(path.join(repo, dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(relative); continue; }
    if (/\.(ts|html)$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)) sources.push(relative);
  }
};
walk('src/app');
const used = new Set();
for (const file of sources) {
  const text = read(file);
  for (const match of text.matchAll(/translate\(\s*'([^']+)'/g)) used.add(match[1]);
  for (const match of text.matchAll(/translate\(\s*"([^"]+)"/g)) used.add(match[1]);
}
for (const key of used) {
  if (key.includes('+') || key.includes('${')) continue;
  // A prefix used as `translate('dashboard.error.' + reason)` is not a key.
  if (key.endsWith('.')) continue;
  if (!en.has(key)) failures.push(`used but not in en catalog: ${key}`);
  if (!ar.has(key)) failures.push(`used but not in ar catalog: ${key}`);
}

// A literal aria-label is read aloud in the current language; it must be translated.
const literalAria = [];
for (const file of sources) {
  const text = read(file);
  for (const match of text.matchAll(/\[attr\.aria-label\]="'([^']*)'"/g)) literalAria.push(`${file}: ${match[1]}`);
  for (const match of text.matchAll(/\[attr\.aria-label\]="([^"']*[A-Za-z]{4,}[^"']*)"/g)) {
    const value = match[1];
    // A method call or an interpolation is already dynamic.
    if (/translate|translation|\{\{|\(/.test(value)) continue;
    literalAria.push(`${file}: ${value.slice(0, 60)}`);
  }
}
if (literalAria.length) failures.push(`hard-coded aria-label: ${literalAria.join(' | ')}`);

console.log(`en keys: ${en.size}, ar keys: ${ar.size}, keys used in code: ${used.size}`);
if (failures.length) {
  for (const failure of failures) console.log(`FAIL  ${failure}`);
  process.exit(1);
}
console.log('localization check passed');
