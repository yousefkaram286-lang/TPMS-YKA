// ============================================================
// TPMS — Users screen follows the permission matrix
// ------------------------------------------------------------
// The screen is Admin-only behind a route guard, so this is the
// second line: even if a signed-in account reaches the route, the
// create form, the edit button and the activate/deactivate button
// are offered only when the matrix grants them. A read that fails
// must say so instead of rendering an empty user list.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';

import { UserManagementComponent } from './user-management.component';
import { UserManagementService } from '../../core/services/user-management.service';
import { AuthService } from '../../core/services/auth.service';
import { TranslationService } from '../../core/services/translation.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { User } from '../../core/models/user.model';
import { EN } from '../../core/i18n/en';

const ADMIN: User = {
  id: 'u-admin', email: 'admin@tpms.local', username: 'admin', displayName: 'Site Admin',
  role: 'Admin', active: true, createdAt: '2026-01-01T00:00:00Z'
} as User;

const OPERATOR: User = {
  id: 'u-op', email: 'operator@tpms.local', username: 'operator', displayName: 'Line Operator',
  role: 'User', active: true, createdAt: '2026-02-01T00:00:00Z'
} as User;

class FakeUserService {
  users: User[] = [ADMIN, OPERATOR];
  /** Flip to make the next read fail the way a dropped connection does. */
  fail = false;
  listUsers = () => this.fail ? Promise.reject(new Error('network down')) : Promise.resolve(this.users);
  createUser = () => Promise.resolve({ success: true });
  updateUser = () => Promise.resolve({ success: true });
}

describe('UserManagementComponent permissions', () => {
  let rights: { view: boolean; create: boolean; edit: boolean; delete: boolean; export: boolean };

  beforeEach(() => {
    rights = { view: true, create: false, edit: false, delete: false, export: false };
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, UserManagementComponent],
      providers: [
        { provide: UserManagementService, useClass: FakeUserService },
        // The signed-in account is the admin in the list, so the screen has to
        // stop that account from deactivating itself.
        { provide: AuthService, useValue: { currentUser: () => ADMIN, userRole: () => 'Admin', isAdmin: () => true } },
        {
          provide: PermissionService,
          useValue: {
            can: () => true, canAny: () => true, canView: () => true,
            rights: () => rights
          }
        }
      ]
    });
  });

  async function createComponent() {
    const fixture = TestBed.createComponent(UserManagementComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  const submitButton = (el: HTMLElement) => el.querySelector('.form-actions button[type="submit"]');
  const rowActionButtons = (el: HTMLElement) => Array.from(el.querySelectorAll('.row-actions button'));

  it('renders the accounts but offers no create, edit or deactivate without the rights', async () => {
    const fixture = await createComponent();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelectorAll('tbody tr').length).toBe(2);
    expect(el.querySelector('.user-cell__name')?.textContent).toContain('Site Admin');

    expect(submitButton(el)).toBeNull();
    expect(rowActionButtons(el).length).toBe(0);
  });

  it('offers create and edit when the matrix grants them', async () => {
    rights = { view: true, create: true, edit: true, delete: true, export: true };
    const fixture = await createComponent();
    const el = fixture.nativeElement as HTMLElement;

    expect(submitButton(el)).not.toBeNull();
    // Two buttons (edit, activate/deactivate) on each of the two rows.
    expect(rowActionButtons(el).length).toBe(4);
  });

  it('offers edit but not create when only edit is granted', async () => {
    rights = { view: true, create: false, edit: true, delete: false, export: false };
    const fixture = await createComponent();
    const el = fixture.nativeElement as HTMLElement;

    expect(submitButton(el)).toBeNull();
    expect(rowActionButtons(el).length).toBe(4);
  });

  it('reports a failed read instead of showing an empty user list', async () => {
    const service = TestBed.inject(UserManagementService) as unknown as FakeUserService;
    service.fail = true;
    const fixture = await createComponent();
    const el = fixture.nativeElement as HTMLElement;

    const alert = el.querySelector('.users-error');
    // The service text is preserved for an unknown failure (the same rule the
    // other screens follow), and it is shown as an error, never as success.
    expect(alert?.textContent).toContain('network down');
    expect(alert?.classList.contains('alert-error')).toBe(true);
    // Not the "no accounts yet" state: nothing was read, so nothing is claimed.
    expect(el.querySelector('app-empty-state')).toBeNull();
    expect(el.querySelectorAll('tbody tr').length).toBe(0);
  });

  it('disables deactivating the signed-in account', async () => {
    rights = { view: true, create: false, edit: true, delete: false, export: false };
    const fixture = await createComponent();
    const el = fixture.nativeElement as HTMLElement;

    const toggle = el.querySelector('.action-toggle') as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute('title')).toBe(EN['users.self.deactivateBlocked']);
  });

  it('keeps the stored role value when the role is shown', async () => {
    const fixture = await createComponent();
    const el = fixture.nativeElement as HTMLElement;
    const labels = Array.from(el.querySelectorAll('.role-badge')).map(badge => badge.textContent?.trim());

    const translation = TestBed.inject(TranslationService);
    expect(labels).toEqual([translation.translate('users.role.admin'), translation.translate('users.role.user')]);
    expect((TestBed.inject(UserManagementService) as unknown as FakeUserService).users[0].role).toBe('Admin');
  });
});
