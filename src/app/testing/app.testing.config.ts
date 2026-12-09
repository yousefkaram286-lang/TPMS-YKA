import { ApplicationConfig } from '@angular/core';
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
      { provide: AuthService, useValue: auth },
      { provide: SupabaseService, useValue: { client: new ReadOnlyFixtureClient(syntheticTables(scenario), delay, scenario === 'error' ? 'material_records' : '') } }
    ]
  };
}
