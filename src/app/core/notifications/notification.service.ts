// ============================================================
// TPMS — Notification Service
// Builds the list from stored records on demand, hides what the
// signed-in role may not see, and remembers what has been read.
// ============================================================

import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { QualityService } from '../services/quality.service';
import { MaterialsService } from '../services/materials.service';
import { ProductService } from '../services/product.service';
import { UnitCostService } from '../services/unit-cost.service';
import { PermissionService } from '../permissions/permission.service';
import { AppNotification, NOTIFICATION_READ_KEY } from './notification.model';
import { QualityTest } from '../models/quality-test.model';
import { MaterialRecord } from '../models/material-record.model';
import { Product } from '../models/product.model';
import { Material } from '../models/material.model';
import { UnitCost } from '../models/unit-cost.model';
import { MaterialService } from '../services/material.service';

/** Only the recent past matters for an operational alert. */
const LOOKBACK_DAYS = 30;

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private qualityService = inject(QualityService);
  private materialsService = inject(MaterialsService);
  private materialMasterService = inject(MaterialService);
  private productService = inject(ProductService);
  private unitCostService = inject(UnitCostService);
  private permissions = inject(PermissionService);

  private readonly all = signal<AppNotification[]>([]);
  private readonly readIds = signal<ReadonlySet<string>>(this.loadReadIds());
  readonly loading = signal(false);
  readonly failed = signal(false);

  /** Everything the current role is allowed to see. */
  readonly visible = computed<readonly AppNotification[]>(() =>
    this.all().filter((notification) => this.permissions.can(notification.permission))
  );

  readonly unreadCount = computed<number>(
    () => this.visible().filter((notification) => !this.readIds().has(notification.id)).length
  );

  isRead(notification: AppNotification): boolean {
    return this.readIds().has(notification.id);
  }

  /** Reloads the alerts from the stored records. */
  refresh(): void {
    this.loading.set(true);
    this.failed.set(false);
    // A source that fails must not be reported as "nothing to alert about":
    // an empty list is a claim about the plant's records, so a failed read
    // turns on the failure state instead of quietly contributing nothing.
    let failedSources = 0;
    const guard = <T>(source: Observable<T[]>) =>
      source.pipe(catchError(() => { failedSources++; return of([] as T[]); }));

    forkJoin({
      tests: guard(this.qualityService.getAll()),
      records: guard(this.materialsService.getAll()),
      products: guard(this.productService.getAll()),
      materials: guard(this.materialMasterService.getAll()),
      costs: guard(this.unitCostService.getAll()),
    }).subscribe({
      next: (data) => {
        this.all.set(
          buildNotifications({
            tests: data.tests,
            records: data.records,
            products: data.products,
            materials: data.materials,
            costs: data.costs,
            since: isoDaysAgo(LOOKBACK_DAYS),
          })
        );
        this.failed.set(failedSources > 0);
        this.loading.set(false);
      },
      error: () => {
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  markRead(notification: AppNotification): void {
    const next = new Set(this.readIds());
    next.add(notification.id);
    this.persist(next);
  }

  markAllRead(): void {
    const next = new Set(this.readIds());
    for (const notification of this.visible()) next.add(notification.id);
    this.persist(next);
  }

  private persist(ids: Set<string>): void {
    this.readIds.set(ids);
    try {
      localStorage.setItem(NOTIFICATION_READ_KEY, JSON.stringify([...ids]));
    } catch {
      // A browser that refuses storage still gets a working in-memory list.
    }
  }

  private loadReadIds(): ReadonlySet<string> {
    try {
      const raw = localStorage.getItem(NOTIFICATION_READ_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : []);
    } catch {
      return new Set<string>();
    }
  }
}

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export interface NotificationSource {
  tests: QualityTest[];
  records: MaterialRecord[];
  products: Product[];
  materials: Material[];
  costs: UnitCost[];
  /** Oldest date (YYYY-MM-DD) still worth alerting on. */
  since: string;
}

/** Pure: turns stored records into alerts. No record, no alert. */
export function buildNotifications(source: NotificationSource): AppNotification[] {
  const notifications: AppNotification[] = [];

  // 1. A quality test with at least one failed sample.
  for (const test of source.tests) {
    const date = test.testDate || test.date;
    if (!date || date < source.since) continue;
    const failed = (test.samples ?? []).filter((s) => s.compressionResult === 'FAIL').length;
    if (failed === 0) continue;
    notifications.push({
      id: `qualityFailure:${test.id}`,
      kind: 'qualityFailure',
      severity: 'error',
      titleKey: 'notifications.qualityFailure',
      subject: `${test.productName || test.productId} · ${date} · ${failed}`,
      route: '/quality',
      permission: 'quality:view',
    });
  }

  // 2. An active material with no unit cost configured.
  const priced = new Set(source.costs.map((cost) => cost.materialId));
  for (const material of source.materials) {
    if (!material.active || priced.has(material.id)) continue;
    notifications.push({
      id: `missingUnitCost:${material.id}`,
      kind: 'missingUnitCost',
      severity: 'warning',
      titleKey: 'notifications.missingUnitCost',
      subject: material.name,
      route: '/settings/unit-costs',
      permission: 'settings:view',
    });
  }

  // 3. An active product that cannot be judged: no face area, no compression standard.
  for (const product of source.products) {
    if (!product.active) continue;
    if (product.productArea && product.standardStrength) continue;
    notifications.push({
      id: `missingProductStandard:${product.id}`,
      kind: 'missingProductStandard',
      severity: 'warning',
      titleKey: 'notifications.missingProductStandard',
      subject: product.name,
      route: '/settings/products',
      permission: 'settings:view',
    });
  }

  // 4. A material record from the window with a quantity nobody entered.
  for (const record of source.records) {
    if (!record.date || record.date < source.since) continue;
    const unrecorded = (record.materials ?? []).filter(
      (item) => item.actualQuantity === null || item.actualQuantity === undefined
    );
    if (unrecorded.length === 0) continue;
    notifications.push({
      id: `unrecordedQuantity:${record.id}`,
      kind: 'unrecordedQuantity',
      severity: 'info',
      titleKey: 'notifications.unrecordedQuantity',
      subject: `${record.date} · ${unrecorded.map((i) => i.materialName).join(', ')}`,
      route: '/materials',
      permission: 'materials:view',
    });
  }

  // Newest first where a date is in the subject; stable otherwise.
  return notifications.sort((a, b) => a.id.localeCompare(b.id));
}
