#!/usr/bin/env node
/**
 * Proves a plain-SQL pg_dump holds every row the live database had.
 *
 *   node staging/checks/db-dump/verify-counts.mjs DUMP.sql LIVE-COUNTS.txt [--control]
 *
 * LIVE-COUNTS.txt is one line per table: "<tablename> <exact row count>".
 * The dump is read as text and the rows inside each "COPY public.<table> (...)"
 * block are counted up to the "\." terminator. A table present in the live
 * counts but absent from the dump, or with a different number of rows, fails.
 *
 * --control adds one to the first live count before comparing, so the check
 * must fail. If it passes under --control, the check is not reading what it
 * claims to read, and the run is a failure either way.
 *
 * Exit 0 only when every table matches. Exit 1 otherwise. Exit 2 on bad input.
 */
import fs from 'node:fs'

const [dumpPath, livePath, ...flags] = process.argv.slice(2)
if (!dumpPath || !livePath) {
  console.error('usage: verify-counts.mjs DUMP.sql LIVE-COUNTS.txt [--control]')
  process.exit(2)
}
const control = flags.includes('--control')

for (const p of [dumpPath, livePath]) {
  if (!fs.existsSync(p)) {
    console.error(`FAIL: ${p} does not exist`)
    process.exit(2)
  }
}

const dump = fs.readFileSync(dumpPath, 'utf8')
const liveLines = fs.readFileSync(livePath, 'utf8').split('\n').filter((l) => l.trim() !== '')

if (liveLines.length === 0) {
  console.error('FAIL: the live count file is empty; nothing was compared')
  process.exit(2)
}

const live = new Map()
for (const line of liveLines) {
  const m = line.trim().match(/^(\S+)\s+(\d+)$/)
  if (!m) {
    console.error(`FAIL: live count line is not "<table> <count>": ${line}`)
    process.exit(2)
  }
  if (live.has(m[1])) {
    console.error(`FAIL: table listed twice in the live counts: ${m[1]}`)
    process.exit(2)
  }
  live.set(m[1], Number(m[2]))
}

// Rows inside each COPY block. pg_dump emits "COPY public.<table> (cols) FROM stdin;"
// then one line per row, then a line that is exactly "\.".
const inDump = new Map()
let current = null
let rows = 0
for (const line of dump.split('\n')) {
  if (current === null) {
    const m = line.match(/^COPY public\.([A-Za-z0-9_]+) \(/)
    if (m) {
      current = m[1]
      rows = 0
      inDump.set(current, 0)
    }
    continue
  }
  if (line === '\\.') {
    inDump.set(current, rows)
    current = null
    continue
  }
  rows += 1
}
if (current !== null) {
  console.error(`FAIL: the COPY block for ${current} has no "\." terminator; the dump is truncated`)
  process.exit(1)
}

if (inDump.size === 0) {
  console.error('FAIL: no COPY public.<table> blocks found in the dump; nothing was compared')
  process.exit(1)
}

const tables = [...live.keys()].sort()
if (control && tables.length > 0) {
  const first = tables[0]
  live.set(first, live.get(first) + 1)
  console.log(`CONTROL: expecting ${first} to differ (live ${live.get(first) - 1}, claimed ${live.get(first)})`)
}

let failures = 0
console.log('table                            live      dump      status')
for (const t of tables) {
  const want = live.get(t)
  const got = inDump.has(t) ? inDump.get(t) : null
  let status
  if (got === null) {
    status = 'MISSING FROM DUMP'
    failures += 1
  } else if (got !== want) {
    status = 'ROW COUNT MISMATCH'
    failures += 1
  } else if (want === 0) {
    status = 'ok (empty)'
  } else {
    status = 'ok'
  }
  console.log(`${t.padEnd(32)} ${String(want).padStart(6)}  ${String(got ?? '-').padStart(8)}  ${status}`)
}

const extra = [...inDump.keys()].filter((t) => !live.has(t))
if (extra.length > 0) {
  console.log(`note: tables in the dump with no live count (not compared): ${extra.sort().join(', ')}`)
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
  console.error(`RESULT: FAIL (${failures} of ${tables.length} tables do not match)`)
  process.exit(1)
}
console.log(`RESULT: PASS (${tables.length} tables, every row present in the dump)`)
