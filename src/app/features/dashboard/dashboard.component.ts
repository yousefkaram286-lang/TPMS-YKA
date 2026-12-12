import { DashboardFilterStateService } from '../../core/services/dashboard-filter-state.service';
import { Dir } from '@angular/cdk/bidi';
import {
  Component, OnInit, OnDestroy, AfterViewInit,
  ViewChild, ElementRef, ChangeDetectorRef, inject, effect, computed,
  ChangeDetectionStrategy
} from '@angular/core';
import { Subscription } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';

// Material
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

// Shared components
import { buildReport } from '../reports/reports.service';
import { REPORT_KINDS, ReportKind } from '../reports/reports.model';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { AppCardComponent } from '../../shared/components/app-card/app-card.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';

// Chart.js
import { Chart, ChartConfiguration, registerables } from 'chart.js';
Chart.register(...registerables);

// Services & models
import {
  DashboardService, DashboardLoadError, DatePreset, DateRange,
  DashboardData, DashboardStats,
  ProductionTrendPoint, ProductBreakdown, MaterialAggregate, QualityTrendPoint,
  ProductPerformanceRow, LineStatusRow, OperationalAlert,
  RecentActivity
} from '../../core/services/dashboard.service';
import { MaintenanceFilter } from '../maintenance/maintenance.model';
import { hasMaintenanceReport } from '../maintenance/maintenance-report';
import { ReportService, ReportType } from '../../core/services/report.service';
import { AuthService } from '../../core/services/auth.service';
import { TranslationService } from '../../core/services/translation.service';

// ── Shared i18n helper for Dashboard-owned strings ──────────────────────────
// Preset values double as translation-key suffixes, so no extra mapping table
// is needed: DatePreset | "dashboard.filters.<preset>".
function presetLabelFor(translation: TranslationService, preset: DatePreset): string {
  return translation.translate(`dashboard.filters.${preset}`);
}

// ─── Report Dialog Component ──────────────────────────────────────────────────

import { Component as NgComponent } from '@angular/core';
import { PermissionService } from '../../core/permissions/permission.service';

@NgComponent({
  selector: 'app-report-dialog',
  standalone: true,
  imports: [Dir,
    CommonModule, FormsModule,
    MatButtonModule, MatIconModule, MatSelectModule,
    MatDialogModule, MatFormFieldModule, MatInputModule
  ],
  template: `
    <div class="report-dialog tpms-dir" [dir]="translation.dir()">
      <div class="report-dialog__header">
        <mat-icon class="report-dialog__icon">download</mat-icon>
        <h2>{{ translation.translate('dashboard.report.title') }}</h2>
        <button mat-icon-button class="report-dialog__close" [disabled]="exporting" [attr.aria-label]="translation.t('common.close')" (click)="close()">
          <mat-icon>close</mat-icon>
        </button>
      </div>

      <div class="report-dialog__body">
        <!-- Report Type -->
        <div class="field-group">
          <label>{{ translation.translate('dashboard.report.reportType') }}</label>
          <div class="type-grid">
            <button
              *ngFor="let t of reportTypes"
              class="type-btn"
              [class.type-btn--active]="reportType === t.value"
              (click)="reportType = t.value">
              <mat-icon>{{ t.icon }}</mat-icon>
              <span>{{ translation.translate('dashboard.report.type.' + t.value) }}</span>
            </button>
          </div>
        </div>

        <!-- Date Range -->
        <div class="field-group">
          <label>{{ translation.translate('dashboard.report.dateRange') }}</label>
          <div class="preset-row">
            <button
              *ngFor="let p of presets"
              class="preset-btn"
              [class.preset-btn--active]="datePreset === p.preset && p.preset !== 'custom'"
              (click)="selectPreset(p.preset)">
              {{ presetLabel(p.preset) }}
            </button>
          </div>
          <div *ngIf="datePreset === 'custom'" class="custom-dates">
            <div class="date-field">
              <label>{{ translation.translate('dashboard.report.from') }}</label>
              <input type="date" [(ngModel)]="customStart" (ngModelChange)="resetMaintenanceSession()" class="date-input"
                     [attr.aria-label]="translation.translate('dashboard.report.from')">
            </div>
            <div class="date-field">
              <label>{{ translation.translate('dashboard.report.to') }}</label>
              <input type="date" [(ngModel)]="customEnd" (ngModelChange)="resetMaintenanceSession()" class="date-input"
                     [attr.aria-label]="translation.translate('dashboard.report.to')">
            </div>
          </div>
        </div>


        <fieldset *ngIf="data && showMaintenanceScope">
          <legend>{{ translation.translate('maintenance.reportScope') }}</legend>
          <p>{{ translation.translate('maintenance.scopeHint') }}</p>
          <p *ngIf="lineId">{{ translation.translate('maintenance.line') }} · {{ maintenanceLineName }}</p>
          <label *ngIf="!lineId">{{ translation.translate('maintenance.line') }}
            <select [ngModel]="maintenanceScope.lineId || ''" (ngModelChange)="maintenanceScope.lineId=$event; resetMaintenanceSession()">
              <option value="">{{ translation.translate('maintenance.all') }}</option>
              <option *ngFor="let line of data.lines" [value]="line.id">{{ line.name }}</option>
            </select>
          </label>
          <label>{{ translation.translate('maintenance.shift') }}
            <select [ngModel]="maintenanceScope.shiftId || ''" (ngModelChange)="maintenanceScope.shiftId=$event; resetMaintenanceSession()">
              <option value="">{{ translation.translate('maintenance.all') }}</option>
              <option *ngFor="let shift of data.shifts" [value]="shift.id">{{ shift.name }}</option>
            </select>
          </label>
          <label>{{ translation.translate('maintenance.session') }}
            <select [ngModel]="maintenanceScope.sessionId || ''" (ngModelChange)="maintenanceScope.sessionId=$event">
              <option value="">{{ translation.translate('maintenance.all') }}</option>
              <option *ngFor="let session of maintenanceSessions" [value]="session.id">{{ session.date }} · {{ session.id }}</option>
              <option *ngIf="historicalMaintenanceSession" [value]="maintenanceScope.sessionId">{{ maintenanceScope.sessionId }}</option>
            </select>
          </label>
        </fieldset>
        <div class="report-dialog__footer">
          <button mat-button (click)="close()" [disabled]="exporting" class="btn-cancel">{{ translation.translate('common.cancel') }}</button>
          <button mat-button class="btn-download" [disabled]="exporting" (click)="download()">
            <mat-icon>download</mat-icon>
            {{ translation.translate(exporting ? 'common.loading' : 'dashboard.report.download') }}
          </button>
        </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [`
    .report-dialog {
      width: 480px;
      max-width: 100%;
      box-sizing: border-box;
      max-height: 90vh;
      display: flex;
      flex-direction: column;
      background: var(--surface);
      color: var(--text-primary);
    }

    .report-dialog__header {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      padding: var(--space-5) var(--space-6);
      border-bottom: 1px solid var(--border-subtle);
      flex-shrink: 0;

      mat-icon.report-dialog__icon {
        color: var(--accent);
        font-size: 24px;
        width: 24px;
        height: 24px;
      }

      h2 {
        flex: 1;
        margin: 0;
        font-size: var(--text-lg);
        font-weight: var(--weight-semibold);
        color: var(--text-primary);
      }
    }

    .report-dialog__close {
      color: var(--text-secondary);
      transition: color 0.2s;

      &:hover {
        color: var(--text-primary);
      }
    }

    .report-dialog__body {
      padding: var(--space-6);
      display: flex;
      flex-direction: column;
      gap: var(--space-6);
      overflow-y: auto;
      min-height: 0;
    }

    .field-group > label {
      display: block;
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);
      color: var(--text-secondary);
      margin-bottom: var(--space-3);
    }

    .type-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--space-3);
    }

    .type-btn {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-2);
      padding: var(--space-4);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      background: var(--surface-alt);
      cursor: pointer;
      font-size: var(--text-sm);
      color: var(--text-secondary);
      transition: all 0.2s;

      mat-icon { font-size: 20px; width: 20px; height: 20px; }

      &:hover { 
        border-color: var(--accent); 
        color: var(--accent);
        background: var(--surface);
      }
    }

    .type-btn--active {
      border-color: var(--accent);
      background: var(--primary-50);
      color: var(--accent);
      font-weight: var(--weight-medium);
    }

    .preset-row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
    }

    .preset-btn {
      padding: var(--space-1) var(--space-3);
      border-radius: var(--radius-full, 9999px);
      border: 1px solid var(--border);
      background: var(--surface-alt);
      font-size: var(--text-xs);
      color: var(--text-secondary);
      cursor: pointer;
      transition: all 0.2s;

      &:hover { 
        border-color: var(--accent); 
        color: var(--accent);
        background: var(--surface);
      }
    }

    .preset-btn--active {
      border-color: var(--accent);
      background: var(--primary-50);
      color: var(--accent);
      font-weight: var(--weight-medium);
    }

    .custom-dates {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--space-4);
      margin-top: var(--space-3);
    }

    .date-field > label {
      display: block;
      font-size: var(--text-xs);
      color: var(--text-tertiary);
      margin-bottom: var(--space-1);
    }

    .date-input {
      width: 100%;
      padding: var(--space-2) var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
      color: var(--text-primary);
      background: var(--surface);
      font-family: inherit;

      &:focus { 
        outline: none; 
        border-color: var(--accent);
        box-shadow: 0 0 0 3px rgb(14 165 233 / 0.1);
      }
    }

    fieldset { border: 1px solid var(--border); border-radius: 6px; padding: 12px; }
    fieldset label { display: flex; flex-direction: column; gap: 6px; margin-block: 10px; }
    fieldset select { width: 100%; padding: 10px; min-height: 44px; font: inherit; background: var(--surface); color: var(--text-primary); }
    .report-dialog__footer {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-3);
      padding: var(--space-4) var(--space-6);
      border-top: 1px solid var(--border-subtle);
      flex-shrink: 0;
    }

    .btn-cancel {
      color: var(--text-secondary);
      background: transparent;
      border: 1px solid var(--border);
      padding: var(--space-2) var(--space-4);
      border-radius: var(--radius-md);
      cursor: pointer;
      transition: all 0.2s;

      &:hover {
        background: var(--surface-alt);
        color: var(--text-primary);
      }
    }

    .btn-download {
      background: var(--gradient-primary);
      color: var(--text-inverse);
      border: none;
      border-radius: var(--radius-md);
      padding: var(--space-2) var(--space-4);
      display: flex;
      align-items: center;
      gap: var(--space-2);
      cursor: pointer;
      transition: all 0.2s;

      mat-icon { font-size: 18px; width: 18px; height: 18px; }

      &:hover {
        background: var(--gradient-brand);
        box-shadow: 0 6px 18px rgb(109 93 246 / 0.35);
        transform: translateY(-1px);
      }

      &:active {
        transform: translateY(0);
      }
    }

    // Dark mode adjustments
    :host-context([data-theme="dark"]) .report-dialog {
      .type-btn--active,
      .preset-btn--active {
        background: var(--primary-100);
      }

      .date-input:focus {
        box-shadow: 0 0 0 3px rgb(59 130 246 / 0.2);
      }

      .btn-download:hover {
        background: var(--accent-dark);
      }
    }
  `]
})
export class ReportDialogComponent {
  private dashboardSvc = inject(DashboardService);
  readonly translation = inject(TranslationService);

  exporting = false;
  reportType: ReportType = 'production';
  datePreset: DatePreset = 'today';
  customStart = this.dashboardSvc.localDateStr(new Date());
  customEnd = this.dashboardSvc.localDateStr(new Date());

  reportTypes: { value: ReportType; label: string; icon: string }[] = [
    { value: 'production', label: 'Production', icon: 'precision_manufacturing' },
    { value: 'materials', label: 'Materials', icon: 'science' },
    { value: 'quality', label: 'Quality', icon: 'verified' },
    { value: 'complete', label: 'Complete Report', icon: 'summarize' },
    { value: 'daily', label: 'Daily Report', icon: 'calendar_today' },
    { value: 'monthly', label: 'Monthly Report', icon: 'calendar_month' }
  ];

  presets = this.dashboardSvc.getPresets();

  // injected from parent after open
  data!: DashboardData;
  /** The Line and Product the Reports screen is filtered by, carried into the PDF. */
  lineId = '';
  productId = '';
  /** The preview's fault scope, independent of existing product calculations. */
  maintenanceScope: MaintenanceFilter = {};
  get showMaintenanceScope(): boolean { return hasMaintenanceReport(this.reportType); }
  get maintenanceSessions() {
    const range = this.dashboardSvc.buildDateRange(
      this.datePreset,
      this.datePreset === 'custom' ? this.customStart : undefined,
      this.datePreset === 'custom' ? this.customEnd : undefined
    );
    return (this.data?.sessions ?? []).filter(s => {
      const day = s.date.slice(0, 10);
      return day >= range.startDate && day <= range.endDate
        && (!(this.lineId || this.maintenanceScope.lineId) || s.lineId === (this.lineId || this.maintenanceScope.lineId))
        && (!this.maintenanceScope.shiftId || s.shiftId === this.maintenanceScope.shiftId);
    });
  }
  get maintenanceLineName(): string { return this.data?.lines.find(line => line.id === this.lineId)?.name || this.lineId; }
  get historicalMaintenanceSession(): boolean {
    return !!this.maintenanceScope.sessionId && !this.maintenanceSessions.some(session => session.id === this.maintenanceScope.sessionId);
  }
  resetMaintenanceSession(): void { this.maintenanceScope.sessionId = ''; }
  reportService!: ReportService;
  dialogRef!: any;

  selectPreset(preset: DatePreset): void {
    if (preset !== this.datePreset) this.resetMaintenanceSession();
    this.datePreset = preset;
  }

  presetLabel(preset: DatePreset): string {
    return presetLabelFor(this.translation, preset);
  }

  async download(): Promise<void> {
    if (this.exporting) return;
    this.exporting = true;
    try {
      const range = this.dashboardSvc.buildDateRange(
        this.datePreset,
        this.datePreset === 'custom' ? this.customStart : undefined,
        this.datePreset === 'custom' ? this.customEnd : undefined
      );
      const selection = { lineId: this.lineId, productId: this.productId };
      const filtered = this.dashboardSvc.filterData(this.data, range, selection);
      // The five kinds with a layout of their own print the report the Reports screen
      // computes, so the PDF and the preview cannot disagree about a row or a total.
      const computedKind = REPORT_KINDS.includes(this.reportType as ReportKind) && this.reportType !== 'production'
        && this.reportType !== 'materials' && this.reportType !== 'quality'
        ? this.reportType as ReportKind
        : null;
      const report = computedKind
        ? buildReport(computedKind, { from: range.startDate, to: range.endDate, lineId: this.lineId, productId: this.productId }, {
            productions: filtered.productions,
            sessions: filtered.sessions,
            materials: filtered.materials,
            tests: filtered.qualityTests,
            releases: filtered.releases,
            lines: this.data.lines,
            products: this.data.products,
            costs: this.data.unitCostsMaster ?? []
          })
        : undefined;
      const exported = await this.reportService.generate({
        type: this.reportType,
        maintenanceScope: { ...this.maintenanceScope, lineId: this.lineId || this.maintenanceScope.lineId },
        range,
        productions: filtered.productions,
        sessions: filtered.sessions,
        materials: filtered.materials,
        qualityTests: filtered.qualityTests,
        releases: filtered.releases,
        products: this.data.products,
        shifts: this.data.shifts,
        lines: this.data.lines,
        materialsMaster: this.data.materialsMaster,
        unitCostsMaster: this.data.unitCostsMaster,
        report
      });
      if (exported) this.dialogRef.close();
    } catch (err) {
      console.error('Failed to generate report', err);
    } finally {
      this.exporting = false;
    }
  }

  close(): void {
    this.dialogRef.close();
  }
}

// ─── Dashboard Component ──────────────────────────────────────────────────────

@Component({
    selector: 'app-dashboard',
    imports: [
        CommonModule,
        FormsModule,
        RouterModule,
        PageHeaderComponent,
        AppCardComponent,
        EmptyStateComponent,
        MatButtonModule,
        MatIconModule,
        MatSelectModule,
        MatDialogModule,
        MatFormFieldModule,
        MatInputModule
    ],
    template: `
    <!-- Page Header with Download button -->
    <app-page-header
      [title]="translation.translate('dashboard.title')"
      [subtitle]="translation.translate('dashboard.subtitle')"
      icon="dashboard"
    >
      <button mat-button class="btn-report" actions *ngIf="canExportReports()" (click)="openReportDialog()" [disabled]="loading || error">
        <mat-icon>download</mat-icon>
        {{ translation.translate('dashboard.downloadReport') }}
      </button>
    </app-page-header>

    <div class="dashboard-container">

      <!-- Date Filter Bar -->
      <div class="filter-bar">
        <div class="filter-bar__presets">
          <button
            *ngFor="let p of presets"
            class="filter-chip"
            [class.filter-chip--active]="datePreset === p.preset && p.preset !== 'custom'"
            (click)="selectPreset(p.preset)">
            {{ presetLabel(p.preset) }}
          </button>
        </div>
        <div *ngIf="datePreset === 'custom'" class="filter-bar__custom">
          <input type="date" [(ngModel)]="customStart" (change)="applyCustomRange()" class="date-input"
                 [attr.aria-label]="translation.translate('dashboard.filter.from')">
          <span class="date-sep" aria-hidden="true">→</span>
          <input type="date" [(ngModel)]="customEnd" (change)="applyCustomRange()" class="date-input"
                 [attr.aria-label]="translation.translate('dashboard.filter.to')">
        </div>
        <span class="filter-bar__label">{{ currentRangeLabel }}</span>
      </div>

      <!-- Loading State -->
      <div *ngIf="loading" class="loading-state">
        <div class="dashboard-grid">
          <div class="stat-card skeleton" *ngFor="let i of [1,2,3,4]">
            <div class="stat-card__icon skeleton-box"></div>
            <div class="stat-card__info">
              <p class="stat-card__label skeleton-text short"></p>
              <h3 class="stat-card__value skeleton-text"></h3>
            </div>
          </div>
        </div>
        <div class="charts-grid">
          <div class="chart-card skeleton-card" *ngFor="let i of [1,2,3,4]">
            <div class="skeleton-text short" style="margin-bottom:12px"></div>
            <div class="skeleton-box" style="height:220px; border-radius:8px"></div>
          </div>
        </div>
      </div>

      <!-- Error State -->
      <div *ngIf="error" class="error-state" role="alert">
        <app-empty-state
          icon="error_outline"
          [title]="translation.translate('dashboard.error.title')"
          [description]="errorDescription"
          variant="warning"
        >
          <button mat-button (click)="load()" class="btn-primary">{{ translation.translate('dashboard.retry') }}</button>
        </app-empty-state>
      </div>

      <!-- Dashboard Content -->
      <div *ngIf="!loading && !error" class="dashboard-content">

        <!-- Operational Alerts -->
        <div *ngIf="alerts.length > 0" class="alerts-block">
          <div
            class="alert-item"
            [class.alert-item--warning]="a.severity === 'warning'"
            [class.alert-item--danger]="a.severity === 'danger'"
            [class.alert-item--info]="a.severity === 'info'"
            *ngFor="let a of alerts">
            <mat-icon class="alert-item__icon">{{ a.icon }}</mat-icon>
            <div class="alert-item__content">
              <p class="alert-item__title">{{ alertTitle(a.title) }}</p>
              <p class="alert-item__desc">{{ alertDescription(a.description) }}</p>
            </div>
          </div>
        </div>

        <!-- KPI Cards -->
        <div class="dashboard-grid" id="kpi-grid">
          <app-card [compact]="true" class="stat-card-wrapper clickable" (click)="navigateTo('/production')">
            <div class="stat-card">
              <div class="stat-card__icon bg-primary-light">
                <mat-icon>precision_manufacturing</mat-icon>
              </div>
              <div class="stat-card__info">
                <p class="stat-card__label">{{ productionLabel() }}</p>
                <h3 class="stat-card__value">{{ stats.totalProduction | number }}</h3>
                <p class="stat-card__sub">{{ translation.translate('dashboard.kpi.unitPieces') }}</p>
              </div>
            </div>
          </app-card>

          <app-card [compact]="true" class="stat-card-wrapper clickable" (click)="navigateTo('/materials')">
            <div class="stat-card">
              <div class="stat-card__icon bg-info-light">
                <mat-icon>science</mat-icon>
              </div>
              <div class="stat-card__info">
                <p class="stat-card__label">{{ mixesLabel() }}</p>
                <h3 class="stat-card__value">{{ stats.totalMixes | number }}</h3>
                <p class="stat-card__sub">{{ translation.translate('dashboard.kpi.unitMixes') }}</p>
              </div>
            </div>
          </app-card>

          <app-card [compact]="true" class="stat-card-wrapper clickable" (click)="navigateTo('/quality')">
            <div class="stat-card">
              <div class="stat-card__icon bg-warning-light">
                <mat-icon>verified</mat-icon>
              </div>
              <div class="stat-card__info">
                <p class="stat-card__label">{{ translation.translate('dashboard.kpi.samplesTested') }}</p>
                <h3 class="stat-card__value">{{ stats.qualitySamples | number }}</h3>
                <p class="stat-card__sub">{{ translation.translate('dashboard.kpi.unitSamples') }}</p>
              </div>
            </div>
          </app-card>

          <app-card [compact]="true" class="stat-card-wrapper clickable" (click)="navigateTo('/quality')">
            <div class="stat-card">
              <div class="stat-card__icon" [ngClass]="stats.passRate >= 80 ? 'bg-success-light' : 'bg-warning-light'">
                <mat-icon>check_circle</mat-icon>
              </div>
              <div class="stat-card__info">
                <p class="stat-card__label">{{ translation.translate('dashboard.kpi.passRate') }}</p>
                <h3 class="stat-card__value">{{ stats.passRate | number:'1.1-1' }}%</h3>
                <p class="stat-card__sub">{{ assessedLabel() }}</p>
              </div>
            </div>
          </app-card>

          <app-card [compact]="true" class="stat-card-wrapper">
            <div class="stat-card">
              <div class="stat-card__icon" [ngClass]="stats.timeEfficiency >= 90 ? 'bg-success-light' : 'bg-warning-light'">
                <mat-icon>timer</mat-icon>
              </div>
              <div class="stat-card__info">
                <p class="stat-card__label">{{ translation.translate('dashboard.kpi.timeEfficiency') }}</p>
                <h3 class="stat-card__value">{{ stats.timeEfficiency | number:'1.1-1' }}%</h3>
                <p class="stat-card__sub">{{ translation.translate('dashboard.kpi.runtimeAvailable') }}</p>
              </div>
            </div>
          </app-card>
        </div>

        <!-- Charts Row 1: Production -->
        <div class="charts-grid">
          <!-- Production Trend -->
          <app-card [title]="translation.translate('dashboard.section.productionTrend')" class="chart-card">
            <ng-template #prodTrendEmpty>
              <div class="chart-empty">
                <mat-icon>show_chart</mat-icon>
                <p>{{ translation.translate('dashboard.empty.production') }}</p>
              </div>
            </ng-template>
            <div *ngIf="productionTrend.length > 0; else prodTrendEmpty" class="chart-wrapper">
              <canvas #prodTrendChart></canvas>
            </div>
          </app-card>

          <!-- Production by Product -->
          <app-card [title]="translation.translate('dashboard.section.productionByProduct')" class="chart-card">
            <ng-template #prodProductEmpty>
              <div class="chart-empty">
                <mat-icon>bar_chart</mat-icon>
                <p>{{ translation.translate('dashboard.empty.production') }}</p>
              </div>
            </ng-template>
            <div *ngIf="productionByProduct.length > 0; else prodProductEmpty" class="chart-wrapper">
              <canvas #prodProductChart></canvas>
            </div>
          </app-card>
        </div>

        <!-- Charts Row 2: Materials & Quality Results -->
        <div class="charts-grid">
          <!-- Materials Overview -->
          <app-card [title]="translation.translate('dashboard.section.materialsOverview')" class="chart-card">
            <div *ngIf="materialAggregates.length === 0" class="chart-empty">
              <mat-icon>science</mat-icon>
              <p>{{ translation.translate('dashboard.empty.materials') }}</p>
            </div>
            <div *ngIf="materialAggregates.length > 0" class="materials-table-wrapper">
              <div class="materials-summary">
                <div class="materials-kpi">
                  <span class="materials-kpi__value">{{ filteredData.materials.length }}</span>
                  <span class="materials-kpi__label">{{ translation.translate('dashboard.materials.summary') }}</span>
                </div>
                <div class="materials-kpi">
                  <span class="materials-kpi__value">{{ stats.totalMixes | number }}</span>
                  <span class="materials-kpi__label">{{ translation.translate('dashboard.materials.totalMixes') }}</span>
                </div>
              </div>
              <div class="mat-table-scroll">
                <table class="mat-table compact-table">
                  <thead>
                    <tr>
                      <th>{{ translation.translate('dashboard.materials.col.material') }}</th>
                      <th class="text-right">{{ translation.translate('dashboard.materials.col.theoretical') }}</th>
                      <th class="text-right">{{ translation.translate('dashboard.materials.col.actual') }}</th>
                      <th class="text-right">{{ translation.translate('dashboard.materials.col.converted') }}</th>
                      <th class="text-right">{{ translation.translate('dashboard.materials.col.variance') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr *ngFor="let m of materialAggregates">
                      <td>{{ m.material }}</td>
                      <td class="text-right"><ng-container *ngIf="m.theoreticalQuantity !== null; else unconfiguredMaterial">{{ m.theoreticalQuantity | number:'1.1-1' }} {{ m.unit }}</ng-container></td>
                      <td class="text-right">
                        <ng-container *ngIf="m.actualQuantity !== null; else unrecordedMaterial">{{ m.actualQuantity | number:'1.1-1' }} {{ m.unit }}</ng-container>
                      </td>
                      <td class="text-right">
                        <span *ngIf="m.conversionStatus === 'OK'">{{ m.cubicMeters | number:'1.1-2' }} m³</span>
                        <span *ngIf="m.conversionStatus === 'NOT_APPLICABLE'" class="text-muted">{{ translation.translate('materials.status.notApplicable') }}</span>
                        <span *ngIf="m.conversionStatus === 'CONFIGURATION_REQUIRED'" class="config-required">{{ translation.translate('dashboard.materials.configRequired') }}</span>
                      </td>
                      <td class="text-right" [class.variance-neg]="m.variance !== null && m.variance < 0" [class.variance-pos]="m.variance !== null && m.variance > 0">
                        <ng-container *ngIf="m.variance !== null; else unconfiguredMaterial">{{ m.variance >= 0 ? '+' : '' }}{{ m.variance | number:'1.1-1' }} {{ m.unit }}</ng-container>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <ng-template #unconfiguredMaterial><span class="text-muted">{{ translation.translate('materials.status.unconfigured') }}</span></ng-template>
              <ng-template #unrecordedMaterial><span class="text-muted">{{ translation.translate('materials.status.notRecorded') }}</span></ng-template>
              <div *ngIf="materialConversionRequired" class="config-required-note">
                {{ translation.translate('dashboard.materials.conversionNote') }}
              </div>
            </div>
          </app-card>

          <!-- Quality Results Doughnut -->
          <app-card [title]="translation.translate('dashboard.section.qualityResults')" class="chart-card">
            <ng-template #qualityEmpty>
              <div class="chart-empty">
                <mat-icon>donut_large</mat-icon>
                <p>{{ translation.translate('dashboard.empty.quality') }}</p>
              </div>
            </ng-template>
            <div *ngIf="stats.qualitySamples > 0; else qualityEmpty">
              <div class="quality-legend">
                <div class="quality-legend__item quality-legend__item--pass">
                  <span class="quality-legend__dot"></span>
                  <span>{{ translation.translate('dashboard.quality.samplesPassed', { count: passCount }) }}</span>
                </div>
                <div class="quality-legend__item quality-legend__item--fail">
                  <span class="quality-legend__dot"></span>
                  <span>{{ translation.translate('dashboard.quality.samplesFailed', { count: failCount }) }}</span>
                </div>
              </div>
              <div class="chart-wrapper chart-wrapper--sm">
                <canvas #qualityChart></canvas>
              </div>
            </div>
          </app-card>
        </div>

        <!-- Charts Row 3: Quality Trend (Avg Compression per Day) -->
        <div *ngIf="qualityTrend.length > 0" class="charts-grid-single">
          <app-card [title]="translation.translate('dashboard.section.qualityTrend')" class="chart-card chart-card--wide">
            <div class="chart-wrapper">
              <canvas #qualityTrendChart></canvas>
            </div>
          </app-card>
        </div>

        <!-- Production vs Released Output -->
        <div *ngIf="productPerformance.length > 0" class="charts-grid-single">
          <app-card [title]="translation.translate('dashboard.section.prodVsReleased')" class="chart-card chart-card--wide">
            <div class="mat-table-scroll">
              <table class="mat-table compact-table">
                <thead>
                  <tr>
                    <th>{{ translation.translate('dashboard.prodVsReleased.col.product') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.prodVsReleased.col.presses') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.prodVsReleased.col.pressProduction') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.prodVsReleased.col.releasedOutput') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr *ngFor="let row of productPerformance">
                    <td>{{ row.productName }}</td>
                    <td class="text-right">{{ row.presses | number }}</td>
                    <td class="text-right">{{ row.produced | number }}</td>
                    <td class="text-right">{{ row.releasedOutput | number }}</td>
                  </tr>
                </tbody>
              </table>
              <p class="prod-output-note">
                {{ translation.translate('dashboard.prodVsReleased.note') }}
              </p>
            </div>
          </app-card>
        </div>

        <!-- Line Status -->
        <div *ngIf="lineStatus.length > 0" class="charts-grid-single">
          <app-card [title]="translation.translate('dashboard.section.lineStatus')" class="chart-card chart-card--wide">
            <div class="mat-table-scroll">
              <table class="mat-table compact-table line-status-table">
                <thead>
                  <tr>
                    <th>{{ translation.translate('dashboard.lineStatus.col.line') }}</th>
                    <th>{{ translation.translate('dashboard.lineStatus.col.products') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.lineStatus.col.presses') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.lineStatus.col.produced') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.lineStatus.col.released') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.lineStatus.col.mixes') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.lineStatus.col.downtime') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.lineStatus.col.overtime') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.lineStatus.col.timeEfficiency') }}</th>
                    <th class="text-right">{{ translation.translate('dashboard.lineStatus.col.quality') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr *ngFor="let row of lineStatus">
                    <td><strong>{{ row.lineName }}</strong></td>
                    <td>
                      <div class="line-products" *ngIf="row.products.length > 0; else noProducts">
                        <div class="line-product" *ngFor="let pr of row.products">
                          <span>{{ pr.productName }}</span>
                          <span class="line-product__qty">{{ pressedReleased(pr.produced, pr.releasedOutput) }}</span>
                        </div>
                      </div>
                      <ng-template #noProducts>—</ng-template>
                    </td>
                    <td class="text-right">{{ row.presses | number }}</td>
                    <td class="text-right">{{ row.produced | number }}</td>
                    <td class="text-right">{{ row.releasedOutput | number }}</td>
                    <td class="text-right">{{ row.mixCount | number }}</td>
                    <td class="text-right">{{ row.downtimeMinutes | number }}</td>
                    <td class="text-right">{{ row.overtimeHours | number:'1.0-1' }}</td>
                    <td class="text-right">{{ row.timeEfficiency | number:'1.1-1' }}%</td>
                    <td class="text-right">
                      <span *ngIf="row.qualitySamples > 0">{{ translation.translate('dashboard.lineStatus.samplesPassed', { passed: row.qualityPassed, samples: row.qualitySamples }) }}</span>
                      <span *ngIf="row.qualitySamples === 0">—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </app-card>
        </div>

        <!-- Recent Activities -->
        <app-card [title]="translation.translate('dashboard.section.recentActivities')" class="activities-card">
          <div *ngIf="recentActivities.length === 0" class="empty-activities">
            <app-empty-state
              icon="history"
              [title]="translation.translate('dashboard.empty.activities.title')"
              [description]="translation.translate('dashboard.empty.activities.description')"
              variant="neutral"
              [isPage]="false"
            ></app-empty-state>
          </div>
          <div *ngIf="recentActivities.length > 0" class="activities-list">
            <div class="activity-item" *ngFor="let activity of recentActivities">
              <div class="activity-icon" [ngClass]="'activity-icon--' + activity.type">
                <mat-icon>{{ activity.icon }}</mat-icon>
              </div>
              <div class="activity-content">
                <div class="activity-header">
                  <span class="activity-type">{{ activityTitle(activity) }}</span>
                  <span class="activity-time">{{ activityTime(activity.relativeTime) }}</span>
                </div>
                <p class="activity-description">{{ activityDescription(activity.description) }}</p>
              </div>
            </div>
          </div>
        </app-card>

      </div><!-- /dashboard-content -->
    </div><!-- /dashboard-container -->
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dashboard-container {
      max-width: 1280px;
      margin: 0 auto;
      padding: var(--space-6);
    }

    /* ── Filter Bar ───────────────────────────────── */
    .filter-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--space-3);
      margin-bottom: var(--space-6);
      background: var(--surface);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      padding: var(--space-3) var(--space-4);
      box-shadow: var(--shadow-sm);
    }

    .filter-bar__presets {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
      flex: 1;
    }

    .filter-chip {
      padding: var(--space-1) var(--space-3);
      border-radius: 9999px;
      border: 1px solid var(--border);
      background: var(--surface-alt);
      font-size: var(--text-xs);
      font-weight: var(--weight-medium);
      color: var(--text-secondary);
      cursor: pointer;
      transition: all 0.2s;

      &:hover { border-color: var(--primary); color: var(--primary); transform: translateY(-1px); }
    }

    .filter-chip--active {
      border-color: transparent;
      background: var(--gradient-primary);
      color: white;
      box-shadow: 0 4px 12px rgb(109 93 246 / 0.35);
    }

    .filter-bar__custom {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }

    .date-sep { color: var(--text-tertiary); font-size: var(--text-sm); }

    .date-input {
      padding: 4px 8px;
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      font-size: var(--text-xs);
      color: var(--text-primary);
      background: var(--surface);
      font-family: inherit;
      &:focus { outline: none; border-color: var(--accent); }
    }

    .filter-bar__label {
      font-size: var(--text-xs);
      color: var(--text-tertiary);
      white-space: nowrap;
    }

    /* ── KPI Grid ─────────────────────────────────── */
    .dashboard-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: var(--space-5);
      margin-bottom: var(--space-6);

      @media (min-width: 640px) { grid-template-columns: repeat(2, 1fr); }
      @media (min-width: 1024px) { grid-template-columns: repeat(4, 1fr); }
    }

    .stat-card-wrapper {
      transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.25s cubic-bezier(0.16, 1, 0.3, 1);
      cursor: pointer;
      &:hover { transform: translateY(-4px); box-shadow: var(--glass-shadow), 0 16px 40px rgb(109 93 246 / 0.22); }
    }

    .stat-card {
      display: flex;
      align-items: center;
      gap: var(--space-4);

      &__icon {
        width: 56px;
        height: 56px;
        border-radius: var(--radius-xl);
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        color: white;
        box-shadow: 0 6px 16px rgb(109 93 246 / 0.25);
        transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
        mat-icon { font-size: 28px; width: 28px; height: 28px; }
      }

      .stat-card-wrapper:hover &__icon { transform: scale(1.08) rotate(-4deg); }

      &__info { display: flex; flex-direction: column; flex: 1; min-width: 0; }

      &__label {
        font-size: var(--text-xs);
        color: var(--text-secondary);
        margin: 0;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        font-weight: var(--weight-semibold);
      }

      &__value {
        font-family: var(--font-display);
        font-size: var(--text-3xl);
        font-weight: var(--weight-bold);
        background: var(--gradient-text);
        background-size: 200% auto;
        -webkit-background-clip: text;
        background-clip: text;
        -webkit-text-fill-color: transparent;
        color: transparent;
        margin: 4px 0 0;
        line-height: 1.1;
      }

      &__sub {
        font-size: var(--text-xs);
        color: var(--text-tertiary);
        margin: 2px 0 0;
      }
    }

    .bg-primary-light  { background: var(--gradient-primary); color: var(--text-inverse); }
    .bg-success-light  { background: var(--success); color: var(--text-inverse); }
    .bg-warning-light  { background: var(--warning); color: var(--text-inverse); }
    .bg-info-light     { background: var(--info); color: var(--text-inverse); }

    /* ── Charts Grid ──────────────────────────────── */
    .charts-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: var(--space-6);
      margin-bottom: var(--space-6);

      @media (min-width: 900px) { grid-template-columns: repeat(2, 1fr); }
    }

    .charts-grid-single {
      margin-bottom: var(--space-6);
    }

    .chart-card {
      min-height: 300px;
    }

    .chart-card--wide {
      width: 100%;
    }

    .chart-wrapper {
      position: relative;
      height: 220px;
      width: 100%;
      canvas { max-height: 220px; }
    }

    .chart-wrapper--sm {
      height: 180px;
      canvas { max-height: 180px; }
    }

    .chart-empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 180px;
      gap: var(--space-3);
      color: var(--text-tertiary);

      mat-icon {
        font-size: 40px;
        width: 40px;
        height: 40px;
        opacity: 0.4;
      }

      p {
        font-size: var(--text-sm);
        margin: 0;
        opacity: 0.7;
      }
    }

    /* ── Materials Table ──────────────────────────── */
    .materials-summary {
      display: flex;
      gap: var(--space-6);
      margin-bottom: var(--space-4);
    }

    .materials-kpi {
      display: flex;
      flex-direction: column;

      &__value {
        font-size: var(--text-xl);
        font-weight: var(--weight-bold);
        color: var(--text-primary);
      }

      &__label {
        font-size: var(--text-xs);
        color: var(--text-tertiary);
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
    }

    .mat-table-scroll { overflow-x: auto; }

    .compact-table {
      width: 100%;
      border-collapse: collapse;
      font-size: var(--text-sm);

      th {
        text-align: left;
        padding: var(--space-3);
        font-size: var(--text-xs);
        font-weight: var(--weight-medium);
        color: var(--text-tertiary);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        border-bottom: 1px solid var(--border);
        background: var(--surface-alt);
      }

      td {
        padding: var(--space-3);
        color: var(--text-primary);
        border-bottom: 1px solid var(--border-subtle);
        vertical-align: middle;
      }

      tr {
        transition: background var(--transition-fast);
        &:hover { background: var(--surface-alt); }
      }

      tr:last-child td { border-bottom: none; }
    }

    .text-right { text-align: right !important; }

    .variance-pos { color: var(--success-dark, #16a34a); }
    .variance-neg { color: var(--error, #ef4444); }

    /* ── Quality Legend ───────────────────────────── */
    .quality-legend {
      display: flex;
      gap: var(--space-4);
      margin-bottom: var(--space-3);
    }

    .quality-legend__item {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);
    }

    .quality-legend__dot {
      width: 12px;
      height: 12px;
      border-radius: 50%;
    }

    .quality-legend__item--pass .quality-legend__dot { background: #22c55e; }
    .quality-legend__item--fail .quality-legend__dot { background: #ef4444; }

    /* ── Recent Activities ────────────────────────── */
    .activities-card { margin-bottom: var(--space-6); }

    .empty-activities { padding: var(--space-8) 0; }

    .activities-list {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
    }

    .activity-item {
      display: flex;
      align-items: flex-start;
      gap: var(--space-3);
      padding: var(--space-3);
      border-radius: var(--radius-md);
      transition: background 0.2s ease;

      &:hover { background: var(--surface-alt); }
    }

    .activity-icon {
      width: 40px;
      height: 40px;
      border-radius: var(--radius-lg);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: var(--text-inverse);
      box-shadow: var(--shadow-sm);

      mat-icon { font-size: 20px; width: 20px; height: 20px; }

      &--production { background: var(--gradient-primary); }
      &--materials  { background: var(--gradient-accent); }
      &--quality    { background: var(--success); }
    }

    .activity-content { flex: 1; min-width: 0; }

    .activity-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: var(--space-1);
    }

    .activity-type {
      font-size: var(--text-sm);
      font-weight: var(--weight-semibold);
      color: var(--text-primary);
    }

    .activity-time {
      font-size: var(--text-xs);
      color: var(--text-tertiary);
      white-space: nowrap;
    }

    .activity-description {
      font-size: var(--text-sm);
      color: var(--text-secondary);
      margin: 0;
      line-height: 1.4;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* ── Skeleton / Loading ───────────────────────── */
    .loading-state { animation: fadeIn 0.3s ease both; }

    .skeleton-box {
      background: var(--surface-alt);
      border-radius: var(--radius-md);
      position: relative;
      overflow: hidden;

      &::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(90deg, transparent, rgba(255,255,255,0.3), transparent);
        animation: shimmer 1.5s infinite;
      }
    }

    .skeleton-text {
      height: 14px;
      background: var(--surface-alt);
      border-radius: var(--radius-xs);
      position: relative;
      overflow: hidden;
      color: transparent !important;

      &.short { width: 60%; }

      &::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(90deg, transparent, rgba(255,255,255,0.3), transparent);
        animation: shimmer 1.5s infinite;
      }
    }

    .skeleton-card {
      background: var(--surface);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      padding: var(--space-5);
    }

    @keyframes shimmer {
      0%   { transform: translateX(-100%); }
      100% { transform: translateX(100%); }
    }

    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(8px); }
      to   { opacity: 1; transform: translateY(0); }
    }

    /* ── RTL overrides ───────────────────────────────── */
    // Scoped to the page's own direction wrapper .tpms-dir[dir="rtl"]
    // (Dashboard is translated, so its shell wrapper carries dir="rtl"
    // in Arabic mode). On English pages the shell's LTR wrapper keeps
    // these rules inactive. Never use the :dir(rtl) selector (stripped by
    // esbuild) or bare [dir="rtl"] ancestor selectors (leak across wrappers).
    .tpms-dir[dir="rtl"] .compact-table th {
      text-align: right;
    }

    .tpms-dir[dir="rtl"] .stat-card__label,
    .tpms-dir[dir="rtl"] .materials-kpi__label {
      text-transform: none;
      letter-spacing: 0;
    }

    .tpms-dir[dir="rtl"] .date-sep {
      transform: scaleX(-1);
    }

    /* ── Misc ─────────────────────────────────────── */
    .error-state { padding: var(--space-8) 0; }

    .btn-primary {
      background: var(--primary);
      color: var(--text-inverse);
      border: none;
      padding: var(--space-2) var(--space-4);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);
      cursor: pointer;
      transition: opacity 0.2s;
      &:hover { opacity: 0.9; }
    }

    .btn-report {
      background: #2B2118;
      color: #FFFDF8 !important;
      border-radius: var(--radius-md);
      padding: 0 var(--space-4);
      display: flex;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);
      box-shadow: var(--shadow-sm);
      transition: all 0.2s;

      mat-icon { 
        font-size: 18px; 
        width: 18px; 
        height: 18px;
        color: #FFFDF8 !important;
      }

      * { color: #FFFDF8 !important; }

      &:hover {
        background: #1C1510;
        color: #FFFFFF !important;
        box-shadow: var(--shadow-md);
        transform: translateY(-2px);
        
        mat-icon, * { color: #FFFFFF !important; }
      }
    }

    .materials-table-wrapper { overflow: hidden; }

    .config-required {
      color: var(--warning, #b45309);
      font-weight: var(--weight-medium);
      font-size: var(--text-xs);
      white-space: nowrap;
    }

    .config-required-note {
      font-size: var(--text-xs);
      color: var(--text-secondary);
      background: var(--surface-alt);
      padding: var(--space-2) var(--space-3);
      border-radius: var(--radius-md);
      margin-top: var(--space-3);
    }

    .prod-output-note {
      font-size: var(--text-xs);
      color: var(--text-tertiary);
      margin: var(--space-3) 0 0;
      padding: 0 var(--space-1);
    }

    .line-status-table th, .line-status-table td { white-space: nowrap; }

    .line-products { display: flex; flex-direction: column; gap: var(--space-1); min-width: 180px; }

    .line-product {
      display: flex;
      flex-direction: column;
      font-size: var(--text-xs);

      &__qty { color: var(--text-tertiary); }
    }

    .alerts-block {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      margin-bottom: var(--space-6);
    }

    .alert-item {
      display: flex;
      align-items: flex-start;
      gap: var(--space-3);
      padding: var(--space-3) var(--space-4);
      border-radius: var(--radius-md);
      border: 1px solid var(--border);

      &--warning { background: var(--warning-light, #fffbeb); border-color: var(--warning, #d97706); }
      &--danger  { background: var(--error-light, #fef2f2); border-color: var(--error, #ef4444); }
      &--info    { background: var(--info-light, #eff6ff); border-color: var(--info, #2563eb); }

      &__icon { flex-shrink: 0; color: inherit; }

      &__content { flex: 1; min-width: 0; }

      &__title {
        margin: 0 0 2px;
        font-size: var(--text-sm);
        font-weight: var(--weight-semibold);
        color: var(--text-primary);
      }

      &__desc {
        margin: 0;
        font-size: var(--text-xs);
        color: var(--text-secondary);
      }
    }
  `]
})
export class DashboardComponent implements OnInit, AfterViewInit, OnDestroy {
  // ─── ViewChildren for charts ──────────────────────────────────────────────
  @ViewChild('prodTrendChart') prodTrendCanvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('prodProductChart') prodProductCanvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('qualityChart') qualityCanvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('qualityTrendChart') qualityTrendCanvasRef?: ElementRef<HTMLCanvasElement>;

  // ─── Services ─────────────────────────────────────────────────────────────
  private router = inject(Router);
  private filterState = inject(DashboardFilterStateService);
  private dashboardSvc = inject(DashboardService);
  private reportSvc = inject(ReportService);
  private dialog = inject(MatDialog);
  private cdr = inject(ChangeDetectorRef);
  /** Identifies the newest load, so a superseded response cannot repaint the screen. */
  private loadToken = 0;
  private auth = inject(AuthService);
  readonly translation = inject(TranslationService);

  // Redraw Chart.js canvases when the UI language changes, since canvas
  // content never updates automatically. No-op until data is loaded.
  private langChangeEffect = effect(() => {
    this.translation.lang();
    if (this.chartsReady && !this.loading && !this.error) {
      this.scheduleCharts();
    }
  });

  readonly isAdmin = this.auth.isAdmin;

  /** The report button follows the permission matrix, not the role name. */
  private permissions = inject(PermissionService);
  readonly canExportReports = computed(() => this.permissions.can('reports:export'));

  // ─── i18n helpers ────────────────────────────────────────────────────────
  presetLabel(preset: DatePreset): string {
    return presetLabelFor(this.translation, preset);
  }

  get currentRangeLabel(): string {
    if (!this.currentRange) return '';
    return this.currentRange.preset === 'custom'
      ? this.currentRange.label
      : this.presetLabel(this.currentRange.preset);
  }

  productionLabel(): string {
    if (this.datePreset === 'yesterday') {
      return this.translation.translate('dashboard.kpi.operationalProduction');
    }
    return this.datePreset === 'today'
      ? this.translation.translate('dashboard.kpi.todayProduction')
      : this.translation.translate('dashboard.kpi.totalProduction');
  }

  mixesLabel(): string {
    if (this.datePreset === 'yesterday') {
      return this.translation.translate('dashboard.kpi.operationalMixes');
    }
    return this.datePreset === 'today'
      ? this.translation.translate('dashboard.kpi.todayMixes')
      : this.translation.translate('dashboard.kpi.totalMixes');
  }

  assessedLabel(): string {
    const n = this.stats.qualityPassed + this.stats.qualityFailed;
    return n > 0
      ? this.translation.translate('dashboard.kpi.assessedCount', { count: n })
      : this.translation.translate('dashboard.common.noData');
  }


  // Presentation of service-generated messages. Source alerts and activities stay intact.
  alertTitle(title: string): string {
    if (title === 'Production recorded, Materials missing') return this.translation.t('dashboard.dynamic.materialsMissing');
    if (title === 'Quality configuration incomplete') return this.translation.t('dashboard.dynamic.qualityIncomplete');
    const conversion = title.match(/^(.+) conversion not configured$/);
    if (conversion) return this.translation.t('dashboard.dynamic.conversionMissing', { name: conversion[1] });
    const product = title.match(/^Product configuration incomplete: (.+)$/);
    return product ? this.translation.t('dashboard.dynamic.productIncomplete', { product: product[1] }) : title;
  }

  alertDescription(description: string): string {
    let m = description.match(/^Line recorded (.+) pieces produced today but no Materials record was found for that Line\.$/);
    if (m) return this.translation.t('dashboard.dynamic.materialsMissingDetail', { pieces: m[1] });
    m = description.match(/^Set (.+)KgPerM3 in the Material master to display and report (.+) in cubic metres\.$/);
    if (m) return this.translation.t('dashboard.dynamic.conversionDetail', { setting: m[1] + 'KgPerM3', name: m[2] });
    m = description.match(/^Missing: (.+)\.$/);
    if (m) return this.translation.t('dashboard.dynamic.missing', { fields: m[1].split(', ').map(f => this.translation.t('dashboard.dynamic.field.' + f.replaceAll(' ', ''))).join(this.translation.isArabic() ? '، ' : ', ') });
    m = description.match(/^(\d+) sample\(s\) could not be evaluated — check Product Area and Compression Standard\.$/);
    return m ? this.translation.t('dashboard.dynamic.qualityDetail', { samples: m[1] }) : description;
  }

  activityTime(time: string): string {
    if (time === 'Just now') return this.translation.t('dashboard.dynamic.justNow');
    if (time === 'Yesterday') return this.translation.t('dashboard.dynamic.yesterday');
    const m = time.match(/^(\d+)([mhd]) ago$/);
    return m ? this.translation.t('dashboard.dynamic.ago.' + m[2], { count: m[1] }) : time;
  }

  activityDescription(description: string): string {
    let m = description.match(/^(.+) pieces — (.+)$/);
    if (m) return this.translation.t('dashboard.dynamic.pieces', { count: m[1], product: this.activityProduct(m[2]) });
    m = description.match(/^(.+) mixes — (.+)$/);
    if (m) return this.translation.t('dashboard.dynamic.mixes', { count: m[1], product: this.activityProduct(m[2]) });
    m = description.match(/^(\d+) samples tested, (\d+) passed, (\d+) failed — (.+)$/);
    if (m) return this.translation.t('dashboard.dynamic.samples', { count: m[1], passed: m[2], failed: m[3], product: m[4] });
    m = description.match(/^Sample (.+) (passed|failed) — (.+) \((.+)\)$/);
    if (m) return this.translation.t('dashboard.dynamic.sample', { sample: m[1], result: this.translation.t('dashboard.dynamic.' + m[2]), measured: this.activityMeasurement(m[3]), product: m[4] });
    return description;
  }

  private activityProduct(name: string): string {
    return name === 'Unknown Product' ? this.translation.t('production.unknown.product')
      : name === 'No product' ? this.translation.t('dashboard.dynamic.noProduct') : name;
  }

  private activityMeasurement(value: string): string {
    if (value === 'No measurement') return this.translation.t('dashboard.dynamic.noMeasurement');
    const m = value.match(/^(.+) compression$/);
    return m ? this.translation.t('dashboard.dynamic.compression', { value: m[1] }) : value;
  }

  activityTitle(activity: RecentActivity): string {
    const key = activity.type === 'production' ? 'dashboard.activity.production'
      : activity.type === 'materials' ? 'dashboard.activity.materials'
      : activity.type === 'quality' ? 'dashboard.activity.quality'
      : null;
    return key ? this.translation.translate(key) : activity.title;
  }

  private formatCount(n: number): string {
    return new Intl.NumberFormat('en-US').format(n);
  }

  pressedReleased(pressed: number, released: number): string {
    return this.translation.translate('dashboard.lineStatus.pressedReleased', {
      pressed: this.formatCount(pressed),
      released: this.formatCount(released)
    });
  }

  // ─── State ────────────────────────────────────────────────────────────────
  loading = true;
  error = false;
  loadError?: DashboardLoadError;

  get errorDescription(): string {
    if (!this.loadError) return this.translation.translate('dashboard.error.description');
    return this.translation.translate('dashboard.error.resource', {
      resource: this.translation.translate('dashboard.resource.' + this.loadError.resource),
      reason: this.translation.translate('dashboard.error.' + this.loadError.reason)
    });
  }

  allData!: DashboardData;
  filteredData: DashboardData = { productions: [], sessions: [], materials: [], qualityTests: [], releases: [], products: [], shifts: [], lines: [], materialsMaster: [], unitCostsMaster: [] };

  stats: DashboardStats = { totalProduction: 0, totalMixes: 0, qualitySamples: 0, qualityPassed: 0, qualityFailed: 0, passRate: 0, totalCost: 0, timeEfficiency: 0 };

  productionTrend: ProductionTrendPoint[] = [];
  productionByProduct: ProductBreakdown[] = [];
  productPerformance: ProductPerformanceRow[] = [];
  lineStatus: LineStatusRow[] = [];
  materialAggregates: MaterialAggregate[] = [];
  qualityTrend: QualityTrendPoint[] = [];
  recentActivities: RecentActivity[] = [];
  alerts: OperationalAlert[] = [];

  get passCount(): number { return this.stats.qualityPassed; }
  get failCount(): number { return this.stats.qualityFailed; }
  get materialConversionRequired(): boolean {
    return this.materialAggregates.some(m => m.conversionStatus === 'CONFIGURATION_REQUIRED');
  }

  // ─── Date Filter ──────────────────────────────────────────────────────────
  presets = this.dashboardSvc.getPresets();
  datePreset: DatePreset = this.filterState.selection.preset;
  customStart = this.filterState.selection.customStart;
  customEnd = this.filterState.selection.customEnd;
  currentRange?: DateRange;

  // ─── Charts ───────────────────────────────────────────────────────────────
  private charts: Chart[] = [];
  private chartsReady = false;
  private dataReady = false;
  private loadSubscription?: Subscription;
  private chartTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    this.load();
  }

  ngAfterViewInit(): void {
    this.chartsReady = true;
    // If data already loaded before view was ready, draw now
    if (!this.loading && !this.error) {
      this.drawCharts();
    }
  }

  ngOnDestroy(): void {
    this.chartsReady = false;
    this.loadSubscription?.unsubscribe();
    clearTimeout(this.chartTimer);
    this.destroyCharts();
  }

  // ─── Load & Filter ────────────────────────────────────────────────────────

  load(): void {
    this.loadSubscription?.unsubscribe();
    // A load started while another was in flight makes the older answer stale. The
    // token is how a late response is recognised and dropped instead of painting a
    // period the user has already moved away from.
    const token = ++this.loadToken;
    this.dataReady = false;
    this.loading = true;
    this.error = false;
    this.loadError = undefined;
    this.applyFilter();

    this.loadSubscription = this.dashboardSvc.loadAll(this.currentRange).subscribe({
      next: data => {
        if (token !== this.loadToken) return;
        this.allData = data;
        this.dataReady = true;
        this.loading = false;
        this.applyFilter();
        this.cdr.detectChanges();
        if (this.chartsReady) {
          // Use setTimeout to ensure *ngIf elements have rendered
          this.scheduleCharts();
        }
      },
      error: (cause: unknown) => {
        if (token !== this.loadToken) return;
        const failure = cause instanceof DashboardLoadError ? cause : undefined;
        // Apply the failure after the current change-detection pass, then render it.
        // A query that fails during the first pass used to set these fields while
        // Angular was still checking the view: it reported NG0100, abandoned that
        // pass, and nothing scheduled another, so the skeleton stayed until the user
        // happened to click something. A microtask runs once the pass is finished,
        // and the explicit detectChanges below is what paints the error and Retry.
        queueMicrotask(() => {
          if (token !== this.loadToken) return;
          if (failure?.reason === 'authentication') {
            // An expired session is not a data problem to retry: sign out and let the
            // Login page take over. Nothing from the old session may stay on screen,
            // so the snapshot is dropped before the route changes - and no Retry is
            // offered for a session that cannot come back by retrying (401).
            this.dataReady = false;
            this.loading = false;
            this.error = false;
            this.loadError = undefined;
            // logout() clears the session and navigates to Login, which unmounts this
            // view; dataReady already stopped the snapshot from being rendered.
            void this.auth.logout();
            return;
          }
          this.loadError = failure;
          this.error = true;
          this.loading = false;
          this.cdr.detectChanges();
        });
      }
    });
  }

  selectPreset(preset: DatePreset): void {
    this.datePreset = preset;
    this.applyFilter();
    // The rows on screen were loaded for one range, so a new range is a new load.
    // Without this the Dashboard would show an empty period.
    this.load();
  }

  applyCustomRange(): void {
    this.datePreset = 'custom';
    this.applyFilter();
    this.load();
  }

  private applyFilter(): void {
    this.filterState.save({preset:this.datePreset,customStart:this.customStart,customEnd:this.customEnd});
    this.currentRange = this.dashboardSvc.buildDateRange(
      this.datePreset,
      this.datePreset === 'custom' ? this.customStart : undefined,
      this.datePreset === 'custom' ? this.customEnd : undefined
    );

    // Keep the latest selection while loading; never filter an undefined/stale snapshot.
    if (!this.dataReady) return;

    this.filteredData = this.dashboardSvc.filterData(this.allData, this.currentRange);
    this.stats = this.dashboardSvc.calcStats(this.filteredData);
    this.productionTrend = this.dashboardSvc.buildProductionTrend(this.filteredData.productions, this.currentRange);
    this.productionByProduct = this.dashboardSvc.buildProductionByProduct(this.filteredData.productions, this.allData.products);
    this.materialAggregates = this.dashboardSvc.buildMaterialAggregates(this.filteredData.materials, this.allData.materialsMaster);
    this.qualityTrend = this.dashboardSvc.buildQualityTrend(this.filteredData.qualityTests, this.currentRange);
    this.productPerformance = this.dashboardSvc.buildProductPerformance(this.filteredData.productions, this.filteredData.releases, this.allData.products);
    this.lineStatus = this.dashboardSvc.buildLineStatus({
      productions: this.filteredData.productions,
      releases: this.filteredData.releases,
      materials: this.filteredData.materials,
      qualityTests: this.filteredData.qualityTests,
      sessions: this.filteredData.sessions,
      lines: this.allData.lines,
      products: this.allData.products
    });
    this.alerts = this.dashboardSvc.buildAlerts({
      productions: this.filteredData.productions,
      materials: this.filteredData.materials,
      materialsMaster: this.allData.materialsMaster,
      products: this.allData.products,
      qualityTests: this.filteredData.qualityTests
    });
    this.recentActivities = this.dashboardSvc.buildRecentActivities(
      this.filteredData.productions,
      this.filteredData.materials,
      this.filteredData.qualityTests,
      this.allData.products
    );

    if (this.chartsReady) {
      this.cdr.detectChanges();
      this.scheduleCharts();
    }
  }

  // ─── Chart Drawing ────────────────────────────────────────────────────────

  private scheduleCharts(): void {
    clearTimeout(this.chartTimer);
    this.chartTimer = setTimeout(() => {
      if (this.chartsReady && !this.loading && !this.error) this.drawCharts();
    }, 0);
  }

  private destroyCharts(): void {
    this.charts.forEach(c => c.destroy());
    this.charts = [];
  }

  private drawCharts(): void {
    this.destroyCharts();

    const baseFont = { family: 'Inter, sans-serif', size: 12 };
    const gridColor = 'rgba(148,163,184,0.15)';
    const textColor = '#94a3b8';

    // ── Theme aware palettes ─────────────────────────────────
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

    // Light Mode: Luxury Industrial (Espresso, Gold, Muted Brown, Warm Gray, Muted Green)
    // Dark Mode: Indigo, Emerald, Cyan, Violet
    const primaryColor = isDark ? '#6366f1' : '#2B2118';
    const primaryAlpha30 = isDark ? 'rgba(99,102,241,0.3)' : 'rgba(43,33,24,0.3)';
    const primaryAlpha0 = isDark ? 'rgba(99,102,241,0)' : 'rgba(43,33,24,0)';

    const paletteColors = isDark
      ? ['#6366f1', '#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#84cc16']
      : ['#2B2118', '#B08D57', '#756A5D', '#9A9084', '#3F7D5A', '#967443', '#1C1510', '#E8D9BD'];

    const successColor = isDark ? '#22c55e' : '#3F7D5A';
    const successAlpha25 = isDark ? 'rgba(34,197,94,0.25)' : 'rgba(63,125,90,0.25)';
    const successAlpha0 = isDark ? 'rgba(34,197,94,0)' : 'rgba(63,125,90,0)';
    const errorColor = isDark ? '#ef4444' : '#B94A48';

    // ── Production Trend ─────────────────────────────────────
    if (this.productionTrend.length > 0 && this.prodTrendCanvasRef) {
      const ctx = this.prodTrendCanvasRef.nativeElement.getContext('2d')!;
      const gradient = ctx.createLinearGradient(0, 0, 0, 220);
      gradient.addColorStop(0, primaryAlpha30);
      gradient.addColorStop(1, primaryAlpha0);

      this.charts.push(new Chart(ctx, {
        type: 'line',
        data: {
          labels: this.productionTrend.map(p => p.label),
          datasets: [{
            label: this.translation.translate('dashboard.chart.piecesProduced'),
            data: this.productionTrend.map(p => p.value),
            borderColor: primaryColor,
            backgroundColor: gradient,
            borderWidth: 2,
            fill: true,
            tension: 0.4,
            pointRadius: 4,
            pointBackgroundColor: primaryColor,
            pointBorderColor: '#fff',
            pointBorderWidth: 2
          }]
        },
        options: this.lineChartOptions(baseFont, gridColor, textColor, this.translation.translate('dashboard.chart.unitPieces'))
      }));
    }

    // ── Production by Product ────────────────────────────────
    if (this.productionByProduct.length > 0 && this.prodProductCanvasRef) {
      const ctx = this.prodProductCanvasRef.nativeElement.getContext('2d')!;

      this.charts.push(new Chart(ctx, {
        type: 'bar',
        data: {
          labels: this.productionByProduct.map(p => p.productName),
          datasets: [{
            label: this.translation.translate('dashboard.chart.piecesProduced'),
            data: this.productionByProduct.map(p => p.produced),
            backgroundColor: this.productionByProduct.map((_, i) => paletteColors[i % paletteColors.length] + 'cc'),
            borderColor: this.productionByProduct.map((_, i) => paletteColors[i % paletteColors.length]),
            borderWidth: 1,
            borderRadius: 6
          }]
        },
        options: {
          ...this.barChartOptions(baseFont, gridColor, textColor, this.translation.translate('dashboard.chart.unitPieces')),
          indexAxis: this.productionByProduct.length > 4 ? 'y' : 'x'
        }
      }));
    }

    // ── Quality Results Doughnut ─────────────────────────────
    if (this.stats.qualitySamples > 0 && this.qualityCanvasRef) {
      const ctx = this.qualityCanvasRef.nativeElement.getContext('2d')!;

      this.charts.push(new Chart(ctx, {
        type: 'doughnut',
        data: {
          labels: [
            this.translation.translate('dashboard.chart.samplesPassed'),
            this.translation.translate('dashboard.chart.samplesFailed')
          ],
          datasets: [{
            data: [this.passCount, this.failCount],
            backgroundColor: [successColor, errorColor],
            borderColor: ['#fff', '#fff'],
            borderWidth: 3,
            hoverOffset: 8
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '65%',
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: ctx => {
                  const pct = ((ctx.parsed / this.stats.qualitySamples) * 100).toFixed(1);
                  return ` ${ctx.label}: ${ctx.parsed} (${pct}%)`;
                }
              }
            }
          }
        }
      }));
    }

    // ── Quality Strength Trend ───────────────────────────────
    if (this.qualityTrend.length > 0 && this.qualityTrendCanvasRef) {
      const ctx = this.qualityTrendCanvasRef.nativeElement.getContext('2d')!;
      const gradient = ctx.createLinearGradient(0, 0, 0, 220);
      gradient.addColorStop(0, successAlpha25);
      gradient.addColorStop(1, successAlpha0);

      this.charts.push(new Chart(ctx, {
        type: 'line',
        data: {
          labels: this.qualityTrend.map(p => p.label),
          datasets: [{
            label: this.translation.translate('dashboard.chart.avgCompression'),
            data: this.qualityTrend.map(p => p.avgCompression > 0 ? p.avgCompression : null),
            borderColor: successColor,
            backgroundColor: gradient,
            borderWidth: 2,
            fill: true,
            tension: 0.4,
            pointRadius: 5,
            pointBackgroundColor: successColor,
            pointBorderColor: '#fff',
            pointBorderWidth: 2,
            spanGaps: true
          }]
        },
        // The stored compression value is kg/cm², which is the unit the Quality screen
        // enters and prints. This axis said MPa, which is a different unit (1 MPa is
        // about 10.2 kg/cm²), so the same number read as a different measurement.
        // Display only: no stored value, standard or formula is touched (IV-15).
        options: this.lineChartOptions(baseFont, gridColor, textColor,
          this.translation.translate('dashboard.chart.compressionUnit'))
      }));
    }
  }

  private lineChartOptions(font: any, gridColor: string, textColor: string, unit: string): ChartConfiguration['options'] {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(15,23,42,0.9)',
          titleColor: '#f1f5f9',
          bodyColor: '#cbd5e1',
          padding: 10,
          callbacks: { label: ctx => ` ${ctx.formattedValue} ${unit}` }
        }
      },
      scales: {
        x: {
          grid: { color: gridColor },
          ticks: { color: textColor, font, maxRotation: 45 }
        },
        y: {
          grid: { color: gridColor },
          ticks: { color: textColor, font },
          beginAtZero: true
        }
      }
    };
  }

  private barChartOptions(font: any, gridColor: string, textColor: string, unit: string): ChartConfiguration['options'] {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(15,23,42,0.9)',
          titleColor: '#f1f5f9',
          bodyColor: '#cbd5e1',
          padding: 10,
          callbacks: { label: ctx => ` ${ctx.formattedValue} ${unit}` }
        }
      },
      scales: {
        x: { grid: { color: gridColor }, ticks: { color: textColor, font } },
        y: { grid: { color: gridColor }, ticks: { color: textColor, font }, beginAtZero: true }
      }
    };
  }

  // ─── Report Dialog ────────────────────────────────────────────────────────

  openReportDialog(): void {
    // The button and the action must agree. The button is shown when the user holds
    // reports:export, so the action checks the same permission: gating it on isAdmin()
    // gave a User either a button that did nothing or no way to export what they were
    // granted. Nothing here widens what a User may read - the dialog exports the
    // snapshot the Dashboard already read for them.
    if (!this.canExportReports() || !this.dataReady || this.loading || this.error) return;
    const dialogRef = this.dialog.open(ReportDialogComponent, {
      width: '520px',
      panelClass: 'report-dialog-panel'
    });
    const instance = dialogRef.componentInstance;
    instance.data = this.allData;
    instance.reportService = this.reportSvc;
    instance.dialogRef = dialogRef;
  }

  // ─── Navigation ──────────────────────────────────────────────────────────

  navigateTo(path: string): void {
    if (this.isAdmin()) {
      this.router.navigate([path]);
    }
  }
}
