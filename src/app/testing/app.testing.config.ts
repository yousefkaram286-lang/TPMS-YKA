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

export function testingAppConfig(): ApplicationConfig {
  const params = new URLSearchParams(location.search);
  const scenario = params.get('fixture') ?? 'missing';
  const delay = Math.min(5000, Math.max(0, Number(params.get('delay')) || 0));
  const user = { id: 'fixture-admin', username: 'fixture-admin', displayName: 'Synthetic Administrator', email: 'fixture@example.invalid', role: 'Admin', active: true };
  const auth = {
    currentUser: () => user, isAuthenticated: () => true, isLoading: () => false,
    isAdmin: () => true, isUser: () => false, userRole: () => 'Admin',
    ready: async () => undefined, hasRole: (role: string) => role === 'Admin',
    logout: async () => undefined,
    updateProfile: async () => ({ success: false, error: 'Read-only fixture account.' }),
    updatePassword: async () => ({ success: false, error: 'Read-only fixture account.' })
  };
  return {
    providers: [
      provideRouter(routes), provideAnimationsAsync(),
      provideNativeDateAdapter(),
      { provide: DateAdapter, useClass: DayFirstDateAdapter },
      { provide: LOCALE_ID, useValue: 'en-GB' },
      { provide: MAT_DATE_LOCALE, useValue: 'en-GB' },
      { provide: MAT_DATE_FORMATS, useValue: DATE_FORMATS },
      { provide: AuthService, useValue: auth },
      { provide: SupabaseService, useValue: { client: new ReadOnlyFixtureClient(syntheticTables(scenario), delay, params.get('fail') ?? (scenario === 'error' ? 'material_records' : ''), params.get('writable') === '1') } }
    ]
  };
}
