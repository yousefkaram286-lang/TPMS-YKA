import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { buildNotifications, NotificationSource } from './notification.service';
import { AuthService } from '../services/auth.service';
import { PermissionService } from '../permissions/permission.service';
import { QualityService } from '../services/quality.service';
import { MaterialsService } from '../services/materials.service';
import { MaterialService } from '../services/material.service';
import { ProductService } from '../services/product.service';
import { UnitCostService } from '../services/unit-cost.service';
import { NotificationService } from './notification.service';
import { NOTIFICATION_READ_KEY } from './notification.model';
import { of, throwError } from 'rxjs';

const recent = new Date();
recent.setDate(recent.getDate() - 1);
const recentIso = `${recent.getFullYear()}-${`${recent.getMonth() + 1}`.padStart(2, '0')}-${`${recent.getDate()}`.padStart(2, '0')}`;

const source: NotificationSource = {
  tests: [
    { id: 't1', testDate: recentIso, productName: 'Solid Block', productId: 'p1',
      samples: [{ compressionResult: 'PASS' }, { compressionResult: 'FAIL' }] } as never,
    { id: 't2', testDate: '2020-01-01', productName: 'Old', productId: 'p2',
      samples: [{ compressionResult: 'FAIL' }] } as never,
  ],
  records: [
    { id: 'r1', date: recentIso, materials: [{ materialId: 'm1', materialName: 'Cement', actualQuantity: null }] } as never,
  ],
  products: [
    { id: 'p1', name: 'Solid Block', active: true, productArea: 100, standardStrength: 50 } as never,
    { id: 'p2', name: 'Hollow Block', active: true } as never,
  ],
  materials: [
    { id: 'm1', name: 'Cement', active: true } as never,
    { id: 'm2', name: 'Sand', active: false } as never,
  ],
  costs: [],
  since: recentIso,
};

describe('buildNotifications', () => {
  it('raises an alert for a recent failed test and ignores an old one', () => {
    const list = buildNotifications(source);
    const quality = list.filter((n) => n.kind === 'qualityFailure');
    expect(quality.length).toBe(1);
    expect(quality[0].id).toBe('qualityFailure:t1');
    expect(quality[0].severity).toBe('error');
  });

  it('raises an alert for an active material with no unit cost, not for an inactive one', () => {
    const list = buildNotifications(source);
    const costs = list.filter((n) => n.kind === 'missingUnitCost');
    expect(costs.length).toBe(1);
    expect(costs[0].subject).toBe('Cement');
  });

  it('raises an alert for a product that cannot be judged', () => {
    const list = buildNotifications(source);
    const products = list.filter((n) => n.kind === 'missingProductStandard');
    expect(products.map((p) => p.subject)).toEqual(['Hollow Block']);
  });

  it('raises an alert for a quantity nobody entered', () => {
    const list = buildNotifications(source);
    expect(list.filter((n) => n.kind === 'unrecordedQuantity').length).toBe(1);
  });

  it('returns nothing when the records are clean', () => {
    const clean: NotificationSource = {
      tests: [], records: [], products: [], materials: [], costs: [], since: '2025-12-01',
    };
    expect(buildNotifications(clean).length).toBe(0);
  });
});

class FakeAuth {
  readonly role = signal<'Admin' | 'User' | null>('User');
  readonly userRole = this.role.asReadonly();
}

describe('NotificationService', () => {
  afterEach(() => localStorage.removeItem(NOTIFICATION_READ_KEY));

  beforeEach(() => {
    localStorage.removeItem(NOTIFICATION_READ_KEY);
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: new FakeAuth() },
        { provide: QualityService, useValue: { getAll: () => of(source.tests) } },
        { provide: MaterialsService, useValue: { getAll: () => of(source.records) } },
        { provide: MaterialService, useValue: { getAll: () => of(source.materials) } },
        { provide: ProductService, useValue: { getAll: () => of(source.products) } },
        { provide: UnitCostService, useValue: { getAll: () => of([]) } },
      ],
    });
  });

  it('hides alerts whose screen the role may not open', () => {
    const service = TestBed.inject(NotificationService);
    service.refresh();
    const kinds = service.visible().map((n) => n.kind);
    expect(kinds).not.toContain('missingUnitCost');
    expect(kinds).not.toContain('missingProductStandard');
    expect(kinds).toContain('qualityFailure');
    expect(TestBed.inject(PermissionService).can('settings:view')).toBe(false);
  });

  it('reports a failed source as a failure, not as "no alerts"', () => {
    const service = TestBed.inject(NotificationService);
    (TestBed.inject(QualityService) as any).getAll = () => throwError(() => new Error('network down'));

    service.refresh();

    expect(service.failed()).toBeTrue();
    expect(service.loading()).toBeFalse();
  });

  it('counts unread alerts and remembers what was read', () => {
    const service = TestBed.inject(NotificationService);
    service.refresh();
    const before = service.unreadCount();
    expect(before).toBeGreaterThan(0);
    service.markAllRead();
    expect(service.unreadCount()).toBe(0);
    expect(JSON.parse(localStorage.getItem(NOTIFICATION_READ_KEY) as string).length).toBe(before);
  });
});
