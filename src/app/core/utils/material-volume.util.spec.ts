
import { materialVolumePreview as preview } from './material-volume.util';
describe('display-only material volume applicability', () => {
 it('does not invent cement volume or require a factor for water', () => {
  expect(preview('Cement','kg',200)).toEqual({cubicMeters:null,status:'NOT_APPLICABLE'});
  expect(preview('Water','L',0)).toEqual({cubicMeters:null,status:'NOT_APPLICABLE'});
 });
 it('uses only the supplied Sand and Aggregate factors', () => {
  expect(preview('Sand','kg',3250,1625)).toEqual({cubicMeters:2,status:'OK'});
  expect(preview('Aggregate','kg',3100,1550)).toEqual({cubicMeters:2,status:'OK'});
 });
 it('requires missing/invalid factors, including for zero quantities', () => {
  for (const factor of [undefined,0,-1,NaN]) {
   expect(preview('Sand','kg',0,factor)).toEqual({cubicMeters:null,status:'CONFIGURATION_REQUIRED'});
  }
  expect(preview('Sand','kg',0,1625)).toEqual({cubicMeters:0,status:'OK'});
 });
 it('permits an explicitly configured additional kg material without inventing its factor', () => {
  expect(preview('Other','kg',100,50)).toEqual({cubicMeters:2,status:'OK'});
 });
});
