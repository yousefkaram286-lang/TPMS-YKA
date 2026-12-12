import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, input, model, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslationService } from '../../core/services/translation.service';
import { MaintenanceFilter, MaintenanceRecord } from './maintenance.model';
import { MAINTENANCE_REPORT_SOURCE, maintenanceReportFilter } from './maintenance-report';
import { errorKeys, partNames, repairerNames } from './maintenance-ui';
import { filterMaintenance, maintenanceCoverage } from './maintenance.util';

@Component({
  selector: 'app-maintenance-report-panel',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './maintenance-report-panel.component.html',
  styleUrl: './maintenance.scss'
})
export class MaintenanceReportPanelComponent {
  readonly from = input.required<string>();
  readonly to = input.required<string>();
  readonly lineId = input('');
  readonly scope = model<MaintenanceFilter>({});
  private readonly source = inject(MAINTENANCE_REPORT_SOURCE, { optional: true });
  readonly translation = inject(TranslationService);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly page = signal(1);
  private readonly requested = signal(0);
  private readonly scopedRows = signal<MaintenanceRecord[]>([]);
  private readonly perPage = 20;
  readonly rows = computed(() => filterMaintenance(this.scopedRows(), this.scope()));
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.rows().length / this.perPage)));
  readonly visible = computed(() => this.rows().slice((this.page()-1) * this.perPage, this.page() * this.perPage));
  readonly coverage = computed(() => maintenanceCoverage(this.rows()));
  readonly shifts = computed(() => [...new Map(this.scopedRows().map(r => [r.shiftId, r.shiftName]))]);
  readonly sessions = computed(() => {
    const shiftId = this.scope().shiftId;
    const rows = this.scopedRows().filter(r => !!r.sessionId && (!shiftId || r.shiftId === shiftId));
    return [...new Map(rows.map(r => [r.sessionId!, r.productionDate]))];
  });
  readonly repairers = repairerNames;
  readonly parts = partNames;

  constructor() {
    effect(onCleanup => {
      const from = this.from(), to = this.to(), lineId = this.lineId();
      this.requested();
      let active = true;
      onCleanup(() => { active = false; });
      void this.load(from, to, lineId, () => active);
    });
  }

  private async load(from: string, to: string, lineId: string, active: () => boolean): Promise<void> {
    this.scopedRows.set([]);
    this.page.set(1);
    this.error.set('');
    this.loading.set(true);
    try {
      const filter = maintenanceReportFilter({ startDate: from, endDate: to }, { lineId });
      if (!this.source) {
        this.error.set('setup');
        return;
      }
      const rows = filterMaintenance(await this.source.load(filter), filter);
      if (active()) this.scopedRows.set(rows.sort((a,b) => b.productionDate.localeCompare(a.productionDate)
        || b.reportedAt.localeCompare(a.reportedAt) || a.id.localeCompare(b.id)));
    } catch (error) {
      if (active()) this.error.set(errorKeys(error)[0]);
    } finally {
      if (active()) this.loading.set(false);
    }
  }

  readonly increment = (page: number) => page + 1;
  readonly decrement = (page: number) => page - 1;
  retry(): void { this.requested.update(value => value + 1); }
  selectShift(shiftId: string): void { this.scope.set({ shiftId, sessionId: '' }); this.page.set(1); }
  selectSession(sessionId: string): void { this.scope.update(scope => ({ ...scope, sessionId })); this.page.set(1); }
  t(key: string, params?: Record<string, string | number>): string { return this.translation.translate('maintenance.'+key, params); }
  time(timestamp: string | null): string {
    return timestamp ? new Date(timestamp).toLocaleString(this.translation.isArabic() ? 'ar-EG' : 'en-GB') : this.t('unknown');
  }
}
