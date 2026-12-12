import { TestBed } from '@angular/core/testing';
import { MAINTENANCE_REPORT_SOURCE, maintenanceReportFilter, readyMaintenanceReport } from './maintenance-report';
import { maintenanceFixture, maintenanceFixtures } from './testing/maintenance-fixtures';
import { ReportService, ReportParams } from '../../core/services/report.service';
import { TranslationService } from '../../core/services/translation.service';
import { MaintenanceError } from './maintenance.model';
describe('Maintenance production report integration — synthetic only',()=>{
  let source:{load:jasmine.Spy},service:ReportService;
  const day=maintenanceFixture().productionDate;
  const params=(type:ReportParams['type']='production'):ReportParams=>({type,range:{preset:'custom',startDate:day,endDate:day,label:'Synthetic period'},
    productions:[],sessions:[],materials:[],qualityTests:[],releases:[],products:[],lines:[{id:'fixture-line-1',name:'Fixture Line 1',active:true,createdAt:''}],
    shifts:[],materialsMaster:[]});
  beforeEach(()=>{
    source={load:jasmine.createSpy().and.resolveTo(maintenanceFixtures())};
    TestBed.configureTestingModule({providers:[{provide:MAINTENANCE_REPORT_SOURCE,useValue:source}]});
    service=TestBed.inject(ReportService);
  });
  afterEach(()=>TestBed.inject(TranslationService).setLanguage('en'));
  it('carries exact date/line/shift/session context and excludes unlinked faults from a session report',async()=>{
    const p=params();p.maintenanceScope={lineId:'fixture-line-1',shiftId:'fixture-shift',sessionId:'fixture-session'};
    const result=await(service as any).prepareMaintenance(p);
    expect(source.load).toHaveBeenCalledWith({from:day,to:day,lineId:'fixture-line-1',shiftId:'fixture-shift',sessionId:'fixture-session'});
    expect(result.maintenance.rows.length).toBe(2);expect(result.maintenance.rows.every((r:any)=>r.sessionId==='fixture-session')).toBeTrue();
    expect(p.maintenance).toBeUndefined();
  });
  it('cannot override the selected production period with appendix filter dates',()=>{
    expect(maintenanceReportFilter(params().range,{from:'1900-01-01',to:'9999-12-31'}).from).toBe(day);
  });
  it('distinguishes missing migration / failed read from no faults',async()=>{
    source.load.and.rejectWith(new MaintenanceError('setup'));
    expect((await(service as any).prepareMaintenance(params())).maintenance).toEqual(jasmine.objectContaining({state:'unavailable',reason:'setup'}));
    source.load.and.resolveTo([]);expect((await(service as any).prepareMaintenance(params())).maintenance).toEqual(jasmine.objectContaining({state:'ready',rows:[]}));
  });
  it('does not load Maintenance for unrelated material or quality exports',async()=>{
    for(const type of ['materials','quality'] as const)expect(await(service as any).prepareMaintenance(params(type))).toEqual(params(type));
    expect(source.load).not.toHaveBeenCalled();
  });
  it('integrates production, complete, daily and monthly exports without mutating historical downtime',async()=>{
    for(const type of ['production','complete','daily','monthly'] as const){
      const p=params(type);p.sessions=[{id:'historical',date:day,lineId:'fixture-line-1',shiftId:'fixture-shift',supervisor:'',notes:'',overtime:false,overtimeHours:0,dailyLineTime:[{lineId:'fixture-line-1',downtimeMinutes:30,overtimeHours:0,downtimeReason:'Legacy fault',notes:''}],createdAt:''}];
      const before=JSON.stringify(p),result=await(service as any).prepareMaintenance(p);
      expect(result.maintenance.state).toBe('ready');expect(JSON.stringify(p)).toBe(before);expect(result.sessions[0].dailyLineTime[0].downtimeMinutes).toBe(30);
    }
  });

  it('builds paginated real bilingual PDFs with maintenance data and final daily page totals',async()=>{
    const [pdf,table,fonts]=await Promise.all([import('jspdf'),import('jspdf-autotable'),import('../../core/utils/pdf-arabic-font')]);
    (service as any).pdf=pdf.default;(service as any).pdfTable=table.default;
    const footer=spyOn(service as any,'drawDailyFooters').and.callThrough();
    for(const lang of ['en','ar'] as const){
      TestBed.inject(TranslationService).setLanguage(lang);
      const p=params('daily');
      const rows=Array.from({length:16},(_,i)=>maintenanceFixture({id:'synthetic-'+i,faultDescription:('Synthetic fault description for long wrapping. عطل تجريبي لاختبار التفاف النص. ').repeat(6)}));
      p.maintenance=readyMaintenanceReport(rows,{from:day,to:day});
      footer.calls.reset();
      const doc=(service as any).buildPdfDoc(p,fonts);
      expect(doc.getNumberOfPages()).toBeGreaterThan(2);
      expect(footer.calls.count()).toBe(1);
      const bytes=new Uint8Array(doc.output('arraybuffer'));
      expect(String.fromCharCode(...bytes.slice(0,5))).toBe('%PDF-');
      expect(bytes.length).toBeGreaterThan(10000);

    }
  });
  it('renders all required fault fields and deduplicated coverage in both PDF languages',()=>{
    const header=spyOn(service as any,'drawHeader');
    const table=spyOn(service as any,'drawTable');
    for(const language of ['en','ar'] as const){
      TestBed.inject(TranslationService).setLanguage(language);
      const p=params();p.maintenance=readyMaintenanceReport(maintenanceFixtures(),{from:day,to:day});
      const tables:any[]=[];const doc={addPage:jasmine.createSpy()};
      table.and.callFake((...args:any[])=>{tables.push(args);return 60;});
      (service as any).appendMaintenance(doc,p);
      const cells=tables.flat(5).join(' ');
      expect(cells).toContain('Synthetic belt fault');expect(cells).toContain('Synthetic Technician');expect(cells).toContain('Synthetic belt');
      expect(cells).toContain('90');expect(cells).toContain('Fixture Line 1');expect(doc.addPage).toHaveBeenCalledWith('a4','landscape');
      header.calls.reset();table.calls.reset();
    }
  });
});
