import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { signal } from '@angular/core';
import { permissionGuard } from './permission.guard';
import { PermissionService } from '../permissions/permission.service';
import { AuthService } from '../services/auth.service';

class FakeAuth {
  readonly role = signal<'Admin' | 'User' | null>('User');
  readonly userRole = this.role.asReadonly();
  readonly isLoading = signal(false);
  readonly isAuthenticated = () => this.role() !== null;
  async ready(): Promise<void> {}
}

function setup() {
  const auth = new FakeAuth();
  const router = { createUrlTree: jasmine.createSpy('createUrlTree').and.callFake((c: unknown[]) => c) };
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: auth },
      { provide: Router, useValue: router },
    ],
  });
  return { auth, router };
}

function run(permission: Parameters<typeof permissionGuard>[0]) {
  return TestBed.runInInjectionContext(() => permissionGuard(permission)(
    {} as never,
    { url: '/x' } as never
  ) as unknown as Promise<unknown>);
}

describe('permissionGuard', () => {
  it('lets a User open a section the matrix grants them', async () => {
    setup();
    await expectAsync(run('production:view')).toBeResolvedTo(true);
  });

  it('sends a User to /forbidden for a section they may not open', async () => {
    const { router } = setup();
    await expectAsync(run('settings:view')).toBeResolvedTo(['/forbidden']);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/forbidden']);
  });

  it('sends a User to /forbidden for the users section', async () => {
    setup();
    await expectAsync(run('users:view')).toBeResolvedTo(['/forbidden']);
  });

  it('sends an unauthenticated visitor to /login', async () => {
    const { auth } = setup();
    auth.role.set(null);
    await expectAsync(run('production:view')).toBeResolvedTo(['/login']);
  });

  it('lets an Admin through everywhere', async () => {
    const { auth } = setup();
    auth.role.set('Admin');
    await expectAsync(run('settings:view')).toBeResolvedTo(true);
    await expectAsync(run('users:delete')).toBeResolvedTo(true);
  });
});
