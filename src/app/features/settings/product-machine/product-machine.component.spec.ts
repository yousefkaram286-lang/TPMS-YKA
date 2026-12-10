// ============================================================
// TPMS — Production Config: a refused delete is not a success,
// and the confirm says what the delete leaves behind
// ------------------------------------------------------------
// The delete handler used to stop at console.error, so a refused
// delete looked identical to a successful one until the list was
// reloaded. It now tells the user. The confirm dialog also names
// the row and, when this is the product's last rate, says which
// rate the next production entry will use.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, throwError } from 'rxjs';

import { ProductMachineComponent } from './product-machine.component';
import { ProductMachineService } from '../../../core/services/product-machine.service';
import { ProductService } from '../../../core/services/product.service';
import { MachineService } from '../../../core/services/machine.service';
import { TranslationService } from '../../../core/services/translation.service';
import { PermissionService } from '../../../core/permissions/permission.service';

const PRODUCT = { id: 'p1', name: 'Block 20', piecesPerPress: 8, active: true, createdAt: '2026-01-01T00:00:00Z' };
const MACHINE = { id: 'm1', name: 'Press A', active: true, createdAt: '2026-01-01T00:00:00Z' };
const CONFIG = { id: 'cfg-1', productId: 'p1', machineId: 'm1', piecesPerPress: 10, createdAt: '2026-01-01T00:00:00Z' };

describe('ProductMachineComponent delete failures', () => {
  let snackBar: jasmine.SpyObj<MatSnackBar>;
  let configService: any;
  let productService: any;
  let machineService: any;

  beforeEach(async () => {
    snackBar = jasmine.createSpyObj('MatSnackBar', ['open']);
    configService = {
      getAll: () => of([]),
      delete: () => throwError(() => new Error('delete refused')),
    };
    productService = { getAll: () => of([]) };
    machineService = { getAll: () => of([]) };

    await TestBed.configureTestingModule({
      imports: [ProductMachineComponent, NoopAnimationsModule],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },
        { provide: ProductMachineService, useValue: configService },
        { provide: ProductService, useValue: productService },
        { provide: MachineService, useValue: machineService },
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

  /** Renders the screen with the given data and returns the confirm dialog payload. */
  function confirmMessage(configs: any[], products: any[] = [PRODUCT]): string {
    configService.getAll = () => of(configs);
    productService.getAll = () => of(products);
    machineService.getAll = () => of([MACHINE]);

    const fixture = TestBed.createComponent(ProductMachineComponent);
    fixture.detectChanges();

    const translation = TestBed.inject(TranslationService) as any;
    spyOn(translation, 'translate').and.callFake((key: string, params?: any) =>
      params ? `${key} ${JSON.stringify(params)}` : key);

    let payload: any;
    (fixture.componentInstance as any).dialog.open = (_component: unknown, options: any) => {
      payload = options?.data;
      return { afterClosed: () => of(false) };
    };

    fixture.componentInstance.deleteConfig({ ...CONFIG } as any);
    return payload?.message ?? '';
  }

  it('names the row it will delete when the product keeps another rate', () => {
    const message = confirmMessage([
      { ...CONFIG },
      { ...CONFIG, id: 'cfg-2', machineId: 'm2', piecesPerPress: 12 }
    ]);

    expect(message).toContain('settings.productionConfig.delete.message.row');
    expect(message).toContain('"product":"Block 20"');
    expect(message).toContain('"machine":"Press A"');
    expect(message).toContain('"rate":10');
  });

  it('says which rate the next entry uses when this is the last one', () => {
    const message = confirmMessage([{ ...CONFIG }]);

    expect(message).toContain('settings.productionConfig.delete.message.lastRate');
    expect(message).toContain('"product":"Block 20"');
    expect(message).toContain('"rate":8');
  });

  it('warns that the product has no rate of its own when this is the last one', () => {
    const message = confirmMessage([{ ...CONFIG }], [{ ...PRODUCT, piecesPerPress: 0 }]);

    expect(message).toContain('settings.productionConfig.delete.message.noRate');
    expect(message).toContain('"product":"Block 20"');
  });
});
