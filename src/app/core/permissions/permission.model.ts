// ============================================================
// TPMS — Permission Matrix
// One place that answers "may this role do this?" for the whole
// application. The router guards, the sidebar and the action
// buttons all read from here, so the three can never disagree.
// ============================================================

import { User } from '../models/user.model';

/** The roles the profiles table allows (public.profiles.role). */
export type UserRole = User['role'];

/** The parts of the application a permission can be granted on. */
export type Section =
  | 'dashboard'
  | 'production'
  | 'outputRelease'
  | 'materials'
  | 'quality'
  | 'reports'
  | 'users'
  | 'settings'
  | 'maintenance';

/** What a role may do inside a section. */
export type Action = 'view' | 'create' | 'edit' | 'delete' | 'export';

export type Permission = `${Section}:${Action}`;

export const SECTIONS: readonly Section[] = [
  'dashboard',
  'production',
  'outputRelease',
  'materials',
  'quality',
  'reports',
  'users',
  'settings',
  'maintenance',
];

export const ACTIONS: readonly Action[] = ['view', 'create', 'edit', 'delete', 'export'];

/** Every permission the application knows about, in a stable order. */
export const ALL_PERMISSIONS: readonly Permission[] = SECTIONS.flatMap((section) =>
  ACTIONS.map((action) => `${section}:${action}` as Permission)
);

// Maintenance has no delete operation and exports use the existing reports grant.
const ADMIN_PERMISSIONS: readonly Permission[] = ALL_PERMISSIONS.filter(p => p !== 'maintenance:delete' && p !== 'maintenance:export');

/**
 * The User role mirrors what the database allows it: SELECT on the business
 * tables (supabase/migrations/20260830_rbac.sql), plus PDF export of the data it
 * may read (the owner's decision of 10 Dec 2026). It still has no
 * create/edit/delete, no users section and no settings section. Export is a
 * read: it produces a document from rows the role can already open, so it needs
 * no new database write policy. Anything wider is a factory decision, not a
 * code one.
 */
const USER_PERMISSIONS: readonly Permission[] = [
  'dashboard:view',
  'production:view',
  'outputRelease:view',
  'materials:view',
  'quality:view',
  'reports:view',
  'reports:export',
  'maintenance:view',
];

export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
  Admin: ADMIN_PERMISSIONS,
  User: USER_PERMISSIONS,
};

/** Permissions for a role, or none when there is no role (signed out). */
export function permissionsForRole(role: UserRole | null | undefined): readonly Permission[] {
  if (!role) return [];
  return ROLE_PERMISSIONS[role] ?? [];
}

/** True when the given permission list contains the permission. */
export function listHas(
  permissions: readonly Permission[],
  permission: Permission
): boolean {
  return permissions.includes(permission);
}

/** The five answers for one section, for templates that render actions. */
export interface SectionRights {
  readonly view: boolean;
  readonly create: boolean;
  readonly edit: boolean;
  readonly delete: boolean;
  readonly export: boolean;
}

export function rightsFor(
  permissions: readonly Permission[],
  section: Section
): SectionRights {
  return {
    view: listHas(permissions, `${section}:view`),
    create: listHas(permissions, `${section}:create`),
    edit: listHas(permissions, `${section}:edit`),
    delete: listHas(permissions, `${section}:delete`),
    export: listHas(permissions, `${section}:export`),
  };
}
