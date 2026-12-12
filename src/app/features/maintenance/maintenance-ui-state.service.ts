import { Injectable } from '@angular/core';
import { MaintenanceDraft, MaintenanceFilter, MaintenanceRecord } from './maintenance.model';
export interface MaintenanceEditorState {
  draft:MaintenanceDraft;original:MaintenanceRecord|null;reportedInput:string;startInput:string;endInput:string;
}
/** Session memory only, scoped to the signed-in viewer. Shell recreates outlets on resize. */
@Injectable({providedIn:'root'})
export class MaintenanceUiStateService {
  private filters=new Map<string,MaintenanceFilter>();
  private editors=new Map<string,MaintenanceEditorState>();
  filter(viewer:string):MaintenanceFilter|undefined {const f=this.filters.get(viewer);return f?{...f}:undefined;}
  saveFilter(viewer:string,filter:MaintenanceFilter):void {this.filters.set(viewer,{...filter});}
  editor(key:string):MaintenanceEditorState|undefined {const value=this.editors.get(key);return value?structuredClone(value):undefined;}
  saveEditor(key:string,value:MaintenanceEditorState):void {
    if(!this.editors.has(key)&&this.editors.size>=20)this.editors.delete(this.editors.keys().next().value!);
    this.editors.set(key,structuredClone(value));
  }
  clearEditor(key:string):void {this.editors.delete(key);}
}
