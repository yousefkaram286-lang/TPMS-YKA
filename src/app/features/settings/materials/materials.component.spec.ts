// ============================================================
// TPMS — Settings Materials: a referenced material is deactivated, not deleted
// ------------------------------------------------------------
// Deleting a material that stored records or a recipe still point at
// leaves those rows referencing nothing. The list now checks first and
// offers deactivation, which keeps history readable.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of } from 'rxjs';

import { MaterialsSettingsComponent } from './materials.component';
import { MaterialService } from '../../../core/services/material.service';
import { RecipeService } from '../../../core/services/recipe.service';
import { MaterialsService } from '../../../core/services/materials.service';
import { PermissionService } from '../../../core/permissions/permission.service';

describe('MaterialsSettingsComponent delete guard', () => {
  let materialService: any;
  let recipes: any[];
  let records: any[];

  beforeEach(async () => {
    recipes = [];
    records = [];
    materialService = {
      getAll: () => of([]),
      update: jasmine.createSpy('update').and.returnValue(of({})),
      delete: jasmine.createSpy('delete').and.returnValue(of(undefined)),
    };

    await TestBed.configureTestingModule({
      imports: [MaterialsSettingsComponent, NoopAnimationsModule],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },
        { provide: MaterialService, useValue: materialService },
        { provide: RecipeService, useValue: { getAll: () => of(recipes) } },
        { provide: MaterialsService, useValue: { getAll: () => of(records) } },
        { provide: MatSnackBar, useValue: jasmine.createSpyObj('MatSnackBar', ['open']) },
      ],
    }).compileComponents();
  });

  /** The component imports MatDialogModule, so its own instance is the one to stub. */
  function render(confirm: boolean) {
    const fixture = TestBed.createComponent(MaterialsSettingsComponent);
    fixture.detectChanges();
    (fixture.componentInstance as any).dialog.open = () => ({ afterClosed: () => of(confirm) });
    return fixture;
  }

  it('deactivates a material that stored records still reference, instead of deleting it', () => {
    records = [{ id: 'r1', materials: [{ materialId: 'm1', materialName: 'Cement' }] }];
    const fixture = render(true);

    fixture.componentInstance.deleteMaterial({ id: 'm1', name: 'Cement', active: true } as any);

    expect(materialService.delete).not.toHaveBeenCalled();
    expect(materialService.update).toHaveBeenCalled();
    const updated = materialService.update.calls.mostRecent().args[0];
    expect(updated.id).toBe('m1');
    expect(updated.active).toBeFalse();
  });

  it('deactivates a material a recipe still uses', () => {
    recipes = [{ id: 'rec1', productId: 'p1', items: [{ materialId: 'm1', quantity: 200 }] }];
    const fixture = render(true);

    fixture.componentInstance.deleteMaterial({ id: 'm1', name: 'Cement', active: true } as any);

    expect(materialService.delete).not.toHaveBeenCalled();
    expect(materialService.update).toHaveBeenCalled();
  });

  it('tells the user when the client refuses the save on the spot', () => {
    // The isolated fixture client throws synchronously instead of rejecting:
    // without the guard the exception escapes the error handler and the screen
    // does nothing at all, which reads as a save that worked.
    records = [{ id: 'r1', materials: [{ materialId: 'm1', materialName: 'Cement' }] }];
    materialService.update = jasmine.createSpy('update').and.callFake(() => { throw new Error('Fixture client is read-only.'); });
    const fixture = render(true);
    // MatSnackBarModule is imported by the component, so it holds its own instance.
    const snackBar = jasmine.createSpyObj('MatSnackBar', ['open']);
    (fixture.componentInstance as any).snackBar = snackBar;

    expect(() => fixture.componentInstance.deleteMaterial({ id: 'm1', name: 'Cement', active: true } as any)).not.toThrow();
    expect(snackBar.open).toHaveBeenCalled();
    const [message] = snackBar.open.calls.mostRecent().args as [string];
    expect(message).toContain('read-only');
  });

  it('deletes a material nothing references', () => {
    const fixture = render(true);

    fixture.componentInstance.deleteMaterial({ id: 'm9', name: 'Unused', active: true } as any);

    expect(materialService.delete).toHaveBeenCalledWith('m9');
    expect(materialService.update).not.toHaveBeenCalled();
  });

  it('does nothing when the user cancels the deactivation', () => {
    records = [{ id: 'r1', materials: [{ materialId: 'm1' }] }];
    const fixture = render(false);

    fixture.componentInstance.deleteMaterial({ id: 'm1', name: 'Cement', active: true } as any);

    expect(materialService.delete).not.toHaveBeenCalled();
    expect(materialService.update).not.toHaveBeenCalled();
  });
});
