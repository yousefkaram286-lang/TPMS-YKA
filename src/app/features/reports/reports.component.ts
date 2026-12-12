// ============================================================
// TPMS — Reports Center
// One page for the operational reports. Every number comes from
// stored records; anything the data cannot answer is shown as
// missing, never as zero.
// ============================================================

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatInputModule } from '@angular/material/input';
import { MatDialog } from '@angular/material/dialog';
import { TranslationService } from '../../core/services/translation.service';
import { DashboardService } from '../../core/services/dashboard.service';
import { ReportsService } from './reports.service';
import { MaintenanceReportPanelComponent } from '../maintenance/maintenance-report-panel.component';
import { MaintenanceFilter } from '../maintenance/maintenance.model';
import { hasMaintenanceReport } from '../maintenance/maintenance-report';
import {
  REPORT_KINDS,
  ReportFilters,
  ReportKind,
  ReportResult,
  emptyResult,
} from './reports.model';
import { ReportDialogComponent } from '../dashboard/dashboard.component';
import { DashboardData } from '../../core/services/dashboard.service';
import { ReportService, ReportType } from '../../core/services/report.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { Permission } from '../../core/permissions/permission.model';
import { Line } from '../../core/models/line.model';
import { Product } from '../../core/models/product.model';
import { LineService } from '../../core/services/line.service';
import { ProductService } from '../../core/services/product.service';

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatProgressSpinnerModule, MatDatepickerModule, MatInputModule, MaintenanceReportPanelComponent],
  template: `
    <div class="reports-page tpms-dir" [attr.dir]="translation.dir()">
      <div class="section-header">
        <div class="section-title">
          <h2>{{ translation.translate('reports.title') }}</h2>
          <p>{{ translation.translate('reports.subtitle') }}</p>
        </div>
        <div class="section-actions">
          <button type="button" class="btn-primary" *ngIf="canExportCurrent()" (click)="openExport()" [disabled]="loading() || preparingExport()">
            <mat-icon>download</mat-icon>
            {{ translation.translate(preparingExport() ? 'reports.preparingExport' : 'reports.export') }}
          </button>
        </div>
      </div>

      <div class="warning-alert" *ngIf="exportUnsupported()" role="alert">
        <mat-icon>info</mat-icon>
        <span>{{ translation.translate('reports.export.noLayout') }}</span>
      </div>

      <div class="card filters-card">
        <label class="field">
          <span>{{ translation.translate('reports.filter.kind') }}</span>
          <select [ngModel]="kind()" (ngModelChange)="setKind($event)">
            <option *ngFor="let k of kinds" [value]="k">{{ translation.translate('reports.kind.' + k) }}</option>
          </select>
        </label>
        <label class="field">
          <span>{{ translation.translate('reports.filter.from') }}</span>
          <!-- Same day-first picker as the rest of the app: the browser's
               native date input would show a month-first format instead. -->
          <div class="date-input-wrapper">
            <input matInput [matDatepicker]="fromPicker" [value]="fromDate()" (dateChange)="setFrom($event.value)"
                   [placeholder]="translation.translate('reports.filter.datePlaceholder')">
            <mat-datepicker-toggle matIconSuffix [for]="fromPicker"></mat-datepicker-toggle>
            <mat-datepicker #fromPicker></mat-datepicker>
          </div>
        </label>
        <label class="field">
          <span>{{ translation.translate('reports.filter.to') }}</span>
          <div class="date-input-wrapper">
            <input matInput [matDatepicker]="toPicker" [value]="toDate()" (dateChange)="setTo($event.value)"
                   [placeholder]="translation.translate('reports.filter.datePlaceholder')">
            <mat-datepicker-toggle matIconSuffix [for]="toPicker"></mat-datepicker-toggle>
            <mat-datepicker #toPicker></mat-datepicker>
          </div>
        </label>
        <label class="field">
          <span>{{ translation.translate('reports.filter.line') }}</span>
          <select [ngModel]="lineId()" (ngModelChange)="setLine($event)">
            <option value="">{{ translation.translate('reports.filter.all') }}</option>
            <option *ngFor="let line of lines()" [value]="line.id">{{ line.name }}</option>
          </select>
        </label>
        <label class="field">
          <span>{{ translation.translate('reports.filter.product') }}</span>
          <select [ngModel]="productId()" (ngModelChange)="setProduct($event)">
            <option value="">{{ translation.translate('reports.filter.all') }}</option>
            <option *ngFor="let product of products()" [value]="product.id">{{ product.name }}</option>
          </select>
        </label>
      </div>

      <div class="card report-card">
        <div *ngIf="loading()" class="state state--loading">
          <mat-spinner diameter="32"></mat-spinner>
          <span>{{ translation.translate('reports.state.loading') }}</span>
        </div>

        <div *ngIf="error() && !loading()" class="state state--error">
          <mat-icon>error_outline</mat-icon>
          <span>{{ translation.translate('reports.state.error') }}</span>
          <button type="button" class="btn-secondary" (click)="load()">{{ translation.translate('reports.state.retry') }}</button>
        </div>

        <div *ngIf="!loading() && !error() && result().empty" class="state state--empty">
          <mat-icon>inbox</mat-icon>
          <span>{{ translation.translate('reports.state.empty') }}</span>
        </div>

        <ng-container *ngIf="!loading() && !error() && !result().empty">
          <div class="kpis">
            <div class="kpi" *ngFor="let kpi of result().kpis">
              <span class="kpi__label">{{ translation.translate(kpi.labelKey) }}</span>
              <span class="kpi__value">{{ kpi.value }}</span>
            </div>
          </div>

          <div class="table-responsive">
            <table class="report-table">
              <thead>
                <tr>
                  <th *ngFor="let column of result().columns" [class.numeric]="column.numeric">
                    {{ translation.translate(column.labelKey) }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let row of result().rows">
                  <td *ngFor="let column of result().columns" [class.numeric]="column.numeric">
                    {{ cell(row.cells[column.key]) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <p class="missing" *ngIf="result().missing.length">
            <mat-icon>info</mat-icon>
            <span *ngFor="let note of result().missing">{{ translation.translate(note) }}</span>
          </p>
        </ng-container>
      </div>
      <app-maintenance-report-panel *ngIf="showMaintenance()" [from]="from()" [to]="to()" [lineId]="lineId()"
        [scope]="maintenanceScope()" (scopeChange)="maintenanceScope.set($event)" />
    </div>
  `,
  styles: [`
    .reports-page { display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-4); }
    .section-header {
      display: flex; flex-wrap: wrap; gap: var(--space-4);
      justify-content: space-between; align-items: center;
      background: var(--surface); padding: var(--space-5) var(--space-6);
      border-radius: var(--radius-lg); border: 1px solid var(--border-subtle);
    }
    .section-title h2 { margin: 0; font-size: var(--text-xl); }
    .section-title p { margin: 4px 0 0; color: var(--text-secondary); font-size: var(--text-sm); }
    .section-actions { display: flex; flex-wrap: wrap; gap: var(--space-3); }
    .btn-primary, .btn-secondary {
      display: inline-flex; align-items: center; gap: var(--space-2);
      padding: var(--space-2) var(--space-4); border-radius: var(--radius-md);
      border: 1px solid var(--border); background: var(--surface-alt);
      color: var(--text-primary); font-size: var(--text-sm); cursor: pointer;
    }
    .btn-primary { background: var(--primary); color: var(--on-primary, #fff); border-color: transparent; }
    .filters-card {
      display: flex; flex-wrap: wrap; gap: var(--space-4);
      padding: var(--space-4) var(--space-5);
      background: var(--surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg);
    }
    .field { display: flex; flex-direction: column; gap: 4px; min-width: 140px; }
    .field span { font-size: var(--text-xs, 12px); color: var(--text-secondary); }
    .field select, .field input {
      padding: var(--space-2); border-radius: var(--radius-sm);
      border: 1px solid var(--border); background: var(--surface); color: var(--text-primary);
    }
    .date-input-wrapper { position: relative; display: flex; align-items: center; }
    .date-input-wrapper input { flex: 1; padding-inline-end: 40px; }
    .date-input-wrapper mat-datepicker-toggle { position: absolute; inset-inline-end: 0; color: var(--text-tertiary); }
    .report-card { padding: var(--space-5); background: var(--surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); }
    .kpis { display: flex; flex-wrap: wrap; gap: var(--space-4); margin-bottom: var(--space-4); }
    .kpi { display: flex; flex-direction: column; gap: 2px; padding: var(--space-3) var(--space-4); background: var(--surface-alt); border-radius: var(--radius-md); min-width: 120px; }
    .kpi__label { font-size: var(--text-xs, 12px); color: var(--text-secondary); }
    .kpi__value { font-size: var(--text-lg); font-weight: var(--weight-semibold); }
    .report-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
    .report-table th, .report-table td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--border-subtle); text-align: start; }
    .report-table th { color: var(--text-secondary); font-weight: var(--weight-medium); }
    .numeric { text-align: end; font-variant-numeric: tabular-nums; }
    .state { display: flex; flex-direction: column; align-items: center; gap: var(--space-3); padding: var(--space-8) var(--space-4); color: var(--text-secondary); }
    .missing { display: flex; align-items: center; gap: var(--space-2); margin: var(--space-4) 0 0; color: var(--text-secondary); font-size: var(--text-sm); }
  `],
})
export class ReportsComponent implements OnInit {
  readonly translation = inject(TranslationService);
  private reportsService = inject(ReportsService);
  private dashboardService = inject(DashboardService);
  private lineService = inject(LineService);
  private productService = inject(ProductService);
  private dialog = inject(MatDialog);
  private reportService = inject(ReportService);
  private permissions = inject(PermissionService);

  readonly kinds = REPORT_KINDS;
  readonly kind = signal<ReportKind>('production');
  readonly from = signal(this.dashboardService.localDateStr(new Date()));
  readonly to = signal(this.dashboardService.localDateStr(new Date()));
  readonly lineId = signal('');
  readonly productId = signal('');

  readonly result = signal<ReportResult>(emptyResult('production'));
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly lines = signal<Line[]>([]);
  readonly products = signal<Product[]>([]);
  /** Set when the user asked to export a report the PDF layer has no layout for. */
  readonly exportUnsupported = signal(false);

  /** True while the full dataset is being fetched for the PDF export. */
  readonly preparingExport = signal(false);
  /** Export needs the export right, not just the view right. */
  readonly canExport = computed(() => this.permissions.can('reports:export'));

  /**
   * Export is allowed only for a report whose source screen the role may open:
   * a PDF must never become a way to read data the role cannot see.
   */
  readonly canExportCurrent = computed(() =>
    this.canExport() && this.permissions.can(this.sourcePermissionFor(this.kind()))
  );

  private sourcePermissionFor(kind: ReportKind): Permission {
    switch (kind) {
      case 'production':
      case 'downtime':
      case 'lines':
      case 'efficiency':
        return 'production:view';
      case 'materials':
      case 'costs':
        return 'materials:view';
      case 'quality':
        return 'quality:view';
      case 'output':
        return 'outputRelease:view';
      default:
        return 'reports:view';
    }
  }

  /**
   * Which PDF layout prints which report.
   *
   * Every kind has its own layout now, including the five that used to print a
   * Complete Report instead (Downtime, Lines, Output, Costs, Efficiency): report.service
   * prints them through buildPdfComputed, which prints the object the screen computed
   * rather than re-aggregating (IV-03). The type stays nullable so that a kind added
   * later without a layout is refused with the missing-layout notice instead of
   * silently printing a different document.
   */
  private static readonly PDF_TYPE: Record<ReportKind, ReportType | null> = {
    production: 'production',
    materials: 'materials',
    quality: 'quality',
    downtime: 'downtime',
    lines: 'lines',
    output: 'output',
    costs: 'costs',
    efficiency: 'efficiency',
  };

  readonly maintenanceScope = signal<MaintenanceFilter>({});
  readonly showMaintenance = computed(() => hasMaintenanceReport(this.kind()) && this.permissions.can('maintenance:view'));

  private filters = computed<ReportFilters>(() => ({
    from: this.from(),
    to: this.to(),
    lineId: this.lineId(),
    productId: this.productId(),
  }));

  ngOnInit(): void {
    this.lineService.getAll().subscribe({ next: (lines) => this.lines.set(lines), error: () => this.lines.set([]) });
    this.productService.getAll().subscribe({ next: (products) => this.products.set(products), error: () => this.products.set([]) });
    this.load();
  }

  setKind(kind: ReportKind): void { this.kind.set(kind); this.load(); }
  /** Date objects for the pickers; the filters stay ISO day strings. */
  readonly fromDate = computed(() => this.toDateOrNull(this.from()));
  readonly toDate = computed(() => this.toDateOrNull(this.to()));

  private toDateOrNull(value: string): Date | null {
    if (!value) return null;
    const [y, m, d] = value.split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }

  setFrom(value: Date | null): void {
    const iso = value ? this.dashboardService.localDateStr(value) : '';
    this.from.set(iso);
    this.maintenanceScope.set({});
    this.load();
  }

  setTo(value: Date | null): void {
    const iso = value ? this.dashboardService.localDateStr(value) : '';
    this.to.set(iso);
    this.maintenanceScope.set({});
    this.load();
  }
  setLine(value: string): void { this.lineId.set(value); this.maintenanceScope.set({}); this.load(); }
  setProduct(value: string): void { this.productId.set(value); this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set(false);
    this.reportsService.build(this.kind(), this.filters()).subscribe({
      next: (result) => { this.result.set(result); this.loading.set(false); },
      error: () => { this.error.set(true); this.loading.set(false); },
    });
  }

  /** Numbers render as numbers, translation keys as words, everything else as written. */
  cell(value: number | string | undefined): string {
    if (value === undefined || value === null) return '—';
    if (typeof value === 'number') return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (value.startsWith('reports.')) return this.translation.translate(value);
    return value;
  }

  /**
   * Opens the existing PDF report dialog on the report being previewed.
   *
   * The dialog builds its PDF from a full dashboard snapshot and a ReportService,
   * both handed to it by whoever opens it. Opening it bare, as this page used to,
   * left those fields unset, so the export failed silently. The snapshot is loaded
   * here, the kind is carried across, and the date filter is preset to the range on
   * screen so the PDF matches the preview.
   */
  /** True when the selected report has no PDF layout. Every kind has one now; the
   *  guard stays so a future report cannot silently export as another type. */
  readonly exportLayoutMissing = computed(() => !ReportsComponent.PDF_TYPE[this.kind()]);

  openExport(): void {
    if (!this.canExportCurrent() || this.loading() || this.preparingExport()) return;
    if (this.exportLayoutMissing()) {
      // Never print a different report than the one on screen.
      this.exportUnsupported.set(true);
      return;
    }
    this.preparingExport.set(true);
    this.dashboardService.loadAll().subscribe({
      next: (data: DashboardData) => {
        const dialogRef = this.dialog.open(ReportDialogComponent, {
          width: '520px',
          panelClass: 'report-dialog-panel',
          autoFocus: false,
        });
        const instance = dialogRef.componentInstance;
        instance.data = data;
        instance.reportService = this.reportService;
        instance.dialogRef = dialogRef;
        // exportLayoutMissing() already returned when the layout is absent.
        instance.reportType = ReportsComponent.PDF_TYPE[this.kind()]!;
        instance.datePreset = 'custom';
        instance.customStart = this.from();
        instance.customEnd = this.to();
        // The Line and Product filters are part of what the screen shows, so the PDF
        // gets them too (IV-03). The date range alone was not the whole filter.
        instance.lineId = this.lineId();
        instance.productId = this.productId();
        instance.maintenanceScope = { ...this.maintenanceScope(), lineId: instance.lineId };
        this.preparingExport.set(false);
      },
      error: () => {
        // A failed read must not look like a working export.
        this.preparingExport.set(false);
        this.error.set(true);
      },
    });
  }
}
