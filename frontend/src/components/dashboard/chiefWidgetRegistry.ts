export type ChiefWidgetKey = 'critical_exceptions' | 'pending_approvals';

export interface ChiefWidgetDefinition {
  key: ChiefWidgetKey;
  title: string;
  requiredAnyPermission: string[];
}

/**
 * Chief-facing widgets are delegated by ownership of their underlying data.
 * `settings.manage` is intentionally absent: organization configuration is not
 * authority to inspect schedules, member health, minutes, or approvals.
 *
 * Both widgets list things waiting on somebody. Totals (members, events ahead,
 * shifts today, training records) are left off the dashboard by owner rule,
 * 2026-12-26, so holding members.manage alone no longer opens My Department:
 * that member's queue is "Your work" on the Personal tab.
 */
export const CHIEF_WIDGET_REGISTRY: readonly ChiefWidgetDefinition[] = [
  {
    key: 'critical_exceptions',
    title: 'Critical exceptions',
    requiredAnyPermission: [
      'meetings.manage',
      'minutes.manage',
      'scheduling.manage',
      'inventory.check_manage',
      'notifications.manage',
    ],
  },
  { key: 'pending_approvals', title: 'Pending approvals', requiredAnyPermission: ['admin_hours.manage'] },
] as const;

export const canViewChiefDashboard = (checkPermission: (permission: string) => boolean) =>
  CHIEF_WIDGET_REGISTRY.some(({ requiredAnyPermission }) => requiredAnyPermission.some(checkPermission));
