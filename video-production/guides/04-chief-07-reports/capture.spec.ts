import { expect, test, type Page, type Request } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 7 — "Reports & Decision-Making",
 * on a landscape tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (all 122 names). What the tour shows, as the
 * app does it rather than as the script first described it:
 *
 * - Reports: /reports/available drops a report whose source permission the
 *   caller lacks (PII_REPORT_PERMISSIONS). The chief holds training.manage,
 *   members.view, prospective_members.view_all and scheduling.report but not
 *   admin_hours.manage, so the Admin Hours Report card is absent (asserted).
 * - Compliance → Certification Expiration: no Date Range badge, so the
 *   generate body carries the type alone (asserted). The server orders by
 *   expiration, soonest first; "expiring soon" is its 90-day default, since
 *   the page sends no expiring_soon_days filter. Sorted by Member once.
 * - Export: Add signature lines to PDF, then PDF. The export body is asserted
 *   ({report_type, signature_lines, format}), and the download's file name.
 * - Program Requirement Progress, the card the script called "Compliance
 *   Status": its own description says it is not requirement compliance.
 * - Events → Last 90 Days → Event Attendance (body with both dates asserted),
 *   then Compare, which asks for the previous period of the same length
 *   (body asserted) and draws it under the first.
 * - Saved reports: two, made by the training officer. The Chief position has
 *   reports.manage, so New saved report opens its form, which is closed again
 *   without saving, and each card can be edited (asserted). Run posts to /reports/saved/{id}/run with no body
 *   (asserted) and returns to Reports with the result open.
 * - Scheduling Administration → Reports → Member Hours over the Last 30 days
 *   preset: the Outside Hours column, Outside apparatus staffed, and one
 *   outside shift rejected with a reason (body asserted), after which the
 *   hours and the per-unit summary re-read.
 *
 * Reports and scheduling schemas serialize snake_case (no alias generator);
 * the admin-hub summary is camelCase. Every name and number is invented;
 * dates are relative to the render day in the department's zone.
 */

const SCREEN = { width: 1180, height: 820 };
const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();
const at = (offset: number, hour: number, minute = 0) => zoned(zoneDay(offset), hour, minute).toISOString();
const day = (offset: number) => dayKey(zoneDay(offset));
const month = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(d);

/** The Chief position's grants (DEFAULT_POSITIONS["fire_chief"] in backend/app/core/permissions.py). */
const CHIEF_PERMISSIONS = [
  'facilities.view',
  'history.manage',
  'history.publish',
  'history.view',
  'medical_screening.approve_gap',
  'reports.manage',
  'scheduling.assign_outreach',
  'users.view_consents',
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

// ── Modules (as 04-chief-01-dashboard) ──────────────────────────────────────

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

// ── The report catalog ──────────────────────────────────────────────────────

/**
 * ReportsService.get_available_reports, as /reports/available returns it to
 * the Chief: admin_hours is filtered out (admin_hours.manage is not theirs);
 * every other source permission is held.
 */
const CATALOG = [
  ['member_roster', 'Member Roster', 'member', false],
  ['training_summary', 'Training & Program Progress Summary', 'training', false],
  ['event_attendance', 'Event Attendance', 'event', false],
  ['training_progress', 'Training Progress', 'training', false],
  ['annual_training', 'Annual Training Report', 'training', false],
  ['position_hours', 'Hours by Position', 'operations', true],
  ['department_overview', 'Department Overview', 'compliance', true],
  ['certification_expiration', 'Certification Expiration', 'compliance', false],
  ['compliance_status', 'Program Requirement Progress', 'compliance', false],
  ['apparatus_status', 'Fleet / Apparatus Status', 'operations', false],
  ['inventory_status', 'Inventory Status', 'operations', false],
  ['call_volume', 'Incident / Call Volume', 'operations', true],
  ['pipeline_overview', 'Pipeline Overview', 'member', true],
].map(([id, title, category, usesDateRange]) => ({
  id,
  title,
  description: '',
  category,
  available: true,
  ...(usesDateRange ? { usesDateRange: true } : {}),
}));

// ── Certification Expiration ────────────────────────────────────────────────

/** [member, rank, course, cert #, agency, days until expiry (null: none), years held] */
const CERTS: [string, string, string, string, string, number | null, number][] = [
  ['Terry Vance', 'Firefighter', 'EMT-Basic', 'EMT-30418', 'State EMS Office', -12, 2],
  ['Quinn Hale', 'Firefighter', 'CPR / BLS Provider', 'BLS-77120', 'County EMS Council', -3, 2],
  ['Sam Okafor', 'Engineer', 'Driver/Operator – Pumper', 'DO-5521', 'State Fire Training', 9, 3],
  ['Dana Whitfield', 'Lieutenant', 'Hazmat Operations', 'HMO-2290', 'State Fire Training', 27, 3],
  ['Jordan Reyes', 'Firefighter', 'EMT-Basic', 'EMT-31876', 'State EMS Office', 44, 2],
  ['Morgan Ellis', 'Firefighter', 'CPR / BLS Provider', 'BLS-80455', 'County EMS Council', 71, 2],
  ['Casey Morgan', 'Captain', 'Fire Instructor I', 'FI-1184', 'State Fire Training', 140, 3],
  ['Riley Park', 'Firefighter', 'EMT-Basic', 'EMT-33002', 'State EMS Office', 212, 2],
  ['Avery Brooks', 'Chief', 'CPR / BLS Provider', 'BLS-81990', 'County EMS Council', 310, 2],
  ['Riley Park', 'Firefighter', 'Hazmat Operations', 'HMO-2417', 'State Fire Training', 395, 3],
  ['Casey Morgan', 'Captain', 'Fire Officer I', 'FO1-0952', 'State Fire Training', null, 6],
  ['Avery Brooks', 'Chief', 'Fire Officer II', 'FO2-0388', 'State Fire Training', null, 9],
];

const expiryStatus = (days: number | null) =>
  days === null ? 'no_expiry' : days < 0 ? 'expired' : days <= 90 ? 'expiring_soon' : 'valid';

const CERT_ENTRIES = CERTS.map(([name, rank, course, number, agency, days, years]) => {
  const expires = days === null ? null : day(days);
  // Completed `years` before it expires, or before today for a lifetime one.
  const completed = day((days ?? 0) - years * 365);
  return {
    member_id: `u-${name.split(' ')[1]?.toLowerCase() ?? 'x'}`,
    member_name: name,
    rank,
    course_name: course,
    certification_number: number,
    issuing_agency: agency,
    completion_date: completed,
    expiration_date: expires,
    days_until_expiry: days,
    expiry_status: expiryStatus(days),
    source: 'The Logbook',
  };
});

const count = (status: string) => CERT_ENTRIES.filter((e) => e.expiry_status === status).length;

/** CertExpirationReport, as _generate_certification_expiration builds it. */
const CERT_REPORT = {
  report_type: 'certification_expiration',
  generated_at: new Date().toISOString(),
  total_certifications: CERT_ENTRIES.length,
  expired_count: count('expired'),
  expiring_soon_count: count('expiring_soon'),
  valid_count: count('valid'),
  no_expiry_count: count('no_expiry'),
  entries: CERT_ENTRIES,
};

// ── Event Attendance, this period and the one before ────────────────────────

/** [title, days ago, replies, Going, checked in] */
type Turnout = [string, number, number, number, number];

const meeting = (offset: number) => `${month(zoneDay(offset))} Business Meeting`;

// Business meetings sit 35 days apart so no two share a month name.
const THIS_PERIOD: Turnout[] = [
  ['Hose and Ladder Drill', 6, 18, 16, 15],
  [meeting(-11), 11, 22, 21, 19],
  ['CPR Recertification Class', 19, 12, 12, 12],
  ['Pancake Breakfast', 27, 9, 8, 7],
  ['Vehicle Extrication Drill', 34, 16, 14, 11],
  [meeting(-46), 46, 21, 19, 17],
  ['Pump Operations Drill', 55, 14, 10, 9],
  ['Station Open House', 63, 10, 9, 8],
  [meeting(-81), 81, 20, 18, 16],
  ['Search and Rescue Drill', 86, 15, 13, 10],
];

const PREVIOUS_PERIOD: Turnout[] = [
  ['Ventilation Drill', 97, 15, 9, 8],
  ['Ice Rescue Awareness', 104, 11, 8, 6],
  [meeting(-116), 116, 19, 13, 13],
  ['Hose Testing Night', 125, 13, 9, 7],
  ['Ladder Throws Drill', 139, 14, 9, 8],
  [meeting(-151), 151, 18, 14, 12],
  ['Pump Operations Drill', 160, 12, 7, 6],
  ['Wildland Refresher', 174, 10, 8, 5],
];

const round1 = (n: number) => Math.round(n * 10) / 10;

/** EventAttendanceReport, as _generate_event_attendance builds it: newest first. */
function attendanceReport(rows: Turnout[], start: string, end: string) {
  const events = rows.map(([title, ago, replies, going, attended], i) => ({
    event_id: `evt-${start}-${i}`,
    event_title: title,
    event_date: day(-ago),
    total_rsvps: replies,
    going,
    attended,
    // event_attendance_rate: checked in over Going, for an event that has ended.
    attendance_rate: round1((attended / going) * 100),
  }));
  const rates = rows.map(([, , , going, attended]) => (attended / going) * 100);
  return {
    report_type: 'event_attendance',
    generated_at: new Date().toISOString(),
    period_start: start,
    period_end: end,
    total_events: events.length,
    average_attendance_rate: round1(rates.reduce((a, b) => a + b, 0) / rates.length),
    events,
  };
}

// The Last 90 Days preset and Compare's previous period of the same length
// (ReportsPage.handleComparePreviousPeriod: end - start days, ending the day
// before the start).
const LAST_90 = { start: day(-90), end: day(0) };
const BEFORE_90 = { start: day(-181), end: day(-91) };

// ── Saved reports ───────────────────────────────────────────────────────────

const TODAY = zoneDay(0);
const firstOfNextMonth = dayKey(new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth() + 1, 1)));
const firstOfThisMonth = new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth(), 1));
const TRAINING_OFFICER = 'u-training-officer';

const CERT_CHECK = 'Monthly certification check';

/** SavedReportResponse (schemas/reports.py), snake_case. */
const SAVED = [
  {
    id: 'sr-certs',
    name: CERT_CHECK,
    description: 'For the first officer meeting of the month.',
    report_type: 'certification_expiration',
    filters: {},
    is_scheduled: true,
    schedule_frequency: 'monthly',
    schedule_day: 1,
    email_recipients: [
      'avery.brooks@example.com',
      'casey.morgan@example.com',
      'dana.whitfield@example.com',
      'training.officer@example.com',
    ],
    last_run_at: zoned(firstOfThisMonth, 6, 0).toISOString(),
    next_run_at: firstOfNextMonth,
    enforced: true,
    created_by: TRAINING_OFFICER,
    created_at: STAMP,
    updated_at: STAMP,
  },
  {
    id: 'sr-overview',
    name: 'Year-to-date overview',
    description: null,
    report_type: 'department_overview',
    filters: { period: 'year_to_date' },
    is_scheduled: false,
    schedule_frequency: null,
    schedule_day: null,
    email_recipients: [],
    last_run_at: at(-9, 18, 40),
    next_run_at: null,
    enforced: true,
    created_by: TRAINING_OFFICER,
    created_at: STAMP,
    updated_at: STAMP,
  },
];

// ── Scheduling Administration's frame ───────────────────────────────────────

/** The admin-hub summary the frame draws its headline row from; nothing waiting. */
const HUB_SUMMARY = {
  moduleKey: 'scheduling',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    { key: 'shifts_needing_closeout', label: 'To close out', value: '1', context: 'waiting 1 day', fixed: false },
    { key: 'understaffed_shifts', label: 'Short-staffed', value: '0', context: 'in the next 7 days', fixed: false },
    {
      key: 'hours_this_month',
      label: 'Hours this month',
      value: String(TODAY.getUTCDate() * 31),
      context: `since ${month(TODAY)} 1`,
      fixed: false,
    },
    { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
  ],
  attention: [],
};

/** SchedulingSummary — setup complete, so the Overview draws no getting-started guide. */
const SUMMARY = {
  shifts_scheduled: 412,
  shifts_scheduled_this_week: 14,
  shifts_scheduled_this_month: 2 * TODAY.getUTCDate(),
  hours_worked_this_month: TODAY.getUTCDate() * 31,
  active_templates: 2,
  active_patterns: 1,
};

/** SchedulingFeatureSettings (schemas/scheduling.py), as 04-chief-06-scheduling leaves them. */
const SETTINGS = {
  platoons_enabled: false,
  max_hours_per_window: 72,
  hours_window_days: 7,
  auto_generate_enabled: true,
  auto_generate_weeks: 4,
  require_end_of_shift_checks: true,
  restrict_checkin_to_assigned: false,
  pre_shift_work_enabled: true,
  signup_closes_minutes_before: 0,
  late_signup_grace_minutes: 60,
  open_ended_shift_cushion_hours: 12,
  enforce_evoc: true,
  external_shifts_require_approval: false,
  call_tracking: {
    mode: 'count_only',
    call_types: [
      ['fire', 'Fire'],
      ['ems', 'EMS'],
      ['mva', 'Motor Vehicle Accident'],
      ['service', 'Service Call'],
      ['other', 'Other'],
    ].map(([slug, label]) => ({ slug, label, active: true })),
  },
};

// ── Member Hours and the outside shifts ─────────────────────────────────────

const CEDAR = { id: 'xa-cedar-e41', agency: 'Cedar Hollow Fire District', unit: 'Engine 41', type: 'Pumper' };
const PINE = { id: 'xa-pine-t6', agency: 'Pine Ridge Volunteer Fire Co.', unit: 'Tanker 6', type: 'Water tender' };
const TERRY = 'Terry Vance';
const REASON = 'A standby at their open house, not a staffed shift on the engine.';

/** ExternalShiftEntry (services/api.ts), newest first. */
const outside = (
  id: string,
  member: string,
  ago: number,
  unit: typeof CEDAR,
  role: string,
  notes: string | null = null
) => ({
  id,
  user_id: `u-${member.split(' ')[1]?.toLowerCase() ?? 'x'}`,
  member_name: member,
  shift_date: day(-ago),
  hours: 12,
  start_at: at(-ago, 7),
  end_at: at(-ago, 19),
  external_apparatus_id: unit.id,
  agency_name: unit.agency,
  apparatus_name: unit.unit,
  role,
  notes,
  status: 'counted' as 'counted' | 'rejected',
  evaluation_status: null,
  reviewed_by: null as string | null,
  reviewer_name: null as string | null,
  reviewed_at: null as string | null,
  rejection_reason: null as string | null,
  created_at: at(-ago, 20),
  updated_at: at(-ago, 20),
});

const OUTSIDE = [
  outside('xs-1', 'Riley Park', 4, CEDAR, 'Firefighter'),
  outside('xs-2', 'Sam Okafor', 9, PINE, 'Driver/Operator'),
  outside('xs-3', TERRY, 12, CEDAR, 'Firefighter', 'Covered their open house standby'),
  outside('xs-4', 'Riley Park', 18, CEDAR, 'Firefighter'),
];

/** ExternalApparatusSummary over the counted entries, one row per unit. */
function outsideSummary(start: string, end: string) {
  const counted = OUTSIDE.filter((e) => e.status === 'counted' && e.shift_date >= start && e.shift_date <= end);
  const rows = [CEDAR, PINE]
    .map((unit) => {
      const mine = counted.filter((e) => e.external_apparatus_id === unit.id);
      return {
        external_apparatus_id: unit.id,
        agency_name: unit.agency,
        apparatus_name: unit.unit,
        apparatus_type: unit.type,
        shifts: mine.length,
        minutes: mine.length * 720,
        hours: mine.length * 12,
        members: new Set(mine.map((e) => e.user_id)).size,
      };
    })
    .filter((r) => r.shifts > 0);
  return { rows, period_start: start, period_end: end };
}

/** [member, shifts worked, hours worked] */
const HOURS: [string, number, number][] = [
  ['Riley Park', 8, 96],
  ['Jordan Reyes', 7, 84],
  ['Casey Morgan', 7, 81.5],
  ['Dana Whitfield', 6, 72],
  ['Sam Okafor', 5, 61],
  ['Morgan Ellis', 4, 46.5],
  ['Quinn Hale', 4, 48],
  [TERRY, 3, 36],
];

/** MemberHoursReport for the requested range; outside hours from the counted entries. */
const memberHours = (start: string, end: string) => ({
  members: HOURS.map(([name, shifts, worked], i) => {
    const [first = '', last = ''] = name.split(' ');
    const scheduled = shifts * 12 + (i % 3 === 0 ? 12 : 0);
    const mine = OUTSIDE.filter(
      (e) => e.member_name === name && e.status === 'counted' && e.shift_date >= start && e.shift_date <= end
    );
    return {
      user_id: `u-${last.toLowerCase()}`,
      email: `${first}.${last}@example.com`.toLowerCase(),
      first_name: first,
      last_name: last,
      shifts_attended: shifts,
      worked_minutes: Math.round(worked * 60),
      worked_hours: worked,
      shifts_scheduled: Math.round(scheduled / 12),
      scheduled_minutes: scheduled * 60,
      scheduled_hours: scheduled,
      external_shifts: mine.length,
      external_minutes: mine.length * 720,
      external_hours: mine.length * 12,
    };
  }),
  period_start: start,
  period_end: end,
  total_members: HOURS.length,
});

// ── Recorded writes ─────────────────────────────────────────────────────────

const generateBodies: unknown[] = [];
const exportBodies: unknown[] = [];
const runs: { id: string; body: string | null }[] = [];
const rejectBodies: unknown[] = [];
const body = (request: Request) => request.postDataJSON() as Record<string, unknown>;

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
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, []));

  // ── Reports ──
  await page.route('**/api/v1/reports/available', (route) => json(route, { available_reports: CATALOG }));
  await page.route('**/api/v1/reports/generate', (route) => {
    const sent = body(route.request());
    generateBodies.push(sent);
    if (sent.report_type === 'certification_expiration') return json(route, CERT_REPORT);
    if (sent.report_type === 'event_attendance') {
      const previous = sent.start_date === BEFORE_90.start;
      return json(
        route,
        attendanceReport(
          previous ? PREVIOUS_PERIOD : THIS_PERIOD,
          String(sent.start_date ?? ''),
          String(sent.end_date ?? '')
        )
      );
    }
    return json(route, { detail: `Not mocked: ${String(sent.report_type)}` }, 400);
  });
  await page.route('**/api/v1/reports/export', (route) => {
    const sent = body(route.request());
    exportBodies.push(sent);
    const name = `certification_expiration_${day(0)}.${String(sent.format)}`;
    return route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      headers: { 'Content-Disposition': `attachment; filename="${name}"` },
      body: '%PDF-1.4\n%%EOF\n',
    });
  });
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/reports/saved'),
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/reports\/saved/, '');
      if (path === '' && request.method() === 'GET') return json(route, SAVED);
      const run = path.match(/^\/([^/]+)\/run$/);
      if (run && request.method() === 'POST') {
        runs.push({ id: run[1] ?? '', body: request.postData() });
        return json(route, CERT_REPORT);
      }
      return route.fallback();
    }
  );

  // ── Scheduling Administration ──
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, { shift_reports_enabled: true }));
  await page.route('**/api/v1/admin-hub/scheduling/summary**', (route) => json(route, HUB_SUMMARY));
  await page.route('**/api/v1/scheduling/summary**', (route) => json(route, SUMMARY));
  await page.route('**/api/v1/scheduling/settings', (route) => json(route, SETTINGS));
  await page.route('**/api/v1/scheduling/reports/member-hours**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return json(route, memberHours(params.get('start_date') ?? '', params.get('end_date') ?? ''));
  });
  await page.route('**/api/v1/scheduling/external-hours**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1\/scheduling\/external-hours/, '');
    if (path === '/summary') {
      return json(
        route,
        outsideSummary(url.searchParams.get('start_date') ?? '', url.searchParams.get('end_date') ?? '')
      );
    }
    const reject = path.match(/^\/([^/]+)\/reject$/);
    if (reject && request.method() === 'POST') {
      const sent = body(request);
      rejectBodies.push(sent);
      const entry = OUTSIDE.find((e) => e.id === reject[1]);
      if (!entry) return json(route, { detail: 'Not found' }, 404);
      Object.assign(entry, {
        status: 'rejected',
        rejection_reason: String(sent.reason ?? ''),
        reviewed_by: ME,
        reviewer_name: 'Avery Brooks',
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      return json(route, entry);
    }
    if (path === '' && request.method() === 'GET') {
      const from = url.searchParams.get('start_date') ?? '';
      const to = url.searchParams.get('end_date') ?? '9999-12-31';
      const items = OUTSIDE.filter((e) => e.shift_date >= from && e.shift_date <= to);
      return json(route, { items, total: items.length });
    }
    return route.fallback();
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-07-reports', async ({ page }) => {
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
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto('/reports');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };
  /** A report card on the Reports page, by its title. */
  const card = (title: string) =>
    main
      .locator('div.card-secondary')
      .filter({ has: page.getByRole('heading', { name: title, exact: true, level: 2 }) });
  const generate = (title: string) => card(title).getByRole('button', { name: 'Generate Report' });
  const category = (name: string) => main.getByRole('button', { name, exact: true });
  const results = (title: string) => page.getByRole('dialog', { name: title, exact: true });
  const generateButtons = main.getByRole('button', { name: 'Generate Report' });

  await main.getByRole('heading', { name: 'Reports', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
  await card('Certification Expiration').waitFor({ timeout: 15_000 });
  // /available has landed once the Admin Hours card is gone.
  await expect(card('Admin Hours Report')).toHaveCount(0, { timeout: 15_000 });
  await settle(page);

  await recordShots(page, '04-chief-07-reports', async (shot) => {
    // ── Generating reports ──
    await shot('hook', async () => {
      await expect(menuEntry(nav, { name: 'Reports', exact: true })).toBeVisible();
      await expect(generateButtons).toHaveCount(CATALOG.length);
      await page.waitForTimeout(1500);
      await centre(page, card('Event Attendance'));
    });

    await shot('offered', async () => {
      await expect(card('Admin Hours Report')).toHaveCount(0);
      await centre(page, card('Hours by Position'));
      await page.waitForTimeout(900);
      await centre(page, main.getByRole('heading', { name: 'Reports', exact: true, level: 1 }));
    });

    await shot('compliance', async () => {
      await tap(page, category('Compliance'));
      await expect(generateButtons).toHaveCount(3);
      await expect(card('Certification Expiration')).not.toContainText('Date Range');
      await expect(card('Department Overview')).toContainText('Date Range');
      await page.waitForTimeout(800);
    });

    const certs = results('Certification Expiration');
    const certRows = certs.getByRole('region', { name: 'Report results' }).locator('tbody tr');

    await shot('cert', async () => {
      await tap(page, generate('Certification Expiration'));
      await certs.waitFor({ timeout: 15_000 });
      expect(generateBodies).toEqual([{ report_type: 'certification_expiration' }]);
      await expect(certRows).toHaveCount(CERT_ENTRIES.length);
      await expect(certs.getByText('Total Certifications', { exact: true })).toBeVisible();
      await expect(certs.getByText('Expiring Soon', { exact: true }).first()).toBeVisible();
      await settle(page);
    });

    await shot('days', async () => {
      await expect(certRows.first()).toContainText(TERRY);
      await expect(certRows.first()).toContainText('-12');
      await expect(certRows.first()).toContainText('Expired');
      await page.waitForTimeout(2500);
      await tap(page, certs.getByRole('button', { name: 'Member', exact: true }));
      await expect(certRows.first()).toContainText('Avery Brooks');
    });

    const signature = certs.getByRole('checkbox', { name: 'Add signature lines to PDF' });

    await shot('export', async () => {
      await expect(certs.getByRole('button', { name: 'CSV', exact: true })).toBeEnabled();
      await expect(certs.getByRole('button', { name: 'Excel', exact: true })).toBeEnabled();
      await page.waitForTimeout(1500);
      await expect(signature).not.toBeChecked();
      await tap(page, signature);
      await expect(signature).toBeChecked();
      const pdf = certs.getByRole('button', { name: 'PDF', exact: true });
      const [download] = await Promise.all([page.waitForEvent('download'), tap(page, pdf)]);
      expect(download.suggestedFilename()).toBe(`certification_expiration_${day(0)}.pdf`);
      expect(exportBodies).toEqual([{ report_type: 'certification_expiration', signature_lines: true, format: 'pdf' }]);
    });

    await shot('pdf', async () => {
      await page.waitForTimeout(1200);
    });

    await shot('program', async () => {
      await tap(page, certs.getByRole('button', { name: 'Close report' }));
      await expect(certs).toHaveCount(0);
      await centre(page, card('Program Requirement Progress'));
      await expect(card('Program Requirement Progress')).toContainText('not requirement compliance');
      await page.waitForTimeout(800);
    });

    // ── Comparing periods ──
    const attendance = results('Event Attendance');

    await shot('attendance', async () => {
      await centre(page, main.getByText('Reporting Period', { exact: true }));
      await tap(page, category('Events'));
      await expect(generateButtons).toHaveCount(1);
      await tap(page, main.getByRole('button', { name: 'Last 90 Days', exact: true }));
      await expect(main.getByLabel('Reporting period start date')).toHaveValue(LAST_90.start);
      await expect(main.getByLabel('Reporting period end date')).toHaveValue(LAST_90.end);
      await tap(page, generate('Event Attendance'));
      await attendance.waitFor({ timeout: 15_000 });
      expect(generateBodies.at(-1)).toEqual({
        report_type: 'event_attendance',
        start_date: LAST_90.start,
        end_date: LAST_90.end,
      });
      await expect(attendance.locator('tbody tr')).toHaveCount(THIS_PERIOD.length);
      await expect(attendance.getByRole('columnheader', { name: 'Going' })).toBeVisible();
      // Hose and Ladder Drill: 15 checked in of 16 Going, not of its 18 replies.
      await expect(attendance.locator('tbody tr').first()).toContainText('93.8%');
      await settle(page);
    });

    await shot('compare', async () => {
      await tap(page, attendance.getByRole('button', { name: 'Compare', exact: true }));
      const previous = attendance.getByRole('heading', { name: /^Previous Period:/ });
      await previous.waitFor({ timeout: 15_000 });
      expect(generateBodies.at(-1)).toEqual({
        report_type: 'event_attendance',
        start_date: BEFORE_90.start,
        end_date: BEFORE_90.end,
      });
      await expect(attendance.locator('tbody tr')).toHaveCount(THIS_PERIOD.length + PREVIOUS_PERIOD.length);
      await centre(page, previous);
    });

    // ── Standing reports ──
    const savedCard = (name: string) =>
      main.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });

    await shot('saved', async () => {
      await tap(page, attendance.getByRole('button', { name: 'Close report' }));
      await expect(attendance).toHaveCount(0);
      await tap(page, main.getByRole('link', { name: 'Saved reports', exact: true }));
      await expect(page).toHaveURL(/\/reports\/saved$/);
      await main.getByRole('heading', { name: 'Saved Reports', level: 1 }).waitFor({ timeout: 15_000 });
      await savedCard(CERT_CHECK).waitFor({ timeout: 15_000 });
      await expect(savedCard(CERT_CHECK)).toContainText('Monthly on day 1');
      await expect(savedCard(CERT_CHECK)).toContainText('Certification Expiration');
      await expect(savedCard('Year-to-date overview')).toContainText('Department Overview · Year to date');
      await settle(page);
    });

    await shot('manage', async () => {
      await expect(main.getByRole('button', { name: `Edit ${CERT_CHECK}` })).toBeVisible();
      await tap(page, main.getByRole('button', { name: 'New saved report' }));
      const form = page.getByRole('dialog', { name: 'New saved report' });
      await form.waitFor();
      await settle(page);
      await tap(page, form.getByRole('checkbox', { name: 'Email this report on a schedule' }));
      await centre(page, form.getByLabel('How often'));
      await page.waitForTimeout(2500);
      await tap(page, form.getByRole('button', { name: 'Cancel' }));
      await tap(page, page.getByRole('button', { name: 'Discard changes' }));
      await expect(form).toHaveCount(0);
    });

    await shot('run', async () => {
      await tap(page, main.getByRole('button', { name: `Run ${CERT_CHECK}` }));
      await expect(page).toHaveURL(/\/reports$/);
      await certs.waitFor({ timeout: 15_000 });
      await expect(certs).toContainText(`Saved report: ${CERT_CHECK}`);
      expect(runs).toEqual([{ id: 'sr-certs', body: null }]);
      await settle(page);
    });

    // ── Scheduling reports ──
    const areas = page.getByRole('tablist', { name: 'Scheduling admin areas' });
    const hours = main.getByRole('region', { name: 'Member hours' });
    const memberRow = (name: string) => hours.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    // The section and its scrolling table are both regions with this name.
    const units = main.locator('section[aria-labelledby="external-apparatus-summary-heading"]');
    const unitRow = (agency: string) => units.getByRole('row').filter({ has: page.getByText(agency, { exact: true }) });
    const review = main.locator('section[aria-labelledby="external-shifts-review-heading"]');

    await shot('hours', async () => {
      await tap(page, certs.getByRole('button', { name: 'Close report' }));
      await expect(certs).toHaveCount(0);
      await tap(page, menuEntry(nav, { name: 'Scheduling Administration', exact: true }));
      await main.getByRole('heading', { name: 'Scheduling Administration', level: 1 }).waitFor({ timeout: 15_000 });
      await tap(page, areas.getByRole('tab', { name: 'Reports', exact: true }));
      await expect(page).toHaveURL(/\/scheduling\/admin\/reports$/);
      await memberRow('Riley Park').waitFor({ timeout: 15_000 });
      await tap(page, main.getByRole('button', { name: 'Presets' }));
      await tap(page, page.getByRole('menuitem', { name: 'Last 30 days' }));
      await expect(main.getByLabel('Start date')).toHaveValue(day(-29));
      await tap(page, main.getByRole('button', { name: 'Generate Report' }));
      await memberRow('Riley Park').waitFor({ timeout: 15_000 });
      await settle(page);
      // At tablet width the table reflows to cards and hides its header row;
      // each cell keeps its column in data-label.
      await expect(memberRow('Riley Park').locator('td[data-label="Outside Hours"]')).toHaveText('24');
      await expect(memberRow(TERRY).locator('td[data-label="Outside Hours"]')).toHaveText('12');
      await centre(page, hours);
    });

    await shot('outside', async () => {
      await centre(page, units);
      await expect(unitRow(CEDAR.agency)).toContainText('36');
      await expect(unitRow(PINE.agency)).toContainText('12');
      await page.waitForTimeout(1200);
    });

    const terry = review.getByRole('row').filter({ has: page.getByText(TERRY, { exact: true }) });
    const stop = page.getByRole('dialog', { name: 'Stop counting this shift?' });

    await shot('reject', async () => {
      await centre(page, review);
      await expect(terry).toContainText('Counted');
      await tap(page, terry.getByRole('button', { name: 'Reject', exact: true }));
      await stop.waitFor({ timeout: 10_000 });
      const reason = stop.getByLabel('Reason');
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 25 });
      await tap(page, stop.getByRole('button', { name: 'Reject shift', exact: true }));
      await expect(stop).toHaveCount(0);
      await expect(toasts.filter({ hasText: 'Shift no longer counts' })).toBeVisible();
      expect(rejectBodies).toEqual([{ reason: REASON }]);
      await expect(terry).toContainText('Not counted');
      await expect(terry).toContainText(`${REASON} — Avery Brooks`);
      await expect(unitRow(CEDAR.agency)).toContainText('24');
      await expect(memberRow(TERRY).locator('td[data-label="Outside Hours"]')).toHaveText('0');
      await page.waitForTimeout(600);
    });

    await shot('outro', async () => {
      await toastsGone();
      await centre(page, main.getByRole('tablist', { name: 'Scheduling reports' }));
      await expect(
        main.getByRole('tablist', { name: 'Scheduling reports' }).getByRole('tab', { name: 'Coverage', exact: true })
      ).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });
});
