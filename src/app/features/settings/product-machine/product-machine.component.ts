import { Component, OnInit, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatTableModule } from '@angular/material/table';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ProductMachineService } from '../../../core/services/product-machine.service';
import { ProductService } from '../../../core/services/product.service';
import { MachineService } from '../../../core/services/machine.service';
import { ProductMachineConfig } from '../../../core/models/product-machine.model';
import { ConfirmDialogComponent } from '../../../shared/components/confirm-dialog/confirm-dialog.component';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state.component';
import { forkJoin } from 'rxjs';
import { ProductMachineDialogComponent } from './product-machine-dialog.component';
import { TranslationService } from '../../../core/services/translation.service';

import { DataErrorComponent } from '../../../shared/components/data-error/data-error.component';
import { PermissionService } from '../../../core/permissions/permission.service';
import { safeCall } from '../../../core/utils/safe-call.util';

@Component({
    selector: 'app-product-machine',
    imports: [
        DataErrorComponent,
        CommonModule,
        FormsModule,
        MatTableModule,
        MatIconModule,
        MatButtonModule,
        MatDialogModule,
        EmptyStateComponent
    ],
    template: `
    <div class="settings-section tpms-dir" [attr.dir]="translation.dir()">
      <div class="section-header">
        <div class="section-title">
          <h2>{{ translation.translate('settings.productionConfig.title') }}</h2>
          <p>{{ translation.translate('settings.productionConfig.subtitle') }}</p>
        </div>
        <div class="section-actions">
          <div class="search-bar">
            <mat-icon class="search-icon">search</mat-icon>
            <input type="text" [placeholder]="translation.translate('settings.productionConfig.search')" [(ngModel)]="searchTerm" (ngModelChange)="applyFilter()">
            <button *ngIf="searchTerm" mat-icon-button class="clear-btn" (click)="clearSearch()">
              <mat-icon>close</mat-icon>
            </button>
          </div>
          <button class="btn-primary" *ngIf="rights.create" (click)="openDialog()">
            <mat-icon>add</mat-icon> {{ translation.translate('settings.productionConfig.add') }}
          </button>
        </div>
      </div>

      <div class="section-content">
        <div *ngIf="loading" class="loading-state">
          {{ translation.translate('settings.productionConfig.loading') }}
        </div>

        <app-data-error
          *ngIf="!loading && loadFailed"
          (retry)="loadData()"
        ></app-data-error>

        <ng-container *ngIf="!loading && !loadFailed">
          <app-empty-state
            *ngIf="!configs.length && !searchTerm"
            icon="settings_applications"
            [title]="translation.translate('settings.productionConfig.empty.title')"
            [description]="translation.translate('settings.productionConfig.empty.desc')"
          >
            <button class="btn-primary btn-sm" *ngIf="rights.create" (click)="openDialog()">
              <mat-icon>add</mat-icon> {{ translation.translate('settings.productionConfig.add') }}
            </button>
          </app-empty-state>

          <app-empty-state
            *ngIf="!filteredConfigs.length && searchTerm"
            icon="search_off"
            [title]="translation.translate('settings.productionConfig.searchEmpty.title')"
            [description]="translation.translate('settings.productionConfig.searchEmpty.desc')"
            variant="neutral"
          ></app-empty-state>

          <div class="table-container" *ngIf="filteredConfigs.length > 0">
            <table mat-table [dataSource]="filteredConfigs" class="tpms-table">
              <ng-container matColumnDef="product">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.productionConfig.table.product') }} </th>
                <td mat-cell *matCellDef="let element"> 
                  <div class="font-medium text-primary">{{getProductName(element.productId)}}</div>
                </td>
              </ng-container>

              <ng-container matColumnDef="machine">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.productionConfig.table.machine') }} </th>
                <td mat-cell *matCellDef="let element"> {{getMachineName(element.machineId)}} </td>
              </ng-container>

              <ng-container matColumnDef="piecesPerPress">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.productionConfig.table.piecesPerPress') }} </th>
                <td mat-cell *matCellDef="let element"> {{element.piecesPerPress}} </td>
              </ng-container>

              <ng-container matColumnDef="createdAt">
                <th mat-header-cell *matHeaderCellDef> {{ translation.translate('settings.productionConfig.table.created') }} </th>
                <td mat-cell *matCellDef="let element"> {{element.createdAt | date:'shortDate'}} </td>
              </ng-container>

              <ng-container matColumnDef="actions">
                <th mat-header-cell *matHeaderCellDef class="actions-col"> {{ translation.translate('settings.productionConfig.table.actions') }} </th>
                <td mat-cell *matCellDef="let element" class="actions-col">
                  <div class="table-actions">
                    <button mat-icon-button *ngIf="rights.edit" (click)="openDialog(element)" class="action-btn" [title]="translation.translate('common.edit')">
                      <mat-icon>edit</mat-icon>
                    </button>
                    <button mat-icon-button *ngIf="rights.delete" (click)="deleteConfig(element)" class="action-btn delete-btn" [title]="translation.translate('common.delete')">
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
export class ProductMachineComponent implements OnInit {
  private configService = inject(ProductMachineService);
  private productService = inject(ProductService);
  private machineService = inject(MachineService);
  private dialog = inject(MatDialog);
  private snackBar = inject(MatSnackBar);
  readonly translation = inject(TranslationService);

  private permissions = inject(PermissionService);
  /** Settings follows the matrix like every other screen. */
  readonly rights = this.permissions.rights('settings');

  configs: ProductMachineConfig[] = [];
  filteredConfigs: ProductMachineConfig[] = [];
  
  productMap = new Map<string, string>();
  machineMap = new Map<string, string>();
  /** The rate a product carries itself, used to say what a delete leaves behind. */
  private productRateMap = new Map<string, number>();
  
  loading = true;
  /** Set when the read failed: the table must not read as "no records". */
  loadFailed = false;
  searchTerm = '';
  
  displayedColumns: string[] = ['product', 'machine', 'piecesPerPress', 'createdAt', 'actions'];

  ngOnInit(): void {
    this.loadData();
  }

  loadData(): void {
    this.loading = true;
    this.loadFailed = false;
    
    forkJoin([
      this.productService.getAll(),
      this.machineService.getAll(),
      this.configService.getAll()
    ]).subscribe({
      next: ([products, machines, configs]) => {
        products.forEach(p => {
          this.productMap.set(p.id, p.name);
          const rate = Number(p.piecesPerPress);
          if (Number.isFinite(rate) && rate > 0) {
            this.productRateMap.set(p.id, rate);
          }
        });
        machines.forEach(m => this.machineMap.set(m.id, m.name));
        
        this.configs = configs;
        this.applyFilter();
        this.loading = false;
      },
      error: (err) => {
        console.error('Failed to load product machine configs', err);
        this.loadFailed = true;
        this.loading = false;
      }
    });
  }

  getProductName(id: string): string {
    return this.productMap.get(id) || this.translation.translate('settings.productionConfig.product.unknown');
  }

  getMachineName(id: string): string {
    return this.machineMap.get(id) || this.translation.translate('settings.productionConfig.machine.unknown');
  }

  applyFilter(): void {
    if (!this.searchTerm) {
      this.filteredConfigs = [...this.configs];
      return;
    }
    
    const term = this.searchTerm.toLowerCase();
    this.filteredConfigs = this.configs.filter(c => 
      this.getProductName(c.productId).toLowerCase().includes(term) ||
      this.getMachineName(c.machineId).toLowerCase().includes(term)
    );
  }

  clearSearch(): void {
    this.searchTerm = '';
    this.applyFilter();
  }

  openDialog(config?: ProductMachineConfig): void {
    const dialogRef = this.dialog.open(ProductMachineDialogComponent, {
      width: '480px',
      data: config ? { config, configs: this.configs } : { configs: this.configs },
      disableClose: true
    });

    dialogRef.afterClosed().subscribe(result => {
      if (result) {
        this.loadData();
      }
    });
  }

  /**
   * The confirm names the row it will delete and says what the plant is left
   * with. Past production keeps its own pieces-per-press snapshot, so history is
   * safe either way; what changes is the next entry for that product.
   */
  deleteConfig(config: ProductMachineConfig): void {
    const productName = this.getProductName(config.productId);
    const machineName = this.getMachineName(config.machineId);
    const isLastForProduct = this.configs.filter(c => c.productId === config.productId).length <= 1;
    const productRate = this.productRateMap.get(config.productId);
    const message = isLastForProduct
      ? (productRate
          ? this.translation.translate('settings.productionConfig.delete.message.lastRate', { product: productName, rate: productRate })
          : this.translation.translate('settings.productionConfig.delete.message.noRate', { product: productName }))
      : this.translation.translate('settings.productionConfig.delete.message.row', {
          product: productName, machine: machineName, rate: config.piecesPerPress
        });

    this.dialog.open(ConfirmDialogComponent, {
      data: {
        title: this.translation.translate('settings.productionConfig.delete.title'),
        message,
        confirmText: this.translation.translate('settings.productionConfig.delete.confirm'),
        cancelText: this.translation.translate('common.cancel'),
        variant: 'danger'
      }
    }).afterClosed().subscribe(confirm => {
      if (confirm) {
        safeCall(() => this.configService.delete(config.id)).subscribe({
          next: () => this.loadData(),
          error: (err) => {
            console.error('[ProductMachineComponent] Delete failed:', err);
            // A refused delete must not look like a silent success.
            this.snackBar.open(
              this.translation.translate('settings.productionConfig.delete.failed'),
              this.translation.translate('common.close'),
              { duration: 4000 }
            );
          }
        });
      }
    });
  }
}
