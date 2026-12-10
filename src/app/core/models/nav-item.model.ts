// ============================================================
// TPMS — Navigation Item Model
// ============================================================

import { Permission } from '../permissions/permission.model';

export interface NavItem {
  id: string;
  label: string;
  icon: string;
  route: string;
  /** The permission required to see and open this item. */
  permission?: Permission;
  /** @deprecated kept for older callers; the permission field decides. */
  roles?: ('Admin' | 'User')[];
  badge?: string | number;
  children?: NavItem[];
}
