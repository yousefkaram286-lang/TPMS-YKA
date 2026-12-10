import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { PermissionService } from './permission.service';
import { AuthService } from '../services/auth.service';

class FakeAuth {
  readonly role = signal<'Admin' | 'User' | null>('Admin');
  readonly userRole = this.role.asReadonly();
}

function make(): { service: PermissionService; auth: FakeAuth } {
  const auth = new FakeAuth();
  TestBed.configureTestingModule({
    providers: [{ provide: AuthService, useValue: auth }],
  });
  return { service: TestBed.inject(PermissionService), auth };
}

describe('PermissionService', () => {
  it('answers from the matrix for an Admin', () => {
    const { service } = make();
    expect(service.can('users:delete')).toBe(true);
    expect(service.can('settings:edit')).toBe(true);
    expect(service.rights('production').create).toBe(true);
  });

  it('answers from the matrix for a User', () => {
    const { service, auth } = make();
    auth.role.set('User');
    expect(service.can('production:view')).toBe(true);
    expect(service.can('production:create')).toBe(false);
    expect(service.can('settings:view')).toBe(false);
    expect(service.canView('reports')).toBe(true);
    expect(service.rights('materials')).toEqual({
      view: true,
      create: false,
      edit: false,
      delete: false,
      export: false,
    });
  });

  it('grants nothing when signed out', () => {
    const { service, auth } = make();
    auth.role.set(null);
    expect(service.can('dashboard:view')).toBe(false);
    expect(service.canAny(['dashboard:view', 'production:view'])).toBe(false);
  });

  it('canAny is true when one permission is held', () => {
    const { service, auth } = make();
    auth.role.set('User');
    expect(service.canAny(['users:view', 'quality:view'])).toBe(true);
  });
});
