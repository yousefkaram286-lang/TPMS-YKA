import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ReportsService, buildReport, ReportSourceData } from './reports.service';
import { ProductionService } from '../../core/services/production.service';
import { ProductionSessionService } from '../../core/services/production-session.service';
import { MaterialsService } from '../../core/services/materials.service';
import { QualityService } from '../../core/services/quality.service';
import { OutputReleaseService } from '../../core/services/output-release.service';
import { LineService } from '../../core/services/line.service';
import { ProductService } from '../../core/services/product.service';
import { UnitCostService } from '../../core/services/unit-cost.service';
import { ReportFilters } from './reports.model';
import { Production } from '../../core/models/production.model';
import { MaterialRecord } from '../../core/models/material-record.model';
import { QualityTest } from '../../core/models/quality-test.model';
import { ProductionSession } from '../../core/models/production-session.model';

const filters: ReportFilters = { from: '2026-01-01', to: '2026-01-31', lineId: '', productId: '' };

function production(partial: Partial<Production>): Production {
  return { id: 'p', date: '2026-01-05', lineId: 'l1', productId: 'pr1', produced: 100, ...partial } as Production;
}

function materialRecord(partial: Partial<MaterialRecord>): MaterialRecord {
  return {
    id: 'm', date: '2026-01-05', lineId: 'l1', productId: 'pr1', mixCount: 2,
    materials: [
      { materialId: 'mat1', materialName: 'Cement', unit: 'kg', perMixStandard: 10, perMixActual: 12,
        theoreticalQuantity: 20, actualQuantity: 24, variance: 4, dimensionOk: true, unitCost: 0, totalCost: null },
    ],
    ...partial,
  } as MaterialRecord;
}

function source(partial: Partial<ReportSourceData>): ReportSourceData {
  return {
    productions: [], sessions: [], materials: [], tests: [], releases: [],
    lines: [{ id: 'l1', name: 'Line A' } as never],
    products: [{ id: 'pr1', name: 'Solid Block' } as never],
    costs: [], ...partial,
  };
}

describe('buildReport', () => {
  it('sums production inside the date range only', () => {
    const result = buildReport('production', filters, source({
      productions: [production({ produced: 100 }), production({ id: 'p2', produced: 50, date: '2026-02-02' })],
    }));
    expect(result.empty).toBe(false);
    expect(result.kpis[0].value).toBe('100');
    expect(result.rows.length).toBe(1);
  });

  it('reports nothing rather than zero when there are no records', () => {
    const result = buildReport('production', filters, source({}));
    expect(result.empty).toBe(true);
    expect(result.rows.length).toBe(0);
  });

  it('keeps an unrecorded quantity out of the totals and says so', () => {
    const record = materialRecord({});
    record.materials[0].actualQuantity = null;
    const result = buildReport('materials', filters, source({ materials: [record] }));
    expect(result.missing).toContain('reports.note.missingQuantity');
    expect(result.rows[0].cells['actual']).toBeUndefined();
  });


  it('leaves a missing theoretical quantity unknown instead of showing zero', () => {
    const record = materialRecord({});
    record.materials[0].actualQuantity = 100;
    record.materials[0].theoreticalQuantity = null as unknown as number;
    const result = buildReport('materials', filters, source({ materials: [record] }));
    expect(result.rows[0].cells['theoretical']).toBe('reports.note.missingRecipe');
    expect(result.missing).toContain('reports.note.missingRecipe');
  });

  it('keeps a genuine zero theoretical quantity as zero', () => {
    const record = materialRecord({});
    record.materials[0].actualQuantity = 100;
    record.materials[0].theoreticalQuantity = 0;
    const result = buildReport('materials', filters, source({ materials: [record] }));
    expect(result.rows[0].cells['theoretical']).toBe(0);
    expect(result.missing).not.toContain('reports.note.missingRecipe');
  });

  it('mixes known and unknown quantities without calling the partial total complete', () => {
    const known = materialRecord({ id: 'k' });
    const unknown = materialRecord({ id: 'u' });
    unknown.materials[0].actualQuantity = null;
    const result = buildReport('materials', filters, source({ materials: [known, unknown] }));
    expect(result.missing).toContain('reports.note.missingQuantity');
    expect(result.kpis.find(k => k.labelKey === 'reports.kpi.missing')?.value).toBe('1');
  });

  it('does not turn a missing unit cost into a zero cost', () => {
    const result = buildReport('costs', filters, source({ materials: [materialRecord({})], costs: [] }));
    expect(result.rows[0].cells['cost']).toBe('reports.note.missingPrice');
    expect(result.kpis[0].value).toBe('0');
    expect(result.missing).toContain('reports.note.missingPrice');
  });

  it('does not price a record from the configured unit cost', () => {
    // This spec used to assert quantity x master price, which is the re-pricing
    // defect (IV-01): the master price today is not the price of that day. A record
    // with no cost snapshot is unknown, and the report says so.
    const result = buildReport('costs', filters, source({
      materials: [materialRecord({})],
      costs: [{ id: 'c', materialId: 'mat1', unitCost: 5, unit: 'kg' } as never],
    }));
    expect(result.rows[0].cells['cost']).toBe('reports.note.missingPrice');
    expect(result.kpis[0].value).toBe('0');
    expect(result.missing).toContain('reports.note.missingPrice');
  });



  it('counts a legacy quality verdict that has no samples array, without re-judging it', () => {
    const legacy = { id: 'q-legacy', date: '2026-01-05', testDate: '2026-01-05', productId: 'pr1', productName: 'Solid Block', result: 'FAIL' } as unknown as QualityTest;
    const modern = {
      id: 'q-modern', date: '2026-01-05', testDate: '2026-01-05', productId: 'pr1', productName: 'Solid Block',
      samples: [{ compressionResult: 'PASS' }, { compressionResult: 'PASS' }, { compressionResult: 'PASS' }],
    } as unknown as QualityTest;
    const result = buildReport('quality', filters, source({ tests: [legacy, modern] }));
    // The tests KPI counts records (the row cells count samples), so one legacy
    // record plus one three-sample record is 2 records, 3 passes and 1 failure.
    expect(result.kpis.find(k => k.labelKey === 'reports.kpi.tests')?.value).toBe('2');
    expect(result.kpis.find(k => k.labelKey === 'reports.kpi.passed')?.value).toBe('3');
    expect(result.kpis.find(k => k.labelKey === 'reports.kpi.failed')?.value).toBe('1');
    expect(result.missing).not.toContain('reports.note.missingStandard');
  });

  it('counts an unassessed legacy record as unconfigured, not as a failure', () => {
    const pending = { id: 'q-pending', date: '2026-01-05', testDate: '2026-01-05', productId: 'pr1', productName: 'Solid Block', result: 'PENDING' } as unknown as QualityTest;
    const result = buildReport('quality', filters, source({ tests: [pending] }));
    expect(result.kpis.find(k => k.labelKey === 'reports.kpi.failed')?.value).toBe('0');
    expect(result.missing).toContain('reports.note.missingStandard');
  });

  it("costs a record from its own snapshot, not from today's unit price", () => {
    const record = materialRecord({});
    record.materials[0].actualQuantity = 100;
    record.materials[0].unitCost = 2;
    record.materials[0].totalCost = 200;
    const result = buildReport('costs', filters, source({
      materials: [record],
      // A price that changed after the record was saved.
      costs: [{ id: 'c', materialId: 'mat1', unitCost: 9, unit: 'kg' } as never],
    }));
    expect(result.kpis[0].value).toBe('200');
    expect(result.rows[0].cells['cost']).toBe(200);
    expect(result.missing).not.toContain('reports.note.missingPrice');
  });

  it('treats a record with no cost snapshot as unknown, never as zero and never re-priced', () => {
    const record = materialRecord({});
    record.materials[0].actualQuantity = 100;
    record.materials[0].unitCost = 0;
    record.materials[0].totalCost = null;
    const result = buildReport('costs', filters, source({
      materials: [record],
      costs: [{ id: 'c', materialId: 'mat1', unitCost: 9, unit: 'kg' } as never],
    }));
    expect(result.kpis[0].value).toBe('0');
    expect(result.rows[0].cells['cost']).toBe('reports.note.missingPrice');
    expect(result.missing).toContain('reports.note.missingPrice');
  });

  it('keeps a genuine zero cost as zero, not as unknown', () => {
    const record = materialRecord({});
    record.materials[0].actualQuantity = 100;
    record.materials[0].unitCost = 0;
    record.materials[0].totalCost = 0;
    const result = buildReport('costs', filters, source({ materials: [record] }));
    expect(result.rows[0].cells['cost']).toBe(0);
    expect(result.missing).not.toContain('reports.note.missingPrice');
  });

  it('uses a legacy record total when it has no item breakdown, and says so when it has neither', () => {
    const legacy = materialRecord({ id: 'legacy', materials: [], totalCost: 500 } as never);
    const empty = materialRecord({ id: 'empty', materials: [], totalCost: 0 } as never);
    const result = buildReport('costs', filters, source({ materials: [legacy, empty] }));
    expect(result.kpis[0].value).toBe('500');
    expect(result.missing).toContain('reports.note.missingCost');
  });

  it('judges quality samples only where a standard exists', () => {
    const test = {
      id: 'q', date: '2026-01-05', testDate: '2026-01-05', productId: 'pr1', productName: 'Solid Block',
      samples: [
        { compressionResult: 'PASS' }, { compressionResult: 'FAIL' }, { compressionResult: 'CONFIGURATION_REQUIRED' },
      ],
    } as unknown as QualityTest;
    const result = buildReport('quality', filters, source({ tests: [test] }));
    expect(result.missing).toContain('reports.note.missingStandard');
    const rate = result.kpis.find((k) => k.labelKey === 'reports.kpi.rate');
    expect(rate?.value).toBe('50%');
  });

  it('keeps the 390-minute efficiency base', () => {
    const session = {
      id: 's', date: '2026-01-05', lineId: 'l1', overtimeHours: 0,
      dailyLineTime: [{ lineId: 'l1', overtimeHours: 0, downtimeMinutes: 90, downtimeReason: 'breakdown', notes: '' }],
    } as unknown as ProductionSession;
    const result = buildReport('efficiency', filters, source({ sessions: [session] }));
    const row = result.rows[0];
    expect(row.cells['available']).toBe(390);
    expect(row.cells['actual']).toBe(300);
    expect(row.cells['efficiency']).toBe('76.92%');
  });
});

describe('ReportsService period read', () => {
  function periodService(seen: any[][]): { getAll: (...args: any[]) => any } {
    return {
      getAll: (...args: any[]) => {
        seen.push(args);
        return of([]);
      },
    };
  }

  it('asks the five period tables for the report period only', () => {
    const seen: any[][] = [];
    TestBed.configureTestingModule({
      providers: [
        ReportsService,
        { provide: ProductionService, useValue: periodService(seen) },
        { provide: ProductionSessionService, useValue: periodService(seen) },
        { provide: MaterialsService, useValue: periodService(seen) },
        { provide: QualityService, useValue: periodService(seen) },
        { provide: OutputReleaseService, useValue: periodService(seen) },
        { provide: LineService, useValue: { getAll: () => of([]) } },
        { provide: ProductService, useValue: { getAll: () => of([]) } },
        { provide: UnitCostService, useValue: { getAll: () => of([]) } },
      ],
    });
    const service = TestBed.inject(ReportsService);
    service.build('production', filters).subscribe();
    expect(seen.length).toBe(5);
    for (const call of seen) {
      expect(call).toEqual([{ startDate: '2026-01-01', endDate: '2026-01-31' }]);
    }
  });

  it('computes the same figures whether the period rows arrive pre-filtered or not', () => {
    const inside = production({ produced: 100 });
    const outside = production({ id: 'p2', date: '2026-02-02', produced: 50 });
    const full = buildReport('production', filters, source({ productions: [inside, outside] }));
    const preFiltered = buildReport('production', filters, source({ productions: [inside] }));
    expect(preFiltered.kpis).toEqual(full.kpis);
    expect(preFiltered.rows).toEqual(full.rows);
    expect(preFiltered.empty).toBe(full.empty);
  });
});

describe('the five reports that had no PDF layout', () => {
  const filters = { from: '2026-01-01', to: '2026-01-31', lineId: '', productId: '' };
  const production = { id: 'p1', date: '2026-01-05', lineId: 'l1', productId: 'pr1', produced: 100 } as never;
  const session = {
    id: 's1', date: '2026-01-05', lineId: 'l1', overtimeHours: 1,
    dailyLineTime: [{ lineId: 'l1', overtimeHours: 1, downtimeMinutes: 30, downtimeReason: 'breakdown', notes: '' }]
  } as never;
  const release = { id: 'r1', releaseDate: '2026-01-05', lineId: 'l1', productId: 'pr1', releasedQuantity: 250 } as never;
  const materialRecord = {
    id: 'm1', date: '2026-01-05', lineId: 'l1', productId: 'pr1', mixCount: 2,
    materials: [{ materialId: 'mat1', materialName: 'Cement', unit: 'kg', actualQuantity: 100, theoreticalQuantity: 90, unitCost: 2, totalCost: 200, dimensionOk: true }]
  } as never;

  const source = {
    productions: [production], sessions: [session], materials: [materialRecord],
    tests: [], releases: [release],
    lines: [{ id: 'l1', name: 'Line A' } as never],
    products: [{ id: 'pr1', name: 'Solid Block' } as never],
    costs: []
  };

  for (const kind of ['downtime', 'lines', 'output', 'costs', 'efficiency'] as const) {
    it(`${kind} produces a printable report with columns and a table`, () => {
      const result = buildReport(kind, filters, source);
      expect(result.kind).toBe(kind);
      expect(result.columns.length).toBeGreaterThan(1);
      expect(result.columns[0].key).toBe('label');
      expect(result.kpis.length).toBeGreaterThan(0);
      expect(result.empty).toBe(false);
      expect(result.rows.length).toBeGreaterThan(0);
    });
  }
});
