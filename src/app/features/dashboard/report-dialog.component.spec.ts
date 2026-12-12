import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';

import { ReportDialogComponent } from './dashboard.component';
import { buildReport } from '../reports/reports.service';
import { DashboardService } from '../../core/services/dashboard.service';
import { ProductionService } from '../../core/services/production.service';
import { ProductionSessionService } from '../../core/services/production-session.service';
import { MaterialsService } from '../../core/services/materials.service';
import { MaterialService } from '../../core/services/material.service';
import { OutputReleaseService } from '../../core/services/output-release.service';
import { QualityService } from '../../core/services/quality.service';
import { ProductService } from '../../core/services/product.service';
import { ShiftService } from '../../core/services/shift.service';
import { LineService } from '../../core/services/line.service';
import { UnitCostService } from '../../core/services/unit-cost.service';
import { TranslationService } from '../../core/services/translation.service';

/**
 * IV-03: the Line and Product filters are part of what the Reports screen shows, so they
 * have to reach the PDF. These checks go through the export path itself - the dialog that
 * the Export button opens - rather than reading the code that builds the report.
 *
 * The real DashboardService is used (its date range and filtering are the code under
 * test); only its own data services are stubbed, because download() never calls them.
 */
describe('ReportDialogComponent export path', () => {
  const DATA = {
    productions: [
      { id: 'p1', date: '2026-12-09', lineId: 'lin-1', productId: 'prd-1', produced: 100, shiftId: 's1' },
      { id: 'p2', date: '2026-12-09', lineId: 'lin-2', productId: 'prd-1', produced: 200, shiftId: 's1' },
      { id: 'p3', date: '2026-12-09', lineId: 'lin-2', productId: 'prd-2', produced: 300, shiftId: 's1' }
    ],
    sessions: [
      { id: 's1', date: '2026-12-09', lineId: 'lin-1', shiftId: 's1', mixCount: 5, producedQuantity: 100 },
      { id: 's2', date: '2026-12-09', lineId: 'lin-2', shiftId: 's1', mixCount: 7, producedQuantity: 200 }
    ],
    materials: [
      { id: 'm1', date: '2026-12-09', lineId: 'lin-1', productId: 'prd-1', mixCount: 5, materials: [], totalCost: 0 },
      { id: 'm2', date: '2026-12-09', lineId: 'lin-2', productId: 'prd-2', mixCount: 7, materials: [], totalCost: 0 }
    ],
    qualityTests: [],
    releases: [
      { id: 'r1', releaseDate: '2026-12-09', lineId: 'lin-1', productId: 'prd-1', releasedQuantity: 50 },
      { id: 'r2', releaseDate: '2026-12-09', lineId: 'lin-2', productId: 'prd-2', releasedQuantity: 80 }
    ],
    lines: [{ id: 'lin-1', name: 'Line 1' }, { id: 'lin-2', name: 'Line 2' }],
    products: [{ id: 'prd-1', name: 'Block 20' }, { id: 'prd-2', name: 'Block 15' }],
    shifts: [], materialsMaster: [], unitCostsMaster: []
  } as any;

  function openDialog(selection: { lineId?: string; productId?: string }): { instance: ReportDialogComponent; generate: jasmine.Spy } {
    const generate = jasmine.createSpy('generate').and.returnValue(Promise.resolve(true));
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, ReportDialogComponent],
      providers: [
        DashboardService,
        { provide: ProductionService, useValue: {} },
        { provide: ProductionSessionService, useValue: {} },
        { provide: MaterialsService, useValue: {} },
        { provide: MaterialService, useValue: {} },
        { provide: OutputReleaseService, useValue: {} },
        { provide: QualityService, useValue: {} },
        { provide: ProductService, useValue: {} },
        { provide: ShiftService, useValue: {} },
        { provide: LineService, useValue: {} },
        { provide: UnitCostService, useValue: {} },
        { provide: TranslationService, useValue: { translate: (key: string) => key, dir: () => 'ltr' } }
      ]
    });
    const fixture = TestBed.createComponent(ReportDialogComponent);
    const instance = fixture.componentInstance;
    instance.data = JSON.parse(JSON.stringify(DATA));
    instance.reportService = { generate } as any;
    instance.dialogRef = { close: jasmine.createSpy('close') };
    instance.datePreset = 'custom';
    instance.customStart = '2026-12-09';
    instance.customEnd = '2026-12-09';
    instance.lineId = selection.lineId ?? '';
    instance.productId = selection.productId ?? '';
    return { instance, generate };
  }

  it('prints only the selected line, not every line in the snapshot', async () => {
    const { instance, generate } = openDialog({ lineId: 'lin-2' });
    instance.reportType = 'production';
    await instance.download();

    const params = generate.calls.mostRecent().args[0];
    expect(params.productions.map((p: any) => p.id)).toEqual(['p2', 'p3']);
    expect(params.materials.map((m: any) => m.id)).toEqual(['m2']);
    expect(params.releases.map((r: any) => r.id)).toEqual(['r2']);
  });

  it('prints only the selected product inside that line', async () => {
    const { instance, generate } = openDialog({ lineId: 'lin-2', productId: 'prd-2' });
    instance.reportType = 'production';
    await instance.download();

    const params = generate.calls.mostRecent().args[0];
    expect(params.productions.map((p: any) => p.id)).toEqual(['p3']);
    expect(params.releases.map((r: any) => r.id)).toEqual(['r2']);
  });

  it('carries the selection into the computed report as well as the raw rows', async () => {
    const { instance, generate } = openDialog({ lineId: 'lin-2' });
    instance.reportType = 'lines';
    await instance.download();

    const params = generate.calls.mostRecent().args[0];
    expect(params.report).toBeTruthy();
    // The report is built from the same filtered rows, so it cannot disagree with them.
    expect(params.productions.every((p: any) => p.lineId === 'lin-2')).toBeTrue();
    const cells = params.report.rows.flatMap((row: any) => Object.values(row.cells));
    expect(cells.length).toBeGreaterThan(0);
  });

  it('keeps the sessions when a product is selected, because a session has no product', async () => {
    // Regression: the product filter was applied to sessions, so choosing a product
    // emptied them and the Downtime and Efficiency reports printed zeros while the
    // preview printed figures.
    const { instance, generate } = openDialog({ lineId: 'lin-2', productId: 'prd-2' });
    instance.reportType = 'downtime';
    await instance.download();

    const params = generate.calls.mostRecent().args[0];
    expect(params.sessions.map((s: any) => s.id)).toEqual(['s2']);
    expect(params.report).toBeTruthy();
  });

  it('every one of the eight kinds prints the same figures as the preview, with a product selected', async () => {
    // The point of IV-03: the PDF and the screen cannot disagree. For each kind the
    // exported report is compared with the report the screen computes from the same
    // filtered data, so a kind that drops rows on the way to the PDF shows up here.
    // The five kinds with their own computed layout print the object the screen computed,
    // so their rows must match it exactly. The other three (production, materials,
    // quality) print from the raw filtered arrays, and the check below pins that those
    // arrays are the preview's arrays - including the sessions.
    const computed = ['downtime', 'lines', 'output', 'costs', 'efficiency'];
    for (const kind of computed) {
      TestBed.resetTestingModule();
      const { instance, generate } = openDialog({ lineId: 'lin-2', productId: 'prd-2' });
      instance.reportType = kind as any;
      await instance.download();

      const params = generate.calls.mostRecent().args[0];
      const preview = buildReport(kind as any, { from: '2026-12-09', to: '2026-12-09', lineId: 'lin-2', productId: 'prd-2' }, {
        productions: params.productions,
        sessions: params.sessions,
        materials: params.materials,
        tests: params.qualityTests,
        releases: params.releases,
        lines: params.lines,
        products: params.products,
        costs: params.unitCostsMaster ?? []
      });
      expect(params.report?.rows.length)
        .withContext(`${kind}: rows`)
        .toBe(preview.rows.length);
      expect(JSON.stringify(params.report?.rows))
        .withContext(`${kind}: figures`)
        .toBe(JSON.stringify(preview.rows));
    }

    for (const kind of ['production', 'materials', 'quality']) {
      TestBed.resetTestingModule();
      const { instance, generate } = openDialog({ lineId: 'lin-2', productId: 'prd-2' });
      instance.reportType = kind as any;
      await instance.download();
      const params = generate.calls.mostRecent().args[0];
      expect(params.report).withContext(`${kind}: no computed report`).toBeUndefined();
      expect(params.sessions.map((row: any) => row.id)).withContext(`${kind}: sessions`).toEqual(['s2']);
      expect(params.productions.map((row: any) => row.id)).withContext(`${kind}: productions`).toEqual(['p3']);
    }
  });

  it('with no selection prints every line, so the filter is not applied by accident', async () => {
    const { instance, generate } = openDialog({});
    instance.reportType = 'production';
    await instance.download();

    const params = generate.calls.mostRecent().args[0];
    expect(params.productions.map((p: any) => p.id)).toEqual(['p1', 'p2', 'p3']);
  });
  it('carries Maintenance shift/session without affecting the existing line and product selections', async () => {
    const { instance, generate } = openDialog({ lineId: 'lin-2', productId: 'prd-1' });
    instance.maintenanceScope = { shiftId: 's1', sessionId: 's2' };
    await instance.download();
    const params = generate.calls.mostRecent().args[0];
    expect(params.maintenanceScope).toEqual({ lineId: 'lin-2', shiftId: 's1', sessionId: 's2' });
    expect(params.productions.map((r: {id: string}) => r.id)).toEqual(['p2']);
    expect(params.sessions.map((r: {id: string}) => r.id)).toEqual(['s2']);
  });

});
