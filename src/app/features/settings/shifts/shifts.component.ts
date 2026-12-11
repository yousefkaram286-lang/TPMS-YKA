import { Component, OnInit, inject, Inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormsModule } from '@angular/forms';
import { MatTableModule } from '@angular/material/table';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ShiftService } from '../../../core/services/shift.service';
import { Shift } from '../../../core/models/shift.model';
import { ConfirmDialogComponent } from '../../../shared/components/confirm-dialog/confirm-dialog.component';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state.component';
import { StatusBadgeComponent } from '../../../shared/components/status-badge/status-badge.component';
import { TranslationService } from '../../../core/services/translation.service';

import { DataErrorComponent } from '../../../shared/components/data-error/data-error.component';
import { PermissionService } from '../../../core/permissions/permission.service';
import { safeCall } from '../../../core/utils/safe-call.util';

@Component({
    selector: 'app-shifts',
    imports: [
        DataErrorComponent,
        CommonModule,
        FormsModule,
        ReactiveFormsModule,
        MatTableModule,
        MatIconModule,
        MatButtonModule,
        MatDialogModule,
        EmptyStateComponent,
        StatusBadgeComponent
    ],
    template: `
    <div class="settings-section tpms-dir" [attr.dir]="translation.dir()">
      <div class="section-header">
        <div class="section-title">
          <h2>{{ translation.translate('settings.shifts.title') }}</h2>
          <p>{{ translation.translate('settings.shifts.subtitle') }}</p>
        </div>
        <div class="section-actions">
          <div class="search-bar">
            <mat-icon class="search-icon">search</mat-icon>
            <input type="text" [placeholder]="translation.translate('settings.shifts.search')" [(ngModel)]="searchTerm" (ngModelChange)="applyFilter()">
            <button *ngIf="searchTerm" mat-icon-button class="clear-btn" (click)="clearSearch()">
              <mat-icon>close</mat-icon>
            </button>
          </div>
          <button class="btn-primary" *ngIf="rights.create" (click)="openDialog()">
            <mat-icon>add</mat-icon> {{ translation.translate('settings.shifts.add') }}
          </button>
        </div>
      </div>

      <div class="section-content">
        <div *ngIf="loading" class="loading-state">
          {{ translation.translate('settings.shifts.loading') }}
        </div>

        <app-data-error
          *ngIf="!loading && loadFailed"
          (retry)="loadShifts()"
        ></app-data-error>

        <ng-container *ngIf="!loading && !loadFailed">
          <app-empty-state
            *ngIf="!shifts.length && !searchTerm"
            icon="schedule"
            [title]="translation.translate('settings.shifts.empty.title')"
            [description]="translation.translate('settings.shifts.empty.desc')"
          >
            <button class="btn-primary btn-sm" *ngIf="rights.create" (click)="openDialog()">
              <mat-icon>add</mat-icon> {{ translation.translate('settings.shifts.add') }}
            </button>
          </app-empty-state>

          <app-empty-state
            *ngIf="!filteredShifts.length && searchTerm"
            icon="search_off"
            [title]="translation.translate('settings.shifts.searchEmpty.title')"
            [description]="translation.translate('settings.shifts.searchEmpty.desc')"
            variant="neutral"
          ></app-empty-state>

          <div class="table-container" *ngIf="filteredShifts.length > 0">
            <table mat-table [dataSource]="filteredShifts" class="tpms-table">
              <ng-container matColumnDef="name">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.shifts.table.name') }} </th>
                <td mat-cell *matCellDef="let element"> 
                  <div class="font-medium text-primary">{{element.name}}</div>
                </td>
              </ng-container>

              <ng-container matColumnDef="time">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.shifts.table.time') }} </th>
                <td mat-cell *matCellDef="let element"> {{element.startTime}} - {{element.endTime}} </td>
              </ng-container>

              <ng-container matColumnDef="status">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.shifts.table.status') }} </th>
                <td mat-cell *matCellDef="let element">
                  <app-status-badge 
                    [variant]="element.active ? 'success' : 'neutral'" 
                    [label]="element.active ? translation.translate('settings.shifts.status.active') : translation.translate('settings.shifts.status.inactive')">
                  </app-status-badge>
                </td>
              </ng-container>

              <ng-container matColumnDef="createdAt">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.shifts.table.created') }} </th>
                <td mat-cell *matCellDef="let element"> {{element.createdAt | date:'shortDate'}} </td>
              </ng-container>

              <ng-container matColumnDef="actions">
                <th mat-header-cell *matHeaderCellDef class="actions-col"> {{ translation.translate('settings.shifts.table.actions') }} </th>
                <td mat-cell *matCellDef="let element" class="actions-col">
                  <div class="table-actions">
                    <button mat-icon-button *ngIf="rights.edit" (click)="openDialog(element)" class="action-btn" [title]="translation.translate('common.edit')">
                      <mat-icon>edit</mat-icon>
                    </button>
                    <button mat-icon-button *ngIf="rights.delete" (click)="deleteShift(element)" class="action-btn delete-btn" [title]="translation.translate('common.delete')">
                      <mat-icon>delete</mat-icon>
                    </button>
                  </div>
                </td>
              </ng-container>

              <tr mat-header-row *matHeaderRowDef="displayedColumns"></tr>
              <tr mat-row *matRowDef="let row; columns: displayedColumns;"></tr>
            </table>
          </div>
        </ng-container>
      </div>
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .settings-section {
      display: flex;
      flex-direction: column;
      gap: var(--space-6);
      height: 100%;
    }
    
    .section-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--space-4);
      background: var(--surface);
      padding: var(--space-5) var(--space-6);
      border-radius: var(--radius-lg);
      border: 1px solid var(--border-subtle);
    }
    
    .section-title h2 {
      margin: 0 0 var(--space-1) 0;
      font-size: var(--text-xl);
      font-weight: var(--weight-semibold);
      color: var(--text-primary);
    }
    
    .section-title p {
      margin: 0;
      color: var(--text-secondary);
      font-size: var(--text-sm);
    }
    
    .section-actions {
      display: flex;
      gap: var(--space-4);
      align-items: center;
      flex-wrap: wrap;
    }
    
    .search-bar {
      position: relative;
      display: flex;
      align-items: center;
      background: var(--surface-alt);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      padding: 0 var(--space-3);
      height: 40px;
      width: 260px;
      transition: border-color 0.2s;
    }
    
    .search-bar:focus-within {
      border-color: var(--accent);
    }
    
    .search-icon {
      color: var(--text-muted);
      font-size: 20px;
      width: 20px;
      height: 20px;
    }
    
    .search-bar input {
      border: none;
      background: transparent;
      outline: none;
      padding: 0 var(--space-2);
      width: 100%;
      color: var(--text-primary);
      font-size: var(--text-sm);
    }
    
    .clear-btn {
      width: 28px;
      height: 28px;
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--text-tertiary);
    }
    
    .clear-btn mat-icon {
      font-size: 16px;
      width: 16px;
      height: 16px;
    }
    
    .section-content {
      flex: 1;
      background: var(--surface);
      border-radius: var(--radius-lg);
      border: 1px solid var(--border-subtle);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    
    .table-container {
      overflow-x: auto;
    }
    
    .loading-state {
      padding: var(--space-8);
      text-align: center;
      color: var(--text-secondary);
    }
    
    .actions-col { width: 120px; text-align: right; white-space: nowrap; }
    
    .action-btn {
      color: var(--text-secondary);
      transform: scale(0.9);
    }
    
    .action-btn:hover {
      color: var(--accent);
      background: var(--accent-light);
    }
    
    .delete-btn:hover {
      color: var(--error);
      background: var(--error-light);
    }

    .tpms-dir[dir="rtl"] .section-header {
      flex-direction: row-reverse;
    }
    .tpms-dir[dir="rtl"] .section-title {
      text-align: right;
    }
    .tpms-dir[dir="rtl"] .section-actions {
      flex-direction: row;
      justify-content: flex-start;
    }
    .tpms-dir[dir="rtl"] .search-bar input {
      text-align: right;
    }
    .tpms-dir[dir="rtl"] .actions-col {
      text-align: left;
    }
    .tpms-dir[dir="rtl"] .table-actions {
      justify-content: flex-start;
    }
    .tpms-dir[dir="rtl"] ::ng-deep .tpms-table .mat-mdc-header-cell {
      text-align: right;
    }
    .tpms-dir[dir="rtl"] ::ng-deep .tpms-table .mat-mdc-cell {
      text-align: right;
    }
  `]
})
export class ShiftsComponent implements OnInit {
  private shiftService = inject(ShiftService);
  private dialog = inject(MatDialog);
  private snackBar = inject(MatSnackBar);
  readonly translation = inject(TranslationService);

  private permissions = inject(PermissionService);
  /** Settings follows the matrix like every other screen. */
  readonly rights = this.permissions.rights('settings');

  shifts: Shift[] = [];
  filteredShifts: Shift[] = [];
  loading = true;
  /** Set when the read failed: the table must not read as "no records". */
  loadFailed = false;
  searchTerm = '';
  
  displayedColumns: string[] = ['name', 'time', 'status', 'createdAt', 'actions'];

  ngOnInit(): void {
    this.loadShifts();
  }

  loadShifts(): void {
    this.loading = true;
    this.loadFailed = false;
    this.shiftService.getAll().subscribe({
      next: (data) => {
        this.shifts = data;
        this.applyFilter();
        this.loading = false;
      },
      error: (err) => {
        console.error('Failed to load shifts', err);
        this.loadFailed = true;
        this.loading = false;
      }
    });
  }

  applyFilter(): void {
    if (!this.searchTerm) {
      this.filteredShifts = [...this.shifts];
      return;
    }
    
    const term = this.searchTerm.toLowerCase();
    this.filteredShifts = this.shifts.filter(s => 
      s.name.toLowerCase().includes(term)
    );
  }

  clearSearch(): void {
    this.searchTerm = '';
    this.applyFilter();
  }

  openDialog(shift?: Shift): void {
    const dialogRef = this.dialog.open(ShiftDialogComponent, {
      width: '480px',
      data: shift ? { ...shift } : null,
      disableClose: true
    });

    dialogRef.afterClosed().subscribe(result => {
      if (result) {
        this.loadShifts();
      }
    });
  }

  deleteShift(shift: Shift): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: {
        title: this.translation.translate('settings.shifts.delete.title'),
        message: this.translation.translate('settings.shifts.delete.message', { name: shift.name }),
        confirmText: this.translation.translate('settings.shifts.delete.deactivate'),
        cancelText: this.translation.translate('common.cancel'),
        variant: 'warning'
      }
    }).afterClosed().subscribe(confirm => {
      if (confirm) {
        const deactivated: Shift = { ...shift, active: false, updatedAt: new Date().toISOString() };
        safeCall(() => this.shiftService.update(deactivated)).subscribe({
          next: () => this.loadShifts(),
          error: (err) => {
            console.error('[ShiftsComponent] Deactivate failed:', err);
            this.snackBar.open(this.translation.translate('settings.shifts.snackbar.deactivateError'), this.translation.translate('common.close'), { duration: 4000 });
          }
        });
      }
    });
  }
}

@Component({
    selector: 'app-shift-dialog',
    imports: [CommonModule, FormsModule, ReactiveFormsModule, MatDialogModule, MatButtonModule],
    template: `
    <div class="dialog-wrapper tpms-dir" [attr.dir]="translation.dir()">
      <h2 mat-dialog-title>{{ data ? translation.translate('settings.shifts.dialog.title.edit') : translation.translate('settings.shifts.dialog.title.add') }}</h2>
      <mat-dialog-content>
        <form [formGroup]="shiftForm" class="dialog-form">
          <div class="form-group">
            <label>{{ translation.translate('settings.shifts.dialog.name') }}</label>
            <input type="text" formControlName="name" class="form-control" [placeholder]="translation.translate('settings.shifts.dialog.name.placeholder')" [attr.aria-label]="translation.translate('settings.shifts.dialog.name')">
            <div class="error" *ngIf="isInvalid('name')">{{ translation.translate('settings.shifts.dialog.name.error') }}</div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>{{ translation.translate('settings.shifts.dialog.startTime') }}</label>
              <input type="time" formControlName="startTime" class="form-control" [attr.aria-label]="translation.translate('settings.shifts.dialog.startTime')">
              <div class="error" *ngIf="isInvalid('startTime')">{{ translation.translate('settings.shifts.dialog.startTime.error') }}</div>
            </div>
            <div class="form-group">
              <label>{{ translation.translate('settings.shifts.dialog.endTime') }}</label>
              <input type="time" formControlName="endTime" class="form-control" [attr.aria-label]="translation.translate('settings.shifts.dialog.endTime')">
              <div class="error" *ngIf="isInvalid('endTime')">{{ translation.translate('settings.shifts.dialog.endTime.error') }}</div>
            </div>
          </div>
          <div class="form-group">
            <label>
              <input type="checkbox" formControlName="active">
              {{ translation.translate('settings.shifts.dialog.active') }}
            </label>
          </div>
        </form>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <div class="error-banner" *ngIf="errorMessage">{{ errorMessage }}</div>
        <button mat-button (click)="onCancel()" [disabled]="saving">{{ translation.translate('settings.shifts.dialog.cancel') }}</button>
        <button mat-button color="primary" (click)="onSave()" [disabled]="shiftForm.invalid || saving">
          {{ saving ? translation.translate('settings.shifts.dialog.saving') : translation.translate('settings.shifts.dialog.save') }}
        </button>
      </mat-dialog-actions>
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dialog-wrapper { display: flex; flex-direction: column; }

    .dialog-form {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
    }
    
    .form-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--space-4);
    }
    
    .form-group {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
    }
    
    .form-group label {
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);
      color: var(--text-secondary);
    }
    
    .form-control {
      padding: var(--space-2) var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
    }
    
    .form-control:focus {
      outline: none;
      border-color: var(--accent);
    }
    
    .error {
      font-size: var(--text-xs);
      color: var(--error);
    }
    
    .error-banner {
      flex: 1;
      font-size: var(--text-xs);
      color: var(--error);
      padding: var(--space-1) 0;
    }

    .tpms-dir[dir="rtl"] h2,
    .tpms-dir[dir="rtl"] mat-dialog-content {
      text-align: right;
    }
    .tpms-dir[dir="rtl"] .form-group label {
      text-align: right;
    }
    .tpms-dir[dir="rtl"] input {
      direction: rtl;
    }
  `]
})
export class ShiftDialogComponent {
  private fb = inject(FormBuilder);
  private dialogRef = inject(MatDialogRef<ShiftDialogComponent>);
  private shiftService = inject(ShiftService);
  readonly translation = inject(TranslationService);

  public data = inject<Shift | null>(MAT_DIALOG_DATA);

  saving = false;
  errorMessage = '';

  shiftForm = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(100)]],
    startTime: ['', Validators.required],
    endTime: ['', Validators.required],
    active: [true]
  });

  constructor() {
    if (this.data) {
      this.shiftForm.patchValue(this.data);
    }
  }

  isInvalid(controlName: string): boolean {
    const control = this.shiftForm.get(controlName);
    return !!(control && control.invalid && (control.dirty || control.touched));
  }

  onSave(): void {
    if (this.shiftForm.invalid) {
      this.shiftForm.markAllAsTouched();
      return;
    }

    this.saving = true;
    this.errorMessage = '';
    const formValue = this.shiftForm.value;
    const shift: Shift = {
      id: this.data?.id || crypto.randomUUID(),
      name: formValue.name!.trim(),
      startTime: formValue.startTime!,
      endTime: formValue.endTime!,
      active: formValue.active ?? true,
      createdAt: this.data?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const save$ = safeCall(() => this.data ? this.shiftService.update(shift) : this.shiftService.create(shift));

    save$.subscribe({
      next: () => {
        this.saving = false;
        this.dialogRef.close(true);
      },
      error: (err) => {
        console.error('[ShiftDialog] Save failed:', err);
        this.saving = false;
        this.errorMessage = err?.message || this.translation.translate('settings.shifts.dialog.saveError');
      }
    });
  }

  onCancel(): void {
    this.dialogRef.close(false);
  }
}

