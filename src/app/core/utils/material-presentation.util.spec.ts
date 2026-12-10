
import { MaterialPresentationUtil as P } from './material-presentation.util';
import { MaterialTransactionItem } from '../models/material-record.model';
const item = (over: Partial<MaterialTransactionItem> = {}): MaterialTransactionItem => ({
 materialId:'synthetic',materialName:'Sand',unit:'kg',perMixStandard:10,perMixActual:12,
 theoreticalQuantity:20,actualQuantity:24,variance:4,dimensionOk:true,unitCost:2,totalCost:48,...over
});
describe('material snapshot presentation', () => {
 it('preserves configured zero costs and zero variances', () => {
   expect(P.itemCost(item({unitCost:0,totalCost:0}))).toBe(0);
   expect(P.standardConfigured(item({variance:0}))).toBeTrue();
 });
 it('does not present deferred or ambiguous zero costs as free', () => {
   expect(P.itemCost(item({dimensionOk:false,unitCost:0,totalCost:0}))).toBeNull();
   expect(P.itemCost(item({dimensionOk:undefined}))).toBeNull();
   expect(P.itemCost(item({unitCost:NaN}))).toBeNull();
 });
 it('does not infer a recipe from a zero or invalid standard', () => {
   expect(P.standardConfigured(item({perMixStandard:0}))).toBeFalse();
   expect(P.standardConfigured(item({perMixStandard:NaN}))).toBeFalse();
 });
 it('never presents a partially priced total as complete', () => {
   expect(P.itemsCost([item(),item({dimensionOk:false})])).toBeNull();
   expect(P.itemsCost([item(),item()])).toBe(96);
   expect(P.itemsCost([])).toBe(0);
 });
 it('does not mutate stored quantities, standards or costs', () => {
   const row = item({dimensionOk:false,perMixStandard:0}), before = JSON.stringify(row);
   P.itemsCost([row]); P.standardConfigured(row);
   expect(JSON.stringify(row)).toBe(before);
 });
 it('preserves positive legacy totals, flags ambiguous legacy zero', () => {
   expect(P.recordCost({materials:[],totalCost:15} as any)).toBe(15);
   expect(P.recordCost({materials:[],totalCost:0} as any)).toBeNull();
 });

  it('translates the four canonical material names and leaves custom ones alone', () => {
    expect(P.canonicalNameKey('Cement')).toBe('materials.name.cement');
    expect(P.canonicalNameKey(' sand ')).toBe('materials.name.sand');
    expect(P.canonicalNameKey('Aggregate')).toBe('materials.name.aggregate');
    expect(P.canonicalNameKey('water')).toBe('materials.name.water');
    expect(P.canonicalNameKey('Fly ash')).toBeNull();
    expect(P.canonicalNameKey(null)).toBeNull();
  });
});
