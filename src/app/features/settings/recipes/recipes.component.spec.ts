// ============================================================
// TPMS — Settings Recipes: a recipe that production history rests on stays
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { of } from 'rxjs';

import { RecipesComponent } from './recipes.component';
import { RecipeService } from '../../../core/services/recipe.service';
import { ProductService } from '../../../core/services/product.service';
import { MaterialService } from '../../../core/services/material.service';
import { ProductionService } from '../../../core/services/production.service';
import { PermissionService } from '../../../core/permissions/permission.service';

describe('RecipesComponent delete guard', () => {
  let recipeService: any;
  let productions: any[];

  beforeEach(async () => {
    productions = [];
    recipeService = {
      getAll: () => of([]),
      delete: jasmine.createSpy('delete').and.returnValue(of(undefined)),
    };

    await TestBed.configureTestingModule({
      imports: [RecipesComponent, NoopAnimationsModule],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },
        { provide: RecipeService, useValue: recipeService },
        { provide: ProductService, useValue: { getAll: () => of([]) } },
        { provide: MaterialService, useValue: { getAll: () => of([]) } },
        { provide: ProductionService, useValue: { getAll: () => of(productions) } },
      ],
    }).compileComponents();
  });

  function render(confirm: boolean) {
    const fixture = TestBed.createComponent(RecipesComponent);
    fixture.detectChanges();
    (fixture.componentInstance as any).dialog.open = () => ({ afterClosed: () => of(confirm) });
    return fixture;
  }

  const recipe = { id: 'r1', productId: 'p1', items: [{ materialId: 'm1', quantity: 2 }], createdAt: '2026-01-01' } as any;

  it('refuses to delete a recipe whose product already has production records', () => {
    productions = [{ id: 'pr1', productId: 'p1' }];
    const fixture = render(true);

    fixture.componentInstance.deleteRecipe(recipe);

    expect(recipeService.delete).not.toHaveBeenCalled();
  });

  it('refuses to delete a seeded demo recipe', () => {
    const fixture = render(true);

    fixture.componentInstance.deleteRecipe({ ...recipe, demo: true } as any);

    expect(recipeService.delete).not.toHaveBeenCalled();
  });

  it('deletes a recipe nothing has produced against', () => {
    const fixture = render(true);

    fixture.componentInstance.deleteRecipe({ ...recipe, productId: 'p9' } as any);

    expect(recipeService.delete).toHaveBeenCalledWith('r1');
  });
});
