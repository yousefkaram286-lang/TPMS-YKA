// ============================================================
// TPMS — Settings Products: a product used anywhere is not deleted
// ------------------------------------------------------------
// The old guard only looked at recipes, so a product that appears in
// production, quality or release records could be deleted and leave
// those rows pointing at nothing.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';

import { ProductsComponent } from './products.component';
import { ProductService } from '../../../core/services/product.service';
import { RecipeService } from '../../../core/services/recipe.service';
import { ProductionService } from '../../../core/services/production.service';
import { QualityService } from '../../../core/services/quality.service';
import { OutputReleaseService } from '../../../core/services/output-release.service';
import { PermissionService } from '../../../core/permissions/permission.service';

describe('ProductsComponent delete guard', () => {
  let productService: any;
  let data: { recipes: any[]; productions: any[]; quality: any[]; releases: any[] };

  beforeEach(async () => {
    data = { recipes: [], productions: [], quality: [], releases: [] };
    productService = {
      getAll: () => of([]),
      update: jasmine.createSpy('update').and.returnValue(of({})),
      delete: jasmine.createSpy('delete').and.returnValue(of(undefined)),
    };

    await TestBed.configureTestingModule({
      imports: [ProductsComponent, NoopAnimationsModule],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },
        { provide: ProductService, useValue: productService },
        { provide: RecipeService, useValue: { getAll: () => of(data.recipes) } },
        { provide: ProductionService, useValue: { getAll: () => of(data.productions) } },
        { provide: QualityService, useValue: { getAll: () => of(data.quality) } },
        { provide: OutputReleaseService, useValue: { getAll: () => of(data.releases) } },
      ],
    }).compileComponents();
  });

  function render(confirm: boolean) {
    const fixture = TestBed.createComponent(ProductsComponent);
    fixture.detectChanges();
    (fixture.componentInstance as any).dialog.open = () => ({ afterClosed: () => of(confirm) });
    return fixture;
  }

  const product = { id: 'p1', name: 'Block 20', active: true } as any;

  it('deactivates a product that production records reference', () => {
    data.productions = [{ id: 'pr1', productId: 'p1' }];
    const fixture = render(true);

    fixture.componentInstance.deleteProduct(product);

    expect(productService.delete).not.toHaveBeenCalled();
    expect(productService.update).toHaveBeenCalled();
    expect(productService.update.calls.mostRecent().args[0].active).toBeFalse();
  });

  it('deactivates a product that a quality test references', () => {
    data.quality = [{ id: 'q1', productId: 'p1' }];
    const fixture = render(true);

    fixture.componentInstance.deleteProduct(product);

    expect(productService.delete).not.toHaveBeenCalled();
    expect(productService.update).toHaveBeenCalled();
  });

  it('deactivates a product that a release references', () => {
    data.releases = [{ id: 'r1', productId: 'p1' }];
    const fixture = render(true);

    fixture.componentInstance.deleteProduct(product);

    expect(productService.delete).not.toHaveBeenCalled();
    expect(productService.update).toHaveBeenCalled();
  });

  it('deletes a product nothing references', () => {
    const fixture = render(true);

    fixture.componentInstance.deleteProduct({ id: 'p9', name: 'Unused', active: true } as any);

    expect(productService.delete).toHaveBeenCalledWith('p9');
  });
});
