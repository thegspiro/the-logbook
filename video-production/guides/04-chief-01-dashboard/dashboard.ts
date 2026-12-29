import type { Page } from '@playwright/test';

import { TEST_USER } from '../../../frontend/src/e2e/helpers';
import { CHIEF_AREAS, dashboardWork, workRow } from '../../lib/dashboardWork';
import { ZONE, dayKey, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * The chief's dashboard, as 04-chief-01-dashboard films it: the Chief
 * position's grants, the department's modules, and every Personal and My
 * Department read. Moved unchanged out of that capture so other guides can
 * open the same dashboard. Every name and number is invented.
 */
export const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
export const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();
const iso = (d: Date) => d.toISOString();
const at = (offset: number, hour: number, minute = 0) => iso(zoned(zoneDay(offset), hour, minute));
const month = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(d);

/** The Chief position's grants (DEFAULT_POSITIONS["fire_chief"] in backend/app/core/permissions.py). */
export const CHIEF_PERMISSIONS = [
  'users.view',
  'users.view_contact',
  'members.view',
  'positions.view',
  'organization.view',
  'settings.view',
  'legal.propose',
  'training.view',
  'training.view_all',
  'compliance.view',
  'scheduling.view',
  'inventory.check_view',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'fundraising.view',
  'audit.view',
  'events.view',
  'apparatus_events.signup',
  'locations.view',
  'forms.view',
  'minutes.view',
  'documents.view',
  'apparatus.view',
  'analytics.view',
  'notifications.view',
  'reports.view',
  'prospective_members.view',
  'prospective_members.view_all',
  'users.create',
  'users.edit',
  'users.delete',
  'users.update_positions',
  'members.manage',
  'members.manage_id_cards',
  'members.check_in',
  'prospective_members.manage',
  'members.assign_positions',
  'members.create',
  'positions.create',
  'positions.edit',
  'positions.update',
  'positions.delete',
  'positions.manage_permissions',
  'organization.edit',
  'organization.update_settings',
  'settings.edit',
  'settings.manage',
  'legal.publish',
  'orgchart.manage',
  'security.manage',
  'settings.manage_contact_visibility',
  'training.manage',
  'training.configure',
  'training.view_analytics',
  'compliance.manage',
  'scheduling.manage',
  'scheduling.assign',
  'scheduling.swap',
  'scheduling.report',
  'inventory.check_manage',
  'inventory.manage',
  'inventory.view_medical',
  'inventory.manage_medical',
  'storefront.manage',
  'meetings.manage',
  'elections.manage',
  'fundraising.manage',
  'audit.export',
  'audit.manage',
  'events.create',
  'events.edit',
  'events.delete',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'crr.view_contact',
  'youth_firesetter.manage',
  'events.reopen_attendance',
  'locations.create',
  'locations.edit',
  'locations.delete',
  'locations.manage',
  'forms.manage',
  'minutes.manage',
  'documents.manage',
  'apparatus.create',
  'apparatus.edit',
  'apparatus.delete',
  'apparatus.maintenance',
  'apparatus.manage',
  'apparatus.approve_driver_exception',
  'facilities.create',
  'facilities.edit',
  'facilities.delete',
  'facilities.maintenance',
  'facilities.manage',
  'facilities.view_sensitive',
  'integrations.manage',
  'notifications.manage',
  'suggestions.manage',
  'links.view',
  'links.manage',
  'evaluations.configure',
  'evaluations.manage',
  'evaluations.conduct',
  'evaluations.view_all',
  'evaluations.delete',
  'admin.access',
  'apparatus.manage_nfc_tags',
  'locations.manage_nfc_tags',
];

/** The chief, as GET /auth/me reports them. */
export const CHIEF = {
  ...TEST_USER,
  username: 'abrooks',
  email: 'avery.brooks@example.com',
  first_name: 'Avery',
  last_name: 'Brooks',
  rank: 'fire_chief',
  membership_type: 'active',
  permissions: CHIEF_PERMISSIONS,
};

// ── Modules ──────────────────────────────────────────────────────────────────

/**
 * ModuleSettings' defaults (backend/app/schemas/organization.py) with
 * Elections and Grants switched on, as GET /organization/modules reports a
 * department that has chosen its modules. Finance stays off, as it ships.
 */
const MODULE_SETTINGS = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: true,
  forms: true,
  integrations: true,
  facilities: true,
  prospective_members: true,
  public_info: true,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: true,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};
const MODULES = {
  enabled_modules: [
    'members',
    'events',
    'documents',
    'roles',
    'settings',
    ...Object.entries(MODULE_SETTINGS)
      .filter(([, on]) => on)
      .map(([key]) => key),
  ],
  module_settings: MODULE_SETTINGS,
  configured: true,
};

// ── Department figures, kept consistent across every card ───────────────────

const ACTIVE_MEMBERS = 38;
const TOTAL_MEMBERS = 44;
export const COMPLIANCE_PCT = 86;

// ── Personal tab: the chief's own shifts, events and updates ────────────────

const shift = (id: string, offset: number, start: string, end: string, apparatus: string, extra = {}) => ({
  id,
  organization_id: ORG,
  shift_date: dayKey(zoneDay(offset)),
  start_time: start,
  end_time: end,
  apparatus_name: apparatus,
  shift_officer_name: null,
  attendee_count: 0,
  call_count: 0,
  is_finalized: false,
  created_at: STAMP,
  updated_at: STAMP,
  ...extra,
});

const MY_SHIFTS = [
  shift('s-mine-1', 1, '07:00', '19:00', 'Command 1'),
  shift('s-mine-2', 8, '07:00', '19:00', 'Command 1'),
];

const OPEN_SHIFTS = [
  shift('s-open-1', 4, '19:00', '07:00', 'Engine 2', { min_staffing: 4, attendee_count: 2 }),
  shift('s-open-2', 11, '07:00', '07:00', 'Ladder 1', { min_staffing: 4, attendee_count: 3 }),
];

function eventItem(
  id: string,
  title: string,
  eventType: string,
  offset: number,
  hours: [number, number],
  location: string,
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    title,
    event_type: eventType,
    start_datetime: at(offset, hours[0]),
    end_datetime: at(offset, hours[1]),
    location_name: location,
    requires_rsvp: false,
    is_mandatory: false,
    is_cancelled: false,
    is_draft: false,
    allowed_rsvp_statuses: ['going', 'not_going'],
    rsvp_count: 0,
    going_count: 0,
    ...extra,
  };
}

const HALL = 'Station 1 Meeting Hall';
const BUSINESS_DAY = zoneDay(20);
const EVENTS = [
  eventItem('evt-drill', 'Hose and Ladder Drill', 'training', 2, [19, 21], 'Station 2 Apparatus Bay', {
    requires_rsvp: true,
    rsvp_count: 14,
    going_count: 12,
    user_rsvp_status: 'going',
  }),
  eventItem('evt-officers', 'Officers Meeting', 'business_meeting', 5, [19, 20], HALL, {
    requires_rsvp: true,
    rsvp_count: 6,
    going_count: 6,
    user_rsvp_status: 'going',
  }),
  eventItem('evt-pancake', 'Pancake Breakfast', 'fundraiser', 9, [8, 11], HALL),
  eventItem('evt-open-house', 'Station Open House', 'public_education', 16, [10, 14], HALL),
  eventItem('evt-business', `${month(BUSINESS_DAY)} Business Meeting`, 'business_meeting', 20, [19, 21], HALL, {
    requires_rsvp: true,
    is_mandatory: true,
    rsvp_count: 16,
    going_count: 14,
  }),
  eventItem('evt-cpr', 'CPR Recertification Class', 'training', 26, [18, 21], HALL),
];

const NOTIFICATIONS = [
  {
    id: 'n-1',
    subject: 'Shift swap approved',
    message: 'Engine 2 night shift swap between Riley Park and Jordan Reyes was approved.',
    category: 'scheduling',
    read: false,
    pinned: false,
    sent_at: at(0, 7, 15),
    created_at: at(0, 7, 15),
    action_url: '/scheduling',
  },
  {
    id: 'n-2',
    subject: 'New event scheduled',
    message: 'CPR Recertification Class has been added to the calendar.',
    category: 'events',
    read: false,
    pinned: false,
    sent_at: at(-1, 16, 40),
    created_at: at(-1, 16, 40),
    action_url: '/events',
  },
];

// ── My Department ───────────────────────────────────────────────────────────

const PULSE_IDS = ['dues', 'budget_threshold', 'grant_deadlines', 'campaign_progress', 'public_requests'];

/**
 * get_main_dashboard_widgets for the chief: no finance.manage, so no finance
 * block; fundraising.view with Grants on, and events.manage for outreach.
 */
const WIDGETS = {
  period: 'month',
  period_label: 'This month',
  finance: null,
  fundraising: {
    grant_deadlines_30_days: 2,
    application_stages: { preparing: 1, submitted: 2, under_review: 1 },
    campaign_raised: 6450,
    campaign_goal: 15000,
  },
  community: { public_events: 2, member_attendees: 18, external_attendees: 140, pending_public_requests: 1 },
};

const zero = (key: string, label: string, href: string) => ({
  key,
  label,
  severity: 'ok',
  count: 0,
  oldest_age_days: null,
  most_urgent: null,
  href,
});

/** As get_operations_dashboard builds it for the Chief's grants, every module on. */
const OPERATIONS = {
  generated_at: new Date().toISOString(),
  timezone: ZONE,
  sections: [
    {
      key: 'critical_exceptions',
      title: 'Critical exceptions',
      items: [
        zero('unassigned_shift_officers', 'Shifts without an officer', '/scheduling'),
        zero('overdue_action_items', 'Overdue action items', '/action-items?source=meeting&status=overdue'),
        zero('minutes_action_items', 'Minutes action items', '/action-items?source=minutes&status=overdue'),
        zero('equipment_checks', 'Failed equipment checks', '/inventory/checklists/log?unresolved=1'),
        zero('notification_failures', 'Notification failures', '/notifications?status=failed&days=7'),
      ],
    },
  ],
};

/** AdminSummary (GET /dashboard/admin-summary, settings.manage). */
const ADMIN_SUMMARY = {
  active_members: ACTIVE_MEMBERS,
  inactive_members: TOTAL_MEMBERS - ACTIVE_MEMBERS,
  total_members: TOTAL_MEMBERS,
  training_completion_pct: COMPLIANCE_PCT,
  recent_training_hours: 212.5,
  upcoming_events_count: EVENTS.length,
  overdue_action_items: 0,
  open_action_items: 4,
  recent_admin_hours: 37.5,
  pending_admin_hours_approvals: 2,
};

/** SchedulingWidgetSummary for the default 14-day window. */
const schedulingSummary = (start: string, end: string) => ({
  timezone: ZONE,
  window_start: iso(zoned(new Date(`${start}T00:00:00Z`), 0, 0)),
  window_end: iso(zoned(new Date(`${end}T00:00:00Z`), 23, 59)),
  today_staffing: 9,
  future_coverage_gaps: 3,
  open_slots: 5,
  pending_staffing_changes: 2,
  incomplete_closeouts: 1,
  workload_imbalance: 2,
  special_operations: 0,
  scheduling_enabled: true,
});

const asset = (
  id: string,
  module: 'inventory' | 'apparatus' | 'facilities',
  title: string,
  count: number,
  href: string,
  emptyState: string,
  severity: 'neutral' | 'warning' | 'danger' = 'neutral'
) => ({ id, module, title, count, href, empty_state: emptyState, severity });

/** get_asset_widgets: inventory.manage, apparatus.manage and facilities.manage, all three modules on. */
const ASSET_WIDGETS = [
  asset(
    'inventory-low-stock',
    'inventory',
    'Low stock',
    3,
    '/inventory?stock=low',
    'All stocked categories are above their reorder thresholds.',
    'warning'
  ),
  asset(
    'inventory-expiring-lots',
    'inventory',
    'Expiring lots',
    0,
    '/inventory/admin/checklists/supply',
    'No stocked lots expire in the next 30 days.',
    'warning'
  ),
  asset(
    'inventory-equipment-requests',
    'inventory',
    'Equipment requests',
    2,
    '/inventory/admin/requests',
    'No equipment requests are waiting for review.'
  ),
  asset(
    'inventory-overdue-returns',
    'inventory',
    'Overdue returns',
    1,
    '/inventory/checkouts?status=overdue',
    'No checkouts or property returns are overdue.',
    'danger'
  ),
  asset(
    'apparatus-service-status',
    'apparatus',
    'Out of service',
    1,
    '/apparatus?serviceStatus=unavailable',
    'Every active apparatus is available for service.'
  ),
  asset(
    'apparatus-defects',
    'apparatus',
    'Unresolved defects',
    1,
    '/apparatus?hasDeficiency=true',
    'No active apparatus has an unresolved defect.',
    'danger'
  ),
  asset(
    'apparatus-overdue-checks',
    'apparatus',
    'Overdue checks',
    0,
    '/apparatus?inspection=overdue',
    'No apparatus checks are overdue.'
  ),
  asset(
    'apparatus-maintenance',
    'apparatus',
    'Maintenance due',
    2,
    '/apparatus?maintenance=due',
    'No apparatus maintenance is due in the next 30 days.',
    'warning'
  ),
  asset(
    'facilities-urgent-work-orders',
    'facilities',
    'Urgent work orders',
    0,
    '/facilities/maintenance?status=overdue',
    'No urgent facility work orders need attention.',
    'danger'
  ),
  asset(
    'facilities-inspections',
    'facilities',
    'Inspections due',
    1,
    '/facilities/inspections?dueWithin=30',
    'No facility inspections are scheduled in the next 30 days.'
  ),
  asset(
    'facilities-compliance',
    'facilities',
    'Compliance deadlines',
    0,
    '/facilities?compliance=due',
    'No facility compliance deadlines are due soon.',
    'warning'
  ),
  asset(
    'facilities-maintenance-due',
    'facilities',
    'Maintenance due',
    1,
    '/facilities/maintenance?status=due',
    'No facility maintenance is due in the next 30 days.',
    'warning'
  ),
];

/**
 * GET /dashboard/work for the Chief. Each row says what the cards below count
 * (ASSET_WIDGETS, WIDGETS and the scheduling summary).
 */
const URGENT = { severity: 'critical' } as const;
const WORK = dashboardWork(
  ['Fire Chief'],
  CHIEF_AREAS,
  [
    workRow(
      'apparatus-service-status',
      'apparatus',
      1,
      'apparatus out of service',
      'View apparatus',
      '/apparatus?serviceStatus=unavailable',
      URGENT
    ),
    workRow(
      'events:pending_event_requests',
      'events',
      1,
      'public event request awaiting a reply',
      'Open requests',
      '/events/admin?tab=requests',
      { ...URGENT, detail: 'oldest waiting 2 days' }
    ),
    workRow(
      'inventory-overdue-returns',
      'gear',
      1,
      'return overdue',
      'Review returns',
      '/inventory/checkouts?status=overdue',
      URGENT
    ),
    workRow(
      'apparatus-defects',
      'apparatus',
      1,
      'apparatus with an unresolved defect',
      'View defects',
      '/apparatus?hasDeficiency=true',
      URGENT
    ),
    workRow(
      'scheduling:scheduling_pending_swaps',
      'scheduling',
      2,
      'shift swap requests awaiting review',
      'Review requests',
      '/scheduling?tab=requests&requestView=swaps',
      { detail: 'oldest waiting 1 day' }
    ),
    workRow(
      'apparatus-maintenance',
      'apparatus',
      2,
      'apparatus due for maintenance',
      'View maintenance',
      '/apparatus?maintenance=due'
    ),
    workRow('inventory-low-stock', 'gear', 3, 'categories low on stock', 'Review stock', '/inventory?stock=low'),
    workRow(
      'facilities-inspections',
      'facilities',
      1,
      'facility inspection due',
      'Open inspections',
      '/facilities/inspections?dueWithin=30'
    ),
    workRow(
      'grant-deadlines',
      'grants',
      2,
      'grant deadlines within 30 days',
      'Open grants',
      '/grants?period=month#deadlines'
    ),
    workRow(
      'inventory:pending_equipment_requests',
      'gear',
      2,
      'equipment requests awaiting a decision',
      'Open requests',
      '/inventory/admin/requests',
      { detail: 'oldest waiting 3 days' }
    ),
    workRow(
      'facilities-maintenance-due',
      'facilities',
      1,
      'maintenance job due within 30 days',
      'Open maintenance',
      '/facilities/maintenance?status=due'
    ),
  ],
  [
    {
      key: 'shifts_needing_closeout',
      area: 'scheduling',
      label: 'To close out',
      value: '1',
      context: 'oldest waiting 1 day',
    },
    {
      key: 'compliance_rate',
      area: 'training',
      label: 'Compliance',
      value: `${String(COMPLIANCE_PCT)}%`,
      context: '32 of 37 members current',
    },
  ]
);

// Registered after signIn's fixtures, so these answer first for their URLs.
export async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, CHIEF));

  // ── The sidebar's own reads, so the menu is the same on every run ──
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/prospective-members/my-applicants**', (route) => json(route, []));
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/users/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/users\//, '');
      if (path === 'leave-requests/summary') {
        return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
      }
      if (path === 'me/crew') return json(route, { members: [] });
      return route.fallback();
    }
  );

  // ── Personal tab ──
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  await page.route('**/api/v1/notifications/my?**', (route) =>
    json(route, { logs: NOTIFICATIONS, total: NOTIFICATIONS.length, skip: 0, limit: 10 })
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) =>
    json(route, { unread_count: NOTIFICATIONS.length })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: { scheduling: 1, events: 1 } })
  );
  await page.route('**/api/v1/scheduling/my-shifts**', (route) =>
    json(route, { shifts: MY_SHIFTS, total: MY_SHIFTS.length })
  );
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, OPEN_SHIFTS));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/bulk')) {
      const ids = (url.searchParams.get('shift_ids') ?? '').split(',').filter(Boolean);
      return json(route, Object.fromEntries(ids.map((id) => [id, ['officer']])));
    }
    return json(route, { positions: ['officer', 'firefighter'], is_excluded: false });
  });
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, {
      current_month: { hours: 36, shifts: 3, calls: 7 },
      months: [],
      years: [],
      all_time: { hours: 6120 },
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, EVENTS)
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, {
      hours_summary: { hours_this_month: 8, total_hours: 1240 },
      certifications: [
        {
          id: 'cert-fo2',
          course_name: 'Fire Officer II',
          expiration_date: null,
          is_expired: false,
          days_until_expiry: null,
        },
        {
          id: 'cert-cpr',
          course_name: 'CPR / BLS Provider',
          expiration_date: dayKey(zoneDay(310)),
          is_expired: false,
          days_until_expiry: 310,
        },
      ],
    })
  );
  await page.route('**/api/v1/medical-screening/compliance/me**', (route) =>
    json(route, { total_requirements: 0, non_compliant_count: 0, days_until_next_expiration: null })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) =>
    json(route, {
      totalHours: 6.5,
      totalEntries: 3,
      approvedHours: 6.5,
      approvedEntries: 3,
      pendingHours: 0,
      pendingEntries: 0,
      byCategory: [],
    })
  );
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
  await page.route(`**/api/v1/inventory/users/${ME}/inventory**`, (route) =>
    json(route, {
      permanent_assignments: [{ id: 'g-1' }, { id: 'g-2' }, { id: 'g-3' }],
      issued_items: [{ id: 'g-4' }],
      active_checkouts: [],
    })
  );

  // ── My Department ──
  // On every load: it is what puts the tab there, and the count on it.
  await page.route('**/api/v1/dashboard/work', (route) => json(route, WORK));
  await page.route('**/api/v1/dashboard/pulse-layout', (route) =>
    json(route, {
      layout: { period: null, cards: PULSE_IDS.map((id) => ({ id, visible: true, title: null })) },
      personal: false,
      organization_default: false,
      personal_layout: null,
    })
  );
  await page.route('**/api/v1/dashboard/widgets**', (route) => json(route, WIDGETS));
  await page.route('**/api/v1/dashboard/operations**', (route) => json(route, OPERATIONS));
  await page.route('**/api/v1/dashboard/admin-summary**', (route) => json(route, ADMIN_SUMMARY));
  await page.route('**/api/v1/dashboard/asset-widgets**', (route) => json(route, { widgets: ASSET_WIDGETS }));
  // A department that finished setup: the Continue setup card stays away.
  await page.route('**/api/v1/organization/setup-checklist**', (route) =>
    json(route, { items: [], completed_count: 12, total_count: 12, enabled_modules: MODULES.enabled_modules })
  );
  await page.route('**/api/v1/scheduling/dashboard/widget-preferences**', (route) =>
    json(route, { widgets: {}, available_station_ids: [], available_platoons: ['A', 'B', 'C'] })
  );
  await page.route('**/api/v1/scheduling/dashboard/widgets**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return json(route, schedulingSummary(params.get('start_date') ?? '', params.get('end_date') ?? ''));
  });
}
