import { Component, OnInit, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators, FormsModule, AbstractControl, ValidationErrors } from '@angular/forms';
import { MatTableModule } from '@angular/material/table';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { displayServiceMessage } from '../../core/i18n/service-message-keys';
import { TranslationService } from '../../core/services/translation.service';
import { forkJoin, of, Observable } from 'rxjs';
import { switchMap, map, catchError } from 'rxjs/operators';
import { ProductionService } from '../../core/services/production.service';
import { ProductionSessionService } from '../../core/services/production-session.service';
import { ProductService } from '../../core/services/product.service';
import { LineService } from '../../core/services/line.service';
import { LineProductService } from '../../core/services/line-product.service';
import { ShiftService } from '../../core/services/shift.service';
import { Production } from '../../core/models/production.model';
import { ProductionSession, ProductionDowntimeEvent } from '../../core/models/production-session.model';
import { Product } from '../../core/models/product.model';
import { Line } from '../../core/models/line.model';
import { Shift } from '../../core/models/shift.model';
import { LineProductMapping } from '../../core/models/line-product.model';
import { ProductionViewDialogComponent } from './production-view-dialog.component';
import { ProductionUtil, SubmissionGuard } from '../../core/utils/production.util';
import { TrolleyUtil, PRESSES_PER_TROLLEY, TROLLEY_STEP } from '../../core/utils/trolley.util';
import { MasterDataUtil } from '../../core/utils/master-data.util';
import { toLocalCalendarString, parseLocalCalendarDate, getDefaultOperationalDate } from '../../core/utils/date.util';
import { PermissionService } from '../../core/permissions/permission.service';

import { DataErrorComponent } from '../../shared/components/data-error/data-error.component';
import { safeCall } from '../../core/utils/safe-call.util';

@Component({
    selector: 'app-production',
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
    <div class="production-container">
      <app-page-header
        [title]="translation.translate('production.title')"
        [subtitle]="translation.translate('production.subtitle')"
        icon="precision_manufacturing"
      ></app-page-header>

      <div class="production-content">
        <!-- Entry Form Section -->
        <div class="card production-entry-card" *ngIf="rights.create || rights.edit">
          <div class="card-header">
            <h3>{{ editingSessionId ? translation.translate('production.edit.title') : translation.translate('production.entry.title') }}</h3>
          </div>
          
          <form [formGroup]="productionForm" class="card-body tpms-form">
            
            <!-- SECTION A: Production Information -->
            <div class="section-label">{{ translation.translate('production.form.section.info') }}</div>
            <div class="form-row header-row">
              <div class="form-group">
                <label>{{ translation.translate('production.form.date') }} *</label>
                <div class="date-input-wrapper">
                  <input matInput [matDatepicker]="picker" formControlName="date" class="form-control" [class.is-invalid]="isInvalid('date')" [attr.aria-label]="translation.translate('production.form.date')">
                  <mat-datepicker-toggle matIconSuffix [for]="picker"></mat-datepicker-toggle>
                  <mat-datepicker #picker></mat-datepicker>
                </div>
                <div class="invalid-feedback" *ngIf="isInvalid('date')" role="alert">{{ translation.translate('production.form.date.required') }}</div>
                <div class="field-hint">{{ translation.translate('common.operatingDayHint') }}</div>
              </div>

              <div class="form-group">
                <label>{{ translation.translate('production.form.shift') }}</label>
                <select formControlName="shiftId" class="form-control" [class.is-invalid]="isInvalid('shiftId')" [attr.aria-label]="translation.translate('production.form.shift')">
                  <option value="" disabled>{{ translation.translate('production.form.shift.placeholder') }}</option>
                  <option *ngFor="let shift of activeShifts" [value]="shift.id">{{ shift.name }}</option>
                </select>
              </div>

              <div class="form-group">
                <label>{{ translation.translate('production.form.line') }} *</label>
                <select formControlName="lineId" class="form-control" (change)="onLineChange()" [class.is-invalid]="isInvalid('lineId')" [attr.aria-label]="translation.translate('production.form.line')">
                  <option value="" disabled>{{ translation.translate('production.form.line.placeholder') }}</option>
                  <option *ngFor="let line of activeLines" [value]="line.id">{{ line.name }}</option>
                </select>
                <div class="invalid-feedback" *ngIf="isInvalid('lineId')" role="alert">{{ translation.translate('production.form.line.required') }}</div>
              </div>

              <div class="form-group">
                <label>{{ translation.translate('production.form.supervisor') }}</label>
                <input type="text" formControlName="supervisor" class="form-control" [class.is-invalid]="isInvalid('supervisor')" [placeholder]="translation.translate('production.form.supervisor.placeholder')" [attr.aria-label]="translation.translate('production.form.supervisor')">
              </div>
            </div>

            <hr class="divider">

            <!-- SECTION B: Production Output -->
            <div class="section-label">{{ translation.translate('production.form.section.output') }}</div>
            <div formArrayName="items" class="products-list">
              <div class="products-header" [class.trolley-mode]="trolleyMode">
                <div class="col-product">{{ translation.translate('production.form.product') }}</div>
                <div class="col-pieces">{{ translation.translate('production.form.piecesPerPress') }}</div>
                <div class="col-trolleys" *ngIf="trolleyMode">{{ translation.translate('production.form.trolleys') }}</div>
                <div class="col-presses-per-trolley" *ngIf="trolleyMode">{{ translation.translate('production.form.pressesPerTrolley') }}</div>
                <div class="col-presses">{{ trolleyMode ? translation.translate('production.form.calculatedPresses') : translation.translate('production.form.presses') }}</div>
                <div class="col-produced">{{ translation.translate('production.form.produced') }}</div>
                <div class="col-actions"></div>
              </div>

              <div class="product-row" *ngFor="let item of items.controls; let i = index" [formGroupName]="i" [class.trolley-mode]="trolleyMode">
                <!-- Product Select -->
                <div class="col-product form-group mb-0">
                  <label class="field-label">{{ translation.translate('production.form.product') }}</label>
                  <select formControlName="productId" class="form-control" (change)="onProductChange(i)" [class.is-invalid]="item.get('productId')?.invalid && item.get('productId')?.touched">
                    <option value="" disabled>{{ translation.translate('production.form.product.placeholder') }}</option>
                    <option *ngFor="let product of activeProducts" [value]="product.id">{{ product.name }}</option>
                  </select>
                </div>

                <!-- Pieces / Press -->
                <div class="col-pieces form-group mb-0">
                  <label class="field-label">{{ translation.translate('production.form.piecesPerPress') }}</label>
                  <input type="number" formControlName="piecesPerPress" class="form-control readonly-input" readonly tabindex="-1">
                  <div class="invalid-feedback" *ngIf="item.get('piecesPerPress')?.hasError('noConfig')" style="display: block;" role="alert">
                    {{ translation.translate('production.form.piecesPerPress.notConfigured') }}
                  </div>
                </div>

                <!-- Trolleys (Line 1 / Line 2 only): editable in 0.5 increments. Zero is
                     valid; an off-step value (30.25) is rejected, never snapped. -->
                <div class="col-trolleys form-group mb-0" *ngIf="trolleyMode">
                  <label class="field-label">{{ translation.translate('production.form.trolleys') }}</label>
                  <input type="number" formControlName="trolleyCount" class="form-control field-numeric"
                         [attr.step]="trolleyStep" min="0" inputmode="decimal"
                         (input)="calculateRowProduced(i)"
                         (blur)="item.get('trolleyCount')?.markAsTouched()"
                         [attr.aria-invalid]="item.get('trolleyCount')?.invalid && item.get('trolleyCount')?.touched"
                         [class.is-invalid]="item.get('trolleyCount')?.invalid && item.get('trolleyCount')?.touched">
                </div>

                <!-- Presses per Trolley (Line 1 / Line 2 only): read only, fixed 14 -->
                <div class="col-presses-per-trolley form-group mb-0" *ngIf="trolleyMode">
                  <label class="field-label">{{ translation.translate('production.form.pressesPerTrolley') }}</label>
                  <input type="number" class="form-control readonly-input" readonly tabindex="-1" [value]="pressesPerTrolley">
                </div>

                <!-- Presses: manual input, or calculated = Trolleys x 14 on Line 1/2 -->
                <div class="col-presses form-group mb-0">
                  <label class="field-label">{{ trolleyMode ? translation.translate('production.form.calculatedPresses') : translation.translate('production.form.presses') }}</label>
                  <input type="number" formControlName="presses" class="form-control"
                         [class.readonly-input]="trolleyMode"
                         [attr.step]="trolleyMode ? 'any' : null"
                         [attr.min]="trolleyMode ? null : 0"
                         [attr.readonly]="trolleyMode ? '' : null"
                         [attr.tabindex]="trolleyMode ? -1 : null"
                         (input)="calculateRowProduced(i)"
                         [class.is-invalid]="item.get('presses')?.invalid && item.get('presses')?.touched">
                </div>

                <!-- Produced -->
                <div class="col-produced form-group mb-0">
                  <label class="field-label">{{ translation.translate('production.form.produced') }}</label>
                  <div class="produced-value">{{ item.get('produced')?.value || 0 }}</div>
                </div>

                <!-- Actions -->
                <div class="col-actions">
                  <button type="button" mat-icon-button color="warn" (click)="removeItem(i)" [disabled]="items.length === 1"
                          [attr.aria-label]="translation.translate('production.aria.removeProduct')">
                    <mat-icon>delete</mat-icon>
                  </button>
                </div>

                <!-- Validation messages live in a direct full-width grid row beneath
                     the fields, so a long string can never squeeze the inputs. -->
                <div class="row-messages" *ngIf="item.get('trolleyCount')?.invalid && item.get('trolleyCount')?.touched">
                  <div class="row-message" *ngIf="item.get('trolleyCount')?.hasError('invalidStep')">
                      <mat-icon class="row-message-icon">error_outline</mat-icon>
                      <span>{{ translation.translate('production.error.invalidStep') }}</span>
                    </div>
                  <div class="row-message" *ngIf="item.get('trolleyCount')?.hasError('invalidTrolleys')">
                    <mat-icon class="row-message-icon">error_outline</mat-icon>
                    <span>{{ translation.translate('production.error.invalidTrolleys') }}</span>
                  </div>
                </div>
              </div>

              <div class="products-footer">
                <button type="button" mat-button color="primary" (click)="addItem()">
                  <mat-icon>add</mat-icon> {{ translation.translate('production.form.addProduct') }}
                </button>
              </div>
            </div>

            <hr class="divider">

            <!-- SECTION C: Daily Line Time -->
            <div class="section-label">{{ translation.translate('production.form.section.time') }}</div>
            
            <div class="form-row" style="margin-bottom: 16px;">
              <div class="form-group" style="width: 200px;">
                <label>{{ translation.translate('production.form.overtimeLabel') }} *</label>
                <select formControlName="overtime" class="form-control" (change)="onOvertimeChange()">
                  <option [ngValue]="false">{{ translation.translate('production.form.overtimeNo') }}</option>
                  <option [ngValue]="true">{{ translation.translate('production.form.overtimeYes') }}</option>
                </select>
              </div>
              <div class="form-group" style="width: 200px;">
                <label>{{ translation.translate('production.form.overtimeHours') }}</label>
                <input type="number" formControlName="overtimeHours" class="form-control" min="0" step="0.5" [class.is-invalid]="isInvalid('overtimeHours')">
              </div>
            </div>

            <div class="sub-section-label">{{ translation.translate('production.form.downtimeEvents') }} <span class="sub-hint">{{ translation.translate('production.form.downtimeHint') }}</span></div>

            <div formArrayName="downtimeEvents" class="line-time-list">
              <div class="line-time-header dte-header">
                <div class="col-dte-duration">{{ translation.translate('production.form.durationMin') }}</div>
                <div class="col-dte-reason">{{ translation.translate('production.form.reason') }}</div>
                <div class="col-dte-notes">{{ translation.translate('production.form.notes') }}</div>
                <div class="col-dte-actions"></div>
              </div>

              <div class="line-time-row dte-row" *ngFor="let ev of downtimeEvents.controls; let i = index" [formGroupName]="i">
                <div class="col-dte-duration form-group mb-0">
                   <input type="number" formControlName="durationMinutes" class="form-control" min="0" [class.is-invalid]="ev.get('durationMinutes')?.value < 0">
                </div>
                <div class="col-dte-reason form-group mb-0">
                   <input type="text" formControlName="reason" class="form-control"
                          [class.is-invalid]="isDowntimeReasonMissing(ev)"
                          [placeholder]="translation.translate('production.form.reasonPlaceholder')">
                   <div class="invalid-feedback" *ngIf="isDowntimeReasonMissing(ev)" role="alert">{{ translation.translate('production.form.downtimeReasonRequired') }}</div>
                </div>
                <div class="col-dte-notes form-group mb-0">
                   <input type="text" formControlName="notes" class="form-control" [placeholder]="translation.translate('production.form.notesPlaceholder')">
                </div>
                <div class="col-dte-actions">
                  <button type="button" mat-icon-button color="warn" (click)="removeDowntimeEvent(i)">
                    <mat-icon>delete</mat-icon>
                  </button>
                </div>
              </div>

              <div class="products-footer" style="margin-top: var(--space-2); padding-top: var(--space-2);">
                <button type="button" mat-button color="primary" (click)="addDowntimeEvent()">
                  <mat-icon>add</mat-icon> {{ translation.translate('production.form.addDowntimeEvent') }}
                </button>
              </div>
            </div>

            <hr class="divider">

            <!-- SECTION D: Notes -->
            <div class="section-label">{{ translation.translate('production.form.section.notes') }}</div>
            <div class="form-group">
               <textarea formControlName="notes" class="form-control notes-area" [placeholder]="translation.translate('production.form.sessionNotesPlaceholder')"></textarea>
            </div>

            <!-- SECTION E: Summary Panel -->
            <div class="summary-panel">
               <div class="summary-item">
                  <span class="s-label">{{ translation.translate('production.summary.totalProduced') }}</span>
                  <span class="s-value">{{ getTotalProduced() | number }}</span>
               </div>
               <div class="summary-item">
                  <span class="s-label">{{ translation.translate('production.summary.totalPresses') }}</span>
                  <span class="s-value">{{ getTotalPresses() | number }}</span>
               </div>
               <div class="summary-item">
                  <span class="s-label">{{ translation.translate('production.summary.downtime') }}</span>
                  <span class="s-value downtime">{{ getTotalDowntime() }} {{ translation.translate('production.unit.min') }}</span>
               </div>
               <div class="summary-item">
                  <span class="s-label">{{ translation.translate('production.summary.overtime') }}</span>
                  <span class="s-value overtime">{{ productionForm.get('overtimeHours')?.value || 0 }} {{ translation.translate('production.unit.hrs') }}</span>
               </div>
               <div class="summary-item">
                  <span class="s-label">{{ translation.translate('production.summary.available') }}</span>
                  <span class="s-value">{{ getAvailableMinutes() }} {{ translation.translate('production.unit.min') }}</span>
               </div>
               <div class="summary-item">
                  <span class="s-label">{{ translation.translate('production.summary.actual') }}</span>
                  <span class="s-value">{{ getActualRunMinutes() }} {{ translation.translate('production.unit.min') }}</span>
               </div>
               <div class="summary-item">
                  <span class="s-label">{{ translation.translate('production.summary.efficiency') }}</span>
                  <span class="s-value">{{ getEfficiencyPercent() | number:'1.1-1' }}%</span>
               </div>
            </div>

            <div *ngIf="saveError" class="save-error" role="alert">
              <mat-icon>error_outline</mat-icon>
              <span>{{ saveError }}</span>
            </div>

            <div class="form-actions">
              <button type="button" class="btn-secondary" (click)="confirmClear()">{{ editingSessionId ? translation.translate('common.cancel') : translation.translate('production.actions.clear') }}</button>
              <button type="button" class="btn-primary" (click)="saveProduction()" [disabled]="productionForm.invalid || saving">
                {{ saving ? translation.translate('production.actions.saving') : (editingSessionId ? translation.translate('production.actions.updateSession') : translation.translate('production.actions.saveSession')) }}
              </button>
            </div>
          </form>
        </div>

        <!-- History Section -->
        <div class="card history-card">
          <div class="card-header history-header">
            <h3>{{ translation.translate('production.history.title') }}</h3>
            <div class="history-actions">
              <div class="search-bar">
                <mat-icon class="search-icon">search</mat-icon>
                <input type="text" [placeholder]="translation.translate('production.history.search')" [(ngModel)]="searchTerm" (ngModelChange)="applyFilter()">
              </div>
            </div>
          </div>
          
          <div class="card-body p-0">
            <div *ngIf="loadingHistory" class="loading-state">{{ translation.translate('production.history.loading') }}</div>
            
            <app-data-error
              *ngIf="!loadingHistory && historyFailed"
              (retry)="retryHistory()"
            ></app-data-error>

            <app-empty-state
              *ngIf="!loadingHistory && !historyFailed && !filteredHistory.length"
              icon="history"
              [title]="translation.translate('production.history.empty.title')"
              [description]="translation.translate('production.history.empty.description')"
              variant="neutral"
            ></app-empty-state>

            <div class="table-responsive" *ngIf="!loadingHistory && !historyFailed && filteredHistory.length > 0">
              <table mat-table [dataSource]="filteredHistory" class="tpms-table history-table">
                <ng-container matColumnDef="date">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('production.table.date') }} </th>
                  <td mat-cell *matCellDef="let element"> {{element.date | date:'shortDate'}} </td>
                </ng-container>

                <ng-container matColumnDef="product">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('production.table.product') }} </th>
                  <td mat-cell *matCellDef="let element"> <span class="font-medium text-primary">{{getProductName(element.productId)}}</span> </td>
                </ng-container>

                <ng-container matColumnDef="line">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('production.table.line') }} </th>
                  <td mat-cell *matCellDef="let element"> {{getLineName(element.lineId)}} </td>
                </ng-container>

                <ng-container matColumnDef="shift">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('production.table.shift') }} </th>
                  <td mat-cell *matCellDef="let element"> {{getShiftName(element.shiftId)}} </td>
                </ng-container>

                <ng-container matColumnDef="presses">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('production.table.presses') }} </th>
                  <td mat-cell *matCellDef="let element"> {{element.presses}} </td>
                </ng-container>

                <ng-container matColumnDef="produced">
                  <th mat-header-cell *matHeaderCellDef> {{ translation.translate('production.table.produced') }} </th>
                  <td mat-cell *matCellDef="let element"> 
                    <span class="produced-badge">{{element.produced}}</span>
                  </td>
                </ng-container>

                <ng-container matColumnDef="actions">
                  <th mat-header-cell *matHeaderCellDef class="actions-col"> {{ translation.translate('production.table.actions') }} </th>
                  <td mat-cell *matCellDef="let element" class="actions-col">
                    <div class="table-actions">
                      <button mat-icon-button class="action-btn" [title]="translation.translate('production.table.action.view')" (click)="viewDetails(element)"><mat-icon>visibility</mat-icon></button>
                      <button mat-icon-button class="action-btn" *ngIf="rights.edit" [title]="translation.translate('production.table.action.edit')" (click)="editSession(element)"><mat-icon>edit</mat-icon></button>
                      <button mat-icon-button class="action-btn delete-btn" *ngIf="rights.delete" [title]="translation.translate('production.table.action.delete')" (click)="deleteProduction(element)"><mat-icon>delete</mat-icon></button>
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

    .production-container {
      display: flex;
      flex-direction: column;
      gap: var(--space-6);
      padding: var(--space-6);
      max-width: 1200px;
      margin: 0 auto;
    }

    /* ── Card Base ─────────────────────────────────── */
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
    .mb-0 { margin-bottom: 0 !important; }

    /* ── Form ──────────────────────────────────────── */
    .tpms-form {
      display: flex;
      flex-direction: column;
      gap: var(--space-5);
    }
    
    .section-label {
      font-size: var(--text-sm);
      font-weight: var(--weight-bold);
      color: var(--text-primary);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-top: var(--space-2);
      margin-bottom: var(--space-2);
      // Logical properties so the accent bar follows the writing direction
      // instead of sitting on the left in Arabic.
      border-inline-start: 4px solid var(--primary);
      padding-inline-start: var(--space-2);
    }

    .form-row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-4);
    }

    .header-row {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    }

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
      
      &:disabled {
        background-color: var(--surface-alt);
        cursor: not-allowed;
      }

      option { background: var(--surface); color: var(--text-primary); }
    }
    
    .notes-area {
       height: 80px;
       resize: vertical;
    }

    .date-input-wrapper {
      position: relative;
      display: flex;
      align-items: center;

      input { flex: 1; padding-right: 40px; }
      mat-datepicker-toggle { position: absolute; right: 0; color: var(--text-tertiary); }
    }

    .readonly-input {
      background-color: var(--surface-alt);
      color: var(--text-secondary);
      cursor: not-allowed;
      border-color: transparent;
    }

    .invalid-feedback {
      font-size: var(--text-xs);
      color: var(--error);
      margin-top: 2px;
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .save-error {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding: var(--space-3) var(--space-4);
      background: var(--error-light, rgba(239, 68, 68, 0.08));
      border: 1px solid var(--error);
      border-radius: var(--radius-md);
      color: var(--error);
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);

      mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
      }
    }

    .divider {
      border: 0;
      border-top: 1px solid var(--border-subtle);
      margin: var(--space-2) 0;
    }

    /* ── Products List ─────────────────────────────── */
    .products-list {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
    }

    .products-header {
      display: grid;
      grid-template-columns: 3fr 1fr 1fr 1fr 48px;
      gap: var(--space-4);
      align-items: center;
      padding: var(--space-2) var(--space-3);
      border-radius: var(--radius-md);
      background: var(--surface-alt);
      font-size: var(--text-xs);
      font-weight: var(--weight-medium);
      color: var(--text-tertiary);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .product-row {
      display: grid;
      grid-template-columns: 3fr 1fr 1fr 1fr 48px;
      gap: var(--space-4);
      align-items: center;
      padding: var(--space-2) var(--space-1);
      border-radius: var(--radius-md);
      transition: background var(--transition-fast);

      &:hover { background: var(--surface-alt); }
    }

    /* Line 1 / Line 2 add Trolleys + fixed Presses-per-Trolley columns. */
    .products-header.trolley-mode,
    .product-row.trolley-mode {
      grid-template-columns: minmax(180px, 2.4fr) repeat(4, minmax(104px, 1fr)) minmax(112px, 1.15fr) 48px;
    }

    .col-product { min-width: 0; }
    .col-pieces, .col-presses, .col-trolleys, .col-presses-per-trolley { min-width: 104px; }
    .col-produced { min-width: 112px; display: flex; flex-direction: column; align-items: center; }
    .col-actions { display: flex; justify-content: center; }

    /* Per-field labels are only needed once the column header is hidden
       (narrow/stacked layout); the header already labels them on desktop. */
    .field-label { display: none; }

    /* Numeric entry: centred, tabular figures so digits line up down the column
       and a long value cannot widen its track. */
    .products-header .col-pieces,
    .products-header .col-trolleys,
    .products-header .col-presses-per-trolley,
    .products-header .col-presses,
    .products-header .col-produced {
      text-align: center;
      white-space: normal;
      line-height: 1.25;
      overflow-wrap: break-word;
      hyphens: auto;
    }

    .field-numeric,
    .col-pieces .form-control,
    .col-presses .form-control,
    .col-presses-per-trolley .form-control {
      text-align: center;
      font-variant-numeric: tabular-nums;
    }

    /* Keep every cell top-aligned so a tall validation message never shifts
       the numeric fields out of line with their header. */
    .product-row > * { align-self: start; }
    .product-row .form-control { height: 38px; }
    .product-row .col-actions { align-self: center; }

    /* Validation message: own full-width row under the fields, so a long
       string wraps instead of being squeezed into one narrow column. */
    .row-messages {
      grid-column: 1 / -1;
      display: flex;
      flex-direction: column;
      gap: 2px;
      margin-top: var(--space-1);
      padding: var(--space-2) var(--space-3);
      border-radius: var(--radius-md);
      background: var(--danger-50, #fef2f2);
      border-inline-start: 3px solid var(--danger-500, #dc2626);
    }

    .row-message {
      display: flex;
      align-items: flex-start;
      gap: var(--space-2);
      font-size: var(--text-xs);
      line-height: 1.4;
      color: var(--danger-700, #b91c1c);
    }

    .row-message-icon {
      flex: 0 0 auto;
      font-size: 16px;
      width: 16px;
      height: 16px;
      line-height: 16px;
    }

    /* Narrow screens: stack the row into labelled field pairs rather than
       letting columns overlap or clip. Product and Produced stay first-class. */
    @media (max-width: 900px) {
      .products-header { display: none; }

      .products-header.trolley-mode,
      .product-row.trolley-mode,
      .products-header:not(.trolley-mode),
      .product-row:not(.trolley-mode) {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--space-3);
        padding: var(--space-3);
        background: var(--surface-alt);
      }

      .product-row .col-product,
      .product-row .col-produced { grid-column: 1 / -1; }

      .product-row .col-actions {
        grid-column: 1 / -1;
        justify-content: flex-end;
        margin-top: var(--space-2);
      }

      .col-pieces, .col-presses, .col-trolleys, .col-presses-per-trolley { min-width: 0; }
      .col-produced { min-width: 0; }

      /* The column header is gone, so every field carries its own label. */
      .field-label {
        display: block;
        font-size: var(--text-xs);
        font-weight: var(--weight-semibold);
        color: var(--text-secondary);
        text-transform: uppercase;
        letter-spacing: 0.04em;
        margin-bottom: 2px;
      }

      .row-messages { grid-column: 1 / -1; }
    }

    @media (max-width: 480px) {
      .products-header.trolley-mode,
      .product-row.trolley-mode,
      .products-header:not(.trolley-mode),
      .product-row:not(.trolley-mode) {
        grid-template-columns: minmax(0, 1fr);
      }
    }

    .produced-value {
      font-size: var(--text-base);
      font-weight: var(--weight-semibold);
      color: var(--primary);
      background: var(--primary-50);
      padding: 4px var(--space-3);
      border-radius: var(--radius-full);
      min-width: 60px;
      text-align: center;
    }

    .products-footer {
      display: flex;
      justify-content: flex-start;
      align-items: center;
      padding-top: var(--space-4);
      border-top: 1px dashed var(--border);
      margin-top: var(--space-2);
    }
    
    /* ── Line Time List ─────────────────────────────── */
    .sub-section-label {
      font-size: var(--text-sm);
      font-weight: var(--weight-semibold);
      color: var(--text-primary);
      margin: var(--space-2) 0 var(--space-2);
      display: flex;
      align-items: center;
      gap: var(--space-2);

      .sub-hint {
        font-size: var(--text-xs);
        font-weight: var(--weight-regular);
        color: var(--text-tertiary);
      }
    }

    .line-time-list {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
    }

    .line-time-header, .line-time-row {
      display: grid;
      grid-template-columns: 140px 2fr 2fr 48px;
      gap: var(--space-4);
      align-items: center;
      padding: var(--space-2) var(--space-3);
    }

    .line-time-header {
      border-radius: var(--radius-md);
      background: var(--surface-alt);
      font-size: var(--text-xs);
      font-weight: var(--weight-medium);
      color: var(--text-tertiary);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .line-time-row {
      border-radius: var(--radius-md);
      transition: background var(--transition-fast);
      &:hover { background: var(--surface-alt); }
    }
    

    /* ── Summary Panel ─────────────────────────────── */
    .summary-panel {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-4);
      background: var(--surface-alt);
      padding: var(--space-4) var(--space-6);
      border-radius: var(--radius-lg);
      border: 1px solid var(--border-subtle);
      margin-top: var(--space-2);
      justify-content: space-between;
    }
    
    .summary-item {
      display: flex;
      flex-direction: column;
      gap: 4px;
      align-items: center;
    }
    
    .s-label {
      font-size: var(--text-xs);
      color: var(--text-tertiary);
      text-transform: uppercase;
      font-weight: var(--weight-medium);
      letter-spacing: 0.05em;
    }
    
    .s-value {
      font-size: var(--text-xl);
      font-weight: var(--weight-bold);
      color: var(--text-primary);
      
      &.released { color: var(--success, #16a34a); }
      &.downtime { color: var(--warning-dark, #b45309); }
      &.overtime { color: var(--primary); }
    }

    .form-actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-3);
      padding-top: var(--space-4);
      border-top: 1px solid var(--border-subtle);
    }

    /* ── History Card ──────────────────────────────── */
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

    /* ── Table ─────────────────────────────────────── */
    .table-responsive { overflow-x: auto; }

    .history-table { width: 100%; }

    .produced-badge {
      background: var(--primary-50);
      color: var(--primary);
      padding: 3px 10px;
      border-radius: var(--radius-full);
      font-weight: var(--weight-medium);
      font-size: 12px;
    }

    .font-medium { font-weight: var(--weight-medium); }
    .text-primary { color: var(--text-primary); }

    .actions-col { width: 120px; text-align: right; }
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

    /* ── Mat Table Overrides ───────────────────────── */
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

    /* ── Dark Mode Overrides ──────────────────────── */
    :host-context([data-theme="dark"]) {
      .produced-value, .total-produced { background: rgba(99, 102, 241, 0.12); }
      .produced-badge { background: rgba(99, 102, 241, 0.15); }
    }

    /* ── RTL Overrides ────────────────────────────── */
    /* SCOPE: apply only inside the page's own tpms-dir[dir="rtl"]
       wrapper (Arabic mode). Flex/grid rows mirror automatically;
       these overrides cover physical positions and latin-only text styling. */
    .tpms-dir[dir="rtl"] .form-group label,
    .tpms-dir[dir="rtl"] .sub-section-label,
    .tpms-dir[dir="rtl"] .products-header,
    .tpms-dir[dir="rtl"] .line-time-header,
    .tpms-dir[dir="rtl"] .s-label {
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

    .tpms-dir[dir="rtl"] .actions-col {
      text-align: left;
    }

    .tpms-dir[dir="rtl"] .table-actions {
      justify-content: flex-start;
    }
  `]
})
export class ProductionComponent implements OnInit {
  readonly translation = inject(TranslationService);
  private permissions = inject(PermissionService);
  readonly rights = this.permissions.rights('production');
  private fb = inject(FormBuilder);
  private dialog = inject(MatDialog);
  private productionService = inject(ProductionService);
  private productionSessionService = inject(ProductionSessionService);
  private productService = inject(ProductService);
  private lineService = inject(LineService);
  private shiftService = inject(ShiftService);
  private lineProductService = inject(LineProductService);

  productionForm!: FormGroup;
  saving = false;
  editingSessionId: string | null = null;
  private pendingSessionId: string | null = null;
  saveError = '';
  private submissionGuard = new SubmissionGuard();

  // Master Data
  activeProducts: Product[] = [];
  activeLines: Line[] = [];
  activeShifts: Shift[] = [];
  lineProducts: LineProductMapping[] = [];
  
  // Data Maps for fast lookup
  productsMap = new Map<string, Product>();
  linesMap = new Map<string, Line>();
  shiftsMap = new Map<string, Shift>();
  sessionsMap = new Map<string, ProductionSession>();

  // History Data
  history: Production[] = [];
  filteredHistory: Production[] = [];
  loadingHistory = true;
  /** Set when the read failed: the table must not read as "no records". */
  historyFailed = false;
  searchTerm = '';
  historyColumns: string[] = ['date', 'product', 'line', 'shift', 'presses', 'produced', 'actions'];

  get items(): FormArray {
    return this.productionForm.get('items') as FormArray;
  }
  
  get downtimeEvents(): FormArray {
    return this.productionForm.get('downtimeEvents') as FormArray;
  }

  ngOnInit(): void {
    this.initForm();
    this.loadMasterData();
  }

  private initForm(): void {
    this.productionForm = this.fb.group({
      date: [getDefaultOperationalDate(), Validators.required],
      shiftId: [''],
      lineId: ['', Validators.required],
      supervisor: [''],
      items: this.fb.array([]),
      
      // Session fields
      overtime: [false],
      overtimeHours: [{value: 0, disabled: true}, [Validators.min(0)]],
      downtimeEvents: this.fb.array([]),
      notes: ['']
    });

    // Start with one empty product row
    this.addItem();
  }

  createItem(): FormGroup {
    return this.fb.group({
      productId: ['', Validators.required],
      piecesPerPress: [0, Validators.required],
      presses: [0, [Validators.required, Validators.min(0)]],
      // Line 1 / Line 2 only. null means "not entered in trolleys" and is
      // never initialised to 0, so a manual-presses row never stores 0 trolleys.
      trolleyCount: [null],
      produced: [0, Validators.required]
    });
  }

  /**
   * Validator for the trolley input. Accepts a multiple of 0.5 Trolley that
   * is >= 0: 0, 0.5, 1, 1.5, 30, 30.5 are valid. Because 0.5 Trolley = 7
   * Presses, this guarantees Presses is always a whole number. Rejects
   * negatives, non-numeric input, and any count off the 0.5 step
   * (30.25 -> 423.5 presses). Applied ONLY in trolley mode.
   */
  private static trolleyValidator(control: AbstractControl): ValidationErrors | null {
    const value = control.value;
    if (TrolleyUtil.isNumericTrolleyCount(value) && !TrolleyUtil.isOnStep(value)) {
      return { invalidStep: true };
    }
    return TrolleyUtil.isValidTrolleyCount(value) ? null : { invalidTrolleys: true };
  }

  /** Fixed, read-only Presses-per-trolley value shown on Line 1 / Line 2. */
  readonly pressesPerTrolley = PRESSES_PER_TROLLEY;

  /**
   * Entry increment for the Trolley Count field (0.5 Trolley = 7 Presses).
   * Matches the validation rule exactly, so the native spinner/stepper and
   * the accepted values can never disagree.
   */
  readonly trolleyStep = TROLLEY_STEP;

  /**
   * True when a Line 1 / Line 2 historical session is being edited whose
   * items carry no stored trolley count. Such a record keeps the ordinary
   * manual Presses form so its existing Presses value stays readable and
   * editable — a trolley count is never invented for it.
   */
  private legacyTrolleyLineSession = false;
  private previousTrolleyMode = false;

  /**
   * Trolley input is active when the selected Line is a trolley line AND the
   * record being edited is not a legacy trolley-line session without stored
   * trolley data. Every other line keeps the manual Presses input.
   */
  get trolleyMode(): boolean {
    if (this.legacyTrolleyLineSession) return false;
    return TrolleyUtil.isTrolleyLine(this.productionForm?.get('lineId')?.value);
  }

  /**
   * Enables/disables the trolley validator on every row so the entry form is
   * only blocked on Line 1 / Line 2.
   */
  private syncTrolleyValidation(): void {
    const active = this.trolleyMode;
    this.items.controls.forEach(row => {
      const ctrl = row.get('trolleyCount');
      if (!ctrl) return;
      ctrl.setValidators(active ? [ProductionComponent.trolleyValidator] : []);
      ctrl.updateValueAndValidity({ emitEvent: false });
    });
  }

  /**
   * Switching lines changes the input mode. Any trolley value captured on the
   * previous line is cleared so it is never carried into another line's record,
   * and every row's Presses/Produced are recomputed for the new mode.
   */
  onLineChange(): void {
    const lineId = this.productionForm.get('lineId')?.value;
    const wasTrolleyMode = this.previousTrolleyMode;
    this.legacyTrolleyLineSession = false;
    this.applyLineProductFilter(lineId);
    const nextTrolleyMode = this.trolleyMode;

    // Reset items because the available products change per line
    this.items.controls.forEach((row, i) => {
      if (!this.isProductAllowed(row.get('productId')?.value)) {
        row.get('productId')?.setValue('');
        row.get('piecesPerPress')?.setValue(0);
      }
      // A trolley count belongs to exactly one line. Derived presses must not
      // become a manual input when switching from a trolley line to another line.
      row.get('trolleyCount')?.setValue(null);
      if (wasTrolleyMode && !nextTrolleyMode) row.get('presses')?.setValue(0);
      this.calculateRowProduced(i);
    });

    this.previousTrolleyMode = nextTrolleyMode;
    this.syncTrolleyValidation();
  }

  addItem(): void {
    this.items.push(this.createItem());
    this.syncTrolleyValidation();
  }

  removeItem(index: number): void {
    if (this.items.length > 1) {
      this.items.removeAt(index);
    }
  }
  
  /**
   * Creates one downtime event FormGroup for the SELECTED line. Events are
   * free-form (durationMinutes / reason / notes) — no invented classifications.
   */
  createDowntimeEvent(event?: ProductionDowntimeEvent): FormGroup {
    return this.fb.group({
      durationMinutes: [event?.durationMinutes ?? 0, [Validators.min(0)]],
      reason: [event?.reason ?? ''],
      notes: [event?.notes ?? '']
    });
  }

  addDowntimeEvent(): void {
    this.downtimeEvents.push(this.createDowntimeEvent());
  }

  removeDowntimeEvent(index: number): void {
    this.downtimeEvents.removeAt(index);
  }

  onOvertimeChange(): void {
    const overtime = this.productionForm.get('overtime')?.value;
    const hoursCtrl = this.productionForm.get('overtimeHours');
    if (overtime) {
      hoursCtrl?.enable();
    } else {
      hoursCtrl?.disable();
      hoursCtrl?.setValue(0);
    }
  }

  /** A row with minutes but no reason is flagged once it has been touched. */
  isDowntimeReasonMissing(ev: any): boolean {
    const minutes = Number(ev?.get('durationMinutes')?.value) || 0;
    const reasonCtrl = ev?.get('reason');
    const reason = String(reasonCtrl?.value ?? '').trim();
    return minutes > 0 && reason.length === 0 && !!reasonCtrl?.touched;
  }

  isInvalid(controlName: string): boolean {
    const control = this.productionForm.get(controlName);
    return !!(control && control.invalid && (control.dirty || control.touched));
  }

  /**
   * Filters the selectable products for the chosen line using the approved
   * Line ↔ Product mappings. A line with no approved mapping (e.g. Line 5
   * until the Interlock master is confirmed) exposes NO products, so no
   * unapproved Block/Solid can ever be picked on it.
   */
  private applyLineProductFilter(lineId: string): void {
    const allActive = this.productsMap.size > 0
      ? this.allActiveProducts()
      : [];
    const allowed = new Set(
      this.lineProducts.filter(lp => lp.lineId === lineId).map(lp => lp.productId)
    );
    this.activeProducts = allActive.filter(p => allowed.has(p.id));
  }

  private allActiveProducts(): Product[] {
    return [...this.productsMap.values()].filter(p => p.active);
  }

  private isProductAllowed(productId: string | null | undefined): boolean {
    if (!productId) {
      return true; // empty selection never needs resetting
    }
    return this.activeProducts.some(p => p.id === productId);
  }

  onProductChange(index: number): void {
    this.updateRowConfig(index);
  }

  private updateRowConfig(index: number): void {
    const row = this.items.at(index);
    const productId = row.get('productId')?.value;

    if (!productId) {
      row.get('piecesPerPress')?.setValue(0);
      this.calculateRowProduced(index);
      return;
    }

    // PiecesPerPress is supplied by Product master data.
    const product = this.productsMap.get(productId);
    const pieces = MasterDataUtil.piecesPerPressOf(product);

    if (ProductionUtil.isConfigured(pieces)) {
      row.get('piecesPerPress')?.setValue(pieces!);
      row.get('piecesPerPress')?.setErrors(null);
    } else {
      row.get('piecesPerPress')?.setValue(0);
      row.get('piecesPerPress')?.setErrors({ noConfig: true });
    }

    this.calculateRowProduced(index);
  }

  /**
   * Recomputes one row.
   *
   * Line 1 / Line 2 (trolley mode): Presses is DERIVED as Trolleys x 14 and the
   * `presses` control is kept in sync so every existing consumer (summary
   * totals, record building, history) continues to work unchanged.
   *
   * The derived Presses is NEVER rounded. If the entered trolley count would
   * give fractional Presses (30.25 -> 423.5), the value is shown exactly as
   * calculated and the row is marked invalid by the validator, which blocks
   * Save. Presses 0 (a stopped line) is a normal, savable result.
   *
   * All other lines: Presses is the operator's manual input, unchanged.
   */
  calculateRowProduced(index: number): void {
    const row = this.items.at(index);
    const pieces = row.get('piecesPerPress')?.value || 0;

    if (this.trolleyMode) {
      const trolleys = row.get('trolleyCount')?.value;
      row.get('presses')?.setValue(TrolleyUtil.calculatePresses(trolleys), { emitEvent: false });
      // Re-run the row validator so the off-step state appears as soon as the
      // operator finishes typing, without waiting for a blur.
      row.get('trolleyCount')?.updateValueAndValidity({ emitEvent: false });
    }

    const presses = row.get('presses')?.value || 0;
    row.get('produced')?.setValue(this.trolleyMode
      ? presses * pieces
      : ProductionUtil.calculateProduced(pieces, presses));
  }

  getTotalProduced(): number {
    let total = 0;
    this.items.controls.forEach(row => {
      total += (row.get('produced')?.value || 0);
    });
    return total;
  }
  
  getTotalPresses(): number {
    let total = 0;
    this.items.controls.forEach(row => {
      total += (row.get('presses')?.value || 0);
    });
    return total;
  }
  
  getTotalDowntime(): number {
    return ProductionUtil.sumDowntime(
      this.downtimeEvents.controls.map(c => ({ durationMinutes: c.get('durationMinutes')?.value }))
    );
  }

  getOvertimeHours(): number {
    return Number(this.productionForm.get('overtimeHours')?.value) || 0;
  }

  getAvailableMinutes(): number {
    return ProductionUtil.availableMinutes(this.getOvertimeHours());
  }

  getActualRunMinutes(): number {
    return ProductionUtil.actualRunMinutes(
      this.getOvertimeHours(),
      this.downtimeEvents.controls.map(c => ({ durationMinutes: c.get('durationMinutes')?.value }))
    );
  }

  getEfficiencyPercent(): number {
    return ProductionUtil.efficiencyPercent(
      this.getOvertimeHours(),
      this.downtimeEvents.controls.map(c => ({ durationMinutes: c.get('durationMinutes')?.value }))
    );
  }

  saveProduction(): void {
    if (this.saving) return;
    if (!this.submissionGuard.acquire()) return;
    this.saveError = '';

    if (this.productionForm.invalid) {
      this.productionForm.markAllAsTouched();
      this.submissionGuard.release();
      return;
    }

    // A downtime duration without its reason is not a record of anything: the
    // operator must say why the line stopped. An empty row is simply ignored.
    const missingReason = this.downtimeEvents.controls.some(ev => {
      const minutes = Number(ev.get('durationMinutes')?.value) || 0;
      const reason = String(ev.get('reason')?.value ?? '').trim();
      return minutes > 0 && reason.length === 0;
    });
    if (missingReason) {
      this.saveError = this.translation.translate('production.form.downtimeReasonRequired');
      this.downtimeEvents.controls.forEach(ev => ev.get('reason')?.markAsTouched());
      this.submissionGuard.release();
      return;
    }

    const formValue = this.productionForm.getRawValue();

    // ── Reference integrity ──────────────────────────────────────────────
    const line = this.linesMap.get(formValue.lineId);
    if (!line) {
      this.saveError = this.translation.translate('production.error.lineInvalid');
      this.submissionGuard.release();
      return;
    }

    // Historical-integrity guard (Index matches buildItemRecords() FIFO reuse of
    // existing record ids). An UNCHANGED existing item may keep referencing a
    // Product that has since been deactivated; NEW/CHANGED references must
    // satisfy today's active master.
    const existingItems = this.editingSessionId
      ? this.history.filter(h => h.sessionId === this.editingSessionId)
      : [];

    for (let idx = 0; idx < formValue.items.length; idx++) {
      const item = formValue.items[idx];

      // Line 1 / Line 2: the Trolley count is the source of truth. It must be a
      // multiple of 0.5, which guarantees whole Presses, and 0 is a valid
      // session (a line stopped for the whole day).
      // Rejected: negatives, non-numeric input, and any count off the 0.5 step
      // (e.g. 30.25 -> 423.5 presses). An off-step value is never rounded or
      // snapped to the nearest increment.
      if (this.trolleyMode) {
        const trolley = item.trolleyCount;
        if (TrolleyUtil.isNumericTrolleyCount(trolley) && !TrolleyUtil.isOnStep(trolley)) {
          // Distinguish "not a multiple of 0.5" from "not a number".
          this.saveError = this.translation.translate('production.error.invalidStep');
          this.submissionGuard.release();
          return;
        }
        if (!TrolleyUtil.isValidTrolleyCount(trolley)) {
          this.saveError = this.translation.translate('production.error.invalidTrolleys');
          this.submissionGuard.release();
          return;
        }
      } else if (!ProductionUtil.isValidPressCount(item.presses)) {
        this.saveError = this.translation.translate('production.error.negativePresses');
        this.submissionGuard.release();
        return;
      }

      const product = this.productsMap.get(item.productId);
      const referenceStatus = ProductionUtil.resolveProductReferenceStatus({
        editing: !!this.editingSessionId,
        existingProductId: existingItems[idx]?.productId,
        nextProductId: item.productId,
        productExists: !!product,
        productActive: product?.active ?? false
      });
      if (referenceStatus === 'blocked' || !product) {
        this.saveError = this.translation.translate('production.error.productInvalid');
        this.submissionGuard.release();
        return;
      }
      if (!ProductionUtil.isConfigured(MasterDataUtil.piecesPerPressOf(product))) {
        this.saveError = this.translation.translate('production.error.noPiecesConfig', { product: product.name });
        this.submissionGuard.release();
        return;
      }
    }

    this.saving = true;

    const isoDate = this.formatDate(formValue.date);
    const sessionId = this.editingSessionId
      || this.pendingSessionId
      || this.generateId('sess_');
    if (!this.editingSessionId) {
      this.pendingSessionId = sessionId;
    }

    let records: Production[];
    try {
      records = this.buildItemRecords(sessionId, isoDate, formValue);
    } catch (err: any) {
      this.saveError = displayServiceMessage(err?.message, this.translation) || this.translation.translate('production.error.invalidData');
      this.saving = false;
      this.submissionGuard.release();
      return;
    }

    if (records.length === 0) {
      this.saveError = this.translation.translate('production.error.noItems');
      this.saving = false;
      this.submissionGuard.release();
      return;
    }

    if (this.editingSessionId) {
      this.saveEditedSession(sessionId, isoDate, formValue, records);
    } else {
      this.saveNewSession(sessionId, isoDate, formValue, records);
    }
  }

  /**
   * Builds Production records. ProducedQuantity is ALWAYS recomputed from
   * NumberOfPresses × PiecesPerPress (snapshot); form-supplied values are ignored.
   *
   * New entries use deterministic record ids (sessionId:index) so retries of the
   * same submission produce identical primary keys — IndexedDB rejects the duplicate.
   * Edit mode reuses existing record ids by consuming them in FIFO order so that
   * same-product repeated rows are handled correctly.
   */
  private buildItemRecords(sessionId: string, isoDate: string, formValue: any): Production[] {
    const existingItems = this.editingSessionId
      ? this.history.filter(h => h.sessionId === this.editingSessionId)
      : [];
    const remaining = [...existingItems];

    return formValue.items.map((item: any, index: number) => {
      let existing: Production | undefined;
      if (remaining.length > 0) {
        existing = remaining.shift();
      }
      const createdAt = existing?.createdAt || new Date().toISOString();

      return this.productionService.createProductionRecord({
        id: existing?.id || `${sessionId}:${index}`,
        sessionId,
        date: isoDate,
        lineId: formValue.lineId,
        productId: item.productId,
        shiftId: formValue.shiftId || undefined,
        supervisor: (formValue.supervisor || '').trim(),
        piecesPerPress: item.piecesPerPress,
        presses: item.presses,
        // Trolley input (Line 1 / Line 2): Presses is derived as Trolleys x 14.
        // null on every other line, so those records never store trolley data.
        trolleyCount: this.trolleyMode ? item.trolleyCount : null,
        createdAt
      });
    });
  }

  private buildSessionRecord(sessionId: string, isoDate: string, formValue: any): ProductionSession {
    const existing = this.editingSessionId ? this.sessionsMap.get(this.editingSessionId) : undefined;

    // Downtime is captured as MULTIPLE events for the single selected line.
    const events: ProductionDowntimeEvent[] = (formValue.downtimeEvents || [])
      .map((ev: any): ProductionDowntimeEvent => ({
        durationMinutes: Number(ev.durationMinutes) || 0,
        reason: (ev.reason || '').trim(),
        notes: (ev.notes || '').trim()
      }))
      .filter((ev: ProductionDowntimeEvent) => ev.durationMinutes > 0);

    const totalDowntime = ProductionUtil.sumDowntime(events);
    const firstReason = events.find(ev => ev.reason)?.reason || '';
    const firstNotes = events.find(ev => ev.notes)?.notes || '';

    // SINGLE authoritative overtime source: the user-entered overtimeHours.
    // Stored directly; converted to minutes only inside calculation helpers.
    const overtimeHours = formValue.overtimeHours || 0;

    const sessionRecord: ProductionSession = {
      id: sessionId,
      date: isoDate,
      shiftId: formValue.shiftId || '',
      lineId: formValue.lineId,
      supervisor: (formValue.supervisor || '').trim(),
      overtime: formValue.overtime,
      overtimeHours: overtimeHours,
      dailyLineTime: [{
        lineId: formValue.lineId,
        lineName: this.linesMap.get(formValue.lineId)?.name || '',
        overtimeHours: overtimeHours,
        downtimeMinutes: totalDowntime,
        downtimeReason: firstReason,
        notes: firstNotes
      }],
      downtimeEvents: events,
      notes: formValue.notes || '',
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    // Legacy-only: preserve any previously releasedOutput on edit so the
    // OutputRelease migration never loses historical data. New records omit it.
    if (existing && typeof existing.releasedOutput === 'number') {
      sessionRecord.releasedOutput = existing.releasedOutput;
    }

    return sessionRecord;
  }

  private saveNewSession(sessionId: string, isoDate: string, formValue: any, records: Production[]): void {
    const sessionRecord = this.buildSessionRecord(sessionId, isoDate, formValue);

    // To respect PostgreSQL foreign keys, the session MUST exist before its child records.
    // The head of the pipeline is where a client that refuses on the spot throws;
    // inside the operators below a throw is already delivered as an error.
    safeCall(() => this.productionSessionService.getById(sessionId)).pipe(
      switchMap(existingSession => {
        if (existingSession) {
          // Idempotency: Session already exists (e.g. from a partial previous save).
          // Replace its old records with the new ones.
          return this.productionService.getBySessionId(sessionId).pipe(
            switchMap(existingRecords => {
               if (existingRecords.length > 0) {
                 return forkJoin(existingRecords.map(r => this.productionService.delete(r.id))).pipe(
                   switchMap(() => forkJoin(records.map(r => this.productionService.create(r))))
                 );
               }
               return forkJoin(records.map(r => this.productionService.create(r)));
            })
          );
        } else {
          // Fresh save: Create session FIRST
          return this.productionSessionService.create(sessionRecord).pipe(
            switchMap(() => {
              // Then create the child records
              return forkJoin(records.map(r => this.productionService.create(r))).pipe(
                catchError((err: any) => {
                   // Rollback session if child creation fails
                   this.productionSessionService.delete(sessionId).subscribe();
                   throw err;
                })
              );
            })
          );
        }
      })
    ).subscribe({
      next: () => {
        this.finishSave();
      },
      error: (err) => {
        console.error('Error saving session or production items:', err);
        this.saveError = this.translation.translate('production.error.saveFailed');
        this.saving = false;
        this.submissionGuard.release();
      }
    });
  }

  private saveEditedSession(sessionId: string, isoDate: string, formValue: any, records: Production[]): void {
    const sessionRecord = this.buildSessionRecord(sessionId, isoDate, formValue);
    const existingItems = this.history.filter(h => h.sessionId === this.editingSessionId);

    const removed = existingItems.filter(
      ex => !records.some(r => r.id === ex.id)
    );
    const updates = records.filter(r =>
      existingItems.some(ex => ex.id === r.id)
    );
    const creates = records.filter(r =>
      !existingItems.some(ex => ex.id === r.id)
    );

    // Ensure session update happens. Then safely forkJoin the items (using of([]) for empty arrays).
    safeCall(() => this.productionSessionService.update(sessionRecord)).pipe(
      switchMap(() => updates.length > 0 ? forkJoin(updates.map(r => this.productionService.update(r))) : of([])),
      switchMap(() => creates.length > 0 ? forkJoin(creates.map(r => this.productionService.create(r))) : of([])),
      switchMap(() => removed.length > 0 ? forkJoin(removed.map(r => this.productionService.delete(r.id))) : of([]))
    ).subscribe({
      next: () => this.finishSave(),
      error: (err) => {
        console.error('Error updating session:', err);
        this.saveError = this.translation.translate('production.error.updateFailed');
        this.saving = false;
        this.submissionGuard.release();
        this.loadHistory();
      }
    });
  }

  private finishSave(): void {
    this.saving = false;
    this.submissionGuard.release();
    this.editingSessionId = null;
    this.pendingSessionId = null;
    this.clearForm();
    this.loadHistory();
  }
  
  editSession(record: Production): void {
     if (!record.sessionId) {
        alert(this.translation.translate('production.edit.legacyAlert'));
        return;
     }
     
     const session = this.sessionsMap.get(record.sessionId);
     if (!session) {
        alert(this.translation.translate('production.edit.sessionNotFound'));
        return;
     }
     
     this.editingSessionId = session.id;

     // Find all items for this session
     const sessionItems = this.history.filter(h => h.sessionId === session.id);

     // Historical integrity: a Line 1 / Line 2 session whose items carry no
     // stored trolley count is opened in the ordinary manual Presses form. Its
     // existing Presses value stays readable and editable, and NO trolley
     // count is invented for it. Such a record is also never silently
     // rewritten with a back-derived trolley value on a later Save.
     this.legacyTrolleyLineSession =
       TrolleyUtil.isTrolleyLine(session.lineId) &&
       !sessionItems.every(item => TrolleyUtil.hasTrolleyData(item));
     
     // Populate header and session data
     this.productionForm.patchValue({
        date: parseLocalCalendarDate(session.date) ?? getDefaultOperationalDate(),
        shiftId: session.shiftId,
        lineId: session.lineId,
        supervisor: session.supervisor,
        overtime: session.overtime,
        overtimeHours: session.overtimeHours,
        notes: session.notes
     });
     
     // Enable/disable overtime hours
     this.onOvertimeChange();
     
     // Populate items array
     this.items.clear();
     sessionItems.forEach(item => {
        const group = this.createItem();
        group.patchValue({
           productId: item.productId,
           piecesPerPress: item.piecesPerPress,
           presses: item.presses,
           // A stored trolley count loads and edits normally. A missing one stays
           // null — it is never back-derived from the Presses value.
           trolleyCount: this.legacyTrolleyLineSession ? null : (item.trolleyCount ?? null),
           produced: item.produced
        });
        this.items.push(group);
     });
     this.syncTrolleyValidation();
     this.previousTrolleyMode = this.trolleyMode;
     
     // Populate downtime events for the selected line. Historical scalar-only
     // sessions are transformed into one compatibility event so legacy downtime
     // is never shown as zero nor lost on a later Save (PROD-BIZ-12 / 13).
     this.downtimeEvents.clear();
     ProductionUtil.legacyDowntimeEvents(session).forEach(ev => {
        this.downtimeEvents.push(this.createDowntimeEvent(ev));
     });
     
     window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  deleteProduction(record: Production): void {
    const title = record.sessionId
      ? this.translation.translate('production.delete.title.session')
      : this.translation.translate('production.delete.title.legacy');
    const msg = record.sessionId
      ? this.translation.translate('production.delete.message.session')
      : this.translation.translate('production.delete.message.legacy');
      
    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      data: {
        title: title,
        message: msg,
        confirmText: this.translation.translate('production.delete.confirm'),
        cancelText: this.translation.translate('common.cancel'),
        variant: 'danger'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (confirmed) {
         if (record.sessionId) {
            // Delete the session and all associated items
            const sessionItems = this.history.filter(h => h.sessionId === record.sessionId);
            const sessionId = record.sessionId;

            safeCall(() => {
              const ops$ = sessionItems.map(item => this.productionService.delete(item.id));
              ops$.push(this.productionSessionService.delete(sessionId));
              return forkJoin(ops$);
            }).subscribe({
               next: () => this.loadHistory(),
               // A refused delete must not look like a successful one.
               error: err => {
                 console.error('Error deleting session:', err);
                 this.saveError = this.translation.translate('common.deleteFailed');
               }
            });
         } else {
            // Legacy delete
            safeCall(() => this.productionService.delete(record.id)).subscribe({
               next: () => this.loadHistory(),
               error: err => {
                 console.error('Error deleting record:', err);
                 this.saveError = this.translation.translate('common.deleteFailed');
               }
            });
         }
      }
    });
  }
  
  viewDetails(record: Production): void {
     const session = record.sessionId ? this.sessionsMap.get(record.sessionId) || null : null;
     
     this.dialog.open(ProductionViewDialogComponent, {
        data: {
           record,
           session,
           productName: this.getProductName(record.productId),
           lineName: this.getLineName(record.lineId),
           shiftName: this.getShiftName(record.shiftId)
        }
     });
  }

  confirmClear(): void {
    if (this.productionForm.dirty) {
      const dialogRef = this.dialog.open(ConfirmDialogComponent, {
        data: {
          title: this.translation.translate('production.clear.title'),
          message: this.translation.translate('production.clear.message'),
          confirmText: this.translation.translate('production.clear.confirm'),
          cancelText: this.translation.translate('common.cancel'),
          variant: 'warning'
        }
      });

      dialogRef.afterClosed().subscribe(confirmed => {
        if (confirmed) {
          this.clearForm();
        }
      });
    } else {
      this.clearForm();
    }
  }

  clearForm(): void {
    this.editingSessionId = null;
    this.pendingSessionId = null;
    this.legacyTrolleyLineSession = false;
    this.previousTrolleyMode = false;
    this.items.clear();
    this.addItem();

    this.productionForm.reset({
      date: getDefaultOperationalDate(),
      shiftId: '',
      lineId: '',
      supervisor: '',
      overtime: false,
      overtimeHours: {value: 0, disabled: true},
      notes: ''
    });
    
    this.downtimeEvents.clear();
    this.saveError = '';
    this.productionForm.markAsPristine();
    this.productionForm.markAsUntouched();
  }

  applyFilter(): void {
    const search = this.searchTerm.toLowerCase();
    this.filteredHistory = this.history.filter(record => {
      const product = this.getProductName(record.productId).toLowerCase();
      const line = this.getLineName(record.lineId).toLowerCase();
      const shift = this.getShiftName(record.shiftId).toLowerCase();
      return !search || 
        product.includes(search) || 
        line.includes(search) || 
        shift.includes(search) ||
        record.supervisor.toLowerCase().includes(search);
    });
  }

  private loadMasterData(): void {
    forkJoin([
      this.productService.getAll(),
      this.lineService.getAll(),
      this.shiftService.getAll(),
      this.lineProductService.getAll()
    ]).subscribe({
      next: ([products, lines, shifts, lineProducts]) => {
        this.activeProducts = products.filter(p => p.active);
        this.activeLines = lines.filter(l => l.active);
        this.activeShifts = shifts.filter(s => s.active);
        this.lineProducts = lineProducts;

        // Populate maps
        products.forEach(p => this.productsMap.set(p.id, p));
        lines.forEach(l => this.linesMap.set(l.id, l));
        shifts.forEach(s => this.shiftsMap.set(s.id, s));
        
        this.downtimeEvents.clear();
        this.loadHistory();
      },
      error: (err) => {
        console.error('Error loading master data:', err);
        this.loadHistory();
      }
    });
  }

  private loadHistory(): void {
    this.loadingHistory = true;
    
    forkJoin([
       this.productionService.getAll(),
       this.productionSessionService.getAll()
    ]).subscribe({
      next: ([records, sessions]) => {
        this.history = records.sort((a, b) => {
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
        
        this.sessionsMap.clear();
        sessions.forEach(s => this.sessionsMap.set(s.id, s));
        
        this.historyFailed = false;
        this.applyFilter();
        this.loadingHistory = false;
      },
      error: (err) => {
        console.error('Error loading history:', err);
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

  getProductName(id: string): string {
    return this.productsMap.get(id)?.name || this.translation.translate('production.unknown.product');
  }

  getLineName(id: string): string {
    return this.linesMap.get(id)?.name || this.translation.translate('production.unknown.line');
  }

  getShiftName(id: string): string {
    return this.shiftsMap.get(id)?.name || this.translation.translate('production.unknown.shift');
  }

  private formatDate(date: Date): string {
    return toLocalCalendarString(date);
  }

  private generateId(prefix: string): string {
    return `${prefix}${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}
