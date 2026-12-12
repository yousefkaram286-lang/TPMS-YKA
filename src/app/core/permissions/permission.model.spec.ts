import {
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS,
  SECTIONS,
  ACTIONS,
  permissionsForRole,
  rightsFor,
} from './permission.model';

describe('permission matrix', () => {
  it('covers every section and action exactly once', () => {
    expect(ALL_PERMISSIONS.length).toBe(SECTIONS.length * ACTIONS.length);
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });

  it('preserves all existing Admin grants and gives Maintenance only necessary operations', () => {
    for (const permission of ALL_PERMISSIONS) {
      if (permission === 'maintenance:delete' || permission === 'maintenance:export') expect(ROLE_PERMISSIONS.Admin).not.toContain(permission);
      else expect(ROLE_PERMISSIONS.Admin).toContain(permission);
    }
  });

  it('keeps the User role read-only on business data', () => {
    // Read is view plus the one export the owner allowed: a PDF is made from rows
    // the role can already open, and it never becomes a write.
    const user = ROLE_PERMISSIONS.User;
    for (const permission of user) {
      expect(permission.endsWith(':view') || permission === 'reports:export').toBe(true);
    }
  });

  it('does not give the User role the users or settings sections', () => {
    const user = ROLE_PERMISSIONS.User;
    expect(user).not.toContain('users:view');
    expect(user).not.toContain('settings:view');
    expect(user).not.toContain('users:edit');
    expect(user).not.toContain('settings:edit');
  });

  it('gives the User role no write permission at all', () => {
    for (const action of ['create', 'edit', 'delete'] as const) {
      expect(ROLE_PERMISSIONS.User.some((p) => p.endsWith(`:${action}`))).toBe(false);
    }
  });

  it('lets the User role export reports, and nothing else', () => {
    // The owner's decision of 10 Dec 2026: PDF export of data the role may read.
    const exports = ROLE_PERMISSIONS.User.filter((p) => p.endsWith(':export'));
    expect(exports).toEqual(['reports:export']);
  });

  it('returns no permissions for a signed-out user', () => {
    expect(permissionsForRole(null).length).toBe(0);
    expect(permissionsForRole(undefined).length).toBe(0);
  });

  it('reports section rights for a role', () => {
    expect(rightsFor(ROLE_PERMISSIONS.Admin, 'production')).toEqual({
      view: true,
      create: true,
      edit: true,
      delete: true,
      export: true,
    });
    expect(rightsFor(ROLE_PERMISSIONS.User, 'production')).toEqual({
      view: true,
      create: false,
      edit: false,
      delete: false,
      export: false,
    });
    expect(rightsFor(ROLE_PERMISSIONS.User, 'settings').view).toBe(false);
  });
});
