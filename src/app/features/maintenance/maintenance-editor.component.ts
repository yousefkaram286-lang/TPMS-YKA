import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MaintenanceUiStateService } from './maintenance-ui-state.service';
import { MaintenanceHeaderComponent } from './maintenance-header.component';
import { MaintenanceDraft, MaintenanceRecord, MaintenanceReferences, MAINTENANCE_STATUSES } from './maintenance.model';
import { MaintenanceService } from './maintenance.service';
import { errorKeys } from './maintenance-ui';
import { isoToLocalInput, localInputToIso, maintenanceDraft, repairMinutes, validateMaintenance, validateReferences } from './maintenance.util';
import { TranslationService } from '../../core/services/translation.service';
import { getDefaultOperationalDate } from '../../core/utils/date.util';

@Component({ selector:'app-maintenance-editor', standalone:true,
  imports:[CommonModule,FormsModule,RouterModule,MaintenanceHeaderComponent],
  templateUrl:'./maintenance-editor.component.html',styleUrl:'./maintenance.scss' })
export class MaintenanceEditorComponent {
  private readonly service = inject(MaintenanceService);
  readonly translation = inject(TranslationService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  readonly loading = signal(true); readonly saving = signal(false); readonly errors = signal<string[]>([]);
  readonly refs = signal<MaintenanceReferences>({lines:[],machines:[],shifts:[],sessions:[],users:[]});
  readonly statuses = MAINTENANCE_STATUSES;
  readonly referencesReady = signal(false);
  get missingEditRecord(): boolean { return !!this.route.snapshot.paramMap.get('id') && !this.original; }
  readonly trackReference = (_index: number, item: {id: string}) => item.id;
  readonly zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  private readonly state=inject(MaintenanceUiStateService);
  private cacheKey='';
  private preserveDraft=true;
  private restored=false;
  private revision=0;
  original: MaintenanceRecord|null = null;
  draft: MaintenanceDraft;
  reportedInput=''; startInput=''; endInput='';
  constructor() {
    const day=getDefaultOperationalDate(), iso=[day.getFullYear(),String(day.getMonth()+1).padStart(2,'0'),String(day.getDate()).padStart(2,'0')].join('-');
    const query=this.route.snapshot.queryParamMap;
    this.draft={id:crypto.randomUUID(),lineId:query.get('lineId')||'',machineId:null,productionDate:query.get('date')||iso,
      shiftId:query.get('shiftId')||'',sessionId:query.get('sessionId')||null,faultDescription:'',faultCategory:'',
      reportedAt:new Date().toISOString(),startedAt:null,endedAt:null,diagnosis:'',correctiveAction:'',status:'OPEN',notes:'',repairers:[],spareParts:[]};
    this.cacheKey=this.service.viewerId+':'+(this.route.snapshot.paramMap.get('id')||JSON.stringify({line:query.get('lineId'),date:query.get('date'),shift:query.get('shiftId'),session:query.get('sessionId')}));
    const cached=this.state.editor(this.cacheKey);
    if(cached){this.draft=cached.draft;this.original=cached.original;this.reportedInput=cached.reportedInput;this.startInput=cached.startInput;this.endInput=cached.endInput;this.restored=true;}
    this.destroy.onDestroy(()=>{
      ++this.revision;
      if(this.preserveDraft&&!this.missingEditRecord)this.state.saveEditor(this.cacheKey,{draft:this.draft,original:this.original,reportedInput:this.reportedInput,startInput:this.startInput,endInput:this.endInput});
    });
    void this.initialize();
  }
  t(key:string,params?:Record<string,string|number>):string{return this.translation.t('maintenance.'+key,params);}
  async initialize():Promise<void>{
    const revision=++this.revision; this.loading.set(true);this.errors.set([]);
    try{
      const id=this.route.snapshot.paramMap.get('id');
      if(id&&!this.restored){
        const record=await this.service.get(id);
        if(revision!==this.revision)return;
        if(!record){this.errors.set(['notFound']);return;}
        this.original=record;this.draft=maintenanceDraft(record);
      }
      if(!this.restored)this.setTimeInputs();
      const refs=await this.service.references(this.draft.productionDate,this.draft.productionDate);
      if(revision===this.revision){this.refs.set(refs);this.referencesReady.set(true);}
    }catch(e){if(revision===this.revision)this.errors.set(errorKeys(e));}
    finally{if(revision===this.revision)this.loading.set(false);}
  }
  private setTimeInputs():void{this.reportedInput=isoToLocalInput(this.draft.reportedAt);this.startInput=isoToLocalInput(this.draft.startedAt);this.endInput=isoToLocalInput(this.draft.endedAt);}
  async dateChanged():Promise<void>{
    const revision=++this.revision;this.loading.set(true);this.referencesReady.set(false);this.errors.set([]);
    try{
      const refs=await this.service.references(this.draft.productionDate,this.draft.productionDate);
      if(revision!==this.revision)return;
      this.refs.set(refs);this.referencesReady.set(true);this.contextChanged();
    }catch(e){if(revision===this.revision)this.errors.set(errorKeys(e));}
    finally{if(revision===this.revision)this.loading.set(false);}
  }
  contextChanged():void {
    if(this.draft.machineId&&!this.machines.some(m=>m.id===this.draft.machineId))this.draft.machineId=null;
    if(this.draft.sessionId&&!this.sessions.some(s=>s.id===this.draft.sessionId))this.draft.sessionId=null;
  }
  get lines(){return this.refs().lines.filter(l=>l.active||l.id===this.original?.lineId);}
  get shifts(){return this.refs().shifts.filter(s=>s.active||s.id===this.original?.shiftId);}
  get machines(){return this.refs().machines.filter(m=>(m.lineId===this.draft.lineId&&(m.active||m.id===this.original?.machineId))||(m.id===this.original?.machineId&&this.draft.lineId===this.original?.lineId));}
  get sessions() {
    const { lineId, shiftId, productionDate } = this.draft;
    const sessions = this.refs().sessions.filter(s => s.lineId === lineId && s.shiftId === shiftId && s.date.slice(0,10) === productionDate);
    const previous = this.original;
    if (previous?.sessionId && previous.lineId === lineId && previous.shiftId === shiftId
        && previous.productionDate === productionDate && !sessions.some(s => s.id === previous.sessionId)) {
      sessions.push({ id: previous.sessionId, date: productionDate, lineId, shiftId });
    }
    return sessions;
  }
  get users(){
    const users=this.refs().users.filter(u=>u.active||this.original?.repairers.some(r=>r.kind==='user'&&r.userId===u.id));
    for(const r of this.original?.repairers??[])if(r.kind==='user'&&!users.some(u=>u.id===r.userId))users.push({id:r.userId,displayName:r.name,username:r.name,active:false});
    return users;
  }
  cancel():void{this.preserveDraft=false;this.state.clearEditor(this.cacheKey);}
  retry():void{if(this.missingEditRecord)void this.initialize();else void this.dateChanged();}
  addUser():void{this.draft.repairers.push({kind:'user',userId:'',name:''});}
  addExternal():void{this.draft.repairers.push({kind:'external',name:''});}
  selectUser(index:number,id:string):void{
    const user=this.refs().users.find(u=>u.id===id);
    this.draft.repairers[index]={kind:'user',userId:id,name:user?.displayName||user?.username||''};
  }
  userId(index:number):string{const r=this.draft.repairers[index];return r.kind==='user'?r.userId:'';}
  addPart():void{this.draft.spareParts.push({name:'',quantity:1,unit:''});}
  private inputIso(input:string,current:string|null):string|null{
    // Preserve seconds/offset on unchanged minute-resolution controls.
    return input===isoToLocalInput(current)?current:localInputToIso(input);
  }
  get duration():number|null{return repairMinutes(this.inputIso(this.startInput,this.draft.startedAt),this.inputIso(this.endInput,this.draft.endedAt));}
  async save():Promise<void>{
    if(this.saving()||this.loading()||!this.referencesReady()||this.missingEditRecord)return;
    const draft={...this.draft,reportedAt:this.inputIso(this.reportedInput,this.draft.reportedAt)||'',startedAt:this.inputIso(this.startInput,this.draft.startedAt),endedAt:this.inputIso(this.endInput,this.draft.endedAt)};
    const errors=validateMaintenance(draft);
    if(this.startInput&&!draft.startedAt)errors.push('startedAt');
    if(this.endInput&&!draft.endedAt)errors.push('endedAt');
    if(errors.length){this.errors.set(errors.map(k=>k==='parts'?'partsInvalid':k==='repairers'?'repairersInvalid':k));return;}
    try{validateReferences(draft,this.refs(),this.original??undefined);}catch(e){this.errors.set(errorKeys(e));return;}
    this.saving.set(true);this.errors.set([]);
    try{
      const record=await this.service.save(draft,this.original?.version??null,this.refs());
      this.preserveDraft=false;this.state.clearEditor(this.cacheKey);
      if(this.destroy.destroyed)return;
      this.draft=maintenanceDraft(record);this.original=record;
      await this.router.navigate(['/maintenance/records',record.id]);
    }catch(e){if(!this.destroy.destroyed)this.errors.set(errorKeys(e));}
    finally{if(!this.destroy.destroyed)this.saving.set(false);}
  }
}
