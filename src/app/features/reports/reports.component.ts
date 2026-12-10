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
import { MatDialog } from '@angular/material/dialog';
import { TranslationService } from '../../core/services/translation.service';
import { DashboardService } from '../../core/services/dashboard.service';
import { ReportsService } from './reports.service';
import {
  REPORT_KINDS,
  ReportFilters,
  ReportKind,
  ReportResult,
  emptyResult,
} from './reports.model';
import { ReportDialogComponent } from '../dashboard/dashboard.component';
import { Line } from '../../core/models/line.model';
import { Product } from '../../core/models/product.model';
import { LineService } from '../../core/services/line.service';
import { ProductService } from '../../core/services/product.service';

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatProgressSpinnerModule],
  template: `
    <div class="reports-page tpms-dir" [attr.dir]="translation.dir()">
      <div class="section-header">
        <div class="section-title">
          <h2>{{ translation.translate('reports.title') }}</h2>
          <p>{{ translation.translate('reports.subtitle') }}</p>
        </div>
        <div class="section-actions">
          <button type="button" class="btn-primary" (click)="openExport()">
            <mat-icon>download</mat-icon>
            {{ translation.translate('reports.export') }}
          </button>
        </div>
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
          <input type="date" [ngModel]="from()" (ngModelChange)="setFrom($event)">
        </label>
        <label class="field">
          <span>{{ translation.translate('reports.filter.to') }}</span>
          <input type="date" [ngModel]="to()" (ngModelChange)="setTo($event)">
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
  setFrom(value: string): void { this.from.set(value); this.load(); }
  setTo(value: string): void { this.to.set(value); this.load(); }
  setLine(value: string): void { this.lineId.set(value); this.load(); }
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

  openExport(): void {
    this.dialog.open(ReportDialogComponent, { panelClass: 'report-dialog-panel', autoFocus: false });
  }
}
