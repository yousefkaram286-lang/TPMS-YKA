// ============================================================
// TPMS — Notifications
// A notification is derived from a record that actually exists:
// a failed test, a material with no price, a product that cannot
// be judged. Nothing here is invented, and an empty list is a
// valid answer.
// ============================================================

import { Permission } from '../permissions/permission.model';

export type NotificationKind =
  | 'qualityFailure'
  | 'missingUnitCost'
  | 'missingProductStandard'
  | 'unrecordedQuantity';

export type NotificationSeverity = 'error' | 'warning' | 'info';

export interface AppNotification {
  /** Stable id derived from the source record, so read state survives a reload. */
  id: string;
  kind: NotificationKind;
  severity: NotificationSeverity;
  /** Translation key for the line that names the problem. */
  titleKey: string;
  /** Data, not a translation key: the product, material or date it concerns. */
  subject: string;
  /** Where the user fixes it. */
  route: string;
  /** The permission needed to see and act on it. */
  permission: Permission;
}

export const NOTIFICATION_READ_KEY = 'tpms.notifications.read';
