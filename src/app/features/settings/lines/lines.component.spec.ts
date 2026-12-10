// ============================================================
// TPMS — Lines settings: a failed read is not an empty plant
// ------------------------------------------------------------
// The settings lists read through a service whose error path used
// to stop at console.error, leaving `loading` false and no rows:
// the page then told the user the plant has no lines configured.
// These checks pin the corrected behaviour.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { of, throwError } from 'rxjs';

import { LinesComponent } from './lines.component';
import { LineService } from '../../../core/services/line.service';
import { TranslationService } from '../../../core/services/translation.service';
import { PermissionService } from '../../../core/permissions/permission.service';

class FakeLineService {
  fail = false;
  lines: any[] = [];
  getAll = () => this.fail ? throwError(() => new Error('network down')) : of(this.lines);
  update = (_line: any) => of({});
}

describe('LinesComponent load failures', () => {
  let service: FakeLineService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LinesComponent, NoopAnimationsModule],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },
        { provide: LineService, useClass: FakeLineService },
        { provide: TranslationService, useValue: { translate: (key: string) => key, dir: () => 'ltr' } },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
      ],
    }).compileComponents();
    service = TestBed.inject(LineService) as unknown as FakeLineService;
  });

  function render(): HTMLElement {
    const fixture = TestBed.createComponent(LinesComponent);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  it('says the read failed instead of claiming there are no lines', () => {
    service.fail = true;
    const el = render();

    expect(el.querySelector('app-data-error')).not.toBeNull();
    expect(el.querySelector('app-empty-state')).toBeNull();
  });

  it('reports a deactivate the client refuses on the spot', () => {
    // Same shape as Settings Materials: a client that throws while the call is
    // being built must not leave the screen looking like nothing happened.
    const fixture = TestBed.createComponent(LinesComponent);
    fixture.detectChanges();
    const snackBar = jasmine.createSpyObj('MatSnackBar', ['open']);
    (fixture.componentInstance as any).snackBar = snackBar;
    (fixture.componentInstance as any).dialog.open = () => ({ afterClosed: () => of(true) });
    service.update = () => { throw new Error('Fixture client is read-only.'); };

    expect(() => fixture.componentInstance.deleteLine({ id: 'l1', name: 'Line 1', active: true } as any)).not.toThrow();
    expect(snackBar.open).toHaveBeenCalled();
    const [message] = snackBar.open.calls.mostRecent().args as [string];
    expect(message).toBe('settings.lines.snackbar.deactivateError');
  });

  it('recovers the list when the retry succeeds', () => {
    service.fail = true;
    const fixture = TestBed.createComponent(LinesComponent);
    fixture.detectChanges();

    service.fail = false;
    service.lines = [{ id: 'l1', name: 'Line 1', active: true, createdAt: '2026-01-01T00:00:00Z' }];
    (fixture.nativeElement.querySelector('.data-error__retry') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-data-error')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Line 1');
  });
});
