import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { MaintenanceUiStateService } from './maintenance-ui-state.service';
import { MaintenanceHeaderComponent } from './maintenance-header.component';
import { MaintenanceService } from './maintenance.service';
import { MaintenanceFilter, MaintenanceRecord, MaintenanceReferences, MAINTENANCE_STATUSES } from './maintenance.model';
import { maintenanceCoverage, partUsage, validateMaintenanceFilter } from './maintenance.util';
import { changedFields, errorKeys, partNames, repairerNames, repairerUsage } from './maintenance-ui';
import { TranslationService } from '../../core/services/translation.service';
import { PermissionService } from '../../core/permissions/permission.service';

@Component({ selector: 'app-maintenance-page', standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, MaintenanceHeaderComponent],
  templateUrl: './maintenance-page.component.html', styleUrl: './maintenance.scss' })
export class MaintenancePageComponent {
  readonly service = inject(MaintenanceService);
  readonly translation = inject(TranslationService);
  readonly permissions = inject(PermissionService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  readonly rows = signal<MaintenanceRecord[]>([]);
  readonly refs = signal<MaintenanceReferences>({lines:[],machines:[],shifts:[],sessions:[],users:[]});
  readonly loading = signal(true); readonly errors = signal<string[]>([]);
  mode = 'dashboard'; detailId = ''; page = 1; readonly pageSize = 20;
  readonly statuses = MAINTENANCE_STATUSES;
  filter: MaintenanceFilter = {};
  private readonly state=inject(MaintenanceUiStateService);
  private readonly viewer=this.service.viewerId;
  private revision = 0;
  readonly repairers = repairerNames; readonly parts = partNames; readonly changes = changedFields;
  constructor() {
    const today = new Date(), start = new Date(today); start.setDate(start.getDate()-30);
    const iso = (d:Date) => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
    this.filter = {
      from: iso(start), to: iso(today), lineId: '', shiftId: '', sessionId: '', status: '',
      ...this.state.filter(this.viewer)
    };
    this.route.data.pipe(takeUntilDestroyed()).subscribe(data => { this.mode = data['mode'] ?? 'dashboard'; });
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(params => { this.detailId = params.get('id') ?? ''; void this.load(); });
    this.destroy.onDestroy(() => {++this.revision;if(!this.detailId)this.state.saveFilter(this.viewer,this.filter);});
  }
  t(key: string, params?: Record<string,string|number>): string { return this.translation.t('maintenance.'+key,params); }
  async load(): Promise<void> {
    const revision = ++this.revision, filter = {...this.filter};
    this.loading.set(true); this.errors.set([]); this.rows.set([]);
    try {
      if (!this.detailId) {validateMaintenanceFilter(filter);this.state.saveFilter(this.viewer,filter);}
      const rows = this.detailId ? [await this.service.get(this.detailId)].filter((x): x is MaintenanceRecord => !!x) : await this.service.list(filter);
      if (revision !== this.revision) return;
      const refs = this.detailId ? this.refs() : await this.service.references(filter.from || '1900-01-01', filter.to || '9999-12-31');
      if (revision !== this.revision) return;
      this.refs.set(refs); this.rows.set(rows.sort((a,b)=>b.productionDate.localeCompare(a.productionDate)||b.reportedAt.localeCompare(a.reportedAt)||a.id.localeCompare(b.id))); this.page = 1;
    } catch (error) { if (revision === this.revision) this.errors.set(errorKeys(error)); }
    finally { if (revision === this.revision) this.loading.set(false); }
  }
  get pages(): number { return Math.max(1,Math.ceil(this.rows().length/this.pageSize)); }
  get paged(): MaintenanceRecord[] { return this.rows().slice((this.page-1)*this.pageSize,this.page*this.pageSize); }
  get coverage() { return maintenanceCoverage(this.rows()); }
  get partRows() { return partUsage(this.rows()); }
  get repairerRows() { return repairerUsage(this.rows()); }
  count(status: string): number { return this.rows().filter(r=>r.status===status).length; }
  time(value: string|null): string { return value ? new Date(value).toLocaleString(this.translation.isArabic()?'ar-EG':'en-GB') : this.t('unknown'); }
  field(snapshot: any, field: string): string {
    const key = ({line:'lineName',machine:'machineName',shift:'shiftName',session:'sessionId',parts:'spareParts'} as Record<string,string>)[field] ?? field;
    if (key==='repairers') return repairerNames(snapshot)||this.t('none');
    if (key==='spareParts') return partNames(snapshot)||this.t('none');
    if (key==='status') return this.t(snapshot[key]);
    if (['reportedAt','startedAt','endedAt'].includes(key)) return this.time(snapshot[key]);
    return String(snapshot[key] ?? this.t('unknown'));
  }
  lineChanged(): void { this.filter.sessionId = ''; }
  get sessions() { return this.refs().sessions.filter(s=>(!this.filter.lineId||s.lineId===this.filter.lineId)&&(!this.filter.shiftId||s.shiftId===this.filter.shiftId)); }
}
