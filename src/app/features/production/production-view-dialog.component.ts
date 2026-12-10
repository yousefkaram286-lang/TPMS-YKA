import { Component, Inject, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { MatDialogRef, MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';
import { TranslationService } from '../../core/services/translation.service';
import { Production } from '../../core/models/production.model';
import { ProductionSession, ProductionDowntimeEvent } from '../../core/models/production-session.model';
import { ProductionUtil } from '../../core/utils/production.util';
import { TrolleyUtil } from '../../core/utils/trolley.util';

export interface ProductionViewDialogData {
  record: Production;
  session: ProductionSession | null;
  productName: string;
  lineName: string;
  shiftName: string;
}

@Component({
    selector: 'app-production-view-dialog',
    imports: [CommonModule, MatDialogModule, MatButtonModule, MatIconModule, StatusBadgeComponent],
    template: `
    <div class="dialog-wrapper tpms-dir" [attr.dir]="translation.dir()">
      <h2 mat-dialog-title class="dialog-title">
        <mat-icon class="title-icon">precision_manufacturing</mat-icon>
        {{ translation.translate('production.view.title') }}
      </h2>

      <mat-dialog-content class="dialog-content">

        <!-- Section A: Production Information -->
        <div class="section">
          <div class="section-label">{{ translation.translate('production.view.section.info') }}</div>
          <div class="details-grid">
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.date') }}</span>
              <span class="detail-value">{{ data.record.date | date:'mediumDate' }}</span>
            </div>
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.shift') }}</span>
              <span class="detail-value">{{ data.shiftName }}</span>
            </div>
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.line') }}</span>
              <span class="detail-value">{{ data.lineName }}</span>
            </div>
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.supervisor') }}</span>
              <span class="detail-value">{{ data.record.supervisor }}</span>
            </div>
          </div>
        </div>

        <!-- Section B: Production Output -->
        <div class="section">
          <div class="section-label">{{ translation.translate('production.view.section.output') }}</div>
          <div class="details-grid">
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.product') }}</span>
              <span class="detail-value font-medium">{{ data.productName }}</span>
            </div>
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.piecesPerPress') }}</span>
              <span class="detail-value">{{ data.record.piecesPerPress }}</span>
            </div>
            <div class="detail-item" *ngIf="showTrolleyData">
              <span class="detail-label">{{ translation.translate('production.view.trolleys') }}</span>
              <span class="detail-value">{{ data.record.trolleyCount }}</span>
            </div>
            <div class="detail-item" *ngIf="showTrolleyData">
              <span class="detail-label">{{ translation.translate('production.view.pressesPerTrolley') }}</span>
              <span class="detail-value">{{ data.record.pressesPerTrolley }}</span>
            </div>
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.presses') }}</span>
              <span class="detail-value">{{ data.record.presses }}</span>
            </div>
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.produced') }}</span>
              <span class="detail-value produced-value">{{ data.record.produced | number }}</span>
            </div>
            <div class="detail-item" *ngIf="data.session && data.session.releasedOutput != null">
              <span class="detail-label">{{ translation.translate('production.view.releasedOutput') }}</span>
              <span class="detail-value released-value">{{ data.session.releasedOutput | number }}</span>
            </div>
          </div>
        </div>

        <!-- Section C: Overtime (if session exists) -->
        <div class="section" *ngIf="data.session">
          <div class="section-label">{{ translation.translate('production.view.section.overtime') }}</div>
          <div class="details-grid">
            <div class="detail-item">
              <span class="detail-label">{{ translation.translate('production.view.section.overtime') }}</span>
              <div class="detail-value">
                <app-status-badge
                  [label]="data.session.overtime ? translation.translate('production.view.overtimeYes') : translation.translate('production.view.overtimeNo')"
                  [variant]="data.session.overtime ? 'warning' : 'neutral'"
                  size="sm">
                </app-status-badge>
              </div>
            </div>
            <div class="detail-item" *ngIf="data.session.overtime">
              <span class="detail-label">{{ translation.translate('production.view.overtimeHours') }}</span>
              <span class="detail-value">{{ data.session.overtimeHours }} {{ translation.translate('production.unit.hrs') }}</span>
            </div>
          </div>
        </div>

        <!-- Section D: Downtime Events -->
        <div class="section"
          *ngIf="data.session && (hasDowntimeEvents || (data.session.dailyLineTime && data.session.dailyLineTime.length > 0))">
          <div class="section-label">{{ translation.translate('production.view.section.downtime') }}</div>
          <div class="line-time-list">
            <div class="line-time-entry"
              *ngFor="let event of downtimeEventsForDisplay"
              [class.has-downtime]="event.durationMinutes > 0">
              <div class="entry-line-name">
                <mat-icon class="entry-icon">schedule</mat-icon>
                {{ event.durationMinutes }} {{ translation.translate('production.unit.min') }}{{ data.lineName ? (' — ' + data.lineName) : '' }}
              </div>
              <div class="entry-details">
                <div class="entry-detail" *ngIf="event.reason">
                  <span class="entry-label">{{ translation.translate('production.view.reason') }}</span>
                  <span class="entry-val">{{ event.reason }}</span>
                </div>
                <div class="entry-detail" *ngIf="event.notes">
                  <span class="entry-label">{{ translation.translate('production.view.notes') }}</span>
                  <span class="entry-val notes-val">{{ event.notes }}</span>
                </div>
                <div class="entry-detail no-events" *ngIf="event.durationMinutes === 0 && !event.reason && !event.notes">
                  {{ translation.translate('production.view.noDowntime') }}
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Session Notes -->
        <div class="section" *ngIf="data.session?.notes">
          <div class="section-label">{{ translation.translate('production.view.section.notes') }}</div>
          <p class="notes-text">{{ data.session!.notes }}</p>
        </div>

        <!-- No session data for legacy records -->
        <div class="legacy-notice" *ngIf="!data.session">
          <mat-icon>info</mat-icon>
          <span>{{ translation.translate('production.view.legacyNotice') }}</span>
        </div>

      </mat-dialog-content>

      <mat-dialog-actions align="end">
        <button mat-button mat-dialog-close>{{ translation.translate('production.view.close') }}</button>
      </mat-dialog-actions>
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dialog-wrapper { min-width: 520px; max-width: 700px; }

    .dialog-title {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--text-lg) !important;
      font-weight: var(--weight-semibold) !important;
      color: var(--text-primary) !important;
      margin: 0 !important;
      padding: var(--space-5) var(--space-6) !important;
    }

    .title-icon {
      color: var(--primary);
      font-size: 22px;
      width: 22px;
      height: 22px;
    }

    .dialog-content {
      padding: 0 var(--space-6) var(--space-4) !important;
      display: flex;
      flex-direction: column;
      gap: var(--space-5);
    }

    .section {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
    }

    .section-label {
      font-size: var(--text-xs);
      font-weight: var(--weight-semibold);
      color: var(--text-tertiary);
      text-transform: uppercase;
      letter-spacing: 0.08em;
      padding-bottom: var(--space-2);
      border-bottom: 1px solid var(--border-subtle);
    }

    .details-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      gap: var(--space-3) var(--space-4);
    }

    .detail-item {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .detail-label {
      font-size: var(--text-xs);
      color: var(--text-secondary);
      font-weight: var(--weight-medium);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .detail-value {
      font-size: var(--text-sm);
      color: var(--text-primary);
    }

    .font-medium { font-weight: var(--weight-medium); }

    .produced-value {
      font-weight: var(--weight-semibold);
      color: var(--primary);
    }

    .released-value {
      font-weight: var(--weight-semibold);
      color: var(--success, #16a34a);
    }

    /* Line Time */
    .line-time-list {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
    }

    .line-time-entry {
      background: var(--surface-alt);
      border-radius: var(--radius-md);
      padding: var(--space-3) var(--space-4);
      border: 1px solid var(--border-subtle);

      &.has-downtime {
        border-color: rgba(245, 158, 11, 0.3);
        background: var(--warning-light, rgba(245, 158, 11, 0.05));
      }
    }

    .entry-line-name {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);
      color: var(--text-primary);
      margin-bottom: var(--space-2);
    }

    .entry-icon {
      font-size: 16px;
      width: 16px;
      height: 16px;
      color: var(--text-tertiary);
    }

    .entry-details {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2) var(--space-4);
    }

    .entry-detail {
      display: flex;
      align-items: center;
      gap: var(--space-1);
    }

    .entry-label {
      font-size: var(--text-xs);
      color: var(--text-tertiary);
      font-weight: var(--weight-medium);
    }

    .entry-val {
      font-size: var(--text-xs);
      color: var(--text-primary);
    }

    .overtime-val {
      color: var(--primary);
      font-weight: var(--weight-medium);
    }

    .downtime-val {
      color: var(--warning-dark, #b45309);
      font-weight: var(--weight-medium);
    }

    .notes-val {
      font-style: italic;
    }

    .no-events {
      color: var(--text-tertiary);
      font-style: italic;
    }

    .notes-text {
      font-size: var(--text-sm);
      color: var(--text-primary);
      background: var(--surface-alt);
      padding: var(--space-3) var(--space-4);
      border-radius: var(--radius-md);
      margin: 0;
      line-height: 1.6;
      border: 1px solid var(--border-subtle);
    }

    .legacy-notice {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding: var(--space-3) var(--space-4);
      background: var(--surface-alt);
      border-radius: var(--radius-md);
      color: var(--text-secondary);
      font-size: var(--text-sm);
      border: 1px solid var(--border-subtle);

      mat-icon { font-size: 18px; width: 18px; height: 18px; color: var(--text-tertiary); }
    }

    /* ── RTL Overrides ────────────────────────────── */
    .tpms-dir[dir="rtl"] .section-label,
    .tpms-dir[dir="rtl"] .detail-label {
      text-transform: none;
      letter-spacing: 0;
    }
  `]
})
export class ProductionViewDialogComponent {
  readonly translation = inject(TranslationService);

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: ProductionViewDialogData,
    private dialogRef: MatDialogRef<ProductionViewDialogComponent>
  ) {}

  /**
   * Trolley detail is shown only for records that actually carry it.
   * A historical Line 1 / Line 2 record without a stored trolley count is
   * displayed exactly as before — no trolley value is inferred for it.
   */
  get showTrolleyData(): boolean {
    return TrolleyUtil.hasTrolleyData(this.data.record);
  }

  /**
   * Downtime events for display. New sessions carry granular events; historical
   * scalar-only sessions fall back to the legacy per-line aggregate.
   */
  get downtimeEventsForDisplay(): ProductionDowntimeEvent[] {
    const session = this.data.session;
    if (!session) return [];
    if (session.downtimeEvents && session.downtimeEvents.length > 0) {
      return session.downtimeEvents;
    }
    if (session.dailyLineTime && session.dailyLineTime.length > 0) {
      return session.dailyLineTime
        .filter(lt => lt.downtimeMinutes > 0)
        .map(lt => ({
          durationMinutes: lt.downtimeMinutes,
          reason: lt.downtimeReason || '',
          notes: lt.notes || ''
        }));
    }
    return [];
  }

  get hasDowntimeEvents(): boolean {
    return this.downtimeEventsForDisplay.length > 0;
  }

  get totalDowntimeMinutes(): number {
    return ProductionUtil.sumDowntime(this.downtimeEventsForDisplay);
  }
}
