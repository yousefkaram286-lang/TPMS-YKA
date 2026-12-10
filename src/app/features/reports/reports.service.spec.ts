import { buildReport, ReportSourceData } from './reports.service';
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

  it('does not turn a missing unit cost into a zero cost', () => {
    const result = buildReport('costs', filters, source({ materials: [materialRecord({})], costs: [] }));
    expect(result.rows[0].cells['cost']).toBe('reports.note.missingPrice');
    expect(result.kpis[0].value).toBe('0');
    expect(result.missing).toContain('reports.note.missingPrice');
  });

  it('multiplies recorded quantity by the configured unit cost', () => {
    const result = buildReport('costs', filters, source({
      materials: [materialRecord({})],
      costs: [{ id: 'c', materialId: 'mat1', unitCost: 5, unit: 'kg' } as never],
    }));
    expect(result.rows[0].cells['cost']).toBe(120);
    expect(result.kpis[0].value).toBe('120');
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
