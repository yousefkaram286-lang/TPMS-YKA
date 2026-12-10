
import { MaterialRecord, MaterialTransactionItem } from '../models/material-record.model';
type Item = Partial<MaterialTransactionItem>;
/** Presentation only: never edits or reprices historical transaction snapshots. */
export class MaterialPresentationUtil {
  static standardConfigured(item: Item): boolean {
    // Stored zero has no "recipe configured" marker; do not infer it from today's recipe.
    return typeof item.perMixStandard === 'number' && Number.isFinite(item.perMixStandard) && item.perMixStandard > 0;
  }
  /**
   * Translation key for one of the four canonical materials, or null for a name
   * that came from master data. The canonical list is UI copy, so it is
   * translated; a custom material keeps whatever the user typed.
   */
  static canonicalNameKey(name: string | null | undefined): string | null {
    const n = (name ?? '').trim().toLowerCase();
    return n === 'cement' || n === 'sand' || n === 'aggregate' || n === 'water'
      ? `materials.name.${n}`
      : null;
  }

  static itemCost(item: Item): number | null {
    return item.dimensionOk === true && typeof item.unitCost === 'number' && Number.isFinite(item.unitCost) && item.unitCost >= 0
      && typeof item.totalCost === 'number' && Number.isFinite(item.totalCost) && item.totalCost >= 0 ? item.totalCost : null;
  }
  static sum(values: (number | null)[]): number | null {
    return values.some(value => value === null) ? null : (values as number[]).reduce((sum, value) => sum + value, 0);
  }
  static itemsCost(items: Item[]): number | null { return this.sum(items.map(item => this.itemCost(item))); }
  static recordCost(record: MaterialRecord): number | null {
    if (record.materials?.length) return this.itemsCost(record.materials);
    // Preserve positive legacy snapshot totals; a non-itemized zero is ambiguous.
    return typeof record.totalCost === 'number' && Number.isFinite(record.totalCost) && record.totalCost > 0
      ? record.totalCost
      : null;
  }
}
