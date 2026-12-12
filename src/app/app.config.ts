import { ApplicationConfig, APP_INITIALIZER } from '@angular/core';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE, provideNativeDateAdapter } from '@angular/material/core';
import { DayFirstDateAdapter } from './core/adapters/day-first-date-adapter';
import { LOCALE_ID } from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { maintenanceReportProvider } from './features/maintenance/maintenance-report.provider';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { DatabaseInitService } from './core/services/database-init.service';
import { SupabaseMasterDataSeedService } from './core/services/supabase-master-data-seed.service';

/**
 * The first initializer Angular runs. Setting a marker here is the release
 * evidence that the application actually started: the absence of the
 * fail-closed panel only proves a panel was not painted, and a bundle whose
 * bootstrap never begins looks exactly the same from the outside.
 *
 * It sits in the initializer rather than after bootstrapApplication() resolves
 * because the IndexedDB seed below can keep that promise pending under a
 * headless virtual clock, which says nothing about whether the app started.
 */
export function initializeDatabase(dbInitService: DatabaseInitService) {
  return () => {
    if (typeof document !== 'undefined') document.body.dataset['tpmsBooted'] = 'true';
    return dbInitService.initialize();
  };
}

export function initializeSupabaseMasterData(seedService: SupabaseMasterDataSeedService) {
  return () => seedService.initialize();
}

/**
 * Dates are entered and read day-first (9/12/2026 is 9 December), which is how
 * the plant writes them. The Material datepicker otherwise follows the browser
 * locale and renders month-first, so the format is pinned here instead of
 * depending on the machine that opens the app.
 */
export const DATE_FORMATS = {
  parse: { dateInput: 'dd/MM/yyyy' },
  display: {
    dateInput: 'dd/MM/yyyy',
    monthYearLabel: 'MMM yyyy',
    dateA11yLabel: 'LL',
    monthYearA11yLabel: 'MMMM yyyy'
  }
};

export const appConfig: ApplicationConfig = {
  providers: [
    maintenanceReportProvider,
    provideNativeDateAdapter(),
    // Typed dates are read day-first by one tested function, not by the platform's
    // locale parser (IV-04).
    { provide: DateAdapter, useClass: DayFirstDateAdapter },
    /**
     * The display pipes read the same way the pickers do: day first.
     *
     * Angular's default locale is en-US, so `| date:'shortDate'` rendered
     * 12/10/26 for 10 December 2026 - which an Egyptian reader takes as 12
     * October. Every history table showed dates that way while the input above it
     * showed 10/12/2026. en-GB makes shortDate day-first, and the grouping and
     * decimal separators are the same as before.
     */
    { provide: LOCALE_ID, useValue: 'en-GB' },
    { provide: MAT_DATE_LOCALE, useValue: 'en-GB' },
    { provide: MAT_DATE_FORMATS, useValue: DATE_FORMATS },
    provideRouter(routes), 
    provideAnimationsAsync(),
    {
      provide: APP_INITIALIZER,
      useFactory: initializeDatabase,
      deps: [DatabaseInitService],
      multi: true
    },
    {
      provide: APP_INITIALIZER,
      useFactory: initializeSupabaseMasterData,
      deps: [SupabaseMasterDataSeedService],
      multi: true
    }
  ]
};