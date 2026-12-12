import { InjectionToken } from '@angular/core';
import { MaintenanceFilter, MaintenanceRecord } from './maintenance.model';
import { filterMaintenance, maintenanceCoverage, validateMaintenanceFilter } from './maintenance.util';
export interface MaintenanceReportSource {
  load(filter: MaintenanceFilter): Promise<MaintenanceRecord[]>;
}

/** Related production reports include a fault section, never changed totals. */
export function hasMaintenanceReport(type: string): boolean {
  return ['production', 'complete', 'daily', 'monthly', 'downtime', 'lines'].includes(type);
}
export const MAINTENANCE_REPORT_SOURCE = new InjectionToken<MaintenanceReportSource>('MAINTENANCE_REPORT_SOURCE');
export type MaintenanceReportData = { state:'ready'; rows:MaintenanceRecord[]; filter:MaintenanceFilter } | {state:'unavailable'; reason:string; filter:MaintenanceFilter};
export function maintenanceReportFilter(range:{startDate:string;endDate:string},scope:MaintenanceFilter={}):MaintenanceFilter {
  const filter={from:range.startDate,to:range.endDate,lineId:scope.lineId||undefined,shiftId:scope.shiftId||undefined,sessionId:scope.sessionId||undefined};
  validateMaintenanceFilter(filter);return filter;
}
export function readyMaintenanceReport(rows:MaintenanceRecord[],filter:MaintenanceFilter):MaintenanceReportData {
  return {state:'ready',rows:structuredClone(filterMaintenance(rows,filter)),filter:{...filter}};
}
export { maintenanceCoverage };
