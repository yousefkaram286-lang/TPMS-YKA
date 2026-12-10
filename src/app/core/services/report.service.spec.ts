import { TestBed } from '@angular/core/testing';
import { TranslationService } from './translation.service';

import { ReportService, ReportParams } from './report.service';

import { Production } from '../models/production.model';
import { ProductionSession } from '../models/production-session.model';
import { MaterialRecord } from '../models/material-record.model';
import { QualityTest, QualitySample } from '../models/quality-test.model';
import { OutputRelease } from '../models/output-release.model';
import { Product } from '../models/product.model';
import { Shift } from '../models/shift.model';
import { Line } from '../models/line.model';
import { Material } from '../models/material.model';
import { UnitCost } from '../models/unit-cost.model';
import { EfficiencyUtil } from '../utils/efficiency.util';

// ─── Seeds ────────────────────────────────────────────────────────────────────

const NOW = '2026-08-29T08:00:00.000Z';
const TODAY = '2026-08-29';

const PRODUCTS: Product[] = [
  { id: 'prd-a', name: 'Block 20', productArea: 0.2, standardStrength: 15, standardHeight: 200, standardWeight: 99, active: true, createdAt: NOW },
  { id: 'prd-b', name: 'Block 15', productArea: 0.2, standardStrength: 12, standardHeight: 200, standardWeight: 99, active: true, createdAt: NOW }
];

const LINES: Line[] = [
  { id: 'lin-1', name: 'Line 1 - Heavy', active: true, createdAt: NOW },
  { id: 'lin-2', name: 'Line 2 - Standard', active: true, createdAt: NOW }
];

const SHIFTS: Shift[] = [{ id: 'shift-1', name: 'Day', startTime: '07:00', endTime: '15:00', active: true, createdAt: NOW }];

const MASTER_MATERIALS: Material[] = [
  { id: 'mat-sand', name: 'Sand', unit: 'kg', conversionKgPerM3: 1600, active: true, createdAt: NOW },
  { id: 'mat-agg', name: 'Aggregate', unit: 'kg', conversionKgPerM3: 1400, active: true, createdAt: NOW },
  { id: 'mat-cement', name: 'Cement', unit: 'kg', conversionKgPerM3: 1300, active: true, createdAt: NOW },
  { id: 'mat-water', name: 'Water', unit: 'L', conversionKgPerM3: 1000, active: true, createdAt: NOW }
];

const UNIT_COSTS: UnitCost[] = [
  { id: 'uc-1', materialId: 'mat-cement', unit: 'kg', unitCost: 0.24, createdAt: NOW }
];



// ─── Factories ─────────────────────────────────────────────────────────────────

function makeSample(over: Partial<QualitySample> = {}): QualitySample {
  return { sampleNumber: 1, actualHeight: 200, actualWeight: 99, load: 4,
    compression: 20, compressionResult: 'PASS', ...over };
}

function makeProduction(over: Partial<Production> = {}): Production {
  return { id: 'prod-1', date: TODAY, lineId: 'lin-1', productId: 'prd-a',
    shiftId: 'shift-1', supervisor: 'QA', presses: 545, piecesPerPress: 10.5,
    produced: 5722.5, createdAt: NOW, ...over };
}

function makeRelease(over: Partial<OutputRelease> = {}): OutputRelease {
  return { id: 'rel-1', releaseDate: TODAY, productId: 'prd-a', lineId: 'lin-1',
    releasedQuantity: 50, dataSource: 'MANUAL_ENTRY', createdAt: NOW, ...over };
}

function makeLegacyRelease(over: Partial<OutputRelease> = {}): OutputRelease {
  return makeRelease({ id: 'rel-legacy-a-1', productId: undefined,
    dataSource: 'LEGACY_AMBIGUOUS_SESSION', legacySessionId: 'session-legacy', ...over });
}

function makeMaterial(over: Partial<MaterialRecord> = {}): MaterialRecord {
  return { id: 'mat-1', date: TODAY, lineId: 'lin-1', mixCount: 20,
    materials: [{ materialId: 'mat-cement', materialName: 'Cement', unit: 'kg',
      perMixStandard: 200, perMixActual: 200, theoreticalQuantity: 4000,
      actualQuantity: 4000, variance: 0, dimensionOk: true, unitCost: 0.24, totalCost: 960 }],
    totalCost: 960, createdAt: NOW, ...over };
}

function makeQuality(over: Partial<QualityTest> = {}): QualityTest {
  return { id: 'q-1', date: TODAY, testDate: TODAY, lineId: 'lin-1',
    productId: 'prd-a', productName: 'Block 20', productAreaSnapshot: 0.2,
    compressionStandardSnapshot: 15, standardHeightSnapshot: 200, standardWeightSnapshot: 99,
    samples: [makeSample(), makeSample({ sampleNumber: 2 }),
      makeSample({ sampleNumber: 3, load: 2, compression: 10, compressionResult: 'FAIL' })],
    createdAt: NOW, ...over };
}

function makeLegacyQuality(over: Partial<QualityTest> = {}): QualityTest {
  return makeQuality({ id: 'q-legacy', samples: undefined, compression: 20,
    result: 'PASS', decisionSource: 'LEGACY_AUTO_CALCULATED', ...over });
}

function makeSession(id: string, lineId = 'lin-1', overtimeHours = 0, downtimeMinutes = 0): ProductionSession {
  return { id, date: TODAY, lineId, shiftId: 'shift-1', supervisor: 'QA',
    overtime: overtimeHours > 0, overtimeHours, notes: '', createdAt: NOW,
    dailyLineTime: [{ lineId, overtimeHours, downtimeMinutes, downtimeReason: '', notes: '' }] };
}

function deepFreeze<T>(obj: T): T {
  Object.keys(obj as object).forEach((k) => {
    const v = (obj as any)[k];
    if (v && typeof v === 'object') deepFreeze(v);
  });
  return Object.freeze(obj);
}

function buildParams(over: Partial<ReportParams> = {}): ReportParams {
  return { type: 'production', range: { preset: 'custom', startDate: TODAY, endDate: TODAY, label: 'QA' },
    products: PRODUCTS, lines: LINES, shifts: SHIFTS, materialsMaster: MASTER_MATERIALS,
    unitCostsMaster: UNIT_COSTS, productions: [makeProduction()], sessions: [makeSession('session-1')],
    releases: [makeRelease()], materials: [makeMaterial()], qualityTests: [makeQuality()], ...over };
}

// ─── on-demand export dependencies (PDF only) ─────────────────────────────────

describe('ReportService', () => {
  let svc: ReportService;
  let fonts: typeof import('../utils/pdf-arabic-font');

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [ReportService] });
    svc = TestBed.inject(ReportService);
    TestBed.inject(TranslationService).setLanguage('en');
    await (svc as any).loadPdfLibraries();
    fonts = await import('../utils/pdf-arabic-font');
    const buildPdfDoc = (svc as any).buildPdfDoc.bind(svc);
    spyOn<any>(svc, 'buildPdfDoc').and.callFake((params: ReportParams, pdfFonts: typeof fonts) => {
      const doc = buildPdfDoc(params, pdfFonts);
      spyOn(doc, 'save').and.stub();
      return doc;
    });
  }, 30000); // Cold-loading the embedded font/PDF libraries can exceed Jasmine's 5-second default.

  describe('on-demand export dependencies', () => {
    it('loads PDF libraries only when requested and reuses the loaded dependencies', async () => {
      const fresh = TestBed.runInInjectionContext(() => new ReportService());
      expect((fresh as any).pdf).toBeUndefined();
      expect((fresh as any).pdfTable).toBeUndefined();
      await (fresh as any).loadPdfLibraries();
      const pdf = (fresh as any).pdf;
      const table = (fresh as any).pdfTable;
      expect(pdf).toBeDefined();
      expect(table).toBeDefined();
      await (fresh as any).loadPdfLibraries();
      expect((fresh as any).pdf).toBe(pdf);
      expect((fresh as any).pdfTable).toBe(table);
    });

    it('builds all six actual PDF reports in English and Arabic with the embedded Amiri font', () => {
      const types: ReportParams['type'][] = ['production', 'materials', 'quality', 'complete', 'daily', 'monthly'];
      for (const language of ['en', 'ar'] as const) {
        TestBed.inject(TranslationService).setLanguage(language);
        for (const type of types) {
          const doc = (svc as any).buildPdfDoc(buildParams({ type }), fonts);
          expect(doc.getNumberOfPages()).withContext(language + '/' + type).toBeGreaterThan(0);
          expect(doc.getFontList()['Amiri']).toBeDefined();
          expect(doc.output('arraybuffer').byteLength).toBeGreaterThan(1000);
        }
      }
    });
  });

  describe('localized report presentation', () => {
    it('shows Arabic PASS and FAIL in PDF rows while preserving source status', () => {
      const translation = TestBed.inject(TranslationService);
      translation.setLanguage('ar');
      const rows = deepFreeze([['PASS'], ['FAIL']]);
      const display = (svc as any).pdfDisplayRows([[translation.t('reports.pdf.Result')]], rows);
      expect(display).toEqual([[translation.t('reports.status.pass')], [translation.t('reports.status.fail')]]);
      expect(rows).toEqual([['PASS'], ['FAIL']]);
    });

    it('preserves fractional Produced in PDF totals and presentation', () => {
      expect((svc as any).buildOperationKpis(buildParams()).produced).toBe(5722.5);
      expect((svc as any).fmtNum(5722.5)).toBe('5,722.5');
    });

    it('keeps trolley-derived whole Presses and fractional Produced in PDF statistics', () => {
      const params = buildParams({ productions: [makeProduction({
        presses: 427, produced: 9607.5,
        trolleyCount: 30.5, pressesPerTrolley: 14, piecesPerPress: 22.5
      })] });
      const stats = (svc as any).computeStats(params);
      expect(stats.totalPresses).toBe(427);
      expect(stats.totalProduced).toBe(9607.5);
      expect((svc as any).fmtNum(stats.totalPresses)).toBe('427');
      expect((svc as any).fmtNum(stats.totalProduced)).toBe('9,607.5');
    });

    it('includes a zero-production trolley session in PDF statistics as 0', () => {
      const params = buildParams({ productions: [
        makeProduction({ id: 'stopped', presses: 0, produced: 0, trolleyCount: 0, pressesPerTrolley: 14 }),
        makeProduction({ id: 'running', presses: 427, produced: 4483.5, trolleyCount: 30.5, pressesPerTrolley: 14, piecesPerPress: 10.5 })
      ] });
      const stats = (svc as any).computeStats(params);
      expect(stats.totalPresses).toBe(427);
      expect(stats.totalProduced).toBe(4483.5);
      expect((svc as any).fmtNum(stats.totalProduced)).toBe('4,483.5');
    });
  });


  describe('F4 - an unentered quantity is never printed as zero', () => {
    const unentered = () => makeMaterial({
      materials: [
        { materialId: 'mat-cement', materialName: 'Cement', unit: 'kg',
          perMixStandard: 200, perMixActual: null, theoreticalQuantity: 4000,
          actualQuantity: null, variance: null, dimensionOk: true, unitCost: 0.24, totalCost: null },
        { materialId: 'mat-sand', materialName: 'Sand', unit: 'kg',
          perMixStandard: 400, perMixActual: null, theoreticalQuantity: 8000,
          actualQuantity: null, variance: null, dimensionOk: true, unitCost: 0, totalCost: null }
      ],
      totalCost: null
    });

    it('leaves the line totals empty when nothing was entered', () => {
      const params = buildParams({ materials: [unentered()] });
      const rows = (svc as any).buildMaterialUsageRows(params);
      expect(rows[0].cementKg).toBeNull();
      expect(rows[0].sandKg).toBeNull();
      expect(rows[0].sandM3).toBeNull();
      expect((svc as any).fmtNum(rows[0].cementKg)).toBe('—');
      expect((svc as any).fmtM3(rows[0].sandM3)).toBe('—');
    });

    it('prints a dash rather than 0 kg in the materials table', () => {
      const params = buildParams({ materials: [unentered()] });
      const rows = (svc as any).buildMaterialsBody(params);
      // Theoretical still prints; actual and variance do not pretend to be zero.
      expect(rows[0][7]).toBe('—');
      expect(rows[0][8]).toBe('—');
      expect(rows[0][10]).toBe('—');
    });

    it('keeps a typed zero a zero', () => {
      const zero = makeMaterial({
        materials: [{ materialId: 'mat-cement', materialName: 'Cement', unit: 'kg',
          perMixStandard: 200, perMixActual: 0, theoreticalQuantity: 4000,
          actualQuantity: 0, variance: -4000, dimensionOk: true, unitCost: 0.24, totalCost: 0 }]
      });
      const params = buildParams({ materials: [zero] });
      expect((svc as any).materialKgByName(params, 'Cement')).toBe(0);
      expect((svc as any).buildMaterialUsageRows(params)[0].cementKg).toBe(0);
      expect((svc as any).fmtNum(0)).toBe('0');
    });

    it('adds entered quantities and skips the unentered ones', () => {
      const params = buildParams({ materials: [makeMaterial(), unentered()] });
      expect((svc as any).materialKgByName(params, 'Cement')).toBe(4000);
    });

    it('still prints a cost dash for a record with no materials rows', () => {
      const empty = makeMaterial({ materials: [], totalCost: 0 });
      const rows = (svc as any).buildMaterialsBody(buildParams({ materials: [empty] }));
      expect(rows[0].slice(4, 9)).toEqual(['–', '–', '–', '–', '–']);
      expect(rows[0][9]).toBe('—');
    });
  });

  describe('INTEGRITY', () => {
    it('29. report generation does not modify Production records', async () => {
      const params = buildParams({
        productions: deepFreeze([makeProduction(), makeProduction({ id: 'prod-2', productId: 'prd-b', presses: 322, produced: 3381 })]),
        releases: deepFreeze([makeRelease()]),
        materials: deepFreeze([makeMaterial()]),
        qualityTests: deepFreeze([makeQuality()])
      });
      const before = JSON.stringify(params);
      await svc.generate(params);
      expect(JSON.stringify(params)).toBe(before);
    });

    it('30. report generation does not modify Output Release records', async () => {
      const releases = deepFreeze([makeRelease(), makeLegacyRelease()]);
      const params = buildParams({ releases });
      await svc.generate(params);
      expect(releases[0].releasedQuantity).toBe(50);
      expect(releases[1].dataSource).toBe('LEGACY_AMBIGUOUS_SESSION');
    });

    it('31. report generation does not modify Material records', async () => {
      const mats = deepFreeze([makeMaterial()]);
      const params = buildParams({ materials: mats });
      await svc.generate(params);
      expect(mats[0].mixCount).toBe(20);
    });

    it('32. report generation does not modify Quality test records', async () => {
      const q = deepFreeze([makeQuality()]);
      const params = buildParams({ qualityTests: q });
      await svc.generate(params);
      expect(q[0].samples?.length).toBe(3);
    });

    it('33. legacy ambiguous releases are preserved and labeled, never invented or dropped', async () => {
      const params = buildParams({
        releases: [{ ...makeLegacyRelease({ id: 'rel-x', productId: undefined }) }]
      });
      const before = JSON.stringify(params.releases);
      await svc.generate(params);
      expect(JSON.stringify(params.releases)).toBe(before);
    });

    it('34. legacy single-measurement quality renders safely and counts as recorded', () => {
      const rec = (svc as any).qualityStats([makeLegacyQuality()]);
      expect(rec.recorded).toBe(1);
      expect(rec.assessed).toBe(1);
    });
  });

  afterEach(() => {
    // The language is persisted; a spec that ends in Arabic must not leave later
    // specs (the login and user screens assert English text) in Arabic.
    TestBed.inject(TranslationService).setLanguage('en');
    localStorage.removeItem('tpms.language');
  });

  describe('PDF table column order', () => {
    function captureTable(language: 'en' | 'ar', head: string[][], body: string[][], styles?: Record<number, object>): any {
      TestBed.inject(TranslationService).setLanguage(language);
      const real = (svc as any).pdfTable;
      let captured: any;
      (svc as any).pdfTable = (d: any, options: any) => { captured = options; return real(d, options); };
      const doc = new (svc as any).pdf({ unit: 'mm', format: 'a4' });
      (svc as any).registerPdfFonts(doc, fonts);
      (svc as any).drawTable(doc, head, body, 20, styles);
      (svc as any).pdfTable = real;
      return captured;
    }

    it('keeps the first column first in English', () => {
      const t = captureTable('en', [['A', 'B', 'C']], [['1', '2', '3']]);
      expect(t.head[0]).toEqual(['A', 'B', 'C']);
      expect(t.body[0]).toEqual(['1', '2', '3']);
      expect(t.bodyStyles.halign).toBe('left');
    });

    it('mirrors head, body and column widths together in Arabic so the first column sits at the right edge', () => {
      const t = captureTable('ar', [['A', 'B', 'C']], [['p', 'q', 'r']], { 0: { cellWidth: 10 }, 1: { cellWidth: 20 }, 2: { cellWidth: 30 } });
      expect(t.head[0]).toEqual(['C', 'B', 'A']);
      expect(t.body[0]).toEqual(['r', 'q', 'p']);
      expect(t.bodyStyles.halign).toBe('right');
      // Width follows its column: the narrow first column is now the last one.
      const widths = [0, 1, 2].map(i => Math.round(t.columnStyles[i].cellWidth));
      expect(widths[2]).toBeLessThan(widths[1]);
      expect(widths[1]).toBeLessThan(widths[0]);
    });

    it('mirrors a two-column totals table the same way', () => {
      const t = captureTable('ar', [['K1', 'K2']], [['label', 'value']]);
      expect(t.head[0]).toEqual(['K2', 'K1']);
      expect(t.body[0]).toEqual(['value', 'label']);
    });
  });

  describe('PDF footer on every page', () => {
    it('stamps the footer and page number on a report that has no table at all', () => {
      const spy = spyOn<any>(svc, 'addPageFooter').and.callThrough();
      for (const language of ['en', 'ar'] as const) {
        TestBed.inject(TranslationService).setLanguage(language);
        for (const type of ['production', 'quality'] as const) {
          spy.calls.reset();
          const doc = (svc as any).buildPdfDoc(buildParams({ type, productions: [], sessions: [], releases: [], materials: [], qualityTests: [] }), fonts);
          const pages = spy.calls.allArgs().map((a: any[]) => a[1]);
          expect(pages).withContext(language + '/' + type).toEqual(Array.from({ length: doc.getNumberOfPages() }, (_, i) => i + 1));
        }
      }
    });
  });

  describe('QUALITY PDF LANDSCAPE LAYOUT', () => {
    it('quality PDF opens in LANDSCAPE (297 × 210 mm)', async () => {
      const doc = await (svc as any).buildPdfDoc(buildParams({ type: 'quality' }), fonts);
      expect(doc).toBeDefined();
      expect(doc.internal.pageSize.getWidth()).toBeCloseTo(297, 0);
      expect(doc.internal.pageSize.getHeight()).toBeCloseTo(210, 0);
    });

    it('production PDF stays PORTRAIT (only Quality is flipped to landscape)', async () => {
      const doc = await (svc as any).buildPdfDoc(buildParams({ type: 'production' }), fonts);
      expect(doc).toBeDefined();
      expect(doc.internal.pageSize.getWidth()).toBeCloseTo(210, 0);
      expect(doc.internal.pageSize.getHeight()).toBeCloseTo(297, 0);
    });
  });

  describe('CORRECTIONS PASS', () => {
    it('TIME-1. available time is 390 minutes per line per day', () => {
      const eff = EfficiencyUtil.calculateEfficiency(0, 0);
      expect(eff.availableMinutes).toBe(390);
      expect(eff.actualRunMinutes).toBe(390);
      expect(eff.timeEfficiency).toBe(100);
    });

    it('TIME-2. two sessions for the SAME line/day use one 390-minute base', () => {
      const eff = (svc as any).timeAggregate(buildParams({ sessions: [makeSession('a'), makeSession('b')] }));
      expect(eff.totalAvailableMinutes).toBe(390);
      expect(eff.totalActualRunMinutes).toBe(390);
    });

    it('TIME-3. two LINES on one day yield 780 minutes', () => {
      const eff = (svc as any).timeAggregate(buildParams({ sessions: [makeSession('a'), makeSession('b', 'lin-2')] }));
      expect(eff.totalAvailableMinutes).toBe(780);
      expect(eff.totalActualRunMinutes).toBe(780);
    });

    it('TIME-4. half an hour overtime adds 30 minutes and downtime reduces actual run', () => {
      const eff = EfficiencyUtil.calculateEfficiency(0.5, 30);
      expect(eff.availableMinutes).toBe(420);
      expect(eff.actualRunMinutes).toBe(390);
      expect(eff.timeEfficiency).toBeCloseTo(390 / 420 * 100, 8);
    });


    it('TO-24. quality PDF rows include Amiri font', async () => {
      TestBed.inject(TranslationService).setLanguage('ar');
      const doc = (svc as any).buildPdfDoc(buildParams({ type: 'quality' }), fonts);
      expect(doc).toBeDefined();
      const registeredFonts = doc.getFontList();
      expect(registeredFonts['Amiri']).toBeDefined();
    });
  });
});

describe('Report material configuration coverage', () => {
  beforeEach(() => TestBed.configureTestingModule({providers:[ReportService]}));
  for (const lang of ['en','ar'] as const) {
    it('shows unknown snapshot costs/recipe values in ' + lang + ' and preserves real zero', () => {
      const svc = TestBed.inject(ReportService) as any;
      const translation = TestBed.inject(TranslationService);
      translation.setLanguage(lang);
      const rec = makeMaterial();
      const p = {materials:[rec],products:PRODUCTS,lines:LINES,unitCostsMaster:[]} as unknown as ReportParams;
      const first = rec.materials[0];
      first.dimensionOk = false; first.unitCost = 0; first.totalCost = 0;
      first.perMixStandard = 0; first.theoreticalQuantity = 0; first.variance = first.actualQuantity;
      const snapshot = JSON.stringify(rec);
      expect(svc.effectiveRecordCost(p, rec)).toBeNull();
      expect(svc.fmtCurrency(null)).toBe(translation.t('reports.status.notConfigured'));
      const body = svc.buildMaterialsBody(p)[0];
      expect(body[6]).toBe(translation.t('reports.status.notConfigured'));
      expect(body[8]).toBe('—'); expect(body[9]).toBe('—'); expect(body[10]).toBe('—');
      expect(JSON.stringify(rec)).toBe(snapshot);
      first.dimensionOk = true; first.perMixStandard = 10; first.theoreticalQuantity = 0; first.variance = 0;
      expect(svc.effectiveRecordCost(p, rec)).toBe(0);
      expect(svc.buildMaterialsBody(p)[0][10]).toBe('0.00');
    });
  }
  it('does not present partial or demo-priced totals as complete', () => {
    const svc = TestBed.inject(ReportService) as any, rec = makeMaterial();
    rec.materials.push({...rec.materials[0],dimensionOk:false});
    const p = {unitCostsMaster:[]} as unknown as ReportParams;
    expect(svc.effectiveRecordCost(p,rec)).toBeNull();
    rec.materials.pop(); p.unitCostsMaster = [{materialId:rec.materials[0].materialId,demo:true} as UnitCost];
    expect(svc.effectiveRecordCost(p,rec)).toBeNull();
  });
});
