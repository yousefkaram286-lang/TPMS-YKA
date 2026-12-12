import { TestBed } from '@angular/core/testing';
import { MaintenanceReportPanelComponent } from './maintenance-report-panel.component';
import { MAINTENANCE_REPORT_SOURCE } from './maintenance-report';
import { maintenanceFixture, maintenanceFixtures } from './testing/maintenance-fixtures';
import { MaintenanceError } from './maintenance.model';
import { TranslationService } from '../../core/services/translation.service';

describe('Maintenance production report view', () => {
  const day = maintenanceFixture().productionDate;
  let load: jasmine.Spy;
  beforeEach(() => {
    load = jasmine.createSpy('load').and.resolveTo(maintenanceFixtures());
    TestBed.configureTestingModule({ providers: [{ provide: MAINTENANCE_REPORT_SOURCE, useValue: { load } }] });
  });
  afterEach(() => TestBed.inject(TranslationService).setLanguage('en'));

  function render(lineId = '') {
    const fixture = TestBed.createComponent(MaintenanceReportPanelComponent);
    fixture.componentRef.setInput('from', day);
    fixture.componentRef.setInput('to', day);
    fixture.componentRef.setInput('lineId', lineId);
    fixture.detectChanges();
    return fixture;
  }

  it('queries the selected period and line, then narrows faults by the chosen shift/session', async () => {
    const fixture = render('fixture-line-1');
    await fixture.whenStable();
    const panel = fixture.componentInstance;
    expect(load).toHaveBeenCalledWith(jasmine.objectContaining({ from: day, to: day, lineId: 'fixture-line-1' }));
    expect(panel.rows().length).toBe(2);
    expect(panel.coverage().knownMinutes).toBe(90);
    panel.selectShift('fixture-shift');
    panel.selectSession('fixture-session');
    fixture.detectChanges();
    expect(panel.rows().length).toBe(2);
    expect(fixture.nativeElement.textContent).toContain('Synthetic Technician');
    expect(fixture.nativeElement.textContent).not.toContain('Synthetic open request');
    panel.selectSession('unrelated-session');
    expect(panel.rows()).toEqual([]);
    expect(load.calls.count()).toBe(1);
  });

  it('shows an unavailable read, then recovers to an Arabic empty report after retry', async () => {
    load.and.rejectWith(new MaintenanceError('query'));
    const fixture = render();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('incomplete for maintenance');
    load.and.resolveTo([]);
    TestBed.inject(TranslationService).setLanguage('ar');
    fixture.componentInstance.retry();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=alert]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[dir=rtl]').textContent).toContain('لا توجد أعطال صيانة');
  });

  it('ignores a late result after switching to a different line', async () => {
    let finishOld!: (rows: any[]) => void;
    load.and.callFake((filter: { lineId: string }) => filter.lineId === 'fixture-line-1'
      ? new Promise(resolve => { finishOld = resolve; })
      : Promise.resolve([maintenanceFixtures()[2]]));
    const fixture = render('fixture-line-1');
    fixture.componentRef.setInput('lineId', 'fixture-line-2');
    fixture.detectChanges();
    await fixture.whenStable();
    finishOld(maintenanceFixtures().slice(0,2));
    await fixture.whenStable();
    expect(fixture.componentInstance.rows().map(r => r.lineId)).toEqual(['fixture-line-2']);
  });
});
