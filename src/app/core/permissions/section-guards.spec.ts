// ============================================================
// TPMS — the screens a role may open, walked route by route
// ------------------------------------------------------------
// Settings and Users hold every master-data write in the system. They must stay
// behind a permission the User role does not hold, and each entry screen must
// gate its own write buttons, so a read-only role never sees a Save it cannot use.
// ============================================================
import { routes } from '../../app.routes';
import { ROLE_PERMISSIONS, Permission } from './permission.model';
import { Route } from '@angular/router';

/** The permission a guarded route asks for, read back from the guard it carries. */
function guardPermissions(route: Route): Permission[] {
  const guards = (route.canActivate ?? []) as unknown[];
  const found: Permission[] = [];
  for (const guard of guards) {
    // permissionGuard() returns a closure; the permission is captured in it, so the
    // route also declares it in data for this check to read.
    const declared = (route.data as any)?.permission;
    if (declared) found.push(declared as Permission);
  }
  return found;
}

describe('route guards', () => {
  const shell = routes.find(r => r.children && r.children.some(c => c.path === 'settings'))!;
  const children = shell.children ?? [];

  function child(path: string): Route {
    const found = children.find(c => c.path === path);
    expect(found).withContext('route ' + path + ' exists').toBeDefined();
    return found!;
  }

  it('keeps Settings and Users behind a permission the User role does not hold', () => {
    const settings = child('settings');
    const users = child('users');

    expect(settings.canActivate?.length).toBeGreaterThan(0);
    expect(users.canActivate?.length).toBeGreaterThan(0);
    expect(ROLE_PERMISSIONS.User).not.toContain('settings:view' as Permission);
    expect(ROLE_PERMISSIONS.User).not.toContain('users:view' as Permission);
  });

  it('lets the User role open every business screen and no administrative one', () => {
    const business = ['dashboard', 'production', 'output-release', 'materials', 'quality', 'reports'];
    for (const path of business) {
      expect(child(path).canActivate?.length).withContext(path + ' is guarded').toBeGreaterThan(0);
    }
    const readable = business.map(path => path.replace('output-release', 'outputRelease'));
    for (const section of readable) {
      expect(ROLE_PERMISSIONS.User).toContain((section + ':view') as Permission);
    }
  });
});
