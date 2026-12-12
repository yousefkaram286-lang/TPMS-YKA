import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { MaintenancePageComponent } from './maintenance-page.component';
import { MaintenanceEditorComponent } from './maintenance-editor.component';
import { MaintenanceService } from './maintenance.service';
import { MaintenanceError } from './maintenance.model';
import { MaintenanceMemoryRepository } from './testing/maintenance-memory.repository';
import { maintenanceFixture, maintenanceFixtures, maintenanceReferences } from './testing/maintenance-fixtures';
import { TranslationService } from '../../core/services/translation.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { AR } from '../../core/i18n/ar';
import { EN } from '../../core/i18n/en';
const maintenanceKeys = (catalog: Record<string, string>) => Object.keys(catalog)
  .filter(key => key === 'nav.maintenance' || key.startsWith('maintenance.')).sort();
import { changedFields, repairerUsage } from './maintenance-ui';
import { MAINTENANCE_ROUTES } from './maintenance.routes';
import { isoToLocalInput } from './maintenance.util';

describe('Maintenance UI, bilingual presentation and error states',()=>{
  let role:'Admin'|'User', service:any, mode:string, id:string|null, repo:MaintenanceMemoryRepository;
  const refs=maintenanceReferences();
  beforeEach(()=>{
    role='Admin';mode='dashboard';id=null;repo=new MaintenanceMemoryRepository(maintenanceFixtures());
    service={list:jasmine.createSpy().and.callFake((f:any)=>repo.list(f)),get:jasmine.createSpy().and.callFake((key:string)=>repo.get(key)),
      references:jasmine.createSpy().and.resolveTo(refs),save:jasmine.createSpy().and.callFake((d:any,v:any)=>repo.save({...d,lineName:'Fixture Line 1',shiftName:'Fixture Day',machineName:null},v,{id:'fixture-admin',name:'Synthetic Administrator'}))};
    TestBed.configureTestingModule({providers:[provideRouter([]),
      {provide:MaintenanceService,useValue:service},
      {provide:PermissionService,useValue:{can:(p:string)=>p==='maintenance:view'||role==='Admin'}},
      {provide:ActivatedRoute,useValue:{get data(){return of({mode});},get paramMap(){return of({get:()=>id});},
        get snapshot(){return{paramMap:{get:()=>id},queryParamMap:{get:()=>null}};}}}
    ]});
    TestBed.inject(TranslationService).setLanguage('en');
  });
  afterEach(()=>TestBed.inject(TranslationService).setLanguage('en'));
  async function page(){const f=TestBed.createComponent(MaintenancePageComponent);f.detectChanges();await f.whenStable();f.detectChanges();return f;}
  async function editor(){const f=TestBed.createComponent(MaintenanceEditorComponent);f.detectChanges();await f.whenStable();f.detectChanges();return f;}
  it('has complete Arabic/English catalogs for every new label',()=>{
    expect(maintenanceKeys(EN)).toEqual(maintenanceKeys(AR));
    for(const key of maintenanceKeys(AR)){expect(AR[key]).withContext(key).toBeTruthy();expect(AR[key]).not.toBe(key);}
  });
  it('renders same-shift faults and deduplicated duration in EN and AR without changing data',async()=>{
    const f=await page();expect(f.componentInstance.rows().length).toBe(3);
    expect(f.componentInstance.coverage.knownMinutes).toBe(90);expect(f.nativeElement.textContent).toContain('Synthetic sensor fault');
    TestBed.inject(TranslationService).setLanguage('ar');f.detectChanges();
    expect(f.nativeElement.querySelector('main').getAttribute('dir')).toBe('rtl');
    expect(f.nativeElement.textContent).toContain('سجلات الأعطال');expect(f.componentInstance.coverage.knownMinutes).toBe(90);
  });
  it('distinguishes failed loads from legitimate empty results and recovers on retry',async()=>{
    service.list.and.rejectWith(new MaintenanceError('setup'));const f=await page();
    expect(f.nativeElement.querySelector('[role=alert]').textContent).toContain('setup is pending');
    expect(f.nativeElement.textContent).not.toContain('No maintenance records match');
    service.list.and.resolveTo([]);await f.componentInstance.load();f.detectChanges();
    expect(f.nativeElement.querySelector('[role=alert]')).toBeNull();expect(f.nativeElement.textContent).toContain('No maintenance records match');
  });
  it('only displays the newest filter request and never resets it after an old rejection',async()=>{
    const f=await page();let resolveOld!:(x:any)=>void;
    service.list.and.callFake(()=>new Promise(resolve=>resolveOld=resolve));
    const older=f.componentInstance.load();
    service.list.and.resolveTo([maintenanceFixture({faultDescription:'Latest range only'})]);
    f.componentInstance.filter.lineId='fixture-line-1';await f.componentInstance.load();
    resolveOld([maintenanceFixture({faultDescription:'Old range'})]);await older;
    expect(f.componentInstance.rows()[0].faultDescription).toBe('Latest range only');expect(f.componentInstance.loading()).toBeFalse();
  });
  it('preserves filter and loaded state on responsive DOM changes',async()=>{
    const f=await page();f.componentInstance.filter.lineId='fixture-line-1';await f.componentInstance.load();
    window.dispatchEvent(new Event('resize'));f.detectChanges();
    expect(f.componentInstance.filter.lineId).toBe('fixture-line-1');expect(f.componentInstance.rows().length).toBe(2);
    f.destroy();const recreated=await page();
    expect(recreated.componentInstance.filter.lineId).toBe('fixture-line-1');expect(recreated.componentInstance.rows().length).toBe(2);
  });
  it('hides creation and edit actions for User while retaining read access',async()=>{
    role='User';const f=await page();
    expect(f.nativeElement.querySelector('a[href="/maintenance/new"]')).toBeNull();
    expect(f.nativeElement.textContent).toContain('read-only Maintenance access');
    expect(MAINTENANCE_ROUTES.find(r=>r.path==='new')?.canActivate?.length).toBe(1);
    expect(MAINTENANCE_ROUTES.find(r=>r.path==='records/:id/edit')?.canActivate?.length).toBe(1);
  });
  it('shows part consumption and repairer assignment counts, with no price or stock controls',async()=>{
    mode='parts';const f=await page();expect(f.nativeElement.textContent).toContain('Synthetic belt');
    expect(f.nativeElement.querySelector('input[name=price]')).toBeNull();expect(f.componentInstance.partRows.length).toBe(2);
    expect(repairerUsage(maintenanceFixtures()).map(r=>r.records)).toEqual([2,2]);
  });
  it('preserves a failed edit, seconds and the original version for conflict reconciliation',async()=>{
    id=maintenanceFixture().id;
    service.get.and.resolveTo(maintenanceFixture({reportedAt:maintenanceFixture().productionDate+'T07:50:37.000Z'}));
    const f=await editor(),c=f.componentInstance;
    c.draft.notes='Unsaved correction';service.save.and.rejectWith(new MaintenanceError('conflict'));
    await c.save();f.detectChanges();expect(c.draft.notes).toBe('Unsaved correction');expect(c.original!.version).toBe(1);
    expect(service.save.calls.mostRecent().args[0].reportedAt).toContain('07:50:37');
    expect(c.errors()).toEqual(['conflict']);expect(c.saving()).toBeFalse();
  });
  it('validates multiple repairers and parts before any save, retaining input',async()=>{
    const f=await editor(),c=f.componentInstance;
    c.draft={...maintenanceFixture(),id:crypto.randomUUID()};c.reportedInput=isoToLocalInput(c.draft.reportedAt);
    c.startInput=isoToLocalInput(c.draft.startedAt);c.endInput=isoToLocalInput(c.draft.endedAt);
    c.addExternal();c.addPart();c.draft.spareParts[1].quantity=0;
    await c.save();expect(service.save).not.toHaveBeenCalled();expect(c.errors()).toContain('partsInvalid');expect(c.errors()).toContain('repairersInvalid');
  });
  it('has keyboard-labelled controls and distinct repairer/part rows in Arabic',async()=>{
    const f=await editor();TestBed.inject(TranslationService).setLanguage('ar');
    f.componentInstance.addUser();f.componentInstance.addExternal();f.componentInstance.addPart();f.changeDetectorRef.markForCheck();f.detectChanges();
    expect(f.nativeElement.querySelectorAll('label input,label select,label textarea').length).toBeGreaterThan(12);
    expect(f.nativeElement.querySelector('main').getAttribute('dir')).toBe('rtl');
    expect(f.nativeElement.querySelector('[name=quantity0]')).not.toBeNull();
  });
  it('does not turn a failed edit load into a new record',async()=>{
    id=maintenanceFixture().id;service.get.and.rejectWith(new MaintenanceError('query'));
    const f=await editor();const c=f.componentInstance;
    expect(c.missingEditRecord).toBeTrue();await c.save();expect(service.save).not.toHaveBeenCalled();
    service.get.and.resolveTo(maintenanceFixture());await c.initialize();
    expect(c.missingEditRecord).toBeFalse();expect(c.original!.version).toBe(1);
  });
  it('retains a repairer snapshot even when the current profile no longer exists',async()=>{
    id=maintenanceFixture().id;service.references.and.resolveTo({...refs,users:[]});
    const f=await editor();expect(f.componentInstance.users[0].displayName).toBe('Synthetic Administrator');
  });
  it('preserves unsaved form rows and full timestamps across outlet destruction',async()=>{
    const f=await editor();f.componentInstance.draft.notes='Unsaved Arabic ملاحظات';
    f.componentInstance.addExternal();f.componentInstance.draft.repairers[0].name='Synthetic repairer';
    f.componentInstance.startInput='2026-12-10T23:30';const recordId=f.componentInstance.draft.id;f.destroy();
    const recreated=await editor();expect(recreated.componentInstance.draft.id).toBe(recordId);
    expect(recreated.componentInstance.draft.notes).toBe('Unsaved Arabic ملاحظات');
    expect(recreated.componentInstance.startInput).toBe('2026-12-10T23:30');
    expect(recreated.componentInstance.draft.repairers[0].name).toBe('Synthetic repairer');
  });
  it('identifies real history changes while leaving the original snapshot untouched',()=>{
    const r=maintenanceFixture();const next={...r,notes:'Revised',spareParts:[]};
    expect(changedFields(r,next)).toEqual(['notes','parts']);expect(r.spareParts.length).toBe(1);
  });
});
