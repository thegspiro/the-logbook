import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapters 1 and 2 — "Introduction —
 * Leading with The Logbook" and "The Leadership Dashboard", on a landscape
 * tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (`fire_chief` in backend/app/core/permissions.py: the leadership view list
 * plus the chief's own, 114 names, no wildcard). The tour starts on the
 * dashboard's Personal tab, then reads the sidebar: Administration offers
 * every hub, Organization Settings opens to Role Management, Platform
 * Analytics, the Audit Log and Security Alerts, and the approval Admin Hours
 * page is absent (admin_hours.manage is not the chief's), which the "limits"
 * shot asserts. Governance shows Elections and Minutes for the President beat.
 *
 * My Department, as the chief's grants assemble it: Department pulse with the
 * grant and outreach cards only (no finance.manage, so no dues or cash flow);
 * the operations sections the backend emits for these grants (readiness,
 * critical exceptions all zero so they fold to "All clear · 5 checks", member
 * health, command dates, training trend; no pending approvals); the
 * settings.manage Department overview row; Scheduling Operations with a
 * Platoon dropdown and no Station one; and the asset tiles for inventory,
 * apparatus and facilities. The "All clear" disclosure is opened only after
 * checking it is shut.
 *
 * Dashboard, dashboard-widget, scheduling, events and training schemas
 * serialize snake_case; admin hours camelCase. Every name and number is
 * invented.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();
const iso = (d: Date) => d.toISOString();
const at = (offset: number, hour: number, minute = 0) => iso(zoned(zoneDay(offset), hour, minute));
const month = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(d);

/** The Chief position's grants (DEFAULT_POSITIONS["fire_chief"] in backend/app/core/permissions.py). */
const CHIEF_PERMISSIONS = [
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
const CHIEF = {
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
const COMPLIANCE_PCT = 86;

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

const PULSE_IDS = [
  'dues',
  'cash_flow',
  'budget_threshold',
  'grant_deadlines',
  'application_stages',
  'campaign_progress',
  'community_engagement',
  'public_requests',
];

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
      key: 'operational_readiness',
      title: 'Operational readiness',
      items: [
        {
          key: 'today_shifts',
          label: "Today's shifts",
          severity: 'info',
          count: 3,
          // The server ages today's shifts from today, so this is always 0.
          oldest_age_days: 0,
          most_urgent: null,
          href: '/scheduling',
        },
      ],
    },
    {
      key: 'critical_exceptions',
      title: 'Critical exceptions',
      items: [
        zero('unassigned_shift_officers', 'Shifts without an officer', '/scheduling'),
        zero('overdue_action_items', 'Overdue action items', '/action-items?source=meeting&status=overdue'),
        zero('minutes_action_items', 'Minutes action items', '/action-items?source=minutes&status=overdue'),
        zero(
          'equipment_checks',
          'Failed equipment checks',
          '/inventory/checklists/log?status=failed,partial,out_of_service&submitted=1'
        ),
        zero('notification_failures', 'Notification failures', '/notifications?status=failed'),
      ],
    },
    {
      key: 'membership_health',
      title: 'Membership health',
      items: [
        {
          key: 'active_members',
          label: 'Active members',
          severity: 'info',
          count: ACTIVE_MEMBERS,
          oldest_age_days: null,
          most_urgent: null,
          href: '/members?status=active',
        },
      ],
    },
    {
      key: 'upcoming_command_dates',
      title: 'Upcoming command dates',
      items: [
        {
          key: 'command_dates',
          label: 'Next 30 days',
          severity: 'info',
          count: EVENTS.length,
          oldest_age_days: null,
          // The first event's local date, as isoformat().
          most_urgent: dayKey(zoneDay(2)),
          href: '/events?range=next-30-days',
        },
      ],
    },
    {
      key: 'period_trends',
      title: 'Period-over-period trends',
      items: [
        {
          key: 'training_records',
          label: 'Training records (+4)',
          severity: 'info',
          count: 23,
          oldest_age_days: null,
          most_urgent: null,
          href: '/training/admin?page=dashboard&tab=overview',
        },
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
    'inventory-summary',
    'inventory',
    'Inventory',
    412,
    '/inventory',
    'Add the first inventory item to begin tracking assets.'
  ),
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
    'Upcoming inspections',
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

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-01-dashboard', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // Exactly the Chief position: the tour shows what it opens, and no more.
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  // A chief of some years has long since waved off the new-member orientation card.
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto('/dashboard');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const navButton = (name: string) => nav.getByRole('button', { name, exact: true });
  // A group's header carries aria-controls naming its submenu (submenuId in
  // SideNavigation.tsx); the top-level Members link carries none.
  const group = (id: string) => nav.locator(`button[aria-controls="submenu-${id}"]`);
  /** Open a group, tapping its header only when it says it is shut. */
  const openGroup = async (id: string) => {
    const header = group(id);
    await header.waitFor();
    if ((await header.getAttribute('aria-expanded')) !== 'true') await tap(page, header);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
  };
  const tabs = page.getByRole('tablist', { name: 'Dashboard view' });
  const section = (key: string) => main.locator(`section[aria-labelledby="operations-${key}"]`);
  const nextThirty = main.locator('section[aria-labelledby="next-thirty-days-heading"]');

  await main.getByRole('heading', { name: 'Hi, Avery', level: 1 }).waitFor({ timeout: 15_000 });
  await nextThirty.getByText('Hose and Ladder Drill').waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '04-chief-01-dashboard', async (shot) => {
    await shot('hook', async () => {
      await expect(tabs.getByRole('tab', { name: 'Personal' })).toHaveAttribute('aria-selected', 'true');
      await expect(tabs.getByRole('tab', { name: 'My Department' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('sidebar', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      for (const name of [
        'Department Setup',
        'Manage Events',
        'Training Admin',
        'Scheduling Admin',
        'Inventory Admin',
      ]) {
        await expect(navButton(name)).toBeVisible();
      }
      await expect(group('Members')).toBeVisible();
      await page.waitForTimeout(900);
      await centre(page, navButton('Reports'));
    });

    await shot('settings', async () => {
      await openGroup('Organization-Settings');
      for (const name of ['Role Management', 'Platform Analytics', 'Audit Log', 'Security Alerts']) {
        await expect(navButton(name)).toBeVisible();
      }
      await centre(page, navButton('Security Alerts'));
    });

    await shot('limits', async () => {
      // admin_hours.manage is not the chief's: the approval page is absent,
      // and the one Admin Hours left is the chief's own log.
      await expect(navButton('Admin Hours')).toHaveCount(1);
      await centre(page, group('Forms-Comms'));
      await page.waitForTimeout(600);
    });

    await shot('president', async () => {
      await openGroup('Governance');
      for (const name of ['Org Chart', 'Elections', 'Minutes', 'Action Items']) {
        await expect(navButton(name)).toBeVisible();
      }
      await centre(page, navButton('Minutes'));
    });

    await shot('personal', async () => {
      await centre(page, nextThirty);
      await expect(nextThirty.getByText('Shift · Command 1').first()).toBeVisible();
      await expect(nextThirty.getByText('Open Shift · Engine 2')).toBeVisible();
      await expect(nextThirty.getByText('Officers Meeting')).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('department', async () => {
      await page.mouse.move(10, 10);
      await tap(page, tabs.getByRole('tab', { name: 'My Department' }));
      await expect(tabs.getByRole('tab', { name: 'My Department' })).toHaveAttribute('aria-selected', 'true');
      await main.getByRole('heading', { name: 'Department pulse' }).waitFor({ timeout: 15_000 });
      await section('upcoming_command_dates').waitFor({ timeout: 15_000 });
      await settle(page);
      await expect(main.getByText('Summaries for the areas you can access · This month')).toBeVisible();
      await expect(main.getByRole('link', { name: /^Grant deadlines/ })).toContainText('Due in the next 30 days');
      await expect(main.getByRole('link', { name: /^Campaign progress/ })).toContainText('43%');
      await expect(main.getByRole('link', { name: /^Community engagement/ })).toBeVisible();
      await expect(main.getByRole('link', { name: /^Public requests/ })).toBeVisible();
      await expect(main.getByRole('link', { name: /^Dues/ })).toHaveCount(0);
      await expect(main.getByRole('link', { name: /^Cash flow/ })).toHaveCount(0);
      await page.waitForTimeout(900);
    });

    await shot('clear', async () => {
      const exceptions = section('critical_exceptions');
      await centre(page, exceptions);
      const fold = exceptions.locator('details');
      await expect(fold.locator('summary')).toHaveText('All clear · 5 checks');
      await page.waitForTimeout(1200);
      // Open the disclosure only when it is shut.
      if ((await fold.getAttribute('open')) === null) await tap(page, fold.locator('summary'));
      await expect(fold).toHaveAttribute('open', '');
      await expect(exceptions.getByRole('button', { name: /^Shifts without an officer/ })).toContainText('None');
      await expect(exceptions.getByRole('button', { name: /^Notification failures/ })).toBeVisible();
      await centre(page, exceptions);
    });

    await shot('cards', async () => {
      await expect(section('pending_approvals')).toHaveCount(0);
      await expect(section('membership_health')).toContainText(String(ACTIVE_MEMBERS));
      const dates = section('upcoming_command_dates').getByRole('button', { name: /^Next 30 days/ });
      await expect(dates).toContainText('Next: ');
      await centre(page, section('upcoming_command_dates'));
      await page.waitForTimeout(900);
    });

    const overview = main.getByRole('region', { name: 'Department overview' });
    await shot('overview', async () => {
      await centre(page, overview);
      await expect(overview).toContainText('Active Members');
      await expect(overview).toContainText(`${TOTAL_MEMBERS} total`);
      await expect(overview.getByRole('button', { name: 'Action Items: 4 open' })).toBeVisible();
      await expect(overview).toContainText('2 pending approval');
    });

    await shot('compliance', async () => {
      await expect(overview).toContainText('Training Compliance');
      await expect(overview).toContainText(`${COMPLIANCE_PCT}%`);
      await page.waitForTimeout(600);
    });

    await shot('scheduling', async () => {
      const heading = main.getByRole('heading', { name: 'Scheduling Operations' });
      await centre(page, heading);
      await expect(main.getByRole('combobox', { name: /^Platoon/ })).toBeVisible();
      await expect(main.getByRole('combobox', { name: /^Station/ })).toHaveCount(0);
      await expect(
        main.getByRole('button', { name: 'Future Coverage Gaps: 3. View filtered schedule.' })
      ).toBeVisible();
      await page.waitForTimeout(900);
    });

    await shot('assets', async () => {
      const heading = main.getByRole('heading', { name: 'Assets & operations' });
      await centre(page, heading);
      await expect(main.getByRole('button', { name: 'Unresolved defects: 1. Open filtered results' })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, main.getByRole('button', { name: 'Upcoming inspections: 1. Open' }));
    });

    await shot('ahead', async () => {
      await centre(page, section('period_trends'));
      await expect(section('period_trends')).toContainText('Training records (+4)');
      await page.waitForTimeout(900);
      await centre(page, tabs);
    });
  });
});
