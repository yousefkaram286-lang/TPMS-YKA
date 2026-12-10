// ============================================================
// TPMS — Production Config: a refused delete is not a success
// ------------------------------------------------------------
// The delete handler used to stop at console.error, so a refused
// delete looked identical to a successful one until the list was
// reloaded. It now tells the user.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, throwError } from 'rxjs';

import { ProductMachineComponent } from './product-machine.component';
import { ProductMachineService } from '../../../core/services/product-machine.service';
import { ProductService } from '../../../core/services/product.service';
import { MachineService } from '../../../core/services/machine.service';
import { TranslationService } from '../../../core/services/translation.service';
import { PermissionService } from '../../../core/permissions/permission.service';

describe('ProductMachineComponent delete failures', () => {
  let snackBar: jasmine.SpyObj<MatSnackBar>;
  let configService: any;

  beforeEach(async () => {
    snackBar = jasmine.createSpyObj('MatSnackBar', ['open']);
    configService = {
      getAll: () => of([]),
      delete: () => throwError(() => new Error('delete refused')),
    };

    await TestBed.configureTestingModule({
      imports: [ProductMachineComponent, NoopAnimationsModule],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },
        { provide: ProductMachineService, useValue: configService },
        { provide: ProductService, useValue: { getAll: () => of([]) } },
        { provide: MachineService, useValue: { getAll: () => of([]) } },
        { provide: TranslationService, useValue: { translate: (k: string) => k, t: (k: string) => k, dir: () => 'ltr' } },
        { provide: MatSnackBar, useValue: snackBar },
      ],
    }).compileComponents();
  });

  it('tells the user when the delete is refused', () => {
    const fixture = TestBed.createComponent(ProductMachineComponent);
    fixture.detectChanges();

    // The component imports MatDialogModule, so it holds its own MatDialog
    // instance: stub that one so the confirm dialog resolves true.
    (fixture.componentInstance as any).dialog.open = () => ({ afterClosed: () => of(true) });

    fixture.componentInstance.deleteConfig({ id: 'cfg-1' } as any);

    expect(snackBar.open).toHaveBeenCalled();
    const [message] = snackBar.open.calls.mostRecent().args as [string];
    expect(message).toBe('settings.productionConfig.delete.failed');
  });
});
