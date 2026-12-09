
import { MaterialConversionUtil, OK, CONFIGURATION_REQUIRED } from './material-conversion.util';
export const NOT_APPLICABLE = 'NOT_APPLICABLE';
export interface MaterialVolumePreview {
  cubicMeters: number | null;
  status: typeof OK | typeof CONFIGURATION_REQUIRED | typeof NOT_APPLICABLE;
}
/** Display-only applicability. Never supplies or changes a conversion factor. */
export function materialVolumePreview(name: string, unit: string, quantity: number, factor?: number): MaterialVolumePreview {
  const needsFactor = ['sand','aggregate'].includes(name.toLowerCase());
  if (unit !== 'kg' || (factor == null && !needsFactor)) return {cubicMeters:null,status:NOT_APPLICABLE};
  const result = MaterialConversionUtil.kgToM3(quantity, factor);
  return {cubicMeters:result.status === OK ? result.cubicMeters : null,status:result.status};
}
