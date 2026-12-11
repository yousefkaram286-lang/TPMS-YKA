import { ReportService } from '/tmp/port/src/app/core/services/report.service.ts';
import { buildReport } from '/tmp/port/src/app/features/reports/reports.service.ts';
import { EN } from '/tmp/port/src/app/core/i18n/en.ts';
import { AR } from '/tmp/port/src/app/core/i18n/ar.ts';
import * as fonts from '/tmp/port/src/app/core/utils/pdf-arabic-font.ts';
import fs from 'node:fs';

const interpolate = (text, params) => (params
  ? String(text).replace(/\{(\w+)\}/g, (_, name) => (params[name] ?? `{${name}}`))
  : text);
// Second argument: 'ar' renders the same five reports in Arabic, which is the only
// way to see the RTL layout of a page that has never been printed before.
const LANG = process.argv[3] === 'ar' ? 'ar' : 'en';
const CATALOG = LANG === 'ar' ? AR : EN;
globalThis.__translation = {
  t: (key, params) => interpolate(CATALOG[key] ?? key, params),
  translate: (key, params) => interpolate(CATALOG[key] ?? key, params),
  isArabic: () => LANG === 'ar',
  dir: () => (LANG === 'ar' ? 'rtl' : 'ltr'),
  currentLanguage: () => LANG
};

const day = (n) => new Date(2026, 11, n);
const production = (id, date, lineId, productId, presses, produced) => ({ id, date, lineId, productId, shiftId: 'sh1', presses, produced, piecesPerPress: 10.5 });
const productions = [production('p1','2026-12-08','l1','pr1',80,840), production('p2','2026-12-09','l1','pr1',91,955.5), production('p3','2026-12-09','l2','pr2',96,6144)];
const sessions = [
  { id: 's1', date: '2026-12-08', lineId: 'l1', overtimeHours: 0, notes: '', dailyLineTime: [{ lineId: 'l1', overtimeHours: 0, downtimeMinutes: 30, downtimeReason: 'breakdown', notes: '' }] },
  { id: 's2', date: '2026-12-09', lineId: 'l1', overtimeHours: 2, notes: '', dailyLineTime: [{ lineId: 'l1', overtimeHours: 2, downtimeMinutes: 45, downtimeReason: 'power', notes: '' }] },
  { id: 's3', date: '2026-12-09', lineId: 'l2', overtimeHours: 0, notes: '', dailyLineTime: [{ lineId: 'l2', overtimeHours: 0, downtimeMinutes: 20, downtimeReason: 'cleaning', notes: '' }] }
];
const materials = [
  { id: 'm1', date: '2026-12-08', lineId: 'l1', productId: 'pr1', mixCount: 2,
    materials: [{ materialId: 'mat1', materialName: 'Cement', unit: 'kg', actualQuantity: 200, theoreticalQuantity: 190, unitCost: 2, totalCost: 400, dimensionOk: true },
                { materialId: 'mat2', materialName: 'Sand', unit: 'kg', actualQuantity: 3250, theoreticalQuantity: 3200, unitCost: 0.5, totalCost: 1625, dimensionOk: true }] }
];
const releases = [{ id: 'r1', releaseDate: '2026-12-09', lineId: 'l1', productId: 'pr1', releasedQuantity: 500 }];
const lines = [{ id: 'l1', name: 'Line 1' }, { id: 'l2', name: 'Line 2' }];
const products = [{ id: 'pr1', name: 'Solid Block' }, { id: 'pr2', name: 'Hollow Block' }];
const qualityTests = [{ id: 'q1', date: '2026-12-09', testDate: '2026-12-09', productId: 'pr1', productName: 'Solid Block', lineId: 'l1', lineName: 'Line 1',
  // A realistic three-sample event: every field the model requires is present, so the
// rendered page shows the weights and loads a real row carries. A fixture with only
// `compression` printed dashes in six columns and hid what the review is looking at.
  samples: [
    { sampleNumber: 1, actualHeight: 10.1, standardHeight: 10, heightDifference: 0.1, actualWeight: 12.2, standardWeight: 12, weightDifference: 0.2, load: 700, compression: 20, compressionResult: 'PASS' },
    { sampleNumber: 2, actualHeight: 10.0, standardHeight: 10, heightDifference: 0, actualWeight: 12.0, standardWeight: 12, weightDifference: 0, load: 735, compression: 21, compressionResult: 'PASS' },
    { sampleNumber: 3, actualHeight: 10.3, standardHeight: 10, heightDifference: 0.3, actualWeight: 11.4, standardWeight: 12, weightDifference: -0.6, load: 420, compression: 12, compressionResult: 'FAIL' }
  ] }];
const source = { productions, sessions, materials, tests: qualityTests, releases, lines, products, costs: [] };
const range = { startDate: '2026-12-01', endDate: '2026-12-10', preset: 'custom', label: 'custom' };

const service = new ReportService();
const out = [];
// The eight report kinds the Reports screen offers. Three print from the raw data in
// the PDF layer; five print the report the screen computed.
const KINDS = ['production', 'materials', 'quality', 'downtime', 'lines', 'output', 'costs', 'efficiency'];
for (const kind of KINDS) {
  const computed = ['downtime', 'lines', 'output', 'costs', 'efficiency'].includes(kind);
  const report = computed ? buildReport(kind, { from: range.startDate, to: range.endDate, lineId: '', productId: '' }, source) : undefined;
  const params = { type: kind, range, productions, sessions, materials, qualityTests: qualityTests, releases, products, shifts: [{ id: 'sh1', name: 'Morning' }], lines, materialsMaster: [], unitCostsMaster: [], report };
  await service.loadPdfLibraries();
  // esbuild's CJS interop leaves the module object where the app expects the class.
  const pdfMod = service.pdf;
  if (pdfMod && typeof pdfMod !== 'function') service.pdf = pdfMod.default ?? pdfMod.jsPDF ?? pdfMod;
  const tableMod = service.pdfTable;
  if (tableMod && typeof tableMod !== 'function') service.pdfTable = tableMod.default ?? tableMod;
  const doc = service.buildPdfDoc(params, fonts);
  const bytes = doc.output('arraybuffer');
  const file = `${process.argv[2] ?? '/tmp/pdf-render'}/${kind}${LANG === 'ar' ? '-ar' : ''}.pdf`;
  fs.writeFileSync(file, Buffer.from(bytes));
  out.push({ kind, pages: doc.getNumberOfPages(), bytes: bytes.byteLength, rows: report ? report.rows.length : null, kpis: report ? report.kpis.length : null });
}
console.log(JSON.stringify(out));
