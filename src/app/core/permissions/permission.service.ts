// ============================================================
// TPMS — Permission Service
// Reads the signed-in user's role and answers permission
// questions for guards, the sidebar and action buttons.
// ============================================================

import { Injectable, computed, inject } from '@angular/core';
import { AuthService } from '../services/auth.service';
import {
  Permission,
  Section,
  SectionRights,
  permissionsForRole,
  rightsFor,
} from './permission.model';

@Injectable({ providedIn: 'root' })
export class PermissionService {
  private auth = inject(AuthService);

  /** The signed-in user's permissions; empty when signed out. */
  readonly permissions = computed<readonly Permission[]>(() =>
    permissionsForRole(this.auth.userRole())
  );

  /** May the signed-in user do this one thing? */
  can(permission: Permission): boolean {
    return this.permissions().includes(permission);
  }

  /** May the signed-in user do any of these things? */
  canAny(permissions: readonly Permission[]): boolean {
    return permissions.some((permission) => this.can(permission));
  }

  /** May the signed-in user open this section at all? */
  canView(section: Section): boolean {
    return this.can(`${section}:view`);
  }

  /** All five answers for a section, for templates that render actions. */
  rights(section: Section): SectionRights {
    return rightsFor(this.permissions(), section);
  }
}
