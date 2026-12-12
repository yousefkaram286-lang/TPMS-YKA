// ============================================================
// TPMS — Navigation Constants
// ============================================================
import { NavItem } from '../models/nav-item.model';

export const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: 'dashboard',
    route: '/dashboard',
    permission: 'dashboard:view',
  },
  {
    id: 'production',
    label: 'Production',
    icon: 'precision_manufacturing',
    route: '/production',
    permission: 'production:view',
  },
  { id: 'maintenance', label: 'Maintenance', icon: 'build', route: '/maintenance', permission: 'maintenance:view' },
  {
    id: 'output-release',
    label: 'Output Release',
    icon: 'output',
    route: '/output-release',
    permission: 'outputRelease:view',
  },
  {
    id: 'materials',
    label: 'Materials',
    icon: 'inventory_2',
    route: '/materials',
    permission: 'materials:view',
  },
  {
    id: 'quality',
    label: 'Quality',
    icon: 'verified',
    route: '/quality',
    permission: 'quality:view',
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: 'assessment',
    route: '/reports',
    permission: 'reports:view',
  },
  {
    id: 'users',
    label: 'Users',
    icon: 'group',
    route: '/users',
    permission: 'users:view',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: 'settings',
    route: '/settings',
    permission: 'settings:view',
  },
];
