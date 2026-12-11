import { Component, OnInit, inject, Inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormsModule } from '@angular/forms';
import { MatTableModule } from '@angular/material/table';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSelectModule } from '@angular/material/select';
import { MatDialog, MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MachineService } from '../../../core/services/machine.service';
import { LineService } from '../../../core/services/line.service';
import { Machine } from '../../../core/models/machine.model';
import { Line } from '../../../core/models/line.model';
import { ConfirmDialogComponent } from '../../../shared/components/confirm-dialog/confirm-dialog.component';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state.component';
import { StatusBadgeComponent } from '../../../shared/components/status-badge/status-badge.component';
import { TranslationService } from '../../../core/services/translation.service';

import { DataErrorComponent } from '../../../shared/components/data-error/data-error.component';
import { PermissionService } from '../../../core/permissions/permission.service';
import { safeCall } from '../../../core/utils/safe-call.util';

@Component({
    selector: 'app-machines',
    imports: [
        DataErrorComponent,
        CommonModule,
        FormsModule,
        ReactiveFormsModule,
        MatTableModule,
        MatIconModule,
        MatButtonModule,
        MatSelectModule,
        MatDialogModule,
        EmptyStateComponent,
        StatusBadgeComponent
    ],
    template: `
    <div class="settings-section tpms-dir" [attr.dir]="translation.dir()">
      <div class="section-header">
        <div class="section-title">
          <h2>{{ translation.translate('settings.machines.title') }}</h2>
          <p>{{ translation.translate('settings.machines.subtitle') }}</p>
        </div>
        <div class="section-actions">
          <div class="search-bar">
            <mat-icon class="search-icon">search</mat-icon>
            <input type="text" [placeholder]="translation.translate('settings.machines.search')" [(ngModel)]="searchTerm" (ngModelChange)="applyFilter()">
            <button *ngIf="searchTerm" mat-icon-button class="clear-btn" (click)="clearSearch()">
              <mat-icon>close</mat-icon>
            </button>
          </div>
          <button class="btn-primary" *ngIf="rights.create" (click)="openDialog()">
            <mat-icon>add</mat-icon> {{ translation.translate('settings.machines.add') }}
          </button>
        </div>
      </div>

      <div class="section-content">
        <div *ngIf="loading" class="loading-state">
          {{ translation.translate('settings.machines.loading') }}
        </div>

        <app-data-error
          *ngIf="!loading && loadFailed"
          (retry)="loadMachines()"
        ></app-data-error>

        <ng-container *ngIf="!loading && !loadFailed">
          <app-empty-state
            *ngIf="!machines.length && !searchTerm"
            icon="precision_manufacturing"
            [title]="translation.translate('settings.machines.empty.title')"
            [description]="translation.translate('settings.machines.empty.desc')"
          >
            <button class="btn-primary btn-sm" *ngIf="rights.create" (click)="openDialog()">
              <mat-icon>add</mat-icon> {{ translation.translate('settings.machines.add') }}
            </button>
          </app-empty-state>

          <app-empty-state
            *ngIf="!filteredMachines.length && searchTerm"
            icon="search_off"
            [title]="translation.translate('settings.machines.searchEmpty.title')"
            [description]="translation.translate('settings.machines.searchEmpty.desc')"
            variant="neutral"
          ></app-empty-state>

          <div class="table-container" *ngIf="filteredMachines.length > 0">
            <table mat-table [dataSource]="filteredMachines" class="tpms-table">
              <ng-container matColumnDef="name">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.machines.table.name') }} </th>
                <td mat-cell *matCellDef="let element"> 
                  <div class="font-medium text-primary">{{element.name}}</div>
                </td>
              </ng-container>

              <ng-container matColumnDef="line">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.machines.table.line') }} </th>
                <td mat-cell *matCellDef="let element"> {{getLineName(element.lineId)}} </td>
              </ng-container>

              <ng-container matColumnDef="status">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.machines.table.status') }} </th>
                <td mat-cell *matCellDef="let element">
                  <app-status-badge 
                    [variant]="element.active ? 'success' : 'neutral'" 
                    [label]="element.active ? translation.translate('settings.machines.status.active') : translation.translate('settings.machines.status.inactive')">
                  </app-status-badge>
                </td>
              </ng-container>

              <ng-container matColumnDef="createdAt">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.machines.table.created') }} </th>
                <td mat-cell *matCellDef="let element"> {{element.createdAt | date:'shortDate'}} </td>
              </ng-container>

              <ng-container matColumnDef="actions">
                <th mat-header-cell *matHeaderCellDef class="actions-col"> {{ translation.translate('settings.machines.table.actions') }} </th>
                <td mat-cell *matCellDef="let element" class="actions-col">
                  <div class="table-actions">
                    <button mat-icon-button *ngIf="rights.edit" (click)="openDialog(element)" class="action-btn" [title]="translation.translate('common.edit')">
                      <mat-icon>edit</mat-icon>
                    </button>
                    <button mat-icon-button *ngIf="rights.delete" (click)="deleteMachine(element)" class="action-btn delete-btn" [title]="translation.translate('common.delete')">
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
      color: var(--text-tertiary);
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
export class MachinesComponent implements OnInit {
  private machineService = inject(MachineService);
  private lineService = inject(LineService);
  private dialog = inject(MatDialog);
  private snackBar = inject(MatSnackBar);
  readonly translation = inject(TranslationService);

  private permissions = inject(PermissionService);
  /** Settings follows the matrix like every other screen. */
  readonly rights = this.permissions.rights('settings');

  machines: Machine[] = [];
  filteredMachines: Machine[] = [];
  lines: Line[] = [];
  linesMap = new Map<string, Line>();
  loading = true;
  /** Set when the read failed: the table must not read as "no records". */
  loadFailed = false;
  searchTerm = '';
  
  displayedColumns: string[] = ['name', 'line', 'status', 'createdAt', 'actions'];

  ngOnInit(): void {
    this.loadLines();
    this.loadMachines();
  }

  loadLines(): void {
    this.lineService.getAll().subscribe({
      next: (data) => {
        this.lines = data;
        data.forEach(line => this.linesMap.set(line.id, line));
      },
      error: (err) => {
        console.error('Failed to load lines', err);
      }
    });
  }

  loadMachines(): void {
    this.loading = true;
    this.loadFailed = false;
    this.machineService.getAll().subscribe({
      next: (data) => {
        this.machines = data;
        this.applyFilter();
        this.loading = false;
      },
      error: (err) => {
        console.error('Failed to load machines', err);
        this.loadFailed = true;
        this.loading = false;
      }
    });
  }

  getLineName(lineId: string): string {
    return this.linesMap.get(lineId)?.name || this.translation.translate('settings.machines.line.unknown');
  }

  applyFilter(): void {
    if (!this.searchTerm) {
      this.filteredMachines = [...this.machines];
      return;
    }
    
    const term = this.searchTerm.toLowerCase();
    this.filteredMachines = this.machines.filter(m => 
      m.name.toLowerCase().includes(term) ||
      this.getLineName(m.lineId).toLowerCase().includes(term)
    );
  }

  clearSearch(): void {
    this.searchTerm = '';
    this.applyFilter();
  }

  openDialog(machine?: Machine): void {
    const activeLines = this.lines.filter(l => l.active || (machine && l.id === machine.lineId));
    const dialogRef = this.dialog.open(MachineDialogComponent, {
      width: '480px',
      data: { 
        machine: machine ? { ...machine } : null,
        lines: activeLines
      },
      disableClose: true
    });

    dialogRef.afterClosed().subscribe(result => {
      if (result) {
        this.loadMachines();
      }
    });
  }

  deleteMachine(machine: Machine): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: {
        title: this.translation.translate('settings.machines.delete.title'),
        message: this.translation.translate('settings.machines.delete.message', { name: machine.name }),
        confirmText: this.translation.translate('settings.machines.delete.deactivate'),
        cancelText: this.translation.translate('common.cancel'),
        variant: 'warning'
      }
    }).afterClosed().subscribe(confirm => {
      if (confirm) {
        const deactivated: Machine = { ...machine, active: false, updatedAt: new Date().toISOString() };
        safeCall(() => this.machineService.update(deactivated)).subscribe({
          next: () => this.loadMachines(),
          error: (err) => {
            console.error('[MachinesComponent] Deactivate failed:', err);
            this.snackBar.open(this.translation.translate('settings.machines.snackbar.deactivateError'), this.translation.translate('common.close'), { duration: 4000 });
          }
        });
      }
    });
  }
}

@Component({
    selector: 'app-machine-dialog',
    imports: [CommonModule, FormsModule, ReactiveFormsModule, MatDialogModule, MatButtonModule, MatSelectModule],
    template: `
    <div class="dialog-wrapper tpms-dir" [attr.dir]="translation.dir()">
      <h2 mat-dialog-title>{{ data.machine ? translation.translate('settings.machines.dialog.title.edit') : translation.translate('settings.machines.dialog.title.add') }}</h2>
      <mat-dialog-content>
        <form [formGroup]="machineForm" class="dialog-form">
          <div class="form-group">
            <label>{{ translation.translate('settings.machines.dialog.name') }}</label>
            <input type="text" formControlName="name" class="form-control" [placeholder]="translation.translate('settings.machines.dialog.name.placeholder')" [attr.aria-label]="translation.translate('settings.machines.dialog.name')">
            <div class="error" *ngIf="isInvalid('name')">{{ translation.translate('settings.machines.dialog.name.error') }}</div>
          </div>
          <div class="form-group">
            <label>{{ translation.translate('settings.machines.dialog.line') }}</label>
            <select formControlName="lineId" class="form-control" [attr.aria-label]="translation.translate('settings.machines.dialog.line')">
              <option value="">{{ translation.translate('settings.machines.dialog.line.placeholder') }}</option>
              <option *ngFor="let line of data?.lines" [value]="line.id">{{ line.name }}</option>
            </select>
            <div class="error" *ngIf="isInvalid('lineId')">{{ translation.translate('settings.machines.dialog.line.error') }}</div>
          </div>
          <div class="form-group">
            <label>
              <input type="checkbox" formControlName="active">
              {{ translation.translate('settings.machines.dialog.active') }}
            </label>
          </div>
        </form>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <div class="error-banner" *ngIf="errorMessage">{{ errorMessage }}</div>
        <button mat-button (click)="onCancel()" [disabled]="saving">{{ translation.translate('settings.machines.dialog.cancel') }}</button>
        <button mat-button color="primary" (click)="onSave()" [disabled]="machineForm.invalid || saving">
          {{ saving ? translation.translate('settings.machines.dialog.saving') : translation.translate('settings.machines.dialog.save') }}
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
    .tpms-dir[dir="rtl"] input,
    .tpms-dir[dir="rtl"] select {
      direction: rtl;
    }
  `]
})
export class MachineDialogComponent {
  private fb = inject(FormBuilder);
  private dialogRef = inject(MatDialogRef<MachineDialogComponent>);
  private machineService = inject(MachineService);
  readonly translation = inject(TranslationService);

  public data = inject<{ machine: Machine | null, lines: Line[] }>(MAT_DIALOG_DATA);

  saving = false;
  errorMessage = '';

  machineForm = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(100)]],
    lineId: ['', Validators.required],
    active: [true]
  });

  constructor() {
    if (this.data.machine) {
      this.machineForm.patchValue(this.data.machine);
    }
  }

  isInvalid(controlName: string): boolean {
    const control = this.machineForm.get(controlName);
    return !!(control && control.invalid && (control.dirty || control.touched));
  }

  onSave(): void {
    if (this.machineForm.invalid) {
      this.machineForm.markAllAsTouched();
      return;
    }

    this.saving = true;
    this.errorMessage = '';
    const formValue = this.machineForm.value;
    const machine: Machine = {
      id: this.data.machine?.id || crypto.randomUUID(),
      name: formValue.name!.trim(),
      lineId: formValue.lineId!,
      active: formValue.active ?? true,
      createdAt: this.data.machine?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const save$ = safeCall(() => this.data.machine ? this.machineService.update(machine) : this.machineService.create(machine));

    save$.subscribe({
      next: () => {
        this.saving = false;
        this.dialogRef.close(true);
      },
      error: (err) => {
        console.error('[MachineDialog] Save failed:', err);
        this.saving = false;
        this.errorMessage = err?.message || this.translation.translate('settings.machines.dialog.saveError');
      }
    });
  }

  onCancel(): void {
    this.dialogRef.close(false);
  }
}

