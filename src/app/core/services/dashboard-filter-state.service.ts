
import { Injectable } from '@angular/core';
import type { DatePreset } from './dashboard.service';
import { toLocalCalendarString } from '../utils/date.util';
export interface DashboardFilterSelection { preset: DatePreset; customStart: string; customEnd: string; }
/** App-lifetime UI state. No database, browser storage, auth or calculation changes. */
@Injectable({providedIn:'root'})
export class DashboardFilterStateService {
  private value: DashboardFilterSelection = {
    preset:'yesterday', customStart:toLocalCalendarString(new Date()), customEnd:toLocalCalendarString(new Date())
  };
  get selection(): DashboardFilterSelection { return {...this.value}; }
  save(selection: DashboardFilterSelection): void { this.value = {...selection}; }
}
