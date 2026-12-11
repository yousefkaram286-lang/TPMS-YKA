/**
 * Accessibility checks that run without the Angular compiler.
 *
 * Three things a screen reader needs and a template can get wrong silently:
 * a control with no accessible name, an icon-only button that announces nothing,
 * and an error that appears without being announced.
 */
import fs from 'node:fs';
import path from 'node:path';

const repo = process.env.TPMS_ROOT || path.resolve(new URL('../..', import.meta.url).pathname);
const files = [];
const walk = dir => {
  for (const entry of fs.readdirSync(path.join(repo, dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(relative); continue; }
    if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) files.push(relative);
    if (entry.name.endsWith('.html')) files.push(relative);
  }
};
walk('src/app');

const findings = [];
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

for (const file of files) {
  const text = fs.readFileSync(path.join(repo, file), 'utf8').replace(/\r\n/g, '\n');

  // An icon-only button must carry an accessible name.
  for (const match of text.matchAll(/<button\b[^>]*>([\s\S]{0,400}?)<\/button>/g)) {
    const tag = match[0];
    const inner = match[1];
    const hasIcon = /<mat-icon>/.test(inner);
    const hasText = /[A-Za-z\u0600-\u06FF]/.test(inner.replace(/<[^>]*>/g, '').replace(/\{\{[^}]*\}\}/g, 'x'));
    const named = /aria-label|aria-labelledby|matTooltip/.test(tag);
    if (hasIcon && !hasText && !named) {
      findings.push(`${file}:${lineOf(text, match.index)} icon-only button with no accessible name`);
    }
  }

  // A form control needs an accessible name: an aria-label, an id a <label for> points
  // at, or a <label> wrapped around it (which is what these templates mostly do).
  const wrappedInLabel = index => {
    const before = text.slice(Math.max(0, index - 600), index);
    const opened = before.lastIndexOf('<label');
    const closed = before.lastIndexOf('</label>');
    return opened > closed;
  };
  for (const match of text.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
    const attributes = match[2];
    if (/type="hidden"/.test(attributes)) continue;
    const named = /aria-label|aria-labelledby|\bid="[^"]+"|\[attr\.aria-label\]/.test(attributes);
    if (!named && !wrappedInLabel(match.index)) {
      findings.push(`${file}:${lineOf(text, match.index)} <${match[1]}> with no accessible name`);
    }
  }

  // An error the user must notice is announced, not only coloured.
  for (const match of text.matchAll(/<div[^>]*class="[^"]*(invalid-feedback|error-text|save-error|warning-alert|error-state)[^"]*"[^>]*>/g)) {
    if (!/role="alert"|aria-live/.test(match[0])) {
      findings.push(`${file}:${lineOf(text, match.index)} ${match[1]} block without role="alert"`);
    }
  }
}

const unique = [...new Set(findings)];
console.log(`scanned ${files.length} files, ${unique.length} finding(s)`);
for (const finding of unique.slice(0, 60)) console.log('  ' + finding);
if (unique.length > 60) console.log(`  ... ${unique.length - 60} more`);
process.exit(unique.length === 0 ? 0 : 1);
