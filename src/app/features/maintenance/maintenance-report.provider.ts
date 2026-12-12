import { Injector, inject } from '@angular/core';
import { MAINTENANCE_REPORT_SOURCE, MaintenanceReportSource } from './maintenance-report';
import { MaintenanceService } from './maintenance.service';

export const maintenanceReportProvider = {
  provide: MAINTENANCE_REPORT_SOURCE,
  useFactory: (): MaintenanceReportSource => {
    const injector = inject(Injector);
    return { load: filter => injector.get(MaintenanceService).list(filter) };
  }
};
