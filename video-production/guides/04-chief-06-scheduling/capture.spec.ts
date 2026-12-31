import { expect, test, type Page, type Request } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
import {
  SCALE,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { attentionButton, attentionQueue, openAttention } from '../../lib/adminHub';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 6 — "Scheduling & Shift
 * Oversight", on a landscape tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (the same 114 names as 04-chief-01-dashboard). The member's side of the
 * board — chips, claiming a seat, offering a shift — is filmed in
 * 6-member-05-scheduling and the 8h short, so this chapter stays on the
 * officer surfaces:
 *
 * - Scheduling Administration's Overview: the headline metrics and the Needs
 *   attention queue its button opens, as get_summary builds them for
 *   scheduling (short shifts inside 48 hours, pending swaps, pending time off,
 *   critical first).
 * - Planning → Staffing gaps: five short shifts over the default two weeks
 *   (seven seats); Sam Okafor is put in the Driver/Operator seat on Engine 2
 *   tomorrow night (POST body asserted) and the list re-reads to six seats. A
 *   full shift and a shift that states no crew size sit in the same range and
 *   are not listed.
 * - Requests, from the queue's Review requests link: an exchange, a one-way
 *   offer and an open swap (no Approve on the open one, asserted). Approving
 *   the exchange is refused with LB-SCHED-002, the override dialog opens, and
 *   Approve anyway resends with override_qualification (both bodies
 *   asserted). Then a time-off approval (body asserted).
 * - Settings → General: Require end-of-shift equipment checks switched on, and
 *   call recording moved to count-only with the department's call types sent
 *   back untouched (both PUT bodies asserted).
 * - Reports: Member Hours, then Coverage over the Last 30 days preset, where
 *   every Saturday ran understaffed.
 *
 * Scheduling schemas serialize snake_case (no alias generator); the admin-hub
 * summary is camelCase. Every name and number is invented; dates are relative
 * to the render day in the department's zone.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();
const at = (offset: number, hour: number, minute = 0) => zoned(zoneDay(offset), hour, minute).toISOString();
const month = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(d);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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

// ── The roster ──────────────────────────────────────────────────────────────

type Person = { id: string; first: string; last: string };
const person = (id: string, first: string, last: string): Person => ({ id, first, last });
const nameOf = (p: Person) => `${p.first} ${p.last}`;
const RILEY = person('u-park', 'Riley', 'Park');
const JORDAN = person('u-reyes', 'Jordan', 'Reyes');
const CASEY = person('u-morgan', 'Casey', 'Morgan');
const DANA = person('u-whitfield', 'Dana', 'Whitfield');
const SAM = person('u-okafor', 'Sam', 'Okafor');
const ELLIS = person('u-ellis', 'Morgan', 'Ellis');
const QUINN = person('u-hale', 'Quinn', 'Hale');
const TERRY = person('u-vance', 'Terry', 'Vance');
const PEOPLE = [RILEY, JORDAN, CASEY, DANA, SAM, ELLIS, QUINN, TERRY];

/** UserListResponse (schemas/user.py), as GET /users lists the department. */
const USERS = [
  { id: ME, first: 'Avery', last: 'Brooks', rank: 'fire_chief' },
  ...PEOPLE.map((p) => ({ ...p, rank: 'firefighter' })),
].map((p) => ({
  id: p.id,
  organization_id: ORG,
  username: `${p.first[0] ?? ''}${p.last}`.toLowerCase(),
  email: `${p.first}.${p.last}@example.com`.toLowerCase(),
  first_name: p.first,
  middle_name: null,
  last_name: p.last,
  preferred_name: null,
  full_name: `${p.first} ${p.last}`,
  display_name: null,
  membership_number: null,
  photo_url: null,
  status: 'active',
  membership_type: 'active',
  member_class: null,
  member_status: null,
  compliance_exempt: false,
  hire_date: null,
  rank: p.rank,
  station: 'Station 1',
  platoon: null,
}));

// ── Shifts in the planning range ────────────────────────────────────────────

const CREW_SEATS = ['officer', 'driver', 'firefighter', 'firefighter'];
const MEDIC_SEATS = ['paramedic', 'ems'];

interface Shift {
  id: string;
  start: Date;
  [key: string]: unknown;
}

/** A shift as ShiftResponse serializes it: day 07:00–19:00, night 19:00–07:00. */
function shift(
  id: string,
  offset: number,
  night: boolean,
  unit: string,
  seats: string[],
  crew: [Person, string][],
  officer: Person | null
): Shift {
  const day = zoneDay(offset);
  const start = zoned(day, night ? 19 : 7, 0);
  const end = night ? zoned(zoneDay(offset + 1), 7, 0) : zoned(day, 19, 0);
  return {
    id,
    start,
    organization_id: ORG,
    shift_date: dayKey(day),
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    apparatus_id: null,
    apparatus_unit_number: unit,
    apparatus_name: unit,
    shift_officer_id: officer?.id ?? null,
    shift_officer_name: officer ? nameOf(officer) : null,
    positions: seats.map((position) => ({ position, required: true })),
    min_staffing: seats.length > 0 ? seats.length : null,
    attendee_count: crew.length,
    roster: crew.map(([p, position], i) => ({
      assignment_id: `a-${id}-${i}`,
      status: 'assigned',
      user_id: p.id,
      user_name: nameOf(p),
      position,
    })),
    call_count: 0,
    is_finalized: false,
    status: 'scheduled',
    notes: null,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

/** The gap the video fills: Engine 2 tomorrow night, driver and one firefighter seat empty. */
const FILLED_GAP = 'sh-e2-night';
const SHIFTS: Shift[] = [
  shift(
    FILLED_GAP,
    1,
    true,
    'Engine 2',
    CREW_SEATS,
    [
      [CASEY, 'officer'],
      [QUINN, 'firefighter'],
    ],
    CASEY
  ),
  shift('sh-m3-day', 2, false, 'Medic 3', MEDIC_SEATS, [[DANA, 'paramedic']], null),
  // Full: on the calendar, not a gap.
  shift(
    'sh-e1-day',
    3,
    false,
    'Engine 1',
    CREW_SEATS,
    [
      [RILEY, 'officer'],
      [JORDAN, 'driver'],
      [TERRY, 'firefighter'],
      [ELLIS, 'firefighter'],
    ],
    RILEY
  ),
  // States no crew size, so the page cannot call it short.
  shift('sh-u4-day', 3, false, 'Utility 4', [], [[SAM, 'firefighter']], null),
  shift(
    'sh-l1-day',
    4,
    false,
    'Ladder 1',
    CREW_SEATS,
    [
      [RILEY, 'officer'],
      [TERRY, 'driver'],
      [ELLIS, 'firefighter'],
    ],
    RILEY
  ),
  shift(
    'sh-e1-night',
    6,
    true,
    'Engine 1',
    CREW_SEATS,
    [
      [CASEY, 'officer'],
      [JORDAN, 'driver'],
      [QUINN, 'firefighter'],
    ],
    CASEY
  ),
  shift(
    'sh-l1-day2',
    10,
    false,
    'Ladder 1',
    CREW_SEATS,
    [
      [RILEY, 'officer'],
      [TERRY, 'driver'],
    ],
    RILEY
  ),
];

/** Seats still open on a shift, as staffingGaps counts them. */
const openSeats = (s: Shift) => (s.positions as unknown[]).length - (s.roster as unknown[]).length;
/** The short shifts starting after now and before the horizon, as _short_staffed_shifts reads them. */
const shortWithin = (hours: number) => {
  const now = Date.now();
  return SHIFTS.filter(
    (s) => openSeats(s) > 0 && s.start.getTime() > now && s.start.getTime() < now + hours * 3600_000
  );
};

// ── Requests ────────────────────────────────────────────────────────────────

/** ShiftSwapRequestResponse (schemas/scheduling.py). */
function swap(
  id: string,
  from: Person,
  offering: [number, number],
  created: string,
  reason: string,
  extra: { target?: Person; requesting?: [number, number] } = {}
) {
  const [offerDay, offerHour] = offering;
  return {
    id,
    organization_id: ORG,
    requesting_user_id: from.id,
    requesting_user_name: nameOf(from),
    target_user_id: extra.target?.id ?? null,
    target_user_name: extra.target ? nameOf(extra.target) : null,
    offering_shift_id: `sh-offer-${id}`,
    offering_shift_date: dayKey(zoneDay(offerDay)),
    offering_shift_start_time: at(offerDay, offerHour),
    requesting_shift_id: extra.requesting ? `sh-want-${id}` : null,
    requesting_shift_date: extra.requesting ? dayKey(zoneDay(extra.requesting[0])) : null,
    requesting_shift_start_time: extra.requesting ? at(extra.requesting[0], extra.requesting[1]) : null,
    status: 'pending',
    reason,
    reviewed_by: null,
    reviewer_notes: null,
    reviewed_at: null,
    created_at: created,
    updated_at: created,
  };
}

const EXCHANGE = 'swap-exchange';
let swaps = [
  swap(EXCHANGE, JORDAN, [5, 7], at(-2, 9, 15), 'Family commitment that day.', {
    target: CASEY,
    requesting: [8, 19],
  }),
  swap('swap-offer', RILEY, [3, 7], at(-1, 18, 5), 'Teaching a class at the county academy.', { target: DANA }),
  swap('swap-open', ELLIS, [9, 19], at(0, 6, 40), 'Out of town that weekend.'),
];

/** ShiftTimeOffResponse (schemas/scheduling.py). */
function timeOff(id: string, who: Person, start: number, end: number, created: string, reason: string) {
  return {
    id,
    organization_id: ORG,
    user_id: who.id,
    user_name: nameOf(who),
    start_date: dayKey(zoneDay(start)),
    end_date: dayKey(zoneDay(end)),
    status: 'pending',
    reason,
    reviewer_notes: null,
    approved_by: null,
    approved_at: null,
    created_at: created,
    updated_at: created,
    reviewable_as_supervisor: false,
  };
}

let timeOffs = [
  timeOff('to-vacation', DANA, 15, 18, at(-1, 12, 0), 'Family vacation.'),
  timeOff('to-course', SAM, 22, 22, at(0, 8, 30), 'Paramedic refresher course.'),
];

const QUALIFICATION_REFUSAL = 'The requesting member is not qualified for the Driver/Operator seat they would take';

// ── Settings ────────────────────────────────────────────────────────────────

/** DEFAULT_CALL_TYPES (backend/app/models/call_tracking.py), all active. */
const CALL_TYPES = [
  ['fire', 'Fire'],
  ['ems', 'EMS'],
  ['mva', 'Motor Vehicle Accident'],
  ['rescue', 'Rescue'],
  ['hazmat', 'Hazmat'],
  ['service', 'Service Call'],
  ['alarm', 'Alarm / Good Intent'],
  ['mutual_aid', 'Mutual Aid'],
  ['other', 'Other'],
].map(([slug, label]) => ({ slug, label, active: true }));

/** SchedulingFeatureSettings (schemas/scheduling.py), before the chief changes anything. */
let settings: Record<string, unknown> = {
  platoons_enabled: false,
  max_hours_per_window: 72,
  hours_window_days: 7,
  auto_generate_enabled: true,
  auto_generate_weeks: 4,
  require_end_of_shift_checks: false,
  restrict_checkin_to_assigned: false,
  pre_shift_work_enabled: true,
  signup_closes_minutes_before: 0,
  late_signup_grace_minutes: 60,
  open_ended_shift_cushion_hours: 12,
  enforce_evoc: true,
  external_shifts_require_approval: false,
  call_tracking: { mode: 'detailed', call_types: CALL_TYPES },
  call_type_usage: { fire: 214, ems: 655, mva: 88, rescue: 19, hazmat: 6, service: 132, alarm: 171, mutual_aid: 41 },
  call_type_locked: ['fire', 'ems', 'mva', 'rescue', 'hazmat', 'service', 'alarm', 'mutual_aid'],
};

/** ShiftTemplateResponse, the two the department plans from. */
const TEMPLATES = [
  ['tpl-day', 'Day Shift', '07:00', '19:00', '#dc2626', true],
  ['tpl-night', 'Night Shift', '19:00', '07:00', '#1d4ed8', false],
].map(([id, name, start, end, color, isDefault]) => ({
  id,
  organization_id: ORG,
  name,
  description: null,
  start_time_of_day: start,
  end_time_of_day: end,
  duration_hours: 12,
  color,
  positions: CREW_SEATS.map((position) => ({ position, required: true })),
  min_staffing: 4,
  category: 'standard',
  apparatus_type: 'engine',
  is_default: isDefault,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
}));

// ── Hub summary ─────────────────────────────────────────────────────────────

const TODAY = zoneDay(0);
const fmtHours = (h: number) => (h >= 100 ? Math.round(h).toLocaleString('en-US') : h.toFixed(1));

/** AdminHubSummary for scheduling (camelCase), built from the state above when asked. */
function hubSummary() {
  const urgent = shortWithin(48);
  const attention: Record<string, unknown>[] = [];
  const first = urgent[0];
  if (first) {
    const hoursOut = Math.max(0, Math.floor((first.start.getTime() - Date.now()) / 3600_000));
    attention.push({
      key: 'scheduling_understaffed',
      title: `${plural(urgent.length, 'shift')} short of minimum staffing`,
      detail: `soonest starts in ${plural(hoursOut, 'hour')}`,
      actionLabel: 'Open the shift board',
      href: '/scheduling',
      severity: 'critical',
      count: urgent.length,
      oldestAgeDays: null,
    });
  }
  if (swaps.length) {
    attention.push({
      key: 'scheduling_pending_swaps',
      title: `${swaps.length} shift swap ${swaps.length === 1 ? 'request' : 'requests'} awaiting review`,
      detail: 'oldest waiting 2 days',
      actionLabel: 'Review requests',
      href: '/scheduling?tab=requests&requestView=swaps',
      severity: 'warning',
      count: swaps.length,
      oldestAgeDays: 2,
    });
  }
  if (timeOffs.length) {
    attention.push({
      key: 'scheduling_pending_time_off',
      title: `${timeOffs.length} time-off ${timeOffs.length === 1 ? 'request' : 'requests'} awaiting review`,
      detail: 'oldest waiting 1 day',
      actionLabel: 'Review requests',
      href: '/scheduling?tab=requests&requestView=timeoff',
      severity: 'warning',
      count: timeOffs.length,
      oldestAgeDays: 1,
    });
  }
  return {
    moduleKey: 'scheduling',
    generatedAt: new Date().toISOString(),
    timezone: ZONE,
    metrics: [
      {
        key: 'shifts_needing_closeout',
        label: 'To close out',
        value: '2',
        context: 'oldest waiting 1 day',
        fixed: false,
      },
      {
        key: 'understaffed_shifts',
        label: 'Short-staffed',
        value: String(shortWithin(7 * 24).length),
        context: 'in the next 7 days',
        fixed: false,
      },
      {
        key: 'hours_this_month',
        label: 'Hours this month',
        value: fmtHours(TODAY.getUTCDate() * 31),
        context: `since ${month(TODAY)} 1`,
        fixed: false,
      },
      {
        key: 'needs_attention',
        label: 'Needs attention',
        value: String(attention.length),
        context: attention.length ? 'oldest waiting 2 days' : 'nothing waiting',
        fixed: true,
      },
    ],
    attention,
  };
}

/** SchedulingSummary — setup complete, so the Overview draws no getting-started guide. */
const SUMMARY = {
  shifts_scheduled: 412,
  shifts_scheduled_this_week: 14,
  shifts_scheduled_this_month: 2 * TODAY.getUTCDate(),
  hours_worked_this_month: TODAY.getUTCDate() * 31,
  active_templates: TEMPLATES.length,
  active_patterns: 1,
};

// ── Reports ─────────────────────────────────────────────────────────────────

const HOURS: [Person, number, number][] = [
  [RILEY, 8, 96],
  [JORDAN, 7, 84],
  [CASEY, 7, 81.5],
  [DANA, 6, 72],
  [SAM, 5, 61],
  [ELLIS, 4, 46.5],
  [QUINN, 4, 48],
  [TERRY, 3, 36],
];

/** MemberHoursReport for the requested range. */
const memberHours = (start: string, end: string) => ({
  members: HOURS.map(([p, shifts, worked], i) => {
    const scheduled = shifts * 12 + (i % 3 === 0 ? 12 : 0);
    return {
      user_id: p.id,
      email: `${p.first}.${p.last}@example.com`.toLowerCase(),
      first_name: p.first,
      last_name: p.last,
      shifts_attended: shifts,
      worked_minutes: Math.round(worked * 60),
      worked_hours: worked,
      shifts_scheduled: Math.round(scheduled / 12),
      scheduled_minutes: scheduled * 60,
      scheduled_hours: scheduled,
      external_shifts: 0,
      external_minutes: 0,
      external_hours: 0,
    };
  }),
  period_start: start,
  period_end: end,
  total_members: HOURS.length,
});

/** One CoverageReportEntry per day: six shifts a day, and every Saturday short. */
function coverage(start: string, end: string) {
  const rows: Record<string, unknown>[] = [];
  const last = new Date(`${end}T00:00:00Z`);
  for (let d = new Date(`${start}T00:00:00Z`); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    const saturday = d.getUTCDay() === 6;
    const understaffed = saturday ? 2 : d.getUTCDate() % 11 === 0 ? 1 : 0;
    const assigned = 20 - (saturday ? 3 : understaffed);
    rows.push({
      date: dayKey(d),
      total_shifts: 6,
      total_assigned: assigned,
      total_confirmed: assigned - (d.getUTCDate() % 4 === 0 ? 1 : 0),
      understaffed_shifts: understaffed,
    });
  }
  return rows;
}

// ── Recorded writes ─────────────────────────────────────────────────────────

const assignBodies: unknown[] = [];
const swapBodies: unknown[] = [];
const timeOffBodies: unknown[] = [];
const settingsBodies: unknown[] = [];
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

  // ── Shared scheduling reads ──
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, { shift_reports_enabled: true }));
  await page.route('**/api/v1/admin-hub/scheduling/summary**', (route) => json(route, hubSummary()));
  await page.route('**/api/v1/scheduling/summary**', (route) => json(route, SUMMARY));
  await page.route('**/api/v1/scheduling/templates**', (route) => json(route, TEMPLATES));
  await page.route('**/api/v1/scheduling/apparatus-options**', (route) =>
    json(route, { options: [], source: 'default' })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/apparatus',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/scheduling/shift-settings', (route) =>
    json(route, { settings: DEFAULT_SETTINGS, stored: true })
  );
  await page.route('**/api/v1/scheduling/settings', (route) => {
    const request = route.request();
    if (request.method() === 'PUT') {
      const patch = body(request);
      settingsBodies.push(patch);
      settings = { ...settings, ...patch };
    }
    return json(route, settings);
  });
  await page.route('**/api/v1/scheduling/outreach-credit', (route) =>
    json(route, {
      applied: false,
      sheets: 0,
      sheets_waiting_for_event: 0,
      sheets_awaiting_finalize: 0,
      volunteers: 0,
      attendance_updated: 0,
      entries_credited: 0,
      hours: 0,
    })
  );

  // ── Staffing gaps ──
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/shifts',
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      const from = params.get('start_date') ?? '';
      const to = params.get('end_date') ?? '9999-12-31';
      const inRange = SHIFTS.filter((s) => (s.shift_date as string) >= from && (s.shift_date as string) <= to);
      const shifts = inRange.map(({ start: _start, ...rest }) => rest);
      return json(route, { shifts, total: shifts.length, skip: 0, limit: Number(params.get('limit') ?? 200) });
    }
  );
  await page.route('**/api/v1/scheduling/shifts/*/assignments', (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const sent = body(request);
    assignBodies.push(sent);
    const shiftId = new URL(request.url()).pathname.split('/').at(-2) ?? '';
    const target = SHIFTS.find((s) => s.id === shiftId);
    const member = PEOPLE.find((p) => p.id === sent.user_id);
    if (target && member) {
      target.roster = [
        ...(target.roster as unknown[]),
        {
          assignment_id: `a-new-${shiftId}`,
          status: 'assigned',
          user_id: member.id,
          user_name: nameOf(member),
          position: sent.position,
        },
      ];
      target.attendee_count = (target.roster as unknown[]).length;
    }
    return json(route, {
      id: `a-new-${shiftId}`,
      organization_id: ORG,
      shift_id: shiftId,
      user_id: sent.user_id,
      position: sent.position,
      status: 'assigned',
      assignment_status: 'assigned',
      evoc_warnings: [],
      overtime_warnings: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  });

  // ── Swap and time-off requests ──
  await page.route('**/api/v1/scheduling/swap-requests**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/scheduling\/swap-requests/, '');
    if (path === '/open') return json(route, []);
    const review = path.match(/^\/([^/]+)\/review$/);
    if (review && request.method() === 'POST') {
      const id = review[1] ?? '';
      const sent = body(request);
      swapBodies.push(sent);
      if (id === EXCHANGE && sent.status === 'approved' && sent.override_qualification !== true) {
        return json(route, { detail: QUALIFICATION_REFUSAL, code: 'LB-SCHED-002' }, 400);
      }
      const record = swaps.find((s) => s.id === id);
      swaps = swaps.filter((s) => s.id !== id);
      return json(route, {
        ...record,
        status: sent.status,
        reviewed_by: ME,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }
    if (path === '' && request.method() === 'GET') {
      return json(route, { items: swaps, total: swaps.length, skip: 0, limit: 20 });
    }
    return route.fallback();
  });
  await page.route('**/api/v1/scheduling/time-off**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/scheduling\/time-off/, '');
    const review = path.match(/^\/([^/]+)\/review$/);
    if (review && request.method() === 'POST') {
      const id = review[1] ?? '';
      const sent = body(request);
      timeOffBodies.push(sent);
      const record = timeOffs.find((t) => t.id === id);
      timeOffs = timeOffs.filter((t) => t.id !== id);
      return json(route, {
        ...record,
        status: sent.status,
        approved_by: ME,
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }
    if (path === '' && request.method() === 'GET') {
      return json(route, { items: timeOffs, total: timeOffs.length, skip: 0, limit: 20 });
    }
    return route.fallback();
  });

  // ── Reports ──
  await page.route('**/api/v1/scheduling/reports/member-hours**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return json(route, memberHours(params.get('start_date') ?? '', params.get('end_date') ?? ''));
  });
  await page.route('**/api/v1/scheduling/reports/coverage**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return json(route, coverage(params.get('start_date') ?? '', params.get('end_date') ?? ''));
  });
  await page.route('**/api/v1/scheduling/external-hours**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/summary')) {
      return json(route, {
        rows: [],
        period_start: url.searchParams.get('start_date') ?? '',
        period_end: url.searchParams.get('end_date') ?? '',
      });
    }
    return json(route, { items: [], total: 0 });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-06-scheduling', async ({ page }) => {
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
  await page.goto('/scheduling/admin');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const areas = page.getByRole('tablist', { name: 'Scheduling admin areas' });
  const area = (name: string) => areas.getByRole('tab', { name, exact: true });
  const metrics = main.getByRole('list', { name: 'Headline metrics' });
  const queue = attentionQueue(page);
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };

  await main.getByRole('heading', { name: 'Scheduling Administration', level: 1 }).waitFor({ timeout: 15_000 });
  await attentionButton(page).waitFor({ timeout: 15_000 });
  await settle(page);

  const gapCount = SHIFTS.filter((s) => openSeats(s) > 0).length;
  const seatCount = SHIFTS.reduce((n, s) => n + Math.max(0, openSeats(s)), 0);

  await recordShots(page, '04-chief-06-scheduling', async (shot) => {
    // ── Where oversight lives ──
    await shot('hook', async () => {
      await expect(area('Overview')).toHaveAttribute('aria-selected', 'true');
      await expect(metrics.getByRole('listitem').filter({ hasText: 'Short-staffed' })).toContainText(
        String(shortWithin(7 * 24).length)
      );
      await expect(attentionButton(page)).toHaveText('3 need attention');
      await page.waitForTimeout(1500);
    });

    await shot('queue', async () => {
      await openAttention(page);
      await centre(page, queue);
      await expect(queue.getByRole('listitem')).toHaveCount(3);
      await expect(queue.getByRole('listitem').first()).toContainText('short of minimum staffing');
      await expect(queue.getByRole('link', { name: 'Open the shift board' })).toBeVisible();
      await page.waitForTimeout(1200);
    });

    // ── Coverage gaps ──
    const gapStatus = main.getByText(/shifts? short · \d+ seats? open/);
    const engine2 = main
      .locator('div.card')
      .filter({ hasText: 'Engine 2' })
      .filter({ hasText: /\d of 4 open/ });

    await shot('gaps', async () => {
      await tap(page, area('Planning'));
      await expect(page).toHaveURL(/\/scheduling\/admin\/planning$/);
      await expect(gapStatus).toHaveText(`${gapCount} shifts short · ${seatCount} seats open`, { timeout: 15_000 });
      await expect(engine2).toContainText('2 of 4 open');
      await expect(engine2).toContainText('empty: Driver/Operator, Firefighter');
      await expect(main.locator('div.card').filter({ hasText: 'Utility 4' })).toHaveCount(0);
      await page.waitForTimeout(800);
      await centre(page, engine2);
    });

    await shot('assign', async () => {
      await choose(page, engine2.getByRole('combobox', { name: /^Assign a member/ }), SAM.id);
      await choose(page, engine2.getByRole('combobox', { name: /^Seat/ }), 'driver-0');
      await tap(page, engine2.getByRole('button', { name: 'Assign', exact: true }));
      await expect(toasts.filter({ hasText: `${nameOf(SAM)} assigned` })).toBeVisible();
      await expect(gapStatus).toHaveText(`${gapCount} shifts short · ${seatCount - 1} seats open`);
      await expect(engine2).toContainText('1 of 4 open');
      expect(assignBodies).toEqual([{ user_id: SAM.id, position: 'driver' }]);
      await page.waitForTimeout(900);
    });

    await shot('uncounted', async () => {
      await centre(page, main.getByRole('heading', { name: 'What a planned shift starts from' }));
      await page.waitForTimeout(1500);
    });

    // ── Swaps and time off ──
    await shot('requests', async () => {
      await toastsGone();
      await tap(page, area('Overview'));
      await attentionButton(page).waitFor();
      if (!(await queue.isVisible())) await openAttention(page);
      const swapItem = queue.getByRole('listitem').filter({ hasText: 'shift swap' });
      await tap(page, swapItem.getByRole('link', { name: 'Review requests' }));
      await expect(page).toHaveURL(/tab=requests/);
      await main.getByText(`${nameOf(JORDAN)} requests swap`).waitFor({ timeout: 15_000 });
      await settle(page);
    });

    const requestTypes = main.getByRole('tablist', { name: 'Request type' });
    const swapRow = (who: Person) =>
      main.locator('div.card').filter({ has: page.getByText(`${nameOf(who)} requests swap`, { exact: true }) });

    await shot('kinds', async () => {
      await expect(requestTypes.getByRole('tab', { name: /^Swap Requests/ })).toHaveAttribute('aria-selected', 'true');
      await expect(swapRow(JORDAN)).toContainText(`with ${nameOf(CASEY)}`);
      await expect(swapRow(RILEY)).toContainText(`Offered to ${nameOf(DANA)}`);
      await expect(swapRow(ELLIS)).toContainText('Open to any member cleared for the seat');
      await expect(main.getByRole('button', { name: `Approve swap for ${nameOf(ELLIS)}` })).toHaveCount(0);
      await expect(main.getByRole('button', { name: `Deny swap for ${nameOf(ELLIS)}` })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, swapRow(ELLIS));
    });

    const override = page.getByRole('dialog', { name: 'Approve without qualification?' });

    await shot('approve', async () => {
      await tap(page, main.getByRole('button', { name: `Approve swap for ${nameOf(JORDAN)}` }));
      await expect(override).toBeVisible();
      await expect(override).toContainText(QUALIFICATION_REFUSAL);
      await expect(override).toContainText('The override is recorded on the request and in the audit log.');
      await page.waitForTimeout(1200);
    });

    await shot('anyway', async () => {
      await tap(page, override.getByRole('button', { name: 'Approve anyway' }));
      await expect(override).toHaveCount(0);
      await expect(toasts.filter({ hasText: 'Request approved' })).toBeVisible();
      await expect(main.getByText(`${nameOf(JORDAN)} requests swap`)).toHaveCount(0);
      expect(swapBodies).toEqual([{ status: 'approved' }, { status: 'approved', override_qualification: true }]);
      await page.waitForTimeout(900);
    });

    await shot('timeoff', async () => {
      await toastsGone();
      const tab = requestTypes.getByRole('tab', { name: /^Time Off/ });
      await tap(page, tab);
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await main.getByText(`${nameOf(DANA)} — Time Off`).waitFor({ timeout: 10_000 });
      await page.waitForTimeout(700);
      await tap(page, main.getByRole('button', { name: `Approve time off for ${nameOf(DANA)}` }));
      await expect(toasts.filter({ hasText: 'Request approved' })).toBeVisible();
      await expect(main.getByText(`${nameOf(DANA)} — Time Off`)).toHaveCount(0);
      expect(timeOffBodies).toEqual([{ status: 'approved' }]);
      await page.waitForTimeout(700);
    });

    // ── Close-out rules ──
    const closeOut = main.locator('div.card-secondary', {
      has: page.getByRole('heading', { name: 'Shift close-out rules' }),
    });
    const checks = main.getByRole('switch', { name: 'Require end-of-shift equipment checks' });
    const countOnly = main.getByRole('radio', { name: 'Record a call count at close-out' });

    await shot('settings', async () => {
      await toastsGone();
      await tap(page, menuEntry(nav, { name: 'Scheduling Administration', exact: true }));
      await main.getByRole('heading', { name: 'Scheduling Administration', level: 1 }).waitFor({ timeout: 15_000 });
      await tap(page, area('Settings'));
      await expect(page).toHaveURL(/\/scheduling\/admin\/settings\/general$/);
      await closeOut.waitFor({ timeout: 15_000 });
      await settle(page);
      await centre(page, closeOut);
    });

    await shot('checks', async () => {
      await expect(checks).toHaveAttribute('aria-checked', 'false');
      await tap(page, checks);
      await expect(checks).toHaveAttribute('aria-checked', 'true');
      await expect(toasts.filter({ hasText: 'Settings saved' })).toBeVisible();
      expect(settingsBodies).toEqual([{ require_end_of_shift_checks: true }]);
      await page.waitForTimeout(1200);
    });

    await shot('calls', async () => {
      await toastsGone();
      await centre(page, main.getByRole('radiogroup', { name: 'How calls are recorded' }));
      await expect(countOnly).not.toBeChecked();
      await tap(page, countOnly);
      await expect(countOnly).toBeChecked();
      await expect(toasts.filter({ hasText: 'Settings saved' })).toBeVisible();
      expect(settingsBodies).toEqual([
        { require_end_of_shift_checks: true },
        { call_tracking: { mode: 'count_only', call_types: CALL_TYPES } },
      ]);
    });

    await shot('nodetail', async () => {
      await expect(main.locator('#call-mode-count_only-summary')).toContainText('No incident detail is collected');
      await page.waitForTimeout(2000);
    });

    // ── Reports ──
    const reportTabs = main.getByRole('tablist', { name: 'Scheduling reports' });

    await shot('reports', async () => {
      await toastsGone();
      await tap(page, area('Reports'));
      await expect(page).toHaveURL(/\/scheduling\/admin\/reports$/);
      const hours = main.getByRole('region', { name: 'Member hours' });
      await hours.getByText(nameOf(RILEY), { exact: true }).waitFor({ timeout: 15_000 });
      await settle(page);
      await centre(page, hours);
    });

    await shot('coverage', async () => {
      await tap(page, reportTabs.getByRole('tab', { name: 'Coverage', exact: true }));
      const daily = main.getByRole('region', { name: 'Daily coverage' });
      await daily.waitFor({ timeout: 15_000 });
      await tap(page, main.getByRole('button', { name: 'Presets' }));
      await tap(page, page.getByRole('menuitem', { name: 'Last 30 days' }));
      await expect(main.getByLabel('Start date')).toHaveValue(dayKey(zoneDay(-29)));
      await tap(page, main.getByRole('button', { name: 'Generate Report' }));
      await expect(daily.getByRole('row')).toHaveCount(31, { timeout: 15_000 });
      await page.waitForTimeout(1200);
      await centre(page, daily);
    });

    await shot('outro', async () => {
      await centre(page, reportTabs);
      await page.waitForTimeout(1500);
    });
  });
});
