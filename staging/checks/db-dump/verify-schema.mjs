#!/usr/bin/env node
/**
 * Proves a schema-only pg_dump carries the same object counts as the live
 * database. No row is read, stored or compared: this is about structure.
 *
 *   node staging/checks/db-dump/verify-schema.mjs DUMP.sql LIVE-COUNTS.txt [--control]
 *
 * LIVE-COUNTS.txt is one "<category> <count>" line per category, read from the
 * catalog with the query in run.sh: tables, views, columns, indexes,
 * constraints, triggers, functions, policies, sequences, types.
 *
 * The dump is read as text and the matching statements are counted. A category
 * present in the live counts but absent from the dump, or with a different
 * number, fails. --control adds one to the first category so the check must
 * fail; a control that passes means the check is not reading what it claims to.
 *
 * Exit 0 only when every category matches, 1 on a mismatch, 2 on bad input.
 */
import fs from 'node:fs'

const [dumpPath, livePath, ...flags] = process.argv.slice(2)
if (!dumpPath || !livePath) {
  console.error('usage: verify-schema.mjs DUMP.sql LIVE-COUNTS.txt [--control]')
  process.exit(2)
}
const control = flags.includes('--control')
for (const p of [dumpPath, livePath]) {
  if (!fs.existsSync(p)) { console.error(`FAIL: ${p} does not exist`); process.exit(2) }
}

const dump = fs.readFileSync(dumpPath, 'utf8')
const live = new Map()
for (const line of fs.readFileSync(livePath, 'utf8').split('\n')) {
  if (!line.trim()) continue
  const m = line.trim().match(/^([a-z_]+)\s+(\d+)$/)
  if (!m) { console.error(`FAIL: live count line is not "<category> <count>": ${line}`); process.exit(2) }
  live.set(m[1], Number(m[2]))
}
if (live.size === 0) { console.error('FAIL: the live count file is empty; nothing was compared'); process.exit(2) }

// Inside CREATE TABLE blocks: column definitions, and constraints written inline.
// pg_dump writes primary keys and uniques inline and foreign keys as a separate
// ALTER TABLE ... ADD CONSTRAINT, so both places have to be counted.
let columns = 0
let inlineConstraints = 0
{
  const lines = dump.split('\n')
  let depth = 0
  for (const line of lines) {
    if (depth === 0) {
      if (/^CREATE TABLE public\.[A-Za-z0-9_]+ \(/.test(line)) depth = 1
      continue
    }
    if (/^\);/.test(line)) { depth = 0; continue }
    const t = line.trim()
    if (!t || t.startsWith('--')) continue
    if (/^(CONSTRAINT|PRIMARY KEY|UNIQUE|FOREIGN KEY|CHECK|EXCLUDE)\b/i.test(t)) { inlineConstraints += 1; continue }
    columns += 1
  }
}

const count = (re) => (dump.match(re) || []).length
const inDump = new Map([
  ['tables', count(/^CREATE TABLE public\./gm)],
  ['views', count(/^CREATE (OR REPLACE )?VIEW public\./gm)],
  ['columns', columns],
  ['indexes', count(/^CREATE (UNIQUE )?INDEX /gm)],
  ['constraints', count(/^ALTER TABLE [^;]*ADD CONSTRAINT /gm) + inlineConstraints],
  ['triggers', count(/^CREATE TRIGGER /gm)],
  ['functions', count(/^CREATE (OR REPLACE )?FUNCTION public\./gm)],
  ['policies', count(/^CREATE POLICY /gm)],
  ['sequences', count(/^CREATE SEQUENCE public\./gm)],
  ['types', count(/^CREATE TYPE public\./gm)],
])

if ([...inDump.values()].every((n) => n === 0)) {
  console.error('FAIL: no schema statements found in the dump; nothing was compared')
  process.exit(1)
}

const categories = [...live.keys()].sort()
if (control) {
  const first = categories[0]
  live.set(first, live.get(first) + 1)
  console.log(`CONTROL: expecting ${first} to differ (live ${live.get(first) - 1}, claimed ${live.get(first)})`)
}

let failures = 0
console.log('category          live      dump      status')
for (const c of categories) {
  const want = live.get(c)
  const got = inDump.get(c) ?? 0
  let status = 'ok'
  if (got !== want) { status = 'COUNT MISMATCH'; failures += 1 }
  console.log(`${c.padEnd(16)} ${String(want).padStart(6)}  ${String(got).padStart(8)}  ${status}`)
}

if (control) {
  if (failures === 0) {
    console.error('FAIL: the control run passed. The check is not reading the counts it claims to compare.')
    process.exit(1)
  }
  console.log(`RESULT: control behaved correctly (${failures} mismatch reported, exit 1)`)
  process.exit(1)
}
if (failures > 0) {
  console.error(`RESULT: FAIL (${failures} of ${categories.length} categories do not match)`)
  process.exit(1)
}
console.log(`RESULT: PASS (${categories.length} categories, the dump carries the live structure)`)
