#!/usr/bin/env node
/**
 * The Browser E2E environment for RC1 (frozen reference d4e6a26).
 *
 * One process serves BOTH the production build and a mock of the two Supabase
 * endpoints the app talks to (GoTrue under /auth/v1, PostgREST under /rest/v1) on
 * the SAME origin. Same origin matters: the production CSP allows connect-src
 * 'self' plus the production project, so an app served from here reaches this mock
 * without loosening the policy, and nothing in the browser can reach the real
 * project.
 *
 * What it is: a fixture, not an emulator. It implements the parts of the API this
 * app actually uses - password sign-in, session, sign-out, and select/insert/
 * update/delete with the filters, ordering and Range paging supabase-js sends.
 * It does not implement RLS: the role comes from the token and the row policies
 * are the real database's job, proven by the SQL checks, not here.
 *
 * Scenarios: POST /__control { "fail": "401" | "403" | "network" | "none",
 * "delayMs": 0, "tables": ["material_records"] } makes the NEXT reads fail in that
 * shape, which is how the 401 / 403 / network / delayed-failure paths are driven
 * from a browser instead of from a unit test.
 *
 *   node staging/e2e/server.mjs [--port 4500] [--dist dist/tpms-web/browser]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const require = createRequire(import.meta.url);

const argOf = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
};
const PORT = Number(argOf('port', process.env.E2E_PORT || 4500));

// 4300 belongs to the application: `npm run start:isolated` serves the isolated
// configuration there and `verify:egress` targets it. The harness must never take it,
// and refusing is better than a confusing "port in use" from whichever process won the
// race - or, worse, an E2E run that quietly drove the dev server instead of the fixture.
if (PORT === 4300) {
  console.error('REFUSED: port 4300 is the application\'s isolated dev server (npm run start:isolated) and the default target of verify:egress.');
  console.error('The E2E fixture serves the built app and its own API; pick another port, e.g. --port 4500.');
  process.exit(2);
}
const DIST = path.resolve(root, argOf('dist', 'dist/tpms-web/browser'));

// ── synthetic accounts: never real, never reused outside this fixture ─────────
const ADMIN = {
  id: '00000000-0000-4000-8000-0000000000a1',
  email: 'e2e-admin@example.invalid',
  password: 'e2e-admin-password',
  role: 'Admin'
};
const USER = {
  id: '00000000-0000-4000-8000-0000000000b2',
  email: 'e2e-user@example.invalid',
  password: 'e2e-user-password',
  role: 'User'
};
const ACCOUNTS = [ADMIN, USER];

// ── the industrial fixture: two lines, two products, four days ────────────────
const LINES = [
  { id: 'e2e-line-1', name: 'Line 1 - Heavy', active: true, created_at: '2026-01-01T00:00:00.000Z' },
  { id: 'e2e-line-2', name: 'Line 2 - Standard', active: true, created_at: '2026-01-01T00:00:00.000Z' }
];
const PRODUCTS = [
  { id: 'e2e-block', name: 'Block 20', name_ar: 'بلوك 20', type: 'BLOCK', pieces_per_press: 10, product_area: 400, standard_strength: 45, standard_height: 10, standard_weight: 12, active: true, created_at: '2026-01-01T00:00:00.000Z' },
  { id: 'e2e-solid', name: 'Solid 15', name_ar: 'مصمت 15', type: 'SOLID', pieces_per_press: 64, product_area: 300, standard_strength: 180, standard_height: 12, standard_weight: 3.7, active: true, created_at: '2026-01-01T00:00:00.000Z' }
];
const MATERIALS = [
  { id: 'e2e-cement', name: 'Cement', unit: 'kg', conversion_kg_per_m3: null, active: true, created_at: '2026-01-01T00:00:00.000Z' },
  { id: 'e2e-sand', name: 'Sand', unit: 'kg', conversion_kg_per_m3: 1625, active: true, created_at: '2026-01-01T00:00:00.000Z' },
  { id: 'e2e-agg', name: 'Aggregate', unit: 'kg', conversion_kg_per_m3: 1550, active: true, created_at: '2026-01-01T00:00:00.000Z' },
  { id: 'e2e-water', name: 'Water', unit: 'L', conversion_kg_per_m3: null, active: true, created_at: '2026-01-01T00:00:00.000Z' }
];
const DAYS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];

const tables = {
  profiles: ACCOUNTS.map(account => ({
    id: account.id,
    username: account.email.split('@')[0],
    display_name: account.role + ' (E2E)',
    role: account.role,
    active: true,
    created_at: '2026-01-01T00:00:00.000Z'
  })),
  lines: LINES,
  products: PRODUCTS,
  materials: MATERIALS,
  shifts: [{ id: 'e2e-shift', name: 'Day', start_time: '08:00', end_time: '16:00', active: true, created_at: '2026-01-01T00:00:00.000Z' }],
  machines: [],
  line_products: LINES.flatMap(line => PRODUCTS.map((product, index) => ({
    id: `${line.id}-${product.id}`, line_id: line.id, product_id: product.id, active: true,
    created_at: '2026-01-01T00:00:00.000Z', position: index
  }))),
  unit_costs: MATERIALS.map((material, index) => ({
    id: 'e2e-uc-' + index, material_id: material.id, unit_cost: [2, 0.4, 0.35, 0.002][index],
    unit: material.unit, demo: false, created_at: '2026-01-01T00:00:00.000Z'
  })),
  recipes: [],
  productions: [],
  production_sessions: [],
  material_records: [],
  quality_tests: [],
  output_releases: []
};

// Deterministic rows: every day, both lines, both products, so a filter that does
// not reach the query is visible in the numbers.
DAYS.forEach((day, dayIndex) => {
  LINES.forEach((line, lineIndex) => {
    PRODUCTS.forEach((product, productIndex) => {
      const produced = 100 + dayIndex * 10 + lineIndex * 20 + productIndex * 5;
      tables.productions.push({
        id: `e2e-prod-${day}-${lineIndex}-${productIndex}`,
        date: day, line_id: line.id, product_id: product.id, shift_id: 'e2e-shift',
        produced, scrap: productIndex, created_at: `${day}T06:00:00.000Z`
      });
      tables.production_sessions.push({
        id: `e2e-sess-${day}-${lineIndex}-${productIndex}`,
        date: day, line_id: line.id, product_id: product.id, shift_id: 'e2e-shift',
        mix_count: 20 + dayIndex, produced_quantity: produced, operator: 'E2E',
        created_at: `${day}T06:05:00.000Z`
      });
      tables.material_records.push({
        id: `e2e-mat-${day}-${lineIndex}-${productIndex}`,
        date: day, line_id: line.id, product_id: product.id, shift_id: 'e2e-shift',
        mix_count: 20 + dayIndex, operator: 'E2E',
        materials: [
          { materialId: 'e2e-cement', materialName: 'Cement', unit: 'kg', perMixStandard: 200, perMixActual: 205, unitCost: 2 },
          { materialId: 'e2e-sand', materialName: 'Sand', unit: 'kg', perMixStandard: 380, perMixActual: 380, unitCost: 0.4 },
          { materialId: 'e2e-agg', materialName: 'Aggregate', unit: 'kg', perMixStandard: 500, perMixActual: 512, unitCost: 0.35 },
          { materialId: 'e2e-water', materialName: 'Water', unit: 'L', perMixStandard: 90, perMixActual: 95, unitCost: 0.002 }
        ],
        total_cost: 100 + dayIndex,
        created_at: `${day}T06:10:00.000Z`
      });
      tables.quality_tests.push({
        id: `e2e-q-${day}-${lineIndex}-${productIndex}`,
        test_date: day, date: day, line_id: line.id, product_id: product.id,
        area: 400, standard_weight: 12, load_value: 700 + dayIndex * 5,
        samples: [705 + dayIndex, 700 + dayIndex, 710 + dayIndex],
        created_at: `${day}T07:00:00.000Z`
      });
      tables.output_releases.push({
        id: `e2e-rel-${day}-${lineIndex}-${productIndex}`,
        release_date: day, date: day, line_id: line.id, product_id: product.id,
        released_quantity: produced - 5, created_at: `${day}T15:00:00.000Z`
      });
    });
  });
});

// ── scenario control: what the next reads should do ───────────────────────────
let scenario = { fail: 'none', delayMs: 0, tables: null, once: false };

// ── PostgREST filter semantics, the same ones the services send ───────────────
const splitTopLevel = (expression) => {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const char of expression) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += char;
  }
  if (current) parts.push(current);
  return parts;
};

const compare = (a, b, op) => {
  if (a === null || a === undefined) return false;
  const left = String(a);
  const right = String(b);
  switch (op) {
    case 'eq': return left === right;
    case 'neq': return left !== right;
    case 'lt': return left < right;
    case 'lte': return left <= right;
    case 'gt': return left > right;
    case 'gte': return left >= right;
    case 'like': return new RegExp('^' + right.replace(/%/g, '.*') + '$').test(left);
    default: return true;
  }
};

const parseTerm = (term) => {
  const text = term.trim();
  if (text.startsWith('and(') && text.endsWith(')')) {
    const parts = splitTopLevel(text.slice(4, -1)).map(parseTerm);
    return (row) => parts.every(part => part(row));
  }
  if (text.startsWith('or(') && text.endsWith(')')) {
    const parts = splitTopLevel(text.slice(3, -1)).map(parseTerm);
    return (row) => parts.some(part => part(row));
  }
  const match = text.match(/^([A-Za-z0-9_]+)\.(eq|neq|lt|lte|gt|gte|like)\.(.*)$/s);
  if (!match) return () => true;
  const [, column, op, value] = match;
  return (row) => compare(row[column], value, op);
};

/**
 * One query-string filter as PostgREST writes it: `column=op.value` (`eq.`, `gte.`,
 * `lt.`, ...). A bare value means equality. Without this, `line_id=eq.e2e-line-2`
 * compares against the whole string "eq.e2e-line-2" and matches nothing.
 */
const matchesParam = (row, key, rawValue) => {
  const match = /^(eq|neq|lt|lte|gt|gte|like)\.(.*)$/s.exec(rawValue);
  if (!match) return compare(row[key], rawValue, 'eq');
  return compare(row[key], match[2], match[1]);
};

// ── GoTrue, the parts supabase-js uses ────────────────────────────────────────
const tokenFor = (account) => {
  const payload = Buffer.from(JSON.stringify({ sub: account.id, role: 'authenticated', email: account.email })).toString('base64url');
  return `e2e.${payload}.${crypto.createHash('sha256').update(account.id + account.password).digest('base64url')}`;
};
const accountForToken = (token) => {
  if (!token) return null;
  return ACCOUNTS.find(account => tokenFor(account) === token) ?? null;
};
const userOf = (account) => ({
  id: account.id, aud: 'authenticated', role: 'authenticated', email: account.email,
  email_confirmed_at: '2026-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { display_name: account.role + ' (E2E)' }
});
const sessionOf = (account) => {
  const token = tokenFor(account);
  return {
    access_token: token,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `refresh-${account.id}`,
    user: userOf(account)
  };
};

const send = (res, status, body, headers = {}) => {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Expose-Headers': 'Content-Range',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    ...headers
  });
  res.end(payload);
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json' };

const readBody = (req) => new Promise((resolve) => {
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text) return resolve(null);
    try { resolve(JSON.parse(text)); } catch { resolve(null); }
  });
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const route = url.pathname;

  if (req.method === 'OPTIONS') return send(res, 204, undefined);

  // ── control plane for the scenarios ──
  if (route === '/__control') {
    const body = await readBody(req);
    if (req.method === 'POST' && body) scenario = { fail: 'none', delayMs: 0, tables: null, once: false, ...body };
    return send(res, 200, scenario);
  }

  // ── GoTrue ──
  if (route === '/auth/v1/token') {
    const body = await readBody(req);
    const account = ACCOUNTS.find(item => item.email === body?.email && item.password === body?.password);
    if (!account) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
    return send(res, 200, sessionOf(account));
  }
  if (route === '/auth/v1/user') {
    const account = accountForToken((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (!account) return send(res, 401, { message: 'invalid claim: missing sub claim' });
    return send(res, 200, userOf(account));
  }
  if (route === '/auth/v1/logout') return send(res, 204, undefined);
  if (route.startsWith('/auth/v1/')) return send(res, 404, { message: 'not implemented in the fixture: ' + route });

  // ── PostgREST ──
  if (route.startsWith('/rest/v1/')) {
    const table = route.slice('/rest/v1/'.length);
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const account = accountForToken(token);

    const wantsThisTable = !scenario.tables || scenario.tables.includes(table);
    if (scenario.fail !== 'none' && wantsThisTable) {
      const fail = scenario.fail;
      if (scenario.once) scenario = { ...scenario, fail: 'none' };
      if (fail === 'network') return req.socket.destroy();
      if (fail === '401') return send(res, 401, { code: '401', message: 'JWT expired', details: 'the fixture was told to answer 401' });
      if (fail === '403') return send(res, 403, { code: '42501', message: 'permission denied for table ' + table, details: 'the fixture was told to answer 403' });
      // 'delay' is a failure that arrives late, not a slow success: the read waits,
      // then fails, which is the shape that used to leave the skeleton on screen.
      if (fail === 'delay') {
        await new Promise(resolve => setTimeout(resolve, scenario.delayMs || 1500));
        return send(res, 500, { code: '57014', message: 'canceling statement due to statement timeout' });
      }
    }
    if (scenario.delayMs && wantsThisTable) await new Promise(resolve => setTimeout(resolve, scenario.delayMs));
    if (!account) return send(res, 401, { code: '401', message: 'JWT missing' });

    const rows = tables[table];
    if (!rows) return send(res, 404, { code: '42P01', message: `relation "public.${table}" does not exist` });

    if (req.method === 'GET') {
      let data = [...rows];
      for (const [key, value] of url.searchParams.entries()) {
        if (['select', 'order', 'limit', 'offset', 'apikey'].includes(key)) continue;
        // PostgREST writes these as `or=(...)`, so the value already carries the
        // parentheses that wrap the group.
        const group = value.startsWith('(') && value.endsWith(')') ? value.slice(1, -1) : value;
        if (key === 'or') { data = data.filter(parseTerm(`or(${group})`)); continue; }
        if (key === 'and') { data = data.filter(parseTerm(`and(${group})`)); continue; }
        data = data.filter(row => matchesParam(row, key, value));
      }
      const order = url.searchParams.get('order');
      if (order) {
        const specs = order.split(',').map(spec => {
          const [column, ...rest] = spec.split('.');
          return { column, ascending: !rest.includes('desc') };
        });
        data.sort((left, right) => {
          for (const spec of specs) {
            const a = left[spec.column];
            const b = right[spec.column];
            if (a === b) continue;
            if (a === null || a === undefined) return spec.ascending ? -1 : 1;
            if (b === null || b === undefined) return spec.ascending ? 1 : -1;
            const result = String(a) < String(b) ? -1 : 1;
            return spec.ascending ? result : -result;
          }
          return 0;
        });
      }
      const total = data.length;
      // supabase-js .range(from, to) arrives as a Range header, not a query string.
      const rangeHeader = req.headers.range;
      let from = 0;
      let to = total - 1;
      if (rangeHeader) {
        const match = /(\d+)-(\d*)/.exec(rangeHeader);
        if (match) { from = Number(match[1]); to = match[2] ? Number(match[2]) : total - 1; }
      } else if (url.searchParams.get('limit')) {
        to = Math.min(to, from + Number(url.searchParams.get('limit')) - 1);
      }
      const page = data.slice(from, to + 1);
      return send(res, page.length ? 206 : 200, page, {
        'Content-Range': `${from}-${from + Math.max(page.length - 1, 0)}/${total}`
      });
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      const incoming = Array.isArray(body) ? body : [body];
      const stored = incoming.map(row => {
        const record = { id: row.id ?? crypto.randomUUID(), created_at: row.created_at ?? new Date().toISOString(), ...row };
        if (rows.some(existing => existing.id === record.id)) {
          const error = new Error('duplicate key value violates unique constraint');
          error.code = '23505';
          throw error;
        }
        rows.push(record);
        return record;
      });
      return send(res, 201, Array.isArray(body) ? stored : stored[0]);
    }

    if (req.method === 'PATCH') {
      const body = await readBody(req);
      let updated = [];
      for (const row of rows) {
        const matches = [...url.searchParams.entries()]
          .filter(([key]) => !['select'].includes(key))
          .every(([key, value]) => matchesParam(row, key, value));
        if (matches) { Object.assign(row, body); updated.push(row); }
      }
      return send(res, 200, updated);
    }

    if (req.method === 'DELETE') {
      const keep = [];
      let removed = 0;
      for (const row of rows) {
        const matches = [...url.searchParams.entries()]
          .filter(([key]) => !['select'].includes(key))
          .every(([key, value]) => matchesParam(row, key, value));
        if (matches) removed += 1; else keep.push(row);
      }
      tables[table] = keep;
      return send(res, 200, [], { 'Content-Range': `*/${removed}` });
    }
    return send(res, 405, { message: 'method not allowed in the fixture' });
  }

  // ── the runtime configuration the build expects a host to serve ──
  // The committed build carries an empty publishable key on purpose, and the app
  // refuses to start without one, so the fixture supplies it here. The URL stays the
  // compiled one: the driver intercepts those requests, so the artifact under test is
  // the shipped one and nothing reaches the real project.
  if (route === '/runtime-config.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    return res.end(`window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_e2e_fixture_only' };\n`);
  }

  // ── the built application ──
  let filePath = path.join(DIST, route === '/' ? 'index.html' : route);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(DIST, 'index.html');
  const extension = path.extname(filePath);
  if (extension === '.html') {
    // A real host serves runtime-config.js next to index.html and loads it first.
    const html = fs.readFileSync(filePath, 'utf8').replace(
      /<script/i,
      '<script src="/runtime-config.js"></script>\n  <script'
    );
    res.writeHead(200, { 'Content-Type': MIME['.html'] });
    return res.end(html);
  }
  res.writeHead(200, { 'Content-Type': MIME[extension] ?? 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`E2E fixture on http://127.0.0.1:${PORT} serving ${DIST}`);
  console.log(`accounts: ${ADMIN.email} / ${USER.email} (passwords in staging/e2e/README.md)`);
});
