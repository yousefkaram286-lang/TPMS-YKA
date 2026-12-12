import { ApplicationConfig, LOCALE_ID } from '@angular/core';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE, provideNativeDateAdapter } from '@angular/material/core';
import { DayFirstDateAdapter } from '../core/adapters/day-first-date-adapter';
import { DATE_FORMATS } from '../app.config';
import { provideRouter } from '@angular/router';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { routes } from '../app.routes';
import { AuthService } from '../core/services/auth.service';
import { SupabaseService } from '../core/services/supabase.service';
import { ReadOnlyFixtureClient } from './read-only-client';
import { syntheticTables } from './fixtures';
import { MAINTENANCE_REPOSITORY } from '../features/maintenance/maintenance.repository';
import { maintenanceReportProvider } from '../features/maintenance/maintenance-report.provider';
import { MaintenanceError } from '../features/maintenance/maintenance.model';
import { MaintenanceMemoryRepository } from '../features/maintenance/testing/maintenance-memory.repository';
import { maintenanceFixtures } from '../features/maintenance/testing/maintenance-fixtures';

export function testingAppConfig(): ApplicationConfig {
  const params = new URLSearchParams(location.search);
  const scenario = params.get('fixture') ?? 'missing';
  const delay = Math.min(5000, Math.max(0, Number(params.get('delay')) || 0));
  const role = params.get('role') === 'User' ? 'User' : 'Admin';
  const user = role === 'Admin'
    ? { id: 'fixture-admin', username: 'fixture-admin', displayName: 'Synthetic Administrator', email: 'fixture-admin@example.invalid', role, active: true }
    : { id: 'fixture-user', username: 'fixture-user', displayName: 'Synthetic User', email: 'fixture-user@example.invalid', role, active: true };
  const auth = {
    currentUser: () => user, isAuthenticated: () => true, isLoading: () => false,
    isAdmin: () => role === 'Admin', isUser: () => role === 'User', userRole: () => role,
    ready: async () => undefined, hasRole: (requested: string) => requested === role,
    logout: async () => undefined,
    updateProfile: async () => ({ success: false, error: 'Read-only fixture account.' }),
    updatePassword: async () => ({ success: false, error: 'Read-only fixture account.' })
  };
  const maintenance = scenario === 'empty' ? new MaintenanceMemoryRepository()
    : new MaintenanceMemoryRepository(maintenanceFixtures(), window.sessionStorage);
  if (params.get('maintenanceError') === '1') {
    maintenance.list = async () => { throw new MaintenanceError('query'); };
  }
  return {
    providers: [
      provideRouter(routes), provideAnimationsAsync(),
      provideNativeDateAdapter(),
      { provide: DateAdapter, useClass: DayFirstDateAdapter },
      { provide: LOCALE_ID, useValue: 'en-GB' },
      { provide: MAT_DATE_LOCALE, useValue: 'en-GB' },
      { provide: MAT_DATE_FORMATS, useValue: DATE_FORMATS },
      { provide: AuthService, useValue: auth },
      maintenanceReportProvider,
      { provide: MAINTENANCE_REPOSITORY, useValue: maintenance },
      { provide: SupabaseService, useValue: { client: new ReadOnlyFixtureClient(syntheticTables(scenario), delay, params.get('fail') ?? (scenario === 'error' ? 'material_records' : ''), params.get('writable') === '1') } }
    ]
  };
}
