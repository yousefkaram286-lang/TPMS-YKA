// ============================================================
// TPMS — Settings Unit Costs: a price material records were valued with stays
// ============================================================
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { of } from 'rxjs';

import { UnitCostsComponent } from './unit-costs.component';
import { UnitCostService } from '../../../core/services/unit-cost.service';
import { MaterialService } from '../../../core/services/material.service';
import { MaterialsService } from '../../../core/services/materials.service';
import { PermissionService } from '../../../core/permissions/permission.service';

describe('UnitCostsComponent delete guard', () => {
  let unitCostService: any;
  let records: any[];

  beforeEach(async () => {
    records = [];
    unitCostService = {
      getAll: () => of([]),
      delete: jasmine.createSpy('delete').and.returnValue(of(undefined)),
    };

    await TestBed.configureTestingModule({
      imports: [UnitCostsComponent, NoopAnimationsModule],
      providers: [
        { provide: PermissionService, useValue: { can: () => true, canAny: () => true, canView: () => true,
          rights: () => ({ view: true, create: true, edit: true, delete: true, export: true }) } },
        { provide: UnitCostService, useValue: unitCostService },
        { provide: MaterialService, useValue: { getAll: () => of([]) } },
        { provide: MaterialsService, useValue: { getAll: () => of(records) } },
      ],
    }).compileComponents();
  });

  function render(confirm: boolean) {
    const fixture = TestBed.createComponent(UnitCostsComponent);
    fixture.detectChanges();
    (fixture.componentInstance as any).dialog.open = () => ({ afterClosed: () => of(confirm) });
    return fixture;
  }

  const cost = { id: 'u1', materialId: 'm1', unitCost: 12.5, unit: 'kg', createdAt: '2026-01-01' } as any;

  it('refuses to delete a unit cost that material records were priced with', () => {
    records.push({ id: 'mr1', materials: [{ materialId: 'm1' }] });
    const fixture = render(true);

    fixture.componentInstance.deleteUnitCost(cost);

    expect(unitCostService.delete).not.toHaveBeenCalled();
  });

  it('deletes a unit cost for a material with no records', () => {
    const fixture = render(true);

    fixture.componentInstance.deleteUnitCost({ ...cost, materialId: 'm9' } as any);

    expect(unitCostService.delete).toHaveBeenCalledWith('u1');
  });
});
