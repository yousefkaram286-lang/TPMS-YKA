// ============================================================
// TPMS — Dashboard bilingual (EN/AR) presentation checks
// ------------------------------------------------------------
// Phase 1 i18n: confirms the Dashboard route is RTL-capable,
// catalogs are in sync, rendered labels flip at runtime without
// a reload, missing Arabic keys fall back to English, and KPI
// numbers / auth state are untouched by language switching.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { of, from, Subject, throwError } from 'rxjs';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';

import { DashboardComponent } from './dashboard.component';
import { DashboardService, DashboardLoadError, DashboardData, DashboardStats } from '../../core/services/dashboard.service';
import { TranslationService } from '../../core/services/translation.service';
import { ReportService } from '../../core/services/report.service';
import { AuthService } from '../../core/services/auth.service';
import { MatDialog } from '@angular/material/dialog';
import { LANGUAGE_STORAGE_KEY } from '../../core/i18n';
import { EN } from '../../core/i18n/en';
import { AR } from '../../core/i18n/ar';
import { routes } from '../../app.routes';
import { getDefaultOperationalDate } from '../../core/utils/date.util';
import { PermissionService } from '../../core/permissions/permission.service';

const EMPTY_DATA: DashboardData = {
  productions: [], sessions: [], materials: [], qualityTests: [],
  releases: [], products: [], shifts: [], lines: [], materialsMaster: [], unitCostsMaster: []
};

const FAKE_STATS: DashboardStats = {
  totalProduction: 1234, totalMixes: 56, qualitySamples: 20,
  qualityPassed: 16, qualityFailed: 4, passRate: 80, totalCost: 0, timeEfficiency: 92.5
};

class FakeDashboardService {
  getPresets() {
    return [
      { preset: 'yesterday', label: 'Operational Date' },
      { preset: 'today', label: 'Today' },
      { preset: 'last7', label: 'Last 7 Days' },
      { preset: 'last30', label: 'Last 30 Days' },
      { preset: 'thisMonth', label: 'This Month' },
      { preset: 'custom', label: 'Custom Range' }
    ];
  }
  localDateStr = (d: Date) => d.toISOString().substring(0, 10);
  buildDateRange = (preset: string, start?: string, end?: string) => {
    if (preset === 'yesterday') {
      const op = this.localDateStr(getDefaultOperationalDate());
      return { preset, startDate: op, endDate: op, label: 'Operational Date' };
    }
    return { preset, startDate: start ?? '', endDate: end ?? '', label: `${start ?? 'x'} → ${end ?? 'y'}` };
  };
  filterData = (data: DashboardData) => data;
  calcStats = () => ({ ...FAKE_STATS });
  buildProductionTrend = () => [];
  buildProductionByProduct = () => [];
  buildMaterialAggregates = () => [];
  buildQualityTrend = () => [];
  buildProductPerformance = () => [];
  buildLineStatus = () => [];
  buildAlerts = () => [];
  buildRecentActivities = () => [];
  loadAll = () => of(EMPTY_DATA);
}

describe('DashboardComponent i18n', () => {
  const originalLang = document.documentElement.lang;
  const originalDir = document.documentElement.dir;

  beforeEach(() => {
    try {
      localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    } catch {
      // ignore storage failures
    }
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, DashboardComponent],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },

        { provide: DashboardService, useClass: FakeDashboardService },
        { provide: AuthService, useValue: { isAdmin: () => true } },
        { provide: ReportService, useValue: {} },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
      ],
    });
  });

  afterEach(() => {
    document.documentElement.setAttribute('lang', originalLang);
    document.documentElement.setAttribute('dir', originalDir);
  });

  it('marks the Dashboard route as RTL-capable for Arabic', () => {
    const dashboardRoute = routes
      .filter(r => !!r.component)
      .flatMap(r => (r as any).children ?? [r])
      .find((r: any) => r.path === 'dashboard');
    expect(dashboardRoute?.data).toEqual({ rtl: true });
  });

  it('keeps every dashboard.* catalog key in sync between English and Arabic', () => {
    const enKeys = Object.keys(EN).filter(k => k.startsWith('dashboard.'));
    expect(enKeys.length).toBeGreaterThan(0);
    for (const key of enKeys) {
      expect(AR[key]).toBeDefined();
      expect(AR[key]).not.toBe('');
    }
    // No Arabic-only dashboard keys that English lacks.
    const arKeys = Object.keys(AR).filter(k => k.startsWith('dashboard.'));
    for (const key of arKeys) {
      expect(EN[key]).toBeDefined();
    }
  });

  it('renders English labels from the catalog', async () => {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Dashboard');
    expect(text).toContain('Operational Date');
    expect(text).toContain('Operational Production');
    expect(text).toContain('Last 7 Days');
  });

  it('switches to Today explicitly and renders the Today KPI labels', async () => {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const comp = fixture.componentInstance;
    comp.selectPreset('today');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain("Today's Production");
    expect(text).toContain("Today's Mixes");
  });

  it('renders Arabic labels at runtime after switching language (no reload)', async () => {
    const translation = TestBed.inject(TranslationService);
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    translation.setLanguage('ar');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('لوحة التحكم');
    expect(text).toContain('تاريخ التشغيل');
    expect(text).toContain('إنتاج التشغيل');
    expect(text).toContain('آخر 7 أيام');

    fixture.componentInstance.selectPreset('today');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('إنتاج اليوم');
  });

  it('falls back to English when an Arabic dashboard key is missing', () => {
    const translation = TestBed.inject(TranslationService);
    translation.setLanguage('ar');
    const key = 'dashboard.kpi.unitPieces';
    expect(AR[key]).toBeTruthy();
    delete AR[key];
    try {
      expect(translation.translate(key)).toBe(EN[key]);
    } finally {
      AR[key] = 'قطعة';
    }
  });

  it('leaves KPI numbers intact across language switches', async () => {
    const translation = TestBed.inject(TranslationService);
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const before = fixture.componentInstance.stats.totalProduction;
    expect(before).toBe(1234);

    translation.setLanguage('ar');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.stats.totalProduction).toBe(1234);
    expect(fixture.nativeElement.textContent).toContain('1,234');
    expect(fixture.componentInstance.stats.qualityPassed).toBe(FAKE_STATS.qualityPassed);
  });

  it('preserves auth/business state across language switches', async () => {
    const translation = TestBed.inject(TranslationService);
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.isAdmin()).toBe(true);
    expect(fixture.componentInstance.datePreset).toBe('yesterday');

    translation.setLanguage('ar');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.isAdmin()).toBe(true);
    expect(fixture.componentInstance.datePreset).toBe('yesterday');
    expect(fixture.componentInstance.loading).toBe(false);
    expect(fixture.componentInstance.error).toBe(false);
  });

  it('defaults the selected operational day to YESTERDAY (Local Plant Calendar Date − 1)', async () => {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const comp = fixture.componentInstance;

    expect(comp.datePreset).toBe('yesterday');
    expect(comp.currentRange?.preset).toBe('yesterday');
    expect(comp.currentRange?.startDate).toBe(comp.currentRange?.endDate);
    expect(comp.currentRange?.startDate)
      .toBe((TestBed.inject(DashboardService) as unknown as FakeDashboardService)
        .localDateStr(getDefaultOperationalDate()));
  });
});
describe('Dashboard delayed loading', () => {
  let pending: Subject<DashboardData>;
  let service: FakeDashboardService;
  beforeEach(() => {
    pending = new Subject<DashboardData>();
    service = new FakeDashboardService();
    service.loadAll = () => pending.asObservable();
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, DashboardComponent],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },

        { provide: DashboardService, useValue: service },
        { provide: AuthService, useValue: { isAdmin: () => true } },
        { provide: ReportService, useValue: {} },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } }
      ]
    });
  });
  it('queues the latest preset and custom dates until the snapshot arrives', () => {
    const filter = spyOn(service, 'filterData').and.callThrough();
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    const comp = fixture.componentInstance;
    expect(() => {
      comp.selectPreset('today');
      comp.selectPreset('last7');
      comp.customStart = '2026-08-01';
      comp.customEnd = '2026-08-17';
      comp.applyCustomRange();
    }).not.toThrow();
    expect(filter).not.toHaveBeenCalled();
    expect(comp.loading).toBeTrue();
    comp.openReportDialog();
    expect(TestBed.inject(MatDialog).open).not.toHaveBeenCalled();
    pending.next(EMPTY_DATA);
    expect(comp.loading).toBeFalse();
    expect(filter).toHaveBeenCalledTimes(1);
    expect(comp.currentRange?.startDate).toBe('2026-08-01');
    expect(comp.currentRange?.endDate).toBe('2026-08-17');
    expect(comp.stats.totalProduction).toBe(1234);
    fixture.destroy();
  });

  it('drops a response from a load the user has already replaced', () => {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    const comp = fixture.componentInstance;
    const superseded = pending;
    pending = new Subject<DashboardData>();
    comp.selectPreset('last30');
    expect(comp.loading).toBeTrue();
    // The first load answers after the user moved on: it must not paint anything.
    superseded.next(EMPTY_DATA);
    expect(comp.loading).toBeTrue();
    expect(comp.error).toBeFalse();
    pending.next(EMPTY_DATA);
    expect(comp.loading).toBeFalse();
    expect(comp.stats.totalProduction).toBe(1234);
    fixture.destroy();
  });

  it('shows translated resource errors, suppresses totals, and retries successfully', async () => {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    pending.error(new DashboardLoadError('materials', {code:'42501'}));
    // The failure is applied in a microtask so it lands after the change-detection
    // pass that was running when it arrived; the component then renders it itself.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fixture.componentInstance.error).toBeTrue();
    expect(fixture.nativeElement.querySelector('.dashboard-content')).toBeNull();
    TestBed.inject(TranslationService).setLanguage('en');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('material records');
    expect(fixture.nativeElement.textContent).toContain('Access was denied');
    TestBed.inject(TranslationService).setLanguage('ar');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('سجلات الخامات');
    expect(fixture.nativeElement.textContent).toContain('رفضت قاعدة البيانات');
    pending = new Subject<DashboardData>();
    fixture.componentInstance.load();
    pending.next(EMPTY_DATA);
    fixture.detectChanges();
    expect(fixture.componentInstance.error).toBeFalse();
    expect(fixture.componentInstance.loading).toBeFalse();
    fixture.destroy();
  });


  it('preserves custom selection and latest pending range when a responsive outlet recreates the Dashboard', () => {
    const first = TestBed.createComponent(DashboardComponent);
    first.detectChanges();
    first.componentInstance.customStart = '2026-08-03';
    first.componentInstance.customEnd = '2026-08-21';
    first.componentInstance.applyCustomRange();
    first.destroy();
    const next = TestBed.createComponent(DashboardComponent);
    next.detectChanges();
    expect(next.componentInstance.datePreset).toBe('custom');
    expect(next.componentInstance.customStart).toBe('2026-08-03');
    expect(next.componentInstance.customEnd).toBe('2026-08-21');
    pending.next(EMPTY_DATA);
    expect(next.componentInstance.currentRange?.startDate).toBe('2026-08-03');
    expect(next.componentInstance.currentRange?.endDate).toBe('2026-08-21');
    next.destroy();
  });

  it('preserves a preset across component recreation', () => {
    const first = TestBed.createComponent(DashboardComponent);
    first.detectChanges();
    first.componentInstance.selectPreset('last30');
    first.destroy();
    const next = TestBed.createComponent(DashboardComponent);
    next.detectChanges();
    expect(next.componentInstance.datePreset).toBe('last30');
    next.destroy();
  });

  it('cancels pending loads on retry and component destruction', () => {
    const first = pending;
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    pending = new Subject<DashboardData>();
    fixture.componentInstance.load();
    first.next(EMPTY_DATA);
    expect(fixture.componentInstance.loading).toBeTrue();
    fixture.destroy();
    expect(pending.observed).toBeFalse();
    expect(() => pending.next(EMPTY_DATA)).not.toThrow();
  });
});


describe('Dashboard failure shapes', () => {
  // Each shape is delivered and then the DOM is read WITHOUT calling
  // fixture.detectChanges: the component itself has to make the failure visible.
  // The old spec called detectChanges after injecting the error, which hid the gap.
  let logoutSpy: jasmine.Spy;

  function resetLogoutSpy() { logoutSpy = jasmine.createSpy('logout').and.returnValue(Promise.resolve()); }
  function build(loadAll: () => any) {
    resetLogoutSpy();
    const service = new FakeDashboardService();
    (service as any).loadAll = loadAll;
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, DashboardComponent],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },
        { provide: DashboardService, useValue: service },
        { provide: AuthService, useValue: { isAdmin: () => true, logout: logoutSpy } },
        { provide: ReportService, useValue: {} },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } }
      ]
    });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    return fixture;
  }

  const settle = () => new Promise(resolve => setTimeout(resolve, 20));

  function expectFailureShown(fixture: any) {
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.loading-state')).toBeNull();
    expect(element.querySelector('.error-state')).not.toBeNull();
    const retry = [...element.querySelectorAll('button')].find(b => /retry|إعادة/i.test((b as HTMLElement).innerText));
    expect(retry).toBeDefined();
    // A failed snapshot is not an empty factory: the totals stay off the screen.
    expect(element.querySelector('.dashboard-content')).toBeNull();
  }

  it('shows the error for a synchronous Observable error', async () => {
    const fixture = build(() => throwError(() => new DashboardLoadError('materials', { code: '42501' })));
    await settle();
    expectFailureShown(fixture);
    fixture.destroy();
  });

  it('shows the error for a rejected promise', async () => {
    // Rejected after subscription, so the rejection is delivered to the component
    // rather than escaping as an unhandled promise rejection and aborting the run.
    const fixture = build(() => from(new Promise((_, reject) => setTimeout(
      () => reject(new DashboardLoadError('releases', { code: 'PGRST' })), 0))));
    await settle();
    expectFailureShown(fixture);
    fixture.destroy();
  });

  it('shows the error for a failure that arrives late', async () => {
    const late = new Subject<DashboardData>();
    const fixture = build(() => late.asObservable());
    await settle();
    expect(fixture.componentInstance.loading).toBeTrue();
    late.error(new DashboardLoadError('qualityTests', { code: 'ETIMEDOUT' }));
    await settle();
    expectFailureShown(fixture);
    fixture.destroy();
  });

  it('does not turn a failed read into an empty dashboard', async () => {
    // A 403, not a 401: an expired session signs out instead of showing the surface, so
    // 401 no longer reaches this state (see the sign-out spec below).
    const fixture = build(() => throwError(() => new DashboardLoadError('productions', { code: '403' })));
    await settle();
    const comp = fixture.componentInstance;
    expect(comp.error).toBeTrue();
    expect(comp.loading).toBeFalse();
    expect((comp as any).dataReady).toBeFalse();
    fixture.destroy();
  });

  // IV-05: the failure shapes a real deployment produces, each delivered and then read
  // from the DOM without any further interaction. 401 and 403 arrive as a PostgREST
  // status, a network failure arrives as a TypeError, and a slow query arrives after the
  // page has already painted.
  // 401 is not here: an expired session signs out instead of offering Retry, and the
  // spec below pins that. These are the shapes that keep the error surface.
  const SHAPES: { name: string; cause: any; reason: 'permission' | 'connection' | 'query' }[] = [
    { name: '403 forbidden', cause: { status: 403 }, reason: 'permission' },
    { name: 'network failure', cause: new TypeError('Failed to fetch'), reason: 'connection' },
    { name: 'query failure', cause: { code: '57014', message: 'statement timeout' }, reason: 'query' }
  ];

  for (const shape of SHAPES) {
    it(`shows the message and Retry for a ${shape.name} with no extra interaction`, async () => {
      const fixture = build(() => throwError(() => new DashboardLoadError('materials', shape.cause)));
      await settle();
      expectFailureShown(fixture);
      expect(fixture.componentInstance.loadError?.reason).withContext(shape.name).toBe(shape.reason);
      const message = (fixture.nativeElement.querySelector('.error-state') as HTMLElement).innerText.trim();
      expect(message.length).withContext(shape.name).toBeGreaterThan(0);
      fixture.destroy();
    });
  }

  it('tells the user something different for a permission failure than for a network failure', async () => {
    const forbidden = build(() => throwError(() => new DashboardLoadError('materials', { status: 403 })));
    await settle();
    const forbiddenText = forbidden.componentInstance.errorDescription;
    forbidden.destroy();
    // A second build() needs a fresh module: TestBed refuses to be reconfigured once
    // the module has been instantiated.
    TestBed.resetTestingModule();

    const offline = build(() => throwError(() => new DashboardLoadError('materials', new TypeError('Failed to fetch'))));
    await settle();
    const offlineText = offline.componentInstance.errorDescription;
    offline.destroy();

    expect(forbiddenText.length).toBeGreaterThan(0);
    expect(forbiddenText).not.toBe(offlineText);
  });

  it('signs out on an expired session and offers no Retry (approved 401 behaviour)', async () => {
    // 401 is an authentication flow, not a data failure: the session cannot come back
    // by retrying, so the user is sent to Login and nothing from the old session stays
    // on screen.
    const fixture = build(() => throwError(() => new DashboardLoadError('materials', { status: 401 })));
    await settle();
    const element: HTMLElement = fixture.nativeElement;
    expect(logoutSpy).toHaveBeenCalled();
    expect(element.querySelector('.error-state')).toBeNull();
    expect(element.querySelector('.dashboard-content')).toBeNull();
    expect(fixture.componentInstance.error).toBeFalse();
    expect((fixture.componentInstance as any).dataReady).toBeFalse();
    fixture.destroy();
  });

  it('recovers on one click of Retry and shows the data', async () => {
    let attempt = 0;
    const fixture = build(() => (++attempt === 1
      ? throwError(() => new DashboardLoadError('materials', { status: 403 }))
      : of(EMPTY_DATA)));
    await settle();
    expectFailureShown(fixture);

    const retry = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')]
      .find(button => /retry|إعادة/i.test((button as HTMLElement).innerText)) as HTMLElement;
    retry.click();  // the only interaction: one click on Retry
    await settle();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.error-state')).toBeNull();
    expect(element.querySelector('.dashboard-content')).not.toBeNull();
    fixture.destroy();
  });
});
