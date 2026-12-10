// ============================================================
// TPMS — Permission Guard
// Route-level enforcement of the permission matrix. Hiding a
// menu item is not protection; this is what actually stops a
// direct URL.
// ============================================================

import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { PermissionService } from '../permissions/permission.service';
import { Permission } from '../permissions/permission.model';

/** Allows the route only when the signed-in user holds `permission`. */
export function permissionGuard(permission: Permission): CanActivateFn {
  return async () => {
    const auth = inject(AuthService);
    const router = inject(Router);

    // Wait for the persisted session restore before deciding.
    if (auth.isLoading()) {
      await auth.ready();
    }

    if (!auth.isAuthenticated()) {
      return router.createUrlTree(['/login']);
    }

    const permissions = inject(PermissionService);
    if (permissions.can(permission)) {
      return true;
    }

    // Signed in but not allowed here: say so, do not pretend the page is empty.
    return router.createUrlTree(['/forbidden']);
  };
}
