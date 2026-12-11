import { MaterialPresentationUtil } from '../../core/utils/material-presentation.util';
import { Component, OnInit, inject, ChangeDetectionStrategy } from '@angular/core';
import { toNullableNumber } from '../../core/utils/number-input.util';
import { CommonModule, DatePipe } from '@angular/common';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators, FormsModule } from '@angular/forms';
import { MatTableModule } from '@angular/material/table';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';

import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { MaterialsDetailsDialogComponent } from './materials-details-dialog.component';
import { MaterialsEditDialogComponent } from './materials-edit-dialog.component';
import { DataErrorComponent } from '../../shared/components/data-error/data-error.component';

import { MaterialsService } from '../../core/services/materials.service';
import { TranslationService } from '../../core/services/translation.service';
import { ProductService } from '../../core/services/product.service';
import { LineService } from '../../core/services/line.service';
import { ShiftService } from '../../core/services/shift.service';
import { RecipeService } from '../../core/services/recipe.service';
import { UnitCostService } from '../../core/services/unit-cost.service';
import { MaterialService } from '../../core/services/material.service';
import { SubmissionGuard } from '../../core/utils/production.util';
import { MaterialConversionUtil } from '../../core/utils/material-conversion.util';
import { toLocalCalendarString, parseLocalCalendarDate, getDefaultOperationalDate } from '../../core/utils/date.util';

import { MaterialRecord, MaterialTransactionItem } from '../../core/models/material-record.model';
import { Product } from '../../core/models/product.model';
import { Line } from '../../core/models/line.model';
import { Shift } from '../../core/models/shift.model';
import { Recipe } from '../../core/models/recipe.model';
import { UnitCost } from '../../core/models/unit-cost.model';
import { Material } from '../../core/models/material.model';
import { PermissionService } from '../../core/permissions/permission.service';
import { safeCall } from '../../core/utils/safe-call.util';

/**
 * Corrected Materials business model:
 * Entry = Line/day (Date + Line required; Shift / Product / Operator optional
 * metadata). MixCount = total mixer batches for the Line/day. Actual per-mix
 * quantities (Cement kg/Mix, Sand kg/Mix, Aggregate kg/Mix, Water L/Mix) are
 * entered by the operator; the DAILY ACTUAL TOTAL is CALCULATED as
 * MixCount × Actual per mix. Never derived from Presses/PiecesPerPress/
 * ProducedQuantity. The Standard Recipe is reference-only and never overwrites
 * Actual per mix; its values are snapshotted at entry time so later Recipe
 * master edits never alter history.
 */
const CANONICAL_MATERIALS: { name: string; unit: string }[] = [
  { name: 'Cement', unit: 'kg' },
  { name: 'Sand', unit: 'kg' },
  { name: 'Aggregate', unit: 'kg' },
  { name: 'Water', unit: 'L' }
];

@Component({
    selector: 'app-materials',
    imports: [
        DataErrorComponent,
        CommonModule,
        ReactiveFormsModule,
        FormsModule,
        MatTableModule,
        MatIconModule,
        MatButtonModule,
        MatDatepickerModule,
        MatNativeDateModule,
        MatDialogModule,
        PageHeaderComponent,
        EmptyStateComponent
    ],
    template: `
    <ng-template #notConfigured><span class="text-muted">{{ translation.translate('materials.status.unconfigured') }}</span></ng-template>
    <div class="materials-container">
      <app-page-header
        [title]="translation.translate('materials.title')"
        [subtitle]="translation.translate('materials.subtitle')"
        icon="inventory_2"
      ></app-page-header>

      <div class="materials-content">
        <!-- Entry Form Section -->
        <div class="card entry-card" *ngIf="rights.create || rights.edit">
          <div class="card-header">
            <h3>{{ translation.translate('materials.entry.title') }}</h3>
          </div>

          <form [formGroup]="materialsForm" class="card-body tpms-form">
            <div class="form-row header-row">
              <div class="form-group">
                <label>{{ translation.translate('materials.form.date') }} *</label>
                <div class="date-input-wrapper">
                  <input matInput [matDatepicker]="picker" formControlName="date" class="form-control" [class.is-invalid]="isInvalid('date')" [attr.aria-label]="translation.translate('materials.form.date')">
                  <mat-datepicker-toggle matIconSuffix [for]="picker"></mat-datepicker-toggle>
                  <mat-datepicker #picker></mat-datepicker>
                </div>
                <div class="invalid-feedback" *ngIf="isInvalid('date')" role="alert">{{ translation.translate('materials.form.date.required') }}</div>
                <div class="field-hint">{{ translation.translate('common.operatingDayHint') }}</div>
              </div>

              <div class="form-group">
                <label>{{ translation.translate('materials.form.line') }} *</label>
                <select formControlName="lineId" class="form-control" [class.is-invalid]="isInvalid('lineId')" [attr.aria-label]="translation.translate('materials.form.line')">
                  <option value="" disabled>{{ translation.translate('materials.form.line.placeholder') }}</option>
                  <option *ngFor="let line of activeLines" [value]="line.id">{{ line.name }}</option>
                </select>
                <div class="invalid-feedback" *ngIf="isInvalid('lineId')" role="alert">{{ translation.translate('materials.form.line.required') }}</div>
              </div>

              <div class="form-group">
                <label>{{ translation.translate('materials.form.product.reference') }}</label>
                <select formControlName="productId" class="form-control" (change)="onProductChange()" [attr.aria-label]="translation.translate('materials.form.product.reference')">
                  <option value="">{{ translation.translate('materials.form.product.none') }}</option>
                  <option *ngFor="let product of activeProducts" [value]="product.id">{{ product.name }}</option>
                </select>
                <div class="invalid-feedback" *ngIf="isInvalid('productId')" role="alert">{{ translation.translate('materials.form.product.required') }}</div>
              </div>

              <div class="form-group">
                <label>{{ translation.translate('materials.form.mixCount') }}</label>
                <input type="number" formControlName="mixCount" class="form-control" (input)="onMixCountChange()" [class.is-invalid]="isInvalid('mixCount')" min="1" [attr.aria-label]="translation.translate('materials.form.mixCount')">
                <div class="invalid-feedback" *ngIf="isInvalid('mixCount')" role="alert">{{ translation.translate('materials.form.mixCount.required') }}</div>
              </div>
            </div>

            <!-- Warnings -->
            <div class="warning-alert mt-2" *ngIf="recipeInfo" role="alert">
              <mat-icon>info</mat-icon>
              <span>{{ translation.translate('materials.warning.noRecipe') }}</span>
            </div>

            <div class="warning-alert mt-2" *ngIf="costWarnings.length > 0" role="alert">
              <mat-icon>warning</mat-icon>
              <span>{{ costWarnings.join(' · ') }} {{ translation.translate('materials.warning.costDeferred') }}</span>
            </div>

            <hr class="divider">

            <!-- Per-Mix Material Table -->
            <div class="recipe-section" *ngIf="materials.length > 0">
              <h4 class="section-title">{{ translation.translate('materials.section.actualVsTotal') }}</h4>
              <div class="table-responsive">
                <table class="tpms-table materials-input-table">
                  <thead>
                    <tr>
                      <th>{{ translation.translate('materials.table.material') }}</th>
                      <th>{{ translation.translate('materials.table.unit') }}</th>
                      <th>{{ translation.translate('materials.table.standardPerMix') }}</th>
                      <th>{{ translation.translate('materials.table.actualPerMix') }}</th>
                      <th>{{ translation.translate('materials.table.standardDaily') }}</th>
                      <th>{{ translation.translate('materials.table.totalActual') }}</th>
                      <th>{{ translation.translate('materials.table.variance') }}</th>
                      <th>{{ translation.translate('materials.table.unitCost') }}</th>
                      <th>{{ translation.translate('materials.table.materialCost') }}</th>
                    </tr>
                  </thead>
                  <tbody formArrayName="materials">
                    <tr *ngFor="let item of materials.controls; let i = index" [formGroupName]="i">
                      <td><span class="font-medium">{{ materialLabel(item.get('materialName')?.value) }}</span></td>
                      <td>{{ unitLabel($safeNavigationMigration(item.get('unit')?.value)) }}</td>
                      <td>
                        <span *ngIf="presentation.standardConfigured(item.value); else notConfigured">{{ formatPerMix($safeNavigationMigration(item.get('perMixStandard')?.value)) }}</span>
                      </td>
                      <td>
                        <input type="number" formControlName="perMixActual" class="form-control actual-input" (input)="onPerMixChange(i)" [class.is-invalid]="item.get('perMixActual')?.invalid && item.get('perMixActual')?.touched" min="0" placeholder="—">
                      </td>
                      <td><ng-container *ngIf="presentation.standardConfigured(item.value); else notConfigured">{{ formatPerMix($safeNavigationMigration(item.get('theoreticalQuantity')?.value)) }}</ng-container></td>
                      <td>
                        <span class="font-bold">{{ formatPerMix($safeNavigationMigration(item.get('actualQuantity')?.value)) }}</span>
                      </td>
                      <td>
                        <span *ngIf="presentation.standardConfigured(item.value); else notConfigured" class="variance-badge" [ngClass]="getVarianceClass($safeNavigationMigration(item.get('variance')?.value))">
                          {{ (item.get('variance')?.value > 0 ? '+' : '') + formatPerMix($safeNavigationMigration(item.get('variance')?.value)) }}
                        </span>
                      </td>
                      <td>
                        <span *ngIf="item.get('dimensionOk')?.value">{{ $safeNavigationMigration(item.get('unitCost')?.value) | number:'1.2-4' }} / {{ unitLabel($safeNavigationMigration(item.get('unit')?.value)) }}</span>
                        <span *ngIf="!item.get('dimensionOk')?.value" class="text-muted" [title]="translation.translate('materials.cost.notCompatibleTitle')">{{ translation.translate('materials.cost.na') }}</span>
                      </td>
                      <td><ng-container *ngIf="presentation.itemCost(item.value) !== null; else notConfigured">{{ $safeNavigationMigration(item.get('totalCost')?.value) | number:'1.2-2' }}</ng-container></td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colspan="8" class="text-right font-medium">{{ translation.translate('materials.totalCost') }}</td>
                      <td class="font-bold text-lg text-primary"><ng-container *ngIf="displayTotalCost() !== null; else notConfigured">{{ displayTotalCost() | number:'1.2-2' }}</ng-container></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <div class="form-actions">
              <button type="button" class="btn-secondary" (click)="confirmClear()">{{ translation.translate('materials.actions.clear') }}</button>
              <button type="button" class="btn-primary" (click)="saveMaterials()" [disabled]="materialsForm.invalid || saving || materials.length === 0">
                {{ saving ? translation.translate('materials.actions.saving') : translation.translate('materials.actions.save') }}
              </button>
            </div>
          </form>
        </div>

        <!-- History Section -->
        <div class="card history-card">
          <div class="card-header history-header">
            <h3>{{ translation.translate('materials.history.title') }}</h3>
            <div class="history-actions">
              <div class="search-bar">
                <mat-icon class="search-icon">search</mat-icon>
                <input type="text" [placeholder]="translation.translate('materials.search.placeholder')" [(ngModel)]="searchTerm" (ngModelChange)="applyFilter()">
              </div>
            </div>
          </div>

          <div class="card-body p-0">
            <div *ngIf="loadingHistory" class="loading-state">{{ translation.translate('materials.history.loading') }}</div>

            <app-data-error
              *ngIf="!loadingHistory && historyFailed"
              (retry)="retryHistory()"
            ></app-data-error>

            <app-empty-state
              *ngIf="!loadingHistory && !historyFailed && !filteredHistory.length"
              icon="inventory_2"
              [title]="translation.translate('materials.history.empty.title')"
              [description]="translation.translate('materials.history.empty.description')"
              variant="neutral"
            ></app-empty-state>

            <div class="table-responsive" *ngIf="!loadingHistory && !historyFailed && filteredHistory.length > 0">
              <table mat-table [dataSource]="filteredHistory" class="tpms-table history-table">
                <ng-container matColumnDef="date">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('materials.table.date') }} </th>
                  <td mat-cell *matCellDef="let element"> {{element.date | date:'shortDate'}} </td>
                </ng-container>

                <ng-container matColumnDef="line">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('materials.table.line') }} </th>
                  <td mat-cell *matCellDef="let element"> <span class="font-medium text-primary">{{getLineName(element.lineId)}}</span> </td>
                </ng-container>

                <ng-container matColumnDef="shift">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('materials.table.shift') }} </th>
                  <td mat-cell *matCellDef="let element"> {{getShiftName(element.shiftId)}} </td>
                </ng-container>

                <ng-container matColumnDef="product">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('materials.table.product') }} </th>
                  <td mat-cell *matCellDef="let element"> {{getProductName(element.productId)}} </td>
                </ng-container>

                <ng-container matColumnDef="mixCount">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('materials.table.mixes') }} </th>
                  <td mat-cell *matCellDef="let element"> {{element.mixCount}} </td>
                </ng-container>

                <ng-container matColumnDef="totalCost">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('materials.table.totalCost') }} </th>
                  <td mat-cell *matCellDef="let element">
                    <span class="cost-badge"><ng-container *ngIf="presentation.recordCost(element) !== null; else notConfigured">{{presentation.recordCost(element) | number:'1.2-2'}}</ng-container></span>
                  </td>
                </ng-container>

                <ng-container matColumnDef="operator">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('materials.table.operator') }} </th>
                  <td mat-cell *matCellDef="let element"> {{element.operator || '—'}} </td>
                </ng-container>

                <ng-container matColumnDef="actions">
                  <th mat-header-cell *matHeaderCellDef class="actions-col actions-col-wide"> {{ translation.translate('materials.table.actions') }} </th>
                  <td mat-cell *matCellDef="let element" class="actions-col actions-col-wide">
                    <div class="table-actions">
                      <button mat-icon-button class="action-btn" [title]="translation.translate('materials.action.view')" (click)="viewDetails(element)">
                        <mat-icon>visibility</mat-icon>
                      </button>
                      <button mat-icon-button class="action-btn" *ngIf="rights.edit" [title]="translation.translate('materials.action.edit')" (click)="editRecord(element)">
                        <mat-icon>edit</mat-icon>
                      </button>
                      <button mat-icon-button class="action-btn delete-btn" *ngIf="rights.delete" [title]="translation.translate('materials.action.delete')" (click)="deleteRecord(element)">
                        <mat-icon>delete</mat-icon>
                      </button>
                    </div>
                  </td>
                </ng-container>

                <tr mat-header-row *matHeaderRowDef="historyColumns"></tr>
                <tr mat-row *matRowDef="let row; columns: historyColumns;"></tr>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    :host {
      display: block;
      animation: fadeSlideUp 0.4s cubic-bezier(0.215, 0.61, 0.355, 1) both;
    }

    .materials-container {
      display: flex;
      flex-direction: column;
      gap: var(--space-6);
      padding: var(--space-6);
      max-width: 1200px;
      margin: 0 auto;
    }

    .card {
      background: var(--surface);
      border-radius: var(--radius-xl);
      border: 1px solid var(--border-subtle);
      box-shadow: var(--shadow-sm);
      overflow: hidden;
      transition: box-shadow var(--transition-base);

      &:hover { box-shadow: var(--shadow-md); }
    }

    .card-header {
      padding: var(--space-5) var(--space-6);
      border-bottom: 1px solid var(--border-subtle);
      background: var(--surface);
      display: flex;
      align-items: center;
      justify-content: space-between;

      h3 {
        margin: 0;
        font-size: var(--text-base);
        font-weight: var(--weight-medium);
        color: var(--text-primary);
        letter-spacing: -0.01em;
      }
    }

    .card-body { padding: var(--space-6); }
    .p-0 { padding: 0 !important; }
    .mt-2 { margin-top: var(--space-2) !important; }
    .text-right { text-align: right !important; }
    .text-muted { color: var(--text-tertiary); }

    .tpms-form {
      display: flex;
      flex-direction: column;
      gap: var(--space-5);
    }

    .form-row { display: grid; gap: var(--space-4); }
    .header-row { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }

    .form-group {
      display: flex;
      flex-direction: column;
      gap: 6px;

      label {
        font-size: var(--text-xs);
        font-weight: var(--weight-medium);
        color: var(--text-secondary);
        text-transform: uppercase;
        letter-spacing: 0.05em;
      }
    }

    .form-control {
      padding: 9px var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      background: var(--surface);
      color: var(--text-primary);
      font-size: var(--text-sm);
      font-family: var(--font-sans);
      height: 40px;
      width: 100%;
      transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
      box-shadow: var(--shadow-xs);

      &:focus {
        outline: none;
        border-color: var(--primary);
        box-shadow: var(--shadow-glow);
      }

      &.is-invalid {
        border-color: var(--error);
        &:focus { box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.15); }
      }

      option { background: var(--surface); color: var(--text-primary); }
    }

    .date-input-wrapper {
      position: relative;
      display: flex;
      align-items: center;

      input { flex: 1; padding-right: 40px; }
      mat-datepicker-toggle { position: absolute; right: 0; color: var(--text-tertiary); }
    }

    .invalid-feedback {
      font-size: var(--text-xs);
      color: var(--error);
      margin-top: 2px;
    }

    .warning-alert {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      padding: var(--space-3) var(--space-4);
      background: var(--warning-light);
      color: var(--warning-dark);
      border-radius: var(--radius-md);
      border: 1px solid rgba(245, 158, 11, 0.3);
      font-size: var(--text-sm);

      mat-icon { font-size: 18px; width: 18px; height: 18px; flex-shrink: 0; }
    }

    .divider {
      border: 0;
      border-top: 1px solid var(--border-subtle);
      margin: var(--space-2) 0;
    }

    .section-title {
      margin-top: 0;
      margin-bottom: var(--space-3);
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .materials-input-table {
      width: 100%;
      border-collapse: collapse;
      font-size: var(--text-sm);

      th {
        background: var(--surface-alt);
        text-align: left;
        padding: var(--space-3);
        font-size: var(--text-xs);
        font-weight: var(--weight-medium);
        color: var(--text-tertiary);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        border-bottom: 1px solid var(--border);
      }

      td {
        padding: var(--space-3);
        border-bottom: 1px solid var(--border-subtle);
        vertical-align: middle;
        color: var(--text-primary);
      }

      tr:last-child td { border-bottom: none; }
      tr:hover td { background: var(--surface-alt); }
    }

    // Narrow screens: tighten the nine-column entry table so it needs less
    // horizontal scrolling, and keep the input usable with a thumb.
    @media (max-width: 900px) {
      .materials-input-table {
        font-size: var(--text-xs);

        th { padding: var(--space-2) var(--space-2); }
        td { padding: var(--space-2) var(--space-2); }

        .actual-input { min-width: 64px; }
      }
    }

    .actual-input {
      width: 100px;
      padding: 6px var(--space-2);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      background: var(--surface);
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: var(--text-sm);

      &:focus {
        outline: none;
        border-color: var(--primary);
        box-shadow: var(--shadow-glow);
      }
    }

    .variance-badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: var(--radius-full);
      font-weight: var(--weight-medium);
      font-size: 12px;
    }

    .variance-positive { background: var(--error-light); color: var(--error-dark); }
    .variance-negative { background: var(--success-light); color: var(--success-dark); }
    .variance-zero { background: var(--surface-alt); color: var(--text-secondary); }

    .form-actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-3);
      padding-top: var(--space-4);
      border-top: 1px solid var(--border-subtle);
    }

    .history-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--space-3);
    }

    .search-bar {
      position: relative;
      display: flex;
      align-items: center;
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      padding: 0 var(--space-3);
      height: 36px;
      width: 240px;
      background: var(--surface);
      transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
      box-shadow: var(--shadow-xs);

      &:focus-within {
        border-color: var(--primary);
        box-shadow: var(--shadow-glow);
      }

      input {
        border: none;
        background: transparent;
        outline: none;
        padding: 0 var(--space-2);
        width: 100%;
        font-size: var(--text-sm);
        color: var(--text-primary);
        font-family: var(--font-sans);

        &::placeholder { color: var(--text-tertiary); }
      }
    }

    .search-icon { color: var(--text-tertiary); font-size: 18px; width: 18px; height: 18px; }
    .history-table { width: 100%; }

    .cost-badge {
      background: var(--primary-50);
      color: var(--primary);
      padding: 3px 10px;
      border-radius: var(--radius-full);
      font-weight: var(--weight-medium);
      font-size: 12px;
    }

    .actions-col { width: 80px; text-align: right; }
    .table-actions { display: flex; justify-content: flex-end; gap: 4px; }

    .action-btn {
      color: var(--text-tertiary);
      width: 32px; height: 32px;
      transition: all var(--transition-fast);
      border-radius: var(--radius-md);

      &:hover { color: var(--primary); background: var(--primary-50); }
    }

    .delete-btn:hover { color: var(--error) !important; background: var(--error-light) !important; }

    .loading-state {
      padding: var(--space-12);
      text-align: center;
      color: var(--text-secondary);
      font-size: var(--text-sm);
    }

    ::ng-deep .tpms-table {
      background: transparent;

      .mat-mdc-header-row {
        background: var(--surface-alt);
        border-bottom: 1px solid var(--border);
      }

      .mat-mdc-header-cell {
        color: var(--text-tertiary);
        font-size: var(--text-xs);
        font-weight: var(--weight-medium);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        border-bottom-color: var(--border);
        background: var(--surface-alt);
      }

      .mat-mdc-row {
        background: var(--surface);
        border-bottom: 1px solid var(--border-subtle);
        transition: background var(--transition-fast);

        &:hover { background: var(--surface-alt); }
        &:last-child { border-bottom: none; }
      }

      .mat-mdc-cell {
        color: var(--text-primary);
        font-size: var(--text-sm);
        border-bottom-color: var(--border-subtle);
      }
    }

    :host-context([data-theme="dark"]) {
      .cost-badge { background: rgba(99, 102, 241, 0.15); }
      .warning-alert { border-color: rgba(245, 158, 11, 0.2); }
    }

    /* ── RTL Overrides ────────────────────────────── */
    /* SCOPE: apply only inside the page's own tpms-dir[dir="rtl"]
       wrapper (Arabic mode via the shell). Flex/grid rows mirror
       automatically; these overrides cover physical positions and
       latin-only text styling. */
    .tpms-dir[dir="rtl"] .form-group label,
    .tpms-dir[dir="rtl"] .section-title,
    .tpms-dir[dir="rtl"] .materials-input-table th,
    .tpms-dir[dir="rtl"] .history-table .mat-mdc-header-cell,
    .tpms-dir[dir="rtl"] .details-table th {
      text-transform: none;
      letter-spacing: 0;
    }

    .tpms-dir[dir="rtl"] .date-input-wrapper input {
      padding-right: 14px;
      padding-left: 40px;
    }

    .tpms-dir[dir="rtl"] .date-input-wrapper mat-datepicker-toggle {
      right: auto;
      left: 0;
    }

    .tpms-dir[dir="rtl"] .form-actions {
      justify-content: flex-start;
    }

    .tpms-dir[dir="rtl"] .materials-input-table tfoot .text-right {
      text-align: left;
    }

    .tpms-dir[dir="rtl"] .actions-col {
      text-align: left;
    }

    .tpms-dir[dir="rtl"] .table-actions {
      justify-content: flex-start;
    }

    @keyframes fadeSlideUp {
      from { opacity: 0; transform: translateY(16px); }
      to { opacity: 1; transform: translateY(0); }
    }
  `]
})
export class MaterialsComponent implements OnInit {
  readonly presentation = MaterialPresentationUtil;
  private snackBar = inject(MatSnackBar);

  readonly translation = inject(TranslationService);
  private permissions = inject(PermissionService);
  readonly rights = this.permissions.rights('materials');
  private fb = inject(FormBuilder);
  private dialog = inject(MatDialog);
  private materialsService = inject(MaterialsService);
  private productService = inject(ProductService);
  private lineService = inject(LineService);
  private shiftService = inject(ShiftService);
  private recipeService = inject(RecipeService);
  private unitCostService = inject(UnitCostService);
  private materialService = inject(MaterialService);

  materialsForm!: FormGroup;
  saving = false;
  private submissionGuard = new SubmissionGuard();

  /**
   * Identity of the CURRENT logical save attempt. Generated once when a NEW
   * submission begins, reused while the save is uncertain/failed, cleared
   * after a confirmed successful save or an explicit reset.
   * Never derived from business content — a later legitimate entry with
   * identical values must still create a separate record.
   */
  private pendingSubmissionId: string | null = null;

  recipeInfo = false;
  costWarnings: string[] = [];

  // Master Data
  activeProducts: Product[] = [];
  activeLines: Line[] = [];
  unitCosts: UnitCost[] = [];
  activeMaterials: Material[] = [];

  // Maps for history resolution
  productsMap = new Map<string, Product>();
  linesMap = new Map<string, Line>();
  shiftsMap = new Map<string, Shift>();

  // History Data
  history: MaterialRecord[] = [];
  filteredHistory: MaterialRecord[] = [];
  loadingHistory = true;
  /** Set when the read failed: the table must not read as "no records". */
  historyFailed = false;
  searchTerm = '';
  historyColumns: string[] = ['date', 'line', 'shift', 'product', 'mixCount', 'totalCost', 'operator', 'actions'];

  ngOnInit(): void {
    this.initForm();
    this.buildCanonicalRows();
    this.loadMasterData();
  }

  private initForm(): void {
    this.materialsForm = this.fb.group({
      date: [getDefaultOperationalDate(), Validators.required],
      lineId: ['', Validators.required],
      productId: [''],
      mixCount: [null, [Validators.required, Validators.min(1)]],
      notes: [''],
      materials: this.fb.array([])
    });
  }

  get materials(): FormArray {
    return this.materialsForm.get('materials') as FormArray;
  }

  isInvalid(controlName: string): boolean {
    const control = this.materialsForm.get(controlName);
    return !!(control && control.invalid && (control.dirty || control.touched));
  }

  /** The 4 canonical rows are always present — actual per-mix is the input. */
  private buildCanonicalRows(): void {
    this.materials.clear();
    CANONICAL_MATERIALS.forEach(m => {
      const matDef = this.activeMaterials.find(x => x.name.toLowerCase() === m.name.toLowerCase());
      this.materials.push(this.fb.group({
        materialId: [matDef?.id ?? ''],
        materialName: [m.name],
        unit: [m.unit],
        perMixStandard: [0],
        // Empty is a legitimate state: the operator may not have measured this
        // material yet. It must not block saving and must not read as a zero.
        perMixActual: [null, [Validators.min(0)]],
        theoreticalQuantity: [0],
        actualQuantity: [null],
        variance: [null],
        dimensionOk: [false],
        unitCost: [0],
        totalCost: [null]
      }));
    });
  }

  private loadMasterData(): void {
    this.loadingHistory = true;

    this.productService.getAll().subscribe(products => {
      this.activeProducts = products.filter(p => p.active);
      products.forEach(p => this.productsMap.set(p.id, p));
      this.checkMasterDataLoaded();
    });

    this.lineService.getAll().subscribe(lines => {
      this.activeLines = lines.filter(l => l.active);
      lines.forEach(l => this.linesMap.set(l.id, l));
      this.checkMasterDataLoaded();
    });

    this.shiftService.getAll().subscribe(shifts => {
      shifts.forEach(s => this.shiftsMap.set(s.id, s));
      this.checkMasterDataLoaded();
    });

    this.unitCostService.getAll().subscribe(costs => {
      this.unitCosts = costs;
      this.checkMasterDataLoaded();
    });

    this.materialService.getAll().subscribe(materials => {
      this.activeMaterials = materials.filter(m => m.active);
      // Re-resolve canonical row material ids once master materials arrive.
      this.materials.controls.forEach(row => {
        const name = row.get('materialName')?.value;
        const matDef = this.activeMaterials.find(x => x.name.toLowerCase() === name.toLowerCase());
        if (matDef) row.get('materialId')?.setValue(matDef.id);
      });
      this.recomputeAll();
      this.checkMasterDataLoaded();
    });
  }

  private checkMasterDataLoaded(): void {
    if (this.activeMaterials.length >= 0) {
      this.loadHistory();
    }
  }

  private loadHistory(): void {
    this.materialsService.getAll().subscribe({
      next: (data) => {
        this.history = data.sort((a, b) => {
          const dateOrder = (parseLocalCalendarDate(b.date)?.getTime() ?? 0)
            - (parseLocalCalendarDate(a.date)?.getTime() ?? 0);
          if (dateOrder !== 0) return dateOrder;

          const aName = this.getLineName(a.lineId);
          const bName = this.getLineName(b.lineId);
          const aNumber = /\d+\s*$/.exec(aName);
          const bNumber = /\d+\s*$/.exec(bName);
          if (aNumber && bNumber) {
            const lineOrder = Number(aNumber[0]) - Number(bNumber[0]);
            if (lineOrder !== 0) return lineOrder;
          } else if (aNumber || bNumber) {
            return aNumber ? -1 : 1;
          } else {
            const nameOrder = aName.localeCompare(bName);
            if (nameOrder !== 0) return nameOrder;
          }

          return (b.createdAt || '').localeCompare(a.createdAt || '') || a.id.localeCompare(b.id);
        });
        this.historyFailed = false;
        this.applyFilter();
        this.loadingHistory = false;
      },
      error: (err) => {
        console.error('Failed to load history', err);
        this.historyFailed = true;
        this.history = [];
        this.filteredHistory = [];
        this.loadingHistory = false;
      }
    });
  }

  /** Re-runs the history read after a failure; the list is never left claiming to be empty. */
  retryHistory(): void {
    this.historyFailed = false;
    this.loadingHistory = true;
    this.loadHistory();
  }

  getProductName(id: string | undefined): string { return (id && this.productsMap.get(id)?.name) || '—'; }
  getLineName(id: string | undefined): string { return (id && this.linesMap.get(id)?.name) || '—'; }
  getShiftName(id: string | undefined): string { return (id && this.shiftsMap.get(id)?.name) || '—'; }

  onProductChange(): void {
    const productId = this.materialsForm.get('productId')?.value;
    if (!productId) {
      this.recipeInfo = false;
      // Reference standard cleared; actual per mix is never touched.
      this.materials.controls.forEach(row => row.get('perMixStandard')?.setValue(0));
      this.recomputeAll();
      return;
    }

    this.recipeService.getByProduct(productId).subscribe(recipes => {
      if (!recipes || recipes.length === 0) {
        this.recipeInfo = true;
        this.materials.controls.forEach(row => row.get('perMixStandard')?.setValue(0));
        this.recomputeAll();
        return;
      }
      this.recipeInfo = false;
      const recipe = recipes[0];
      // Standard/Mix snapshot → reference only; actual per mix unchanged.
      this.materials.controls.forEach(row => {
        const materialId = row.get('materialId')?.value;
        const recipeItem = recipe.items?.find(r => r.materialId === materialId);
        row.get('perMixStandard')?.setValue(recipeItem ? recipeItem.quantity : 0);
      });
      this.recomputeAll();
    });
  }

  onMixCountChange(): void {
    this.recomputeAll();
  }

  onPerMixChange(index: number): void {
    this.recomputeRow(index);
  }

  /** Recomputes every row + warnings (mix count changed, product/recipe changed). */
  private recomputeAll(): void {
    this.materials.controls.forEach((_, i) => this.recomputeRow(i));
  }

  private recomputeRow(index: number): void {
    const row = this.materials.at(index);
    const mixCount = this.materialsForm.get('mixCount')?.value || 0;
    const perMixStandard = row.get('perMixStandard')?.value || 0;
    const perMixActual = row.get('perMixActual')?.value;
    const materialId = row.get('materialId')?.value;
    const unit = row.get('unit')?.value;

    const theoreticalQuantity = this.materialsService.calculateTheoretical(perMixStandard, mixCount);
    row.get('theoreticalQuantity')?.setValue(theoreticalQuantity);

    if (perMixActual === null || perMixActual === undefined || perMixActual === '') {
      // Nothing was measured: leave the actual side empty rather than inventing
      // a zero, so variance and cost stay "not entered" instead of -theoretical.
      row.get('actualQuantity')?.setValue(null);
      row.get('variance')?.setValue(null);
      row.get('totalCost')?.setValue(null);
      return;
    }

    const actualQuantity = this.materialsService.calculateDailyTotal(perMixActual, mixCount);
    const variance = this.materialsService.calculateVariance(actualQuantity, theoreticalQuantity);

    // Cost safety: dimension-compatible unit cost only — else deferred + warned.
    const costConfig = materialId ? this.unitCosts.find(c => c.materialId === materialId) : undefined;
    const resolved = MaterialConversionUtil.perUnitPriceFromConfig(
      costConfig?.unitCost ?? 0,
      costConfig?.unit,
      unit
    );

    row.get('actualQuantity')?.setValue(actualQuantity);
    row.get('variance')?.setValue(variance);
    row.get('dimensionOk')?.setValue(resolved.compatible);
    row.get('unitCost')?.setValue(resolved.compatible ? resolved.pricePerOperationalUnit : 0);
    row.get('totalCost')?.setValue(resolved.compatible
      ? this.materialsService.calculateMaterialCost(actualQuantity, resolved.pricePerOperationalUnit)
      : 0);

    this.buildCostWarnings();
  }

  private buildCostWarnings(): void {
    const warnings: string[] = [];
    this.materials.controls.forEach(row => {
      const name = row.get('materialName')?.value;
      const unit = row.get('unit')?.value;
      const materialId = row.get('materialId')?.value;
      if (!row.get('dimensionOk')?.value) {
        const cfg = materialId ? this.unitCosts.find(c => c.materialId === materialId) : undefined;
        warnings.push(name + (cfg
          ? ` (${this.translation.translate('materials.warning.costIncompatible', { cfgUnit: cfg.unit, opUnit: unit })})`
          : ` (${this.translation.translate('materials.warning.noUnitCost')})`));
      }
    });
    this.costWarnings = warnings;
  }

  /** Canonical material names are UI copy and translate; custom names do not. */
  materialLabel(name: string | null | undefined): string {
    const key = MaterialPresentationUtil.canonicalNameKey(name);
    return key ? this.translation.translate(key) : (name ?? '—');
  }

  unitLabel(unit: string | undefined | null): string {
    if (unit === 'kg') return this.translation.translate('materials.unit.kg');
    if (unit === 'L' || unit === 'l') return this.translation.translate('materials.unit.liter');
    return unit ?? '—';
  }

  getVarianceClass(variance: number | null): string {
    if (variance === null || variance === undefined) return 'variance-zero';
    if (variance > 0) return 'variance-positive';
    if (variance < 0) return 'variance-negative';
    return 'variance-zero';
  }

  formatPerMix(value: number | null): string {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    return Number.isInteger(value) ? String(value) : Number(value.toFixed(2)).toString();
  }

  displayTotalCost(): number | null { return this.presentation.itemsCost(this.materials.getRawValue()); }

  getTotalCost(): number {
    const costs = this.materials.controls.map(ctrl => ctrl.get('totalCost')?.value || 0);
    return this.materialsService.calculateTotalCost(costs);
  }

  applyFilter(): void {
    if (!this.searchTerm) {
      this.filteredHistory = [...this.history];
      return;
    }

    const term = this.searchTerm.toLowerCase();
    this.filteredHistory = this.history.filter(record =>
      this.getProductName(record.productId).toLowerCase().includes(term) ||
      this.getLineName(record.lineId).toLowerCase().includes(term) ||
      this.getShiftName(record.shiftId).toLowerCase().includes(term) ||
      (record.operator || '').toLowerCase().includes(term)
    );
  }

  confirmClear(): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: {
        title: this.translation.translate('materials.clear.title'),
        message: this.translation.translate('materials.clear.message'),
        confirmText: this.translation.translate('materials.clear.confirm'),
        cancelText: this.translation.translate('common.cancel'),
        variant: 'warning'
      }
    }).afterClosed().subscribe(confirm => {
      if (confirm) {
        this.resetForm();
      }
    });
  }

  resetForm(): void {
    this.pendingSubmissionId = null; // explicit reset → next entry is a NEW transaction
    this.materialsForm.reset();
    this.materialsForm.get('date')?.setValue(getDefaultOperationalDate());
    this.materialsForm.get('lineId')?.setValue('');
    this.materialsForm.get('productId')?.setValue('');
    this.recipeInfo = false;
    this.costWarnings = [];
    this.buildCanonicalRows();
  }

  saveMaterials(): void {
    if (this.materialsForm.invalid) {
      this.materialsForm.markAllAsTouched();
      return;
    }

    if (!this.submissionGuard.acquire()) {
      return; // Double-click blocked
    }

    this.saving = true;
    const formValue = this.materialsForm.value;

    const materialsArray: MaterialTransactionItem[] = this.materials.controls.map(c => ({
      materialId: c.get('materialId')?.value || '',
      materialName: c.get('materialName')?.value,
      unit: c.get('unit')?.value,
      perMixStandard: c.get('perMixStandard')?.value || 0,
      // "Not entered" stays null; only a typed zero becomes 0.
      perMixActual: toNullableNumber(c.get('perMixActual')?.value),
      theoreticalQuantity: c.get('theoreticalQuantity')?.value || 0,
      actualQuantity: toNullableNumber(c.get('actualQuantity')?.value),
      variance: toNullableNumber(c.get('variance')?.value),
      dimensionOk: !!c.get('dimensionOk')?.value,
      unitCost: c.get('unitCost')?.value || 0,
      totalCost: toNullableNumber(c.get('totalCost')?.value)
    }));

    // Cache the submission id across retries of the SAME logical attempt.
    if (!this.pendingSubmissionId) {
      this.pendingSubmissionId = this.newSubmissionId();
    }
    const idForThisAttempt = this.pendingSubmissionId;

    const record: MaterialRecord = {
      id: `material_sub_${idForThisAttempt}`,
      date: this.formatDate(formValue.date),
      lineId: formValue.lineId,
      productId: formValue.productId || undefined,
      mixCount: formValue.mixCount,
      notes: formValue.notes,
      materials: materialsArray,
      totalCost: this.getTotalCost(),
      createdAt: new Date().toISOString()
    };

    safeCall(() => this.materialsService.createIdempotent(record)).subscribe({
      next: () => {
        this.saving = false;
        this.submissionGuard.release();
        this.pendingSubmissionId = null; // confirmed saved → next entry is new
        this.resetForm();
        this.loadHistory();
      },
      error: (err) => {
        console.error(err);
        this.saving = false;
        this.submissionGuard.release();
        // pendingSubmissionId intentionally KEPT → retry reuses the same id
        // A failed save must not look like a successful one.
        this.snackBar.open(this.translation.translate('common.saveFailed'), this.translation.translate('common.close'), { duration: 5000 });
      }
    });
  }

  private newSubmissionId(): string {
    // Identity of the save attempt — never derived from business content.
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  private formatDate(d: Date): string {
    // Local plant calendar date (YYYY-MM-DD) — toISOString() would shift the
    // day by the UTC offset. Reuses the shared date utility.
    return toLocalCalendarString(d);
  }

  deleteRecord(record: MaterialRecord): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: {
        title: this.translation.translate('materials.delete.title'),
        message: this.translation.translate('materials.delete.message'),
        confirmText: this.translation.translate('materials.delete.confirm'),
        cancelText: this.translation.translate('common.cancel'),
        variant: 'danger'
      }
    }).afterClosed().subscribe(confirm => {
      if (confirm) {
        safeCall(() => this.materialsService.delete(record.id)).subscribe({
          next: () => this.loadHistory(),
          error: (err) => {
            console.error('Error deleting material record:', err);
            this.snackBar.open(this.translation.translate('common.deleteFailed'), this.translation.translate('common.close'), { duration: 5000 });
          }
        });
      }
    });
  }

  viewDetails(record: MaterialRecord): void {
    const conversionFactors = new Map<string, number>();
    this.activeMaterials.forEach(m => { if (m.conversionKgPerM3) conversionFactors.set(m.id, m.conversionKgPerM3); });

    this.dialog.open(MaterialsDetailsDialogComponent, {
      width: '860px',
      data: {
        record,
        productName: this.getProductName(record.productId),
        lineName: this.getLineName(record.lineId),
        shiftName: this.getShiftName(record.shiftId),
        conversionFactors
      }
    });
  }

  editRecord(record: MaterialRecord): void {
    this.dialog.open(MaterialsEditDialogComponent, {
      width: '800px',
      data: {
        record,
        productName: this.getProductName(record.productId)
      }
    }).afterClosed().subscribe(updated => {
      if (updated) {
        this.loadHistory();
      }
    });
  }
}
