// ============================================================
// TPMS — Settings action buttons follow the permission matrix
// ------------------------------------------------------------
// Settings sits behind an Admin-only route guard, so this is the
// second line of defence: a screen that is reached must still ask
// the matrix before it offers add, edit or delete. The screens are
// checked with the rights off and with the rights on, because a
// button that never appears is as wrong as one that always does.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of } from 'rxjs';

import { LinesComponent } from './lines/lines.component';
import { ShiftsComponent } from './shifts/shifts.component';
import { LineService } from '../../core/services/line.service';
import { ShiftService } from '../../core/services/shift.service';
import { PermissionService } from '../../core/permissions/permission.service';

const LINE = { id: 'l1', name: 'Line 1 - Heavy', active: true, createdAt: '2026-01-01T00:00:00Z' };
const SHIFT = { id: 's1', name: 'Day', startTime: '07:00', endTime: '15:00', active: true, createdAt: '2026-01-01T00:00:00Z' };

class FakeLineService {
  getAll = () => of([LINE]);
  delete = () => of({});
}
class FakeShiftService {
  getAll = () => of([SHIFT]);
  delete = () => of({});
}

describe('Settings screens follow the permission matrix', () => {
  let rights: { view: boolean; create: boolean; edit: boolean; delete: boolean; export: boolean };

  beforeEach(() => {
    rights = { view: true, create: false, edit: false, delete: false, export: false };
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule],
      providers: [
        { provide: LineService, useClass: FakeLineService },
        { provide: ShiftService, useClass: FakeShiftService },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: MatSnackBar, useValue: jasmine.createSpyObj('MatSnackBar', ['open']) },
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true, rights: () => rights } }
      ]
    });
  });

  async function render<T>(component: new (...args: any[]) => T) {
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const createButtons = (el: HTMLElement) => el.querySelectorAll('.btn-primary');
  const editButtons = (el: HTMLElement) => el.querySelectorAll('.action-btn:not(.delete-btn)');
  const deleteButtons = (el: HTMLElement) => el.querySelectorAll('.delete-btn');

  it('shows the lines but offers no add, edit or delete without the rights', async () => {
    const el = await render(LinesComponent);

    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(el.textContent).toContain('Line 1 - Heavy');
    expect(createButtons(el).length).toBe(0);
    expect(editButtons(el).length).toBe(0);
    expect(deleteButtons(el).length).toBe(0);
  });

  it('offers add, edit and delete on the lines screen when the matrix grants them', async () => {
    rights = { view: true, create: true, edit: true, delete: true, export: false };
    const el = await render(LinesComponent);

    expect(createButtons(el).length).toBeGreaterThan(0);
    expect(editButtons(el).length).toBe(1);
    expect(deleteButtons(el).length).toBe(1);
  });

  it('shows the shifts but offers no add, edit or delete without the rights', async () => {
    const el = await render(ShiftsComponent);

    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(el.textContent).toContain('Day');
    expect(createButtons(el).length).toBe(0);
    expect(editButtons(el).length).toBe(0);
    expect(deleteButtons(el).length).toBe(0);
  });

  it('offers add, edit and delete on the shifts screen when the matrix grants them', async () => {
    rights = { view: true, create: true, edit: true, delete: true, export: false };
    const el = await render(ShiftsComponent);

    expect(createButtons(el).length).toBeGreaterThan(0);
    expect(editButtons(el).length).toBe(1);
    expect(deleteButtons(el).length).toBe(1);
  });
});
