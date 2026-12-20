import type { Page, Route } from '@playwright/test';

import { TEST_USER } from '../../../frontend/src/e2e/helpers';
import { ZONE, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Yesterday morning's Training event "Vehicle Extrication: Stabilization and
 * Cutting", its roster and training session, its sign-off, and the routes that
 * answer for them. Every name, course and number is invented. Responses are
 * snake_case, as the event and training session schemas are.
 *
 * Strict: a catch-all registered after the E2E fixtures records every request
 * no route here answers, and the capture fails on any of them.
 */

export const SCREEN = { width: 1180, height: 820 };
export const ID = 'evt-extrication';
export const TOKEN = 'demo-approval-link';
const ORG = 'org-1';
const STAMP = '2026-09-01T15:00:00Z';
const YESTERDAY = zoneDay(-1);
const START = zoned(YESTERDAY, 8, 0);
const END = zoned(YESTERDAY, 12, 0);
export const SCHEDULED_MINUTES = 240;
const iso = (d: Date) => d.toISOString();
const minutesAfter = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

export const TITLE = 'Vehicle Extrication: Stabilization and Cutting';
export const COURSE = 'Vehicle Extrication Skills';
export const LATE = 'Rosa Quintanar';
export const LATE_NOTE = 'Set up the cribbing from 8:00, checked in late';
export const APPROVAL_NOTE = 'Every member cut a door and took part in the roof removal.';
export const LEFT_EARLY = 'Owen Kettleby';

/** Each member's check-in and check-out, in minutes from the start. */
const TIMES: { name: string; inAt: number; outAt: number }[] = [
  { name: 'Jordan Vellacott', inAt: -12, outAt: 240 },
  { name: 'Priya Halvorsen', inAt: -6, outAt: 240 },
  { name: 'Marcus Oyelaran', inAt: -3, outAt: 240 },
  { name: LEFT_EARLY, inAt: 0, outAt: 150 },
  { name: 'Tess Brannagan', inAt: 2, outAt: 240 },
  { name: LATE, inAt: 70, outAt: 240 },
  { name: 'Dev Ashcombe', inAt: -8, outAt: 240 },
  { name: 'Hal Pemberton', inAt: -1, outAt: 240 },
];

/** Credit runs from check-in, but never from before the start, to check-out. */
const credited = (t: { inAt: number; outAt: number }) => t.outAt - Math.max(0, t.inAt);
const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '.');

/**
 * The approval's roster, as finalizing snapshots it (`_attendee_snapshot_entry`):
 * the credited times, so an early tap reads as the start.
 */
export const ROSTER = TIMES.map((t, i) => ({
  user_id: `u-${String(i + 1)}`,
  user_name: t.name,
  user_email: `${slug(t.name)}@example.com`,
  checked_in_at: iso(minutesAfter(START, Math.max(0, t.inAt))),
  checked_out_at: iso(minutesAfter(START, t.outAt)),
  calculated_duration_minutes: credited(t),
  override_check_in_at: null,
  override_check_out_at: null,
  override_duration_minutes: null,
  approved: false,
  notes: null,
}));

const RSVPS = ROSTER.map((r, i) => ({
  id: `rsvp-${String(i + 1)}`,
  event_id: ID,
  user_id: r.user_id,
  status: 'going',
  guest_count: 0,
  responded_at: iso(minutesAfter(START, -3 * 24 * 60)),
  updated_at: r.checked_out_at,
  checked_in: true,
  checked_in_at: iso(minutesAfter(START, TIMES[i]?.inAt ?? 0)),
  checked_out_at: r.checked_out_at,
  attendance_duration_minutes: r.calculated_duration_minutes,
  user_name: r.user_name,
}));

const REQUIREMENTS = [
  {
    id: 'req-hours',
    organization_id: ORG,
    name: 'Annual Training Hours',
    requirement_type: 'hours',
    source: 'department',
    frequency: 'annual',
    required_hours: 36,
    applies_to_all: true,
  },
  {
    id: 'req-drill',
    organization_id: ORG,
    name: 'Drill Attendance',
    requirement_type: 'session_attendance',
    source: 'department',
    frequency: 'annual',
    required_attendance_pct: 60,
    applies_to_all: true,
  },
];

const CATEGORIES = [
  {
    id: 'cat-rescue',
    organization_id: ORG,
    name: 'Technical Rescue',
    active: true,
    created_at: STAMP,
    updated_at: STAMP,
  },
];

const COURSES = [
  {
    id: 'crs-extrication',
    organization_id: ORG,
    name: COURSE,
    code: 'EXT-120',
    training_type: 'skills_practice',
    credit_hours: 4,
    category_ids: ['cat-rescue'],
    active: true,
    created_at: STAMP,
    updated_at: STAMP,
  },
];

export const state = {
  signOff: false,
  deadlineDays: 7,
  finalizedAt: null as string | null,
  approvedAt: null as string | null,
  finalizes: 0,
  patches: [] as Record<string, unknown>[],
  approvals: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
  unexpected: [] as string[],
};

function session() {
  return {
    id: 'ts-extrication',
    organization_id: ORG,
    event_id: ID,
    course_id: 'crs-extrication',
    category_id: 'cat-rescue',
    requirement_id: 'req-hours',
    attendance_requirement_ids: [],
    counts_toward_attendance: false,
    course_name: COURSE,
    course_code: 'EXT-120',
    training_type: 'skills_practice',
    credit_hours: 4,
    instructor: 'Lt. Wren Calloway',
    instructor_id: 'u-calloway',
    issues_certification: false,
    counts_toward_certification: true,
    auto_create_records: false,
    require_completion_confirmation: state.signOff,
    approval_deadline_days: state.deadlineDays,
    is_finalized: Boolean(state.finalizedAt),
    ...(state.finalizedAt ? { finalized_at: state.finalizedAt } : {}),
    created_at: STAMP,
    updated_at: STAMP,
  };
}

/** As finalizing sets it: the event's end plus the session's deadline days. */
const deadline = () => new Date(END.getTime() + state.deadlineDays * 24 * 3_600_000).toISOString();

function detail() {
  return {
    id: ID,
    organization_id: ORG,
    title: TITLE,
    description: 'Stabilizing a vehicle on its side, then a roof removal and a door pop with the hydraulic tools.',
    event_type: 'training',
    location: 'Station 1 Back Lot',
    location_name: 'Station 1 Back Lot',
    start_datetime: iso(START),
    end_datetime: iso(END),
    requires_rsvp: true,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: false,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: false,
    reminder_target: 'going',
    reminder_schedule: [],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    require_checkout: true,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    attendance_finalized_at: state.finalizedAt,
    attendance_finalized_by_name: state.finalizedAt ? `${TEST_USER.first_name} ${TEST_USER.last_name}` : null,
    organizer_name: 'Lt. Wren Calloway',
    created_by_name: 'Lt. Wren Calloway',
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: 'events_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: false,
    can_view_attendees: false,
    going_count: ROSTER.length,
    occupied_seats: ROSTER.length,
    rsvp_count: ROSTER.length,
    check_in_opens_at: iso(minutesAfter(START, -60)),
    check_in_closes_at: iso(minutesAfter(END, 15)),
    user_attended: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

const STATS = {
  event_id: ID,
  total_rsvps: ROSTER.length,
  going_count: ROSTER.length,
  not_going_count: 0,
  maybe_count: 0,
  checked_in_count: ROSTER.length,
  total_guests: 0,
};

function approvalSummary() {
  if (!state.finalizedAt) return null;
  return {
    approval_id: 'ap-extrication',
    status: state.approvedAt ? 'approved' : 'pending',
    approval_deadline: deadline(),
    approved_at: state.approvedAt,
    attendee_count: ROSTER.length,
    expired: false,
    token: state.approvedAt ? null : TOKEN,
  };
}

function approvalData() {
  return {
    id: 'ap-extrication',
    training_session_id: 'ts-extrication',
    event_id: ID,
    status: state.approvedAt ? 'approved' : 'pending',
    approval_deadline: deadline(),
    event_title: TITLE,
    event_start_datetime: iso(START),
    event_end_datetime: iso(END),
    course_name: COURSE,
    credit_hours: 4,
    attendees: ROSTER,
    approved_by: null,
    approved_at: state.approvedAt,
    approval_notes: null,
    created_at: state.finalizedAt ?? STAMP,
  };
}

const ME = {
  ...TEST_USER,
  organization_id: ORG,
  membership_type: 'active',
  rank: 'lieutenant',
  timezone: ZONE,
};

const MODULE_SETTINGS = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: true,
  forms: true,
  integrations: false,
  facilities: true,
  prospective_members: true,
  public_info: false,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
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

/** The members the training form's instructor picker offers: the roster and the instructor. */
const USERS = [
  { id: 'u-calloway', name: 'Wren Calloway', rank: 'lieutenant' },
  ...ROSTER.map((r) => ({
    id: r.user_id,
    name: r.user_name,
    rank: 'firefighter',
  })),
].map((u) => {
  const [first = '', last = ''] = u.name.split(' ');
  return {
    id: u.id,
    organization_id: ORG,
    username: `${first[0] ?? ''}${last}`.toLowerCase(),
    email: `${slug(u.name)}@example.com`,
    first_name: first,
    last_name: last,
    full_name: u.name,
    status: 'active',
    membership_type: 'active',
    rank: u.rank,
  };
});

const refuse = (route: Route, what: string) => {
  state.unexpected.push(`${route.request().method()} ${what}`);
  return json(route, { detail: 'Not expected in this guide' }, 400);
};

function eventRoute(route: Route) {
  const req = route.request();
  const path = new URL(req.url()).pathname;
  const sub = path.slice(`/api/v1/events/${ID}`.length).replace(/^\//, '');
  const method = req.method();
  if (sub === '') {
    if (method === 'PATCH') {
      const body = req.postDataJSON() as {
        training_details?: { require_completion_confirmation?: boolean; approval_deadline_days?: number };
      };
      state.patches.push(body);
      state.signOff = body.training_details?.require_completion_confirmation ?? state.signOff;
      state.deadlineDays = body.training_details?.approval_deadline_days ?? state.deadlineDays;
      return json(route, detail());
    }
    if (method === 'GET') return json(route, detail());
  }
  if (method === 'GET') {
    if (sub === 'rsvps') return json(route, RSVPS);
    if (sub === 'stats') return json(route, STATS);
    if (sub === 'rsvp-history') return json(route, []);
    if (sub === 'external-attendees') return json(route, []);
    if (sub === 'attendance-petitions') return json(route, []);
    if (sub === 'attendance-petitions/mine') {
      return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
    }
  }
  if (sub === 'finalize-attendance' && method === 'POST') {
    state.finalizes += 1;
    state.finalizedAt = new Date().toISOString();
    return json(route, {
      updated_count: ROSTER.length,
      training_credit: true,
      training_records_completed: state.signOff ? 0 : ROSTER.length,
      training_approval_pending: state.signOff,
      training_attendees_pending: state.signOff ? ROSTER.length : 0,
      training_attendees_uncredited: 0,
      training_uncredited_names: [],
      admin_hours_entries_removed: 0,
    });
  }
  if (method !== 'GET') return refuse(route, path);
  state.unmocked.add(`GET ${path}`);
  return route.fallback();
}

function sessionsRoute(route: Route) {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/training\/sessions\//, '');
  if (path === `by-event/${ID}` && req.method() === 'GET') return json(route, session());
  if (path === `by-event/${ID}/approval` && req.method() === 'GET') return json(route, approvalSummary());
  if (path === 'mandatory-tiers') {
    return json(route, { everyone: true, tier_ids: [], unmapped: [], source_ids: ['req-drill'] });
  }
  if (path === `approve/${TOKEN}`) {
    if (req.method() === 'GET') return json(route, approvalData());
    if (req.method() === 'POST') {
      state.approvals.push(req.postDataJSON() as Record<string, unknown>);
      state.approvedAt = new Date().toISOString();
      return json(route, { message: 'Training approval submitted successfully', status: 'approved' });
    }
  }
  if (req.method() !== 'GET') return refuse(route, `/training/sessions/${path}`);
  state.unmocked.add(`GET /training/sessions/${path}`);
  return route.fallback();
}

/** Registered after signIn's fixtures, so every route here answers first. */
export async function mock(page: Page) {
  // Every request that reaches here was answered by no route of this guide's
  // and would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: 'Oakville Fire Department', logo: null, navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/oauth-config', (route) =>
    json(route, { googleEnabled: false, microsoftEnabled: false, authentikEnabled: false })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, { session_timeout_minutes: 60, password_max_age_days: 90, is_kiosk: false, kiosk_available: true })
  );
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/notifications/my/unread-count', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/prospective-members/my-applicants**', (route) => json(route, []));
  // The event page's guest and walk-in cards, all empty for this class.
  await page.route(
    (url) => url.pathname === '/api/v1/prospective-members/prospects',
    (route) => json(route, { items: [], total: 0, limit: 10, offset: 0 })
  );
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) =>
    json(route, { items: [], total: 0, limit: 25, offset: 0 })
  );
  await page.route('**/api/v1/operational-ranks', (route) => json(route, []));
  await page.route('**/api/v1/locations**', (route) => json(route, []));
  await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
    json(route, { roles: [], staffable_event_types: [] })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users' || url.pathname.startsWith('/api/v1/users/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/users\/?/, '');
      if (route.request().method() !== 'GET') return refuse(route, `/users/${path}`);
      if (path === '') return json(route, USERS);
      if (path === 'me/crew') return json(route, { members: [] });
      if (path === 'leave-requests/summary') {
        return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
      }
      state.unmocked.add(`GET /users/${path}`);
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/events/visible-event-types', (route) =>
    json(route, {
      visible_event_types: ['business_meeting', 'public_education', 'training', 'social', 'fundraiser', 'other'],
      custom_event_categories: [],
      visible_custom_categories: [],
      membership_types: [
        { value: 'active', label: 'Active' },
        { value: 'probationary', label: 'Probationary' },
      ],
    })
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/events/${ID}`),
    (route) => eventRoute(route)
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/training/sessions/'),
    (route) => sessionsRoute(route)
  );
  await page.route('**/api/v1/training/requirements**', (route) => json(route, REQUIREMENTS));
  await page.route('**/api/v1/training/categories**', (route) => json(route, CATEGORIES));
  await page.route('**/api/v1/training/courses**', (route) => json(route, COURSES));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  // Nothing to excuse an officer from here: the waiver card stays empty.
  await page.route('**/api/v1/training/waivers/requests/eligibility**', (route) =>
    json(route, { detail: 'Not found' }, 404)
  );
}
