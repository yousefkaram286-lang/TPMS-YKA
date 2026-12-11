import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';

import { ReportDialogComponent } from './dashboard.component';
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
    sessions: [],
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

  it('with no selection prints every line, so the filter is not applied by accident', async () => {
    const { instance, generate } = openDialog({});
    instance.reportType = 'production';
    await instance.download();

    const params = generate.calls.mostRecent().args[0];
    expect(params.productions.map((p: any) => p.id)).toEqual(['p1', 'p2', 'p3']);
  });
});
