import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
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
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 3 — "Managing Events", on a
 * landscape tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (the same 114 names as 04-chief-01-dashboard). The secretary's chapter
 * already films a business meeting, adding a missed attendee, finalizing and
 * the CSV import, and chapter 8 films check-in and close-out, so this one
 * keeps to what the chief sets up:
 *
 * - A drill series. Create Event (two templates are offered above the form and
 *   left alone), Event Type Training swaps in the four-step training form.
 *   Title, Casey Morgan as alternate organizer, the second Tuesday at 7 PM
 *   (the end follows to 9), Monthly (by weekday) on the 2nd Tuesday with the
 *   rolling 12-month cycle, the apparatus bay. Training Info: From the Course
 *   Library, FF-210 fills type, lead instructor and credit hours; Counts toward
 *   attendance ticks the Company Drill Attendance requirement (the form asks
 *   POST /training/sessions/mandatory-tiers for a Mandatory suggestion,
 *   asserted). Settings: Require RSVP (no deadline: optional for a series), Max
 *   Attendees 24 from the course, roster visible to everyone, Flexible check-in
 *   left as it is, reminders to all active members a day and a week before.
 *   Create Recurring Events is asserted to POST /events/recurring with exactly
 *   that body, and the Events page then shows the series' cards with their
 *   Recurring and Counts toward attendance badges.
 * - An open house with guest sign-in on: its Staffing & outreach tab's Guests
 *   card, and the Guest Check-In card, whose code is hidden until check-in
 *   opens (no live link is ever drawn). Reset code is asserted to POST the
 *   rotate endpoint with no body.
 * - Postpone Event moves the open house a week (asserted: new start and end,
 *   reason, notify on), and the page then reads "Postponed from …".
 * - Events Administration → Event settings → Attendance: the attendee-list
 *   default, and Training's attendance-request fallback set to the Training
 *   Officer (asserted: a one-key PATCH), then the mandatory response window.
 *
 * The browser's clock is fixed at 10 AM on the render day. Events, training
 * and settings serialize snake_case; the admin-hub summary is camelCase. Every
 * name and place is invented, and every email is at example.com.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const TODAY = zoneDay(0);
const iso = (d: Date) => d.toISOString();
const at = (offset: number, hour: number, minute = 0) => iso(zoned(zoneDay(offset), hour, minute));
const STAMP = at(-200, 10);
const MORNING = zoned(TODAY, 10, 0);

/** The first day at or after `from` days out that is a month's second Tuesday. */
function secondTuesdayFrom(from: number): number {
  for (let offset = from; offset < from + 70; offset += 1) {
    const day = zoneDay(offset);
    if (day.getUTCDay() === 2 && day.getUTCDate() >= 8 && day.getUTCDate() <= 14) return offset;
  }
  throw new Error('no second Tuesday within ten weeks');
}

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

/** ModuleSettings' defaults with Elections and Grants on, as in 04-chief-01. */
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

// ── People and places ───────────────────────────────────────────────────────

interface Person {
  id: string;
  first: string;
  last: string;
  rank: string;
}
const person = (id: string, first: string, last: string, rank = 'firefighter'): Person => ({ id, first, last, rank });
const nameOf = (p: Person) => `${p.first} ${p.last}`;
const emailOf = (p: Person) => `${p.first}.${p.last}@example.com`.toLowerCase();

const AVERY = person(ME, 'Avery', 'Brooks', 'fire_chief');
const CASEY = person('u-morgan', 'Casey', 'Morgan', 'captain');
const PAT = person('u-moreno', 'Pat', 'Moreno', 'lieutenant');
const RILEY = person('u-park', 'Riley', 'Park');
const JORDAN = person('u-reyes', 'Jordan', 'Reyes');
const DANA = person('u-whitfield', 'Dana', 'Whitfield', 'lieutenant');
const EVERYONE = [AVERY, CASEY, PAT, RILEY, JORDAN, DANA];

const USERS = EVERYONE.map((p) => ({
  id: p.id,
  organization_id: ORG,
  username: `${p.first[0] ?? ''}${p.last}`.toLowerCase(),
  first_name: p.first,
  last_name: p.last,
  email: emailOf(p),
  rank: p.rank,
  status: 'active',
}));

const location = (id: string, name: string, address: string) => ({
  id,
  organization_id: ORG,
  name,
  address,
  city: 'Oakville',
  state: 'IL',
  zip: '60000',
  building: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
});
const HALL = location('loc-hall', 'Station 1 Meeting Hall', '100 Example Street');
const BAY = location('loc-bay', 'Station 2 Apparatus Bay', '250 Sample Road');

// ── The drill series ────────────────────────────────────────────────────────

const DRILL = 'Monthly Company Drill';
const FIRST_OFFSET = secondTuesdayFrom(6);
const SECOND_OFFSET = secondTuesdayFrom(FIRST_OFFSET + 1);
const DRILL_DAY = zoneDay(FIRST_OFFSET);
const SERIES_SIZE = 12;

/** TrainingCourse, as GET /training/courses lists it. */
const course = (id: string, code: string, name: string, extra: Record<string, unknown>) => ({
  id,
  organization_id: ORG,
  code,
  name,
  active: true,
  category_ids: [],
  created_at: STAMP,
  updated_at: STAMP,
  ...extra,
});
const DRILL_COURSE = course('course-ff210', 'FF-210', 'Company Drill: Engine and Truck Operations', {
  description: 'Hose, ladders and forcible entry, in rotation, run by the company officers.',
  training_type: 'skills_practice',
  duration_hours: 2,
  credit_hours: 2,
  instructor: nameOf(CASEY),
  max_participants: 24,
});
const COURSES = [
  course('course-cpr', 'CPR-HCP', 'CPR/AED Renewal', {
    training_type: 'certification',
    duration_hours: 4,
    credit_hours: 4,
    expiration_months: 24,
  }),
  DRILL_COURSE,
  course('course-ff204', 'FF-204', 'Hose Line Advancement', {
    training_type: 'skills_practice',
    duration_hours: 2,
    credit_hours: 2,
  }),
];

const requirement = (id: string, name: string, extra: Record<string, unknown>) => ({
  id,
  organization_id: ORG,
  name,
  source: 'department',
  frequency: 'annual',
  due_date_type: 'calendar_period',
  applies_to_all: true,
  active: true,
  created_at: STAMP,
  updated_at: STAMP,
  ...extra,
});
const DRILL_REQUIREMENT = requirement('req-drills', 'Company Drill Attendance', {
  requirement_type: 'session_attendance',
  required_attendance_pct: 60,
  allows_chief_override: true,
});
const REQUIREMENTS = [
  DRILL_REQUIREMENT,
  requirement('req-hours', 'Annual Training Hours', { requirement_type: 'hours', required_hours: 36 }),
];

// ── The open house ──────────────────────────────────────────────────────────

const OPEN_ID = 'evt-open-house';
const OPEN = 'Station Open House';
const OPEN_DAY = zoneDay(9);
const MOVED_DAY = zoneDay(16);
const REASON = 'Heavy rain and wind are forecast for Saturday.';

/** EventListItem, as GET /events lists it. */
function eventItem(
  id: string,
  title: string,
  eventType: string,
  offset: number,
  hours: [number, number],
  place: string,
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    title,
    event_type: eventType,
    start_datetime: at(offset, hours[0]),
    end_datetime: at(offset, hours[1]),
    location_name: place,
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

const drillItem = (n: number, offset: number) =>
  eventItem(`evt-drill-${n}`, DRILL, 'training', offset, [19, 21], BAY.name, {
    requires_rsvp: true,
    counts_toward_attendance: true,
    is_recurring: true,
    recurrence_parent_id: n === 1 ? null : 'evt-drill-1',
  });

const state = {
  seriesCreated: false,
  postponed: false,
  series: [] as unknown[],
  tierAsks: [] as unknown[],
  rotations: [] as (string | null)[],
  postpones: [] as unknown[],
  settingsPatches: [] as unknown[],
  fallbacks: {} as Record<string, string | null>,
};

function upcoming() {
  const openOffset = state.postponed ? 16 : 9;
  const list = [
    eventItem('evt-officers', 'Officers Meeting', 'business_meeting', 3, [19, 20], HALL.name, {
      requires_rsvp: true,
      rsvp_count: 6,
      going_count: 6,
      user_rsvp_status: 'going',
    }),
    eventItem(OPEN_ID, OPEN, 'public_education', openOffset, [10, 14], HALL.name),
    eventItem('evt-pancake', 'Pancake Breakfast', 'fundraiser', 23, [8, 11], HALL.name),
  ];
  if (state.seriesCreated) list.push(drillItem(1, FIRST_OFFSET), drillItem(2, SECOND_OFFSET));
  return list.sort((a, b) => a.start_datetime.localeCompare(b.start_datetime));
}

/** EventResponse for the open house, before and after it is postponed. */
function openHouse() {
  const day = state.postponed ? MOVED_DAY : OPEN_DAY;
  return {
    id: OPEN_ID,
    organization_id: ORG,
    title: OPEN,
    description: 'Tours of the station and the engines, a smoke-trailer demonstration, and a kids’ helmet table.',
    event_type: 'public_education',
    start_datetime: iso(zoned(day, 10, 0)),
    end_datetime: iso(zoned(day, 14, 0)),
    location_id: HALL.id,
    location: null,
    location_name: HALL.name,
    requires_rsvp: false,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: false,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(zoned(day, 9, 0)),
    check_in_closes_at: iso(zoned(day, 14, 0)),
    require_checkout: false,
    allow_guest_check_in: true,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    postponed_from_start: state.postponed ? iso(zoned(OPEN_DAY, 10, 0)) : null,
    postponement_reason: state.postponed ? REASON : null,
    going_count: 0,
    occupied_seats: 0,
    rsvp_count: 0,
    user_rsvp_status: null,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: nameOf(AVERY),
    created_by_name: nameOf(AVERY),
    can_manage_organizers: true,
    can_review_attendance_requests: true,
    attendance_access: 'events_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: true,
    can_view_attendees: true,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: at(-20, 9),
    updated_at: at(-20, 9),
  };
}

/** GuestCheckInLink: issued, and closed until an hour before the doors open. */
function guestLink(token: string) {
  const day = state.postponed ? MOVED_DAY : OPEN_DAY;
  return {
    event_id: OPEN_ID,
    allow_guest_check_in: true,
    guest_token: token,
    is_open: false,
    closed_reason: null,
    check_in_opens_at: iso(zoned(day, 9, 0)),
    check_in_closes_at: iso(zoned(day, 14, 0)),
  };
}

const TEMPLATE_STAMP = at(-90, 9);
const template = (id: string, name: string, description: string, extra: Record<string, unknown>) => ({
  id,
  organization_id: ORG,
  name,
  description,
  requires_rsvp: false,
  is_mandatory: false,
  allow_guests: false,
  require_checkout: false,
  send_reminders: true,
  reminder_target: 'going',
  reminder_schedule: [24],
  check_in_window_type: 'flexible',
  check_in_minutes_before: 60,
  check_in_minutes_after: 15,
  training_details: null,
  is_active: true,
  created_at: TEMPLATE_STAMP,
  updated_at: TEMPLATE_STAMP,
  ...extra,
});
const TEMPLATES = [
  template('tpl-business', 'Monthly Business Meeting', 'Mandatory, RSVP required', {
    event_type: 'business_meeting',
    default_title: 'Business Meeting',
    default_duration_minutes: 120,
    default_location_id: HALL.id,
    requires_rsvp: true,
    is_mandatory: true,
    reminder_target: 'all',
  }),
  template('tpl-open-house', 'Station Open House', 'Public event with guest sign-in', {
    event_type: 'public_education',
    default_title: 'Station Open House',
    default_duration_minutes: 240,
    default_location_id: HALL.id,
  }),
];

// ── Event settings ──────────────────────────────────────────────────────────

const POSITIONS = [
  { id: 'pos-secretary', name: 'Secretary', slug: 'secretary' },
  { id: 'pos-training-officer', name: 'Training Officer', slug: 'training_officer' },
  { id: 'pos-captain', name: 'Captain', slug: 'captain' },
];

/** EventModuleSettings, as GET /events/settings returns it (the e2e fixture's shape). */
const settings = () => ({
  enabled_event_types: [
    'business_meeting',
    'public_education',
    'training',
    'social',
    'fundraiser',
    'ceremony',
    'other',
    'recruitment',
  ],
  visible_event_types: ['business_meeting', 'public_education', 'training', 'other'],
  event_type_labels: {},
  custom_event_categories: [],
  visible_custom_categories: [],
  outreach_event_types: [
    { value: 'fire_safety_demo', label: 'Fire Safety Demo' },
    { value: 'station_tour', label: 'Station Tour' },
    { value: 'other', label: 'Other' },
  ],
  outreach_roles: [
    { value: 'tour_guide', label: 'Tour Guide' },
    { value: 'educator', label: 'Educator' },
  ],
  request_pipeline: {
    min_lead_time_days: 21,
    default_assignee_id: null,
    public_progress_visible: false,
    accept_public_requests: false,
    public_daily_limit: 50,
    tasks: [
      { id: 'review_request', label: 'Review Request', description: 'Review the incoming request details' },
      { id: 'confirm_date', label: 'Confirm Date', description: 'Confirm the event date with the requester' },
    ],
    email_triggers: {
      on_submitted: { enabled: true, notify_assignee: true, notify_requester: true },
      on_assigned: { enabled: true, notify_assignee: true, notify_requester: false },
      on_scheduled: { enabled: true, notify_requester: true },
      days_before_event: { enabled: true, notify_requester: true, days: [7, 1] },
      volunteer_call: { enabled: true },
    },
  },
  defaults: {
    event_type: 'other',
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    require_checkout: false,
    requires_rsvp: false,
    allowed_rsvp_statuses: ['going', 'not_going'],
    allow_guests: false,
    attendee_visibility: 'managers',
    is_mandatory: false,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    default_reminder_time: '09:00',
    default_duration_minutes: 120,
  },
  qr_code: { show_event_description: true, show_location_details: true, custom_instructions: '' },
  cancellation: { require_reason: false, notify_attendees: true },
  attendance_request_fallback_positions: { ...state.fallbacks },
  mandatory_rsvp_window_days: 60,
});

/** Events Administration's header, camelCase as admin_hub_service.py serializes it. */
const SUMMARY = {
  moduleKey: 'events',
  generatedAt: iso(MORNING),
  timezone: ZONE,
  metrics: [
    { key: 'upcoming_events', label: 'Upcoming', value: '4', context: 'in the next 30 days', fixed: false },
    { key: 'rsvps_this_week', label: 'RSVPs this week', value: '9', context: '7 going', fixed: false },
    {
      key: 'check_ins_logged',
      label: 'Check-ins logged',
      value: '41',
      context: 'logged in the last 30 days',
      fixed: false,
    },
    { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
  ],
  attention: [],
};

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
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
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
  await page.route('**/api/v1/notifications/my?**', (route) => json(route, { logs: [], total: 0, skip: 0, limit: 10 }));
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, { shift_reports_enabled: true }));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );

  // ── Events Administration ──
  await page.route('**/api/v1/admin-hub/events/summary**', (route) => json(route, SUMMARY));
  await page.route('**/api/v1/locations**', (route) => json(route, [HALL, BAY]));

  // ── Events ──
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();

      if (path === '' && method === 'GET') return json(route, upcoming());
      if (path === 'recurring' && method === 'POST') {
        state.series.push(req.postDataJSON());
        state.seriesCreated = true;
        // Twelve occurrences; the page reads only how many came back.
        const created = Array.from({ length: SERIES_SIZE }, (_, i) =>
          drillItem(i + 1, i === 0 ? FIRST_OFFSET : SECOND_OFFSET + (i - 1) * 28)
        );
        return json(route, created, 201);
      }
      if (path === 'templates') return json(route, TEMPLATES);
      if (path === 'missed-mandatory') return json(route, []);
      if (path === 'visible-event-types') {
        return json(route, {
          visible_event_types: [
            'business_meeting',
            'public_education',
            'training',
            'social',
            'fundraiser',
            'ceremony',
            'other',
          ],
          custom_event_categories: [],
          visible_custom_categories: [],
          membership_types: [
            { value: 'active', label: 'Active' },
            { value: 'probationary', label: 'Probationary' },
          ],
        });
      }
      if (path === 'settings') {
        if (method === 'PATCH') {
          const sent = req.postDataJSON() as { attendance_request_fallback_positions?: Record<string, string | null> };
          state.settingsPatches.push(sent);
          Object.assign(state.fallbacks, sent.attendance_request_fallback_positions ?? {});
        }
        return json(route, settings());
      }
      if (path === 'settings/position-options') return json(route, POSITIONS);

      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== OPEN_ID) return route.fallback();

      if (sub === '') return json(route, openHouse());
      if (sub === 'stats') {
        return json(route, {
          event_id: OPEN_ID,
          total_rsvps: 0,
          going_count: 0,
          not_going_count: 0,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (
        sub === 'rsvps' ||
        sub === 'rsvp-history' ||
        sub === 'attachments' ||
        sub === 'attendees' ||
        sub === 'attendance-petitions' ||
        sub === 'external-attendees' ||
        sub === 'eligible-members'
      ) {
        return json(route, []);
      }
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      if (sub === 'qr-check-in-data') {
        const day = state.postponed ? MOVED_DAY : OPEN_DAY;
        return json(route, {
          event_id: OPEN_ID,
          event_name: OPEN,
          event_type: 'public_education',
          start_datetime: iso(zoned(day, 10, 0)),
          end_datetime: iso(zoned(day, 14, 0)),
          check_in_start: iso(zoned(day, 9, 0)),
          check_in_end: iso(zoned(day, 14, 0)),
          is_valid: true,
          can_check_in: false,
          location: HALL.name,
          timezone: ZONE,
          user_checked_in_at: null,
          allow_guest_check_in: true,
        });
      }
      if (sub === 'guest-check-in-link' && method === 'GET') {
        return json(route, guestLink(state.rotations.length ? 'decoy-token-2' : 'decoy-token-1'));
      }
      if (sub === 'guest-check-in-link/rotate' && method === 'POST') {
        state.rotations.push(req.postData());
        return json(route, guestLink('decoy-token-2'));
      }
      if (sub === 'postpone' && method === 'POST') {
        state.postpones.push(req.postDataJSON());
        state.postponed = true;
        return json(route, openHouse());
      }
      return route.fallback();
    }
  );
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  // The open house has no apparatus crew; the server answers 404 and the card hides.
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  // No excuse to request on the chief's own event: the waiver card stays away.
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/prospective-members/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/prospects')) return json(route, { items: [], total: 0, limit: 10, offset: 0 });
    return json(route, []);
  });

  // ── Training, for the training form and the event page ──
  await page.route('**/api/v1/training/courses**', (route) => json(route, COURSES));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, REQUIREMENTS));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/mandatory-tiers', (route) => {
    state.tierAsks.push(route.request().postDataJSON());
    return json(route, { everyone: true, tier_ids: [], unmapped: [], source_ids: [DRILL_REQUIREMENT.id] });
  });
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/approval')) return json(route, null);
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-03-events', async ({ page }) => {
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
  // Mid-morning on the render day, whenever this is rendered.
  await page.clock.setFixedTime(MORNING);
  // Exactly the Chief position: the chapter shows what it opens, and no more.
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  // A chief of some years has long since waved off the new-member orientation card.
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto('/events/admin?tab=create');

  const main = page.getByRole('main');
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };
  const title = main.getByRole('textbox', { name: 'Title', exact: true });
  const templates = main.getByRole('combobox', { name: 'Start from a template' });
  const next = main.getByRole('button', { name: 'Next', exact: true });
  const stepLine = (n: number, name: string) => main.getByText(`Step ${n} of 4 · ${name}`, { exact: true });
  const eventTabs = main.getByRole('tablist', { name: 'Event sections', exact: true });
  const openOpenHouse = async () => {
    await page.goto(`/events/${OPEN_ID}`);
    await main.getByRole('heading', { name: OPEN }).first().waitFor({ timeout: 15_000 });
    await eventTabs.waitFor({ timeout: 15_000 });
    await settle(page);
  };

  await title.waitFor({ timeout: 15_000 });
  await templates.waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '04-chief-03-events', async (shot) => {
    // ── A drill that counts ──
    await shot('hook', async () => {
      await centre(page, templates);
      await expect(templates.locator('option')).toHaveText([
        '— No template —',
        'Monthly Business Meeting — Mandatory, RSVP required',
        'Station Open House — Public event with guest sign-in',
      ]);
      await expect(templates).toHaveValue('');
      await page.waitForTimeout(900);
      const type = main.locator('#event-type');
      await expect(type).toHaveValue('business_meeting');
      await choose(page, type, 'training');
      const switched = main.getByRole('status').filter({ hasText: 'Switched to the training form' });
      await switched.waitFor();
      await expect(stepLine(1, 'Event Details')).toBeAttached();
      await centre(page, switched);
      await page.waitForTimeout(1200);
    });

    await shot('details', async () => {
      await centre(page, title);
      await tap(page, title);
      await title.pressSequentially(DRILL, { delay: 40 });
      const organizer = main.locator('#event-organizer');
      await centre(page, organizer);
      await expect(organizer).toHaveValue('');
      await expect(organizer.locator('option:checked')).toHaveText('Me (default)');
      await choose(page, main.locator('#event-alternate'), CASEY.id);
      await expect(
        main.getByText('Attendance requests for this event go to the organizer and the alternate.')
      ).toBeVisible();
      await page.waitForTimeout(900);
    });

    await shot('when', async () => {
      const startDate = main.locator('#start-datetime');
      await centre(page, startDate);
      await tap(page, startDate);
      await startDate.fill(dayKey(DRILL_DAY));
      await choose(page, main.getByRole('combobox', { name: 'Start time hour' }), '7');
      await choose(page, main.getByRole('combobox', { name: 'Start time AM/PM' }), 'PM');
      await expect(main.locator('#end-datetime')).toHaveValue(dayKey(DRILL_DAY));
      await expect(main.getByRole('combobox', { name: 'End time hour' })).toHaveValue('9');
      await expect(main.getByRole('combobox', { name: 'End time AM/PM' })).toHaveValue('PM');
      await page.waitForTimeout(600);
    });

    await shot('recurring', async () => {
      const recurring = main.locator('#is-recurring');
      await centre(page, recurring);
      await tap(page, recurring);
      await expect(recurring).toBeChecked();
      await choose(page, main.locator('#recurrence-pattern'), 'monthly_weekday');
      await choose(page, main.locator('#recurrence-ordinal'), '2');
      await choose(page, main.locator('#recurrence-weekday'), '1');
      const rolling = main.getByRole('checkbox', { name: 'Rolling 12-month cycle', exact: true });
      await tap(page, rolling);
      await expect(rolling).toBeChecked();
      await expect(main.locator('#recurrence-end-date')).toHaveCount(0);
      await expect(
        main.getByText(/^New occurrences are added automatically so the series always runs 12 months ahead\./)
      ).toBeVisible();
      await page.waitForTimeout(600);
      await choose(page, main.locator('#location-select'), BAY.id);
      await tap(page, next);
      await expect(stepLine(2, 'Training Info')).toBeAttached();
      await settle(page);
    });

    await shot('course', async () => {
      const library = main.getByRole('radio', { name: /^From the Course Library/ });
      await expect(main.getByRole('radio', { name: /^No course yet \(filed under the event title\)/ })).toBeChecked();
      await expect(main.getByRole('radio', { name: /^One-off course name/ })).toBeVisible();
      await centre(page, library);
      await page.waitForTimeout(600);
      await tap(page, library);
      await expect(library).toBeChecked();
      const picker = main.locator('#training-course');
      await choose(page, picker, DRILL_COURSE.id);
      await expect(main.getByText(DRILL_COURSE.name, { exact: true })).toBeVisible();
      await expect(main.locator('#training-type')).toHaveValue('skills_practice');
      await expect(main.locator('#training-instructor')).toHaveValue(CASEY.id);
      await expect(main.locator('#training-credit-hours')).toHaveValue('2');
      await centre(page, main.locator('#training-type'));
      await page.waitForTimeout(900);
    });

    await shot('counts', async () => {
      const drills = main.getByRole('checkbox', { name: 'Company Drill Attendance (60%)', exact: true });
      await centre(page, drills);
      await expect(main.getByText(/^Attendance at each session in the series counts toward/)).toBeVisible();
      await tap(page, drills);
      await expect(drills).toBeChecked();
      // The form asks which tiers a Mandatory tick should suggest; nothing is made mandatory.
      await expect.poll(() => state.tierAsks.length).toBe(1);
      expect(state.tierAsks).toEqual([{ requirement_ids: [DRILL_REQUIREMENT.id] }]);
      await page.waitForTimeout(900);
      await tap(page, next);
      await expect(stepLine(3, 'Settings')).toBeAttached();
      await settle(page);
    });

    await shot('rsvp', async () => {
      await expect(main.locator('#is-mandatory')).not.toBeChecked();
      const requires = main.locator('#requires-rsvp');
      await centre(page, requires);
      await tap(page, requires);
      await expect(requires).toBeChecked();
      await expect(main.locator('#rsvp-deadline')).toHaveValue('');
      await expect(main.locator('#max-attendees')).toHaveValue('24');
      await expect(main.getByText('From the course. Leave blank for unlimited.')).toBeVisible();
      await choose(page, main.locator('#attendee-visibility'), 'members');
      await page.waitForTimeout(600);
    });

    await shot('reminders', async () => {
      const window = main.locator('#checkin-window');
      await centre(page, window);
      await expect(window).toHaveValue('flexible');
      await expect(main.locator('#checkin-before')).toHaveValue('60');
      await expect(main.locator('#allow-guest-check-in')).not.toBeChecked();
      await page.waitForTimeout(900);
      const target = main.locator('#reminder-target');
      await choose(page, target, 'all');
      await choose(page, main.locator('#add-reminder'), '168');
      await expect(main.getByText(/^1 week before/)).toBeVisible();
      await expect(main.getByText(/^1 day before/)).toBeVisible();
      await page.waitForTimeout(600);
      await tap(page, next);
      await expect(stepLine(4, 'Review')).toBeAttached();
      await settle(page);
    });

    await shot(
      'create',
      async () => {
        await expect(main).toContainText(DRILL_COURSE.name);
        await expect(main).toContainText(DRILL_REQUIREMENT.name);
        await page.waitForTimeout(1200);
        await tap(page, main.getByRole('button', { name: 'Create Recurring Events', exact: true }));
        await expect.poll(() => state.series.length).toBe(1);
        expect(state.series[0]).toEqual({
          title: DRILL,
          event_type: 'training',
          location_id: BAY.id,
          start_datetime: iso(zoned(DRILL_DAY, 19, 0)),
          end_datetime: iso(zoned(DRILL_DAY, 21, 0)),
          requires_rsvp: true,
          max_attendees: 24,
          allowed_rsvp_statuses: ['going', 'not_going'],
          attendee_visibility: 'members',
          is_mandatory: false,
          allow_guests: false,
          ask_dietary_restrictions: false,
          send_reminders: true,
          reminder_target: 'all',
          reminder_schedule: [24, 168],
          check_in_window_type: 'flexible',
          check_in_minutes_before: 60,
          check_in_minutes_after: 15,
          require_checkout: false,
          allow_guest_check_in: false,
          guest_check_in_creates_prospect: false,
          is_draft: false,
          is_restricted: false,
          minutes_publish_target: 'none',
          attendance_mode: 'in_person',
          alternate_organizer_id: CASEY.id,
          training_details: {
            course_id: DRILL_COURSE.id,
            training_type: 'skills_practice',
            credit_hours: 2,
            instructor: nameOf(CASEY),
            instructor_id: CASEY.id,
            issues_certification: false,
            counts_toward_certification: true,
            auto_create_records: true,
            require_completion_confirmation: false,
            attendance_requirement_ids: [DRILL_REQUIREMENT.id],
          },
          recurrence_pattern: 'monthly_weekday',
          rolling_recurrence: true,
          recurrence_weekday: 1,
          recurrence_week_ordinal: 2,
        });
        await page.waitForURL(/\/events$/);
        await expect(toasts.filter({ hasText: `Created ${SERIES_SIZE} recurring events` })).toBeVisible();
        const card = main.getByRole('link', { name: new RegExp(`^${DRILL}`) }).first();
        await card.waitFor({ timeout: 15_000 });
        await settle(page);
        await centre(page, card);
        await expect(card).toContainText('Recurring');
        await expect(card).toContainText('Counts toward attendance');
        await page.waitForTimeout(1500);
      },
      async () => {
        await toastsGone();
        await openOpenHouse();
      }
    );

    // ── An open house ──
    const guests = main.locator('section[aria-labelledby="event-guests-heading"]');
    const guestCode = main.locator('section[aria-labelledby="guest-qr-heading"]');
    await shot('openhouse', async () => {
      const staffing = eventTabs.getByRole('tab', { name: 'Staffing & outreach', exact: true });
      await tap(page, staffing);
      await expect(staffing).toHaveAttribute('aria-selected', 'true');
      await guests.waitFor();
      await centre(page, guests);
      await expect(guests.getByRole('heading', { name: 'Guests (0)' })).toBeVisible();
      await expect(guests).toContainText('Guests are not counted in attendance.');
      await expect(guests.getByRole('button', { name: 'Add guest' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot(
      'guestcode',
      async () => {
        await centre(page, guestCode);
        await expect(guestCode.getByText('QR code hidden until check-in opens')).toBeVisible();
        await expect(guestCode).toContainText('The code appears here when check-in opens.');
        // The hidden state draws no code and no link, so nothing here points anywhere.
        await expect(guestCode.locator('.qr-container, input')).toHaveCount(0);
        await page.waitForTimeout(900);
        await tap(page, guestCode.getByRole('button', { name: 'Reset code' }));
        const confirm = page.getByRole('dialog', { name: 'Reset the guest QR code?' });
        await confirm.waitFor();
        await page.waitForTimeout(900);
        await tap(page, confirm.getByRole('button', { name: 'Reset code', exact: true }));
        await expect.poll(() => state.rotations.length).toBe(1);
        // Rotating sends nothing: the server mints the new token itself.
        expect(state.rotations).toEqual([null]);
        await expect(toasts.filter({ hasText: 'Guest QR code reset. The old code no longer works.' })).toBeVisible();
        await expect(guestCode.getByText('QR code hidden until check-in opens')).toBeVisible();
        await page.waitForTimeout(1500);
      },
      toastsGone
    );

    // ── When plans change ──
    const postpone = page.getByRole('dialog', { name: 'Postpone Event' });
    await shot('postpone', async () => {
      await tap(page, main.getByRole('button', { name: 'More', exact: true }));
      await tap(page, main.getByRole('button', { name: 'Postpone Event', exact: true }));
      await postpone.waitFor();
      await expect(postpone.locator('#postpone-start')).toHaveValue(dayKey(OPEN_DAY));
      await tap(page, postpone.locator('#postpone-start'));
      await postpone.locator('#postpone-start').fill(dayKey(MOVED_DAY));
      await tap(page, postpone.locator('#postpone-end'));
      await postpone.locator('#postpone-end').fill(dayKey(MOVED_DAY));
      await expect(postpone.getByRole('combobox', { name: 'New start time hour' })).toHaveValue('10');
      await expect(postpone.getByRole('combobox', { name: 'New end time hour' })).toHaveValue('2');
      const reason = postpone.locator('#postpone-reason');
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 30 });
      await expect(
        postpone.getByRole('checkbox', { name: "Tell members who RSVP'd Going or Maybe, with the old and new time" })
      ).toBeChecked();
      await page.waitForTimeout(600);
      await tap(page, postpone.getByRole('button', { name: 'Postpone Event', exact: true }));
      await expect.poll(() => state.postpones.length).toBe(1);
      expect(state.postpones).toEqual([
        {
          new_start_datetime: iso(zoned(MOVED_DAY, 10, 0)),
          new_end_datetime: iso(zoned(MOVED_DAY, 14, 0)),
          reason: REASON,
          send_notifications: true,
        },
      ]);
      await expect(postpone).toBeHidden();
      await expect(toasts.filter({ hasText: 'Event postponed' })).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot(
      'postponed',
      async () => {
        await toastsGone();
        await tap(page, eventTabs.getByRole('tab', { name: 'Overview', exact: true }));
        const moved = main.getByText(/^Postponed from /);
        await centre(page, moved);
        await expect(moved).toContainText(REASON);
        await page.waitForTimeout(900);
        await tap(page, main.getByRole('button', { name: 'More', exact: true }));
        const cancel = main.getByRole('button', { name: 'Cancel Event', exact: true });
        await expect(cancel).toBeVisible();
        await page.waitForTimeout(1200);
        await tap(page, main.getByRole('button', { name: 'More', exact: true }));
        await expect(cancel).toBeHidden();
      },
      async () => {
        await page.goto('/events/admin?tab=settings&section=attendance');
        await main.getByRole('heading', { name: 'Attendee list' }).waitFor({ timeout: 15_000 });
        await main.locator('#fallback-position-training').waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Department defaults ──
    await shot('settings', async () => {
      const managers = main.getByRole('radio', { name: /^Only event managers/ });
      await expect(managers).toBeChecked();
      await expect(main.getByRole('radio', { name: /^Everyone in the department/ })).not.toBeChecked();
      await centre(page, main.getByRole('heading', { name: 'Attendee list' }));
      await page.waitForTimeout(1500);
    });

    await shot('fallback', async () => {
      const training = main.locator('#fallback-position-training');
      await centre(page, main.getByRole('heading', { name: 'Attendance requests' }));
      await expect(training).toHaveValue('');
      await expect(training.locator('option:checked')).toHaveText('Default (Secretary)');
      await choose(page, training, 'pos-training-officer');
      await expect.poll(() => state.settingsPatches.length).toBe(1);
      // One key per patch: the backend merges the map key by key.
      expect(state.settingsPatches).toEqual([
        { attendance_request_fallback_positions: { training: 'pos-training-officer' } },
      ]);
      await expect(training).toHaveValue('pos-training-officer');
      await expect(main.locator('#fallback-position-business_meeting')).toHaveValue('');
      await page.waitForTimeout(900);
    });

    await shot('outro', async () => {
      const window = main.locator('#mandatory-rsvp-window');
      await centre(page, window);
      await expect(window).toHaveValue('60');
      await expect(main.getByText('days before the event', { exact: true })).toBeVisible();
      await page.waitForTimeout(2000);
    });
  });
});
