// ============================================================
// TPMS — Reports Center: the export hands the PDF dialog what it needs
// ------------------------------------------------------------
// The page used to open ReportDialogComponent bare. That dialog
// builds its PDF from a dashboard snapshot and a ReportService
// supplied by whoever opens it, so a bare open failed silently:
// the button looked live and produced nothing. These checks pin
// the wiring, the permission and the failure path.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { provideNativeDateAdapter } from '@angular/material/core';

import { ReportsComponent } from './reports.component';
import { ReportsService } from './reports.service';
import { DashboardService } from '../../core/services/dashboard.service';
import { ReportService } from '../../core/services/report.service';
import { LineService } from '../../core/services/line.service';
import { ProductService } from '../../core/services/product.service';
import { TranslationService } from '../../core/services/translation.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { REPORT_KINDS, emptyResult } from './reports.model';

class FakeReportsService {
  build = () => of(emptyResult('production'));
}

class FakeDashboardService {
  fail = false;
  localDateStr = (d: Date = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  loadAll = () => this.fail
    ? throwError(() => new Error('network down'))
    : of({ productions: [], sessions: [], materials: [], qualityTests: [], releases: [],
           lines: [], products: [], shifts: [], materialsMaster: [], unitCostsMaster: [] });
}

describe('ReportsComponent export wiring', () => {
  let dialog: jasmine.SpyObj<MatDialog>;
  let dashboard: FakeDashboardService;
  let mayExport = true;

  beforeEach(async () => {
    mayExport = true;
    dialog = jasmine.createSpyObj('MatDialog', ['open']);
    await TestBed.configureTestingModule({
      imports: [ReportsComponent],
      providers: [
        provideNativeDateAdapter(),
        { provide: ReportsService, useClass: FakeReportsService },
        { provide: DashboardService, useClass: FakeDashboardService },
        { provide: ReportService, useValue: { generate: () => Promise.resolve(true) } },
        { provide: LineService, useValue: { getAll: () => of([]) } },
        { provide: ProductService, useValue: { getAll: () => of([]) } },
        { provide: TranslationService, useValue: { translate: (k: string) => k, dir: () => 'ltr' } },
        { provide: PermissionService, useValue: { can: (p: string) => (p === 'reports:export' ? mayExport : true) } },
        { provide: MatDialog, useValue: dialog },
      ],
    }).compileComponents();
    dashboard = TestBed.inject(DashboardService) as unknown as FakeDashboardService;
  });

  function render() {
    const fixture = TestBed.createComponent(ReportsComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('will not export a report whose source screen the role cannot open', () => {
    mayExport = true;
    const comp = render().componentInstance;
    (comp as any).permissions = { can: (p: string) => p === 'reports:export', canView: () => false, canAny: () => true, rights: () => ({}) };

    comp.setKind('quality');

    expect(comp.canExportCurrent()).toBeFalse();
    comp.openExport();
    expect(dialog.open).not.toHaveBeenCalled();
  });

  it('checks the permission of the report own source screen, kind by kind', () => {
    // A role that may open Materials but not Quality must export Materials and must not
    // export Quality. The general guard above cannot catch a wrong mapping (IV-11).
    const granted = ['reports:export', 'materials:view'];
    const comp = render().componentInstance;
    (comp as any).permissions = {
      can: (p: string) => granted.includes(p), canView: () => true, canAny: () => true, rights: () => ({})
    };

    comp.setKind('materials');
    expect(comp.canExportCurrent()).withContext('materials').toBeTrue();

    comp.setKind('quality');
    expect(comp.canExportCurrent()).withContext('quality').toBeFalse();
    dialog.open.calls.reset();
    comp.openExport();
    expect(dialog.open).not.toHaveBeenCalled();

    comp.setKind('costs');  // reads the Materials screen
    expect(comp.canExportCurrent()).withContext('costs').toBeTrue();
  });

  it('keeps the picked calendar day as the ISO day string the reports read', () => {
    const fixture = render();
    const comp = fixture.componentInstance;

    comp.setFrom(new Date(2026, 11, 9));

    expect(comp.from()).toBe('2026-12-09');
    expect(comp.fromDate()?.getDate()).toBe(9);
    expect(comp.fromDate()?.getMonth()).toBe(11);
  });

  it('clears the filter when the picker is emptied instead of inventing a date', () => {
    const fixture = render();
    const comp = fixture.componentInstance;

    comp.setTo(null);

    expect(comp.to()).toBe('');
    expect(comp.toDate()).toBeNull();
  });

  it('opens the PDF dialog on the previewed report, with the snapshot and service it needs', () => {
    const dialogRef: any = { componentInstance: {} };
    dialog.open.and.returnValue(dialogRef);
    const fixture = render();

    fixture.componentInstance.setKind('materials');
    fixture.componentInstance.setFrom(new Date(2026, 11, 1));
    fixture.componentInstance.setTo(new Date(2026, 11, 10));
    fixture.componentInstance.openExport();

    expect(dialog.open).toHaveBeenCalled();
    expect(dialogRef.componentInstance.data).toBeTruthy();
    expect(dialogRef.componentInstance.reportService).toBeTruthy();
    expect(dialogRef.componentInstance.dialogRef).toBe(dialogRef);
    expect(dialogRef.componentInstance.reportType).toBe('materials');
    expect(dialogRef.componentInstance.customStart).toBe('2026-12-01');
    expect(dialogRef.componentInstance.customEnd).toBe('2026-12-10');
  });

  it('prints every report kind as its own document, never as a stand-in', () => {
    // The five kinds that once printed a Complete Report (downtime, lines, output,
    // costs, efficiency) now have layouts of their own, so no kind may hand the dialog
    // a different report from the one on screen (IV-03).
    for (const kind of REPORT_KINDS) {
      const dialogRef: any = { componentInstance: {} };
      dialog.open.calls.reset();
      dialog.open.and.returnValue(dialogRef);
      const fixture = render();

      fixture.componentInstance.setKind(kind);
      fixture.componentInstance.openExport();

      expect(dialogRef.componentInstance.reportType)
        .withContext(`report kind ${kind}`)
        .toBe(kind);
    }
  });

  it('hands the Line and Product filters on screen to the export dialog', () => {
    // The date range was carried across, but the Line and Product selection was not,
    // so a filtered screen exported the whole factory (IV-03).
    const dialogRef: any = { componentInstance: {} };
    dialog.open.and.returnValue(dialogRef);
    const fixture = render();

    fixture.componentInstance.setLine('lin-2');
    fixture.componentInstance.setProduct('prd-2');
    fixture.componentInstance.openExport();

    expect(dialogRef.componentInstance.lineId).toBe('lin-2');
    expect(dialogRef.componentInstance.productId).toBe('prd-2');
  });

  it('offers no export to a role without the export right', () => {
    mayExport = false;
    const fixture = render();
    fixture.componentInstance.openExport();

    expect(dialog.open).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.section-actions button')).toBeNull();
  });

  it('does not open a dialog when the snapshot read fails', () => {
    dashboard.fail = true;
    const fixture = render();
    fixture.componentInstance.openExport();

    expect(dialog.open).not.toHaveBeenCalled();
    expect(fixture.componentInstance.error()).toBeTrue();
    expect(fixture.componentInstance.preparingExport()).toBeFalse();
  });
});
