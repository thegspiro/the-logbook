import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  ZONE,
  centre,
  choose,
  dayKey,
  decoyQr,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { attentionButton, openAttention } from '../../lib/adminHub';
import { CHIEF_AREAS, dashboardWork, workRow } from '../../lib/dashboardWork';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 8 — "Daily Workflow Summary", on
 * a landscape tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (the same 114 names as 04-chief-01-dashboard). The chapter is the chief's
 * routine put together, touching each screen once rather than re-teaching it,
 * and shown as the app does it rather than as the script first described it:
 *
 * - Morning: My Department's "Your work" (what is waiting, and training
 *   compliance), then Events, where tonight's drill has twelve going. The swaps
 *   are shown where they are queued: Scheduling Administration's Overview, in
 *   the list its attention button opens.
 * - Before the event: the drill's summary strip and Attendance tab, and its
 *   Training details card (course, lead instructor, credit hours). There is no
 *   "materials" field; handouts are Attachments.
 * - During: More → View QR Code (the code is swapped for a decoy before it is
 *   shown), then the header's Check In dialog checks Quinn Hale in. The check-in
 *   body is asserted ({ user_id }).
 * - After: the Attendance tab, then Finalize Attendance. The finalize POST
 *   carries no body (asserted). The page then offers Reopen Attendance (the
 *   chief holds events.reopen_attendance), and Edit opens the form with the
 *   type, schedule, check-in rules and training details locked under a notice.
 * - Weekly: Events → Attendance Trends, and the Prospective Members board.
 * - Back on the dashboard, the overdue minutes item opens Action Items, and
 *   the Open filter lists the rest, soonest due first. Monthly: Reports →
 *   Compliance → Certification Expiration, whose generate body carries the type
 *   alone (asserted). Last, the apparatus maintenance row, from the work's
 *   Apparatus button.
 *
 * The browser's clock is fixed three times on the render day — 7:30 AM, 6:40 PM
 * (the drill's Flexible check-in window opened at 6) and 9:20 PM (the drill
 * ended at 9) — so the story holds whenever it is rendered. Dashboard, events,
 * training, reports and scheduling schemas serialize snake_case; the admin-hub
 * summary is camelCase. Every name and number is invented, and every email is
 * at example.com.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const TODAY = zoneDay(0);
const iso = (d: Date) => d.toISOString();
const at = (offset: number, hour: number, minute = 0) => iso(zoned(zoneDay(offset), hour, minute));
const day = (offset: number) => dayKey(zoneDay(offset));
const month = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(d);
const STAMP = at(-200, 10);

const MORNING = zoned(TODAY, 7, 30);
const EVENING = zoned(TODAY, 18, 40);
const LATE = zoned(TODAY, 21, 20);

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

// ── People ──────────────────────────────────────────────────────────────────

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
const RILEY = person('u-park', 'Riley', 'Park');
const JORDAN = person('u-reyes', 'Jordan', 'Reyes');
const ELLIS = person('u-ellis', 'Morgan', 'Ellis');
const QUINN = person('u-hale', 'Quinn', 'Hale');
const TERRY = person('u-vance', 'Terry', 'Vance');
const DREW = person('u-patel', 'Drew', 'Patel');
const JAMIE = person('u-ortiz', 'Jamie', 'Ortiz');
const TAYLOR = person('u-kim', 'Taylor', 'Kim');
const SKY = person('u-larsen', 'Sky', 'Larsen');
const PAT = person('u-moreno', 'Pat', 'Moreno', 'lieutenant');
const DANA = person('u-whitfield', 'Dana', 'Whitfield', 'lieutenant');
const SAM = person('u-okafor', 'Sam', 'Okafor', 'engineer');

/** Twelve going, two not going. */
const GOING = [AVERY, CASEY, RILEY, JORDAN, ELLIS, QUINN, TERRY, DREW, JAMIE, TAYLOR, SKY, PAT];
const NOT_GOING = [DANA, SAM];
const EVERYONE = [...GOING, ...NOT_GOING];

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

// ── Tonight's drill ─────────────────────────────────────────────────────────

const DRILL_ID = 'evt-drill';
const DRILL = 'Hose and Ladder Drill';
const BAY = 'Station 2 Apparatus Bay';
const START = zoned(TODAY, 19, 0);
const END = zoned(TODAY, 21, 0);
const HANDOUT = 'hose-advancement-handout.pdf';
const COURSE = 'FF-204 - Hose Line Advancement';

const ATTACHMENTS = [
  {
    id: 'att-handout',
    file_name: HANDOUT,
    file_path: `events/${DRILL_ID}/${HANDOUT}`,
    file_size: 284_160,
    file_type: 'application/pdf',
    uploaded_by: CASEY.id,
    uploaded_at: at(-3, 14, 10),
  },
];

/** TrainingSessionResponse, as GET /training/sessions/by-event/{id} returns it. */
const SESSION = {
  id: 'ts-drill',
  organization_id: ORG,
  event_id: DRILL_ID,
  course_id: 'course-ff204',
  course_name: 'Hose Line Advancement',
  course_code: 'FF-204',
  training_type: 'skills_practice',
  credit_hours: 2,
  instructor: nameOf(CASEY),
  instructor_id: CASEY.id,
  issues_certification: false,
  counts_toward_certification: false,
  counts_toward_attendance: false,
  auto_create_records: false,
  require_completion_confirmation: false,
  approval_deadline_days: 7,
  is_finalized: false,
  attendance_requirement_ids: [],
  created_at: at(-10, 9),
  updated_at: at(-10, 9),
};

type Phase = 'morning' | 'evening' | 'late';

const state = {
  phase: 'morning' as Phase,
  quinn: false,
  finalizedAt: null as string | null,
  checkIns: [] as unknown[],
  finalizeBodies: [] as (string | null)[],
  generateBodies: [] as unknown[],
};

/** Who had checked themselves in by 6:40 PM, and when; everyone going but Terry had by the end. */
const EARLY: [Person, number][] = [
  [AVERY, 5],
  [CASEY, 12],
  [RILEY, 25],
  [JORDAN, 31],
  [ELLIS, 36],
];

function checkedInAt(p: Person): string | null {
  const early = EARLY.find(([who]) => who.id === p.id);
  if (state.phase === 'morning') return null;
  if (early) return iso(zoned(TODAY, 18, early[1]));
  if (p.id === QUINN.id && state.quinn) return iso(EVENING);
  if (state.phase === 'late' && p.id !== TERRY.id && GOING.includes(p)) {
    return iso(zoned(TODAY, 18, 41 + GOING.indexOf(p)));
  }
  return null;
}

function rsvp(p: Person, i: number) {
  const going = GOING.includes(p);
  const inAt = going ? checkedInAt(p) : null;
  const responded = at(-6 + (i % 4), 12, 5 * i);
  return {
    id: `rsvp-${p.id}`,
    event_id: DRILL_ID,
    user_id: p.id,
    status: going ? 'going' : 'not_going',
    guest_count: 0,
    notes: null,
    responded_at: responded,
    updated_at: inAt ?? responded,
    checked_in: inAt !== null,
    checked_in_at: inAt,
    checked_out_at: null,
    user_name: nameOf(p),
    user_email: emailOf(p),
    excuse_request_status: null,
  };
}

const rsvps = () => EVERYONE.map(rsvp);

function stats() {
  const list = rsvps();
  return {
    event_id: DRILL_ID,
    total_rsvps: list.length,
    going_count: list.filter((r) => r.status === 'going').length,
    not_going_count: list.filter((r) => r.status === 'not_going').length,
    maybe_count: 0,
    checked_in_count: list.filter((r) => r.checked_in).length,
    total_guests: 0,
  };
}

function drill() {
  return {
    id: DRILL_ID,
    organization_id: ORG,
    title: DRILL,
    description: 'Advancing a charged 1¾-inch line up the interior stairs, then ground ladder throws.',
    event_type: 'training',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_id: 'loc-bay',
    location: null,
    location_name: BAY,
    requires_rsvp: true,
    rsvp_deadline: iso(zoned(TODAY, 12, 0)),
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
    check_in_opens_at: iso(zoned(TODAY, 18, 0)),
    check_in_closes_at: iso(END),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: ATTACHMENTS,
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    going_count: GOING.length,
    occupied_seats: GOING.length,
    rsvp_count: EVERYONE.length,
    user_rsvp_status: 'going',
    user_attended: state.phase !== 'morning',
    attendance_finalized_at: state.finalizedAt,
    attendance_finalized_by_name: state.finalizedAt ? nameOf(AVERY) : null,
    organizer_name: nameOf(CASEY),
    created_by_name: nameOf(CASEY),
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: 'events_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: true,
    can_view_attendees: true,
    created_at: at(-14, 9),
    updated_at: at(-14, 9),
  };
}

/** EventQRCheckInData for the door display. */
const qrData = () => ({
  event_id: DRILL_ID,
  event_name: DRILL,
  event_type: 'training',
  start_datetime: iso(START),
  end_datetime: iso(END),
  check_in_start: iso(zoned(TODAY, 18, 0)),
  check_in_end: iso(END),
  is_valid: true,
  can_check_in: true,
  location: BAY,
  timezone: ZONE,
  user_checked_in_at: checkedInAt(AVERY),
  allow_guest_check_in: false,
  check_in_code: 'decoy-check-in-code',
});

/** FinalizeAttendanceResult for a training event that credits every member checked in. */
function finalized() {
  const credited = rsvps().filter((r) => r.checked_in).length;
  return {
    updated_count: credited,
    training_credit: true,
    training_records_completed: credited,
    training_approval_pending: false,
    training_attendees_pending: 0,
    training_attendees_uncredited: 0,
    training_uncredited_names: [],
    admin_hours_entries_removed: 0,
  };
}

// ── The calendar ────────────────────────────────────────────────────────────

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
  eventItem(DRILL_ID, DRILL, 'training', 0, [19, 21], BAY, {
    requires_rsvp: true,
    rsvp_count: EVERYONE.length,
    going_count: GOING.length,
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
  community: {
    public_events: 2,
    member_attendees: 18,
    external_attendees: 140,
    pending_public_requests: 0,
  },
};

const ACTIVE_MEMBERS = 38;
const TOTAL_MEMBERS = 44;
const COMPLIANCE_PCT = 86;

const zero = (key: string, label: string, href: string) => ({
  key,
  label,
  severity: 'ok',
  count: 0,
  oldest_age_days: null,
  most_urgent: null,
  href,
});

/** As get_operations_dashboard builds it for the Chief's grants, one overdue minutes item. */
const OPERATIONS = {
  generated_at: iso(MORNING),
  timezone: ZONE,
  sections: [
    {
      key: 'critical_exceptions',
      title: 'Critical exceptions',
      items: [
        zero('unassigned_shift_officers', 'Shifts without an officer', '/scheduling'),
        zero('overdue_action_items', 'Overdue action items', '/action-items?source=meeting&status=overdue'),
        {
          key: 'minutes_action_items',
          label: 'Minutes action items',
          severity: 'critical',
          count: 1,
          oldest_age_days: 3,
          most_urgent: 'Oldest overdue minutes action item',
          href: '/action-items?source=minutes&status=overdue',
        },
        zero('equipment_checks', 'Failed equipment checks', '/inventory/checklists/log?unresolved=1'),
        zero('notification_failures', 'Notification failures', '/notifications?status=failed&days=7'),
      ],
    },
  ],
};

// ── Action items ────────────────────────────────────────────────────────────

interface Item {
  id: string;
  source: 'meeting' | 'minutes';
  source_id: string;
  description: string;
  assignee_id: string | null;
  assignee_name: string | null;
  due_date: string | null;
  status: string;
  priority: string | null;
  completion_notes: string | null;
  source_title: string | null;
  carried_forward: boolean;
  created_at: string;
}

const LAST_MEETING = zoneDay(-12);
const item = (
  id: string,
  source: 'meeting' | 'minutes',
  description: string,
  who: Person,
  due: number | null,
  status: string,
  priority: string | null
): Item => ({
  id,
  source,
  source_id: source === 'meeting' ? 'mtg-officers' : 'min-business',
  description,
  assignee_id: who.id,
  assignee_name: nameOf(who),
  due_date: due === null ? null : day(due),
  status,
  priority,
  completion_notes: null,
  source_title: source === 'meeting' ? 'Officers Meeting' : null,
  carried_forward: false,
  created_at: iso(zoned(LAST_MEETING, 21, 0)),
});

const SCBA = 'Order replacement SCBA face pieces.';
const ITEMS: Item[] = [
  item('ai-scba', 'minutes', SCBA, CASEY, -3, 'pending', 'high'),
  item('ai-hose', 'minutes', 'Get three quotes for replacement hose.', PAT, 5, 'in_progress', 'medium'),
  // Meeting items store priority as an integer; the endpoint sends it as "1".
  item('ai-banquet', 'meeting', 'Book the hall for the awards banquet.', DANA, 12, 'open', '1'),
  item('ai-phone', 'minutes', 'Update the member phone tree.', JORDAN, null, 'pending', 'low'),
];
const isOpenItem = (i: Item) => !['completed', 'cancelled'].includes(i.status) && !i.carried_forward;
const isOverdue = (i: Item) => isOpenItem(i) && i.due_date !== null && i.due_date < day(0);

function itemPage(params: URLSearchParams) {
  const source = params.get('source');
  const status = params.get('status_filter');
  const matched = ITEMS.filter(
    (i) =>
      (!source || i.source === source) &&
      (!status || i.status === status) &&
      (params.get('open_only') !== 'true' || isOpenItem(i)) &&
      (params.get('overdue') !== 'true' || isOverdue(i))
  ).sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const limit = Number(params.get('limit') ?? 25);
  const offset = Number(params.get('offset') ?? 0);
  return {
    items: matched.slice(offset, offset + limit),
    total: matched.length,
    open_total: matched.filter(isOpenItem).length,
    overdue_total: matched.filter(isOverdue).length,
    limit,
    offset,
  };
}

/** AdminSummary (GET /dashboard/admin-summary, settings.manage), agreeing with the action items. */
const ADMIN_SUMMARY = {
  active_members: ACTIVE_MEMBERS,
  inactive_members: TOTAL_MEMBERS - ACTIVE_MEMBERS,
  total_members: TOTAL_MEMBERS,
  training_completion_pct: COMPLIANCE_PCT,
  recent_training_hours: 212.5,
  upcoming_events_count: EVENTS.length,
  overdue_action_items: ITEMS.filter(isOverdue).length,
  open_action_items: ITEMS.filter(isOpenItem).length,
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

/** get_asset_widgets for inventory.manage, apparatus.manage and facilities.manage. */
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
    'apparatus-maintenance',
    'apparatus',
    'Maintenance due',
    2,
    '/apparatus?maintenance=due',
    'No apparatus maintenance is due in the next 30 days.',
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

/** GET /dashboard/work: what the cards below and the scheduling queue count. */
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
      'minutes_action_items',
      'events',
      1,
      'minutes action item overdue',
      'Review items',
      '/action-items?source=minutes&status=overdue',
      { ...URGENT, detail: 'Oldest has waited 3 days' }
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
      { detail: 'oldest waiting 2 days' }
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
      'facilities-maintenance-due',
      'facilities',
      1,
      'maintenance job due within 30 days',
      'Open maintenance',
      '/facilities/maintenance?status=due'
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
      'scheduling:scheduling_pending_time_off',
      'scheduling',
      1,
      'time-off request awaiting review',
      'Review requests',
      '/scheduling?tab=requests&requestView=timeoff',
      { detail: 'oldest waiting 1 day' }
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

// ── Scheduling Administration ───────────────────────────────────────────────

/** AdminHubSummary for scheduling (camelCase): two swaps and one time-off request waiting. */
const HUB_SUMMARY = {
  moduleKey: 'scheduling',
  generatedAt: iso(MORNING),
  timezone: ZONE,
  metrics: [
    {
      key: 'shifts_needing_closeout',
      label: 'To close out',
      value: '1',
      context: 'oldest waiting 1 day',
      fixed: false,
    },
    { key: 'understaffed_shifts', label: 'Short-staffed', value: '2', context: 'in the next 7 days', fixed: false },
    {
      key: 'hours_this_month',
      label: 'Hours this month',
      value: (TODAY.getUTCDate() * 31).toFixed(1),
      context: `since ${month(TODAY)} 1`,
      fixed: false,
    },
    { key: 'needs_attention', label: 'Needs attention', value: '2', context: 'oldest waiting 2 days', fixed: true },
  ],
  attention: [
    {
      key: 'scheduling_pending_swaps',
      title: '2 shift swap requests awaiting review',
      detail: 'oldest waiting 2 days',
      actionLabel: 'Review requests',
      href: '/scheduling?tab=requests&requestView=swaps',
      severity: 'warning',
      count: 2,
      oldestAgeDays: 2,
    },
    {
      key: 'scheduling_pending_time_off',
      title: '1 time-off request awaiting review',
      detail: 'oldest waiting 1 day',
      actionLabel: 'Review requests',
      href: '/scheduling?tab=requests&requestView=timeoff',
      severity: 'warning',
      count: 1,
      oldestAgeDays: 1,
    },
  ],
};

/** SchedulingSummary — setup complete, so the Overview draws no getting-started guide. */
const SCHEDULING_SUMMARY = {
  shifts_scheduled: 412,
  shifts_scheduled_this_week: 14,
  shifts_scheduled_this_month: 2 * TODAY.getUTCDate(),
  hours_worked_this_month: TODAY.getUTCDate() * 31,
  active_templates: 3,
  active_patterns: 1,
};

// ── Attendance Trends ───────────────────────────────────────────────────────

const topEvent = (id: string, title: string, type: string, offset: number, going: number, checkedIn: number) => ({
  event_id: id,
  title,
  event_type: type,
  start_datetime: at(offset, 19),
  going_count: going,
  checked_in_count: checkedIn,
  attendance_rate: Math.round((checkedIn / going) * 10_000) / 10_000,
});

const LAST_BUSINESS = zoneDay(-16);
/** get_analytics_summary: top events ordered by members checked in. */
const ANALYTICS = {
  total_events: 24,
  total_rsvps: 212,
  total_checked_in: 151,
  avg_attendance_rate: 0.81,
  check_in_rate: 0.7123,
  avg_checkin_minutes_before: 18,
  event_type_distribution: [
    { event_type: 'training', count: 11 },
    { event_type: 'business_meeting', count: 6 },
    { event_type: 'public_education', count: 4 },
    { event_type: 'fundraiser', count: 3 },
  ],
  monthly_event_counts: [-150, -120, -90, -60, -30, 0].map((offset, i) => ({
    month: day(offset).slice(0, 7),
    count: [3, 4, 4, 5, 4, 4][i] ?? 0,
  })),
  top_events: [
    topEvent('evt-business-last', `${month(LAST_BUSINESS)} Business Meeting`, 'business_meeting', -16, 16, 14),
    topEvent(DRILL_ID, DRILL, 'training', 0, 12, 11),
    topEvent('evt-cpr-last', 'CPR Recertification Class', 'training', -23, 10, 9),
    topEvent('evt-extrication', 'Vehicle Extrication Drill', 'training', -9, 13, 8),
    topEvent('evt-pancake-last', 'Pancake Breakfast', 'fundraiser', -30, 9, 7),
  ],
};

// ── Prospective Members ─────────────────────────────────────────────────────

const PIPELINE_ID = 'pipeline-volunteer';
const step = (id: string, name: string, order: number, type: 'manual_approval' | 'meeting') => ({
  id,
  pipeline_id: PIPELINE_ID,
  name,
  description: null,
  step_type: type,
  action_type: null,
  is_first_step: order === 1,
  is_final_step: order === 4,
  sort_order: order,
  email_template_id: null,
  required: true,
  config: null,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: false,
  created_at: STAMP,
  updated_at: STAMP,
});
const STEPS = [
  step('step-received', 'Application Received', 1, 'manual_approval'),
  step('step-background', 'Background Check', 2, 'manual_approval'),
  step('step-visit', 'Station Visit', 3, 'meeting'),
  step('step-vote', 'Membership Vote', 4, 'manual_approval'),
];
const PIPELINE_NAME = 'Volunteer Firefighter';
const PIPELINE = {
  id: PIPELINE_ID,
  organization_id: ORG,
  name: PIPELINE_NAME,
  description: null,
  is_template: false,
  is_default: true,
  is_active: true,
  auto_transfer_on_approval: false,
  inactivity_config: null,
  conversion_config: {},
  public_status_enabled: false,
  public_show_future_stages: false,
  report_stage_groups: null,
  created_by: null,
  created_at: STAMP,
  updated_at: STAMP,
  steps: STEPS,
  prospect_count: 5,
};
const PIPELINES = [
  {
    id: PIPELINE_ID,
    name: PIPELINE_NAME,
    description: null,
    is_template: false,
    is_default: true,
    is_active: true,
    auto_transfer_on_approval: false,
    step_count: STEPS.length,
    prospect_count: 5,
    created_at: STAMP,
  },
];
const PIPELINE_STATS = {
  pipeline_id: PIPELINE_ID,
  total_prospects: 9,
  active_count: 5,
  on_hold_count: 0,
  inactive_count: 0,
  approved_count: 0,
  rejected_count: 1,
  withdrawn_count: 1,
  transferred_count: 2,
  by_step: [],
  avg_days_to_transfer: 64,
  conversion_rate: 22,
};

const prospect = (id: string, first: string, last: string, stepIndex: number, daysInStage: number, days: number) => {
  const current = STEPS[stepIndex] ?? STEPS[0];
  return {
    id,
    first_name: first,
    last_name: last,
    email: `${first}.${last}@example.com`.toLowerCase(),
    phone: null,
    status: 'active',
    pipeline_id: PIPELINE_ID,
    pipeline_name: PIPELINE_NAME,
    current_step_id: current?.id ?? '',
    current_step_name: current?.name ?? '',
    desired_membership_type: 'probationary',
    created_at: at(-days, 10),
    updated_at: at(-daysInStage, 10),
    stage_entered_at: at(-daysInStage, 10),
    days_in_stage: daysInStage,
    days_in_pipeline: days,
    days_since_activity: Math.min(daysInStage, 4),
    inactivity_alert_level: 'normal',
    inactivity_timeout_days: 90,
    target_role_name: 'Probationary Firefighter',
    contact_change_pending: false,
    my_roles: [],
  };
};
const PROSPECTS = [
  prospect('p-carter', 'Lee', 'Carter', 0, 3, 3),
  prospect('p-shaw', 'Robin', 'Shaw', 1, 12, 19),
  prospect('p-novak', 'Alex', 'Novak', 2, 6, 34),
  prospect('p-grant', 'Jesse', 'Grant', 2, 20, 41),
  prospect('p-ito', 'Kim', 'Ito', 3, 4, 58),
];

// ── Reports ─────────────────────────────────────────────────────────────────

/** ReportsService.get_available_reports for the Chief (no admin_hours.manage). */
const CATALOG = [
  ['member_roster', 'Member Roster', 'member', false],
  ['training_summary', 'Training & Program Progress Summary', 'training', false],
  ['event_attendance', 'Event Attendance', 'event', false],
  ['department_overview', 'Department Overview', 'compliance', true],
  ['certification_expiration', 'Certification Expiration', 'compliance', false],
  ['compliance_status', 'Program Requirement Progress', 'compliance', false],
  ['apparatus_status', 'Fleet / Apparatus Status', 'operations', false],
].map(([id, title, category, usesDateRange]) => ({
  id,
  title,
  description: '',
  category,
  available: true,
  ...(usesDateRange ? { usesDateRange: true } : {}),
}));

/** [member, rank, course, cert #, agency, days until expiry (null: none), years held] */
const CERTS: [Person, string, string, string, string, number | null, number][] = [
  [TERRY, 'Firefighter', 'EMT-Basic', 'EMT-30418', 'State EMS Office', -12, 2],
  [QUINN, 'Firefighter', 'CPR / BLS Provider', 'BLS-77120', 'County EMS Council', -3, 2],
  [SAM, 'Engineer', 'Driver/Operator – Pumper', 'DO-5521', 'State Fire Training', 9, 3],
  [DANA, 'Lieutenant', 'Hazmat Operations', 'HMO-2290', 'State Fire Training', 27, 3],
  [JORDAN, 'Firefighter', 'EMT-Basic', 'EMT-31876', 'State EMS Office', 44, 2],
  [ELLIS, 'Firefighter', 'CPR / BLS Provider', 'BLS-80455', 'County EMS Council', 71, 2],
  [CASEY, 'Captain', 'Fire Instructor I', 'FI-1184', 'State Fire Training', 140, 3],
  [RILEY, 'Firefighter', 'EMT-Basic', 'EMT-33002', 'State EMS Office', 212, 2],
  [AVERY, 'Chief', 'Fire Officer II', 'FO2-0388', 'State Fire Training', null, 9],
];
const expiryStatus = (days: number | null) =>
  days === null ? 'no_expiry' : days < 0 ? 'expired' : days <= 90 ? 'expiring_soon' : 'valid';
const CERT_ENTRIES = CERTS.map(([who, rank, course, number, agency, days, years]) => ({
  member_id: who.id,
  member_name: nameOf(who),
  rank,
  course_name: course,
  certification_number: number,
  issuing_agency: agency,
  completion_date: day((days ?? 0) - years * 365),
  expiration_date: days === null ? null : day(days),
  days_until_expiry: days,
  expiry_status: expiryStatus(days),
  source: 'The Logbook',
}));
const certCount = (status: string) => CERT_ENTRIES.filter((e) => e.expiry_status === status).length;
const CERT_REPORT = {
  report_type: 'certification_expiration',
  generated_at: iso(LATE),
  total_certifications: CERT_ENTRIES.length,
  expired_count: certCount('expired'),
  expiring_soon_count: certCount('expiring_soon'),
  valid_count: certCount('valid'),
  no_expiry_count: certCount('no_expiry'),
  entries: CERT_ENTRIES,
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
  await page.route('**/api/v1/dashboard/work', (route) => json(route, WORK));
  await page.route('**/api/v1/dashboard/operations**', (route) => json(route, OPERATIONS));
  await page.route('**/api/v1/dashboard/admin-summary**', (route) => json(route, ADMIN_SUMMARY));
  await page.route('**/api/v1/dashboard/asset-widgets**', (route) => json(route, { widgets: ASSET_WIDGETS }));
  await page.route('**/api/v1/dashboard/action-items/page**', (route) =>
    json(route, itemPage(new URL(route.request().url()).searchParams))
  );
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

  // ── Action items' own filters ──
  await page.route('**/api/v1/minutes-records/action-item-assignees**', (route) =>
    json(
      route,
      USERS.map((u) => ({ id: u.id, name: `${u.first_name} ${u.last_name}` }))
    )
  );
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => json(route, { meetings: [], total: 0, skip: 0, limit: 50 })
  );
  // No excuse to request on the chief's own drill: the waiver card stays away.
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));

  // ── Scheduling Administration ──
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, { shift_reports_enabled: true }));
  await page.route('**/api/v1/admin-hub/scheduling/summary**', (route) => json(route, HUB_SUMMARY));
  await page.route('**/api/v1/scheduling/summary**', (route) => json(route, SCHEDULING_SUMMARY));
  // The drill has no apparatus crew; the server answers 404 and the card hides.
  await page.route('**/api/v1/apparatus-events/events/**', (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ detail: 'Not found' }) })
  );
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 36, shifts: 3, calls: 7 }, months: [], years: [], all_time: { hours: 6120 } })
  );

  // ── Events ──
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();

      if (path === '') return json(route, EVENTS);
      if (path === 'analytics/summary') return json(route, ANALYTICS);
      if (path === 'missed-mandatory' || path === 'templates') return json(route, []);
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

      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== DRILL_ID) return route.fallback();

      if (sub === '') return json(route, drill());
      if (sub === 'rsvps') return json(route, rsvps());
      if (sub === 'stats') return json(route, stats());
      if (sub === 'attachments') return json(route, ATTACHMENTS);
      if (sub === 'qr-check-in-data') return json(route, qrData());
      if (sub === 'rsvp-history' || sub === 'attendance-petitions' || sub === 'attendees') return json(route, []);
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      if (sub === 'eligible-members') {
        return json(
          route,
          EVERYONE.map((p) => ({
            id: p.id,
            first_name: p.first,
            last_name: p.last,
            preferred_name: null,
            email: emailOf(p),
          }))
        );
      }
      if (sub === 'check-in' && method === 'POST') {
        const sent = req.postDataJSON() as { user_id?: string };
        state.checkIns.push(sent);
        if (sent.user_id === QUINN.id) state.quinn = true;
        const who = EVERYONE.find((p) => p.id === sent.user_id) ?? QUINN;
        return json(route, rsvp(who, EVERYONE.indexOf(who)));
      }
      if (sub === 'finalize-attendance' && method === 'POST') {
        state.finalizeBodies.push(req.postData());
        state.finalizedAt = iso(LATE);
        return json(route, finalized());
      }
      return route.fallback();
    }
  );
  await page.route('**/api/v1/locations**', (route) =>
    json(route, [
      {
        id: 'loc-bay',
        organization_id: ORG,
        name: BAY,
        address: '250 Sample Road',
        city: 'Oakville',
        state: 'IL',
        zip: '60000',
        building: null,
        is_active: true,
        created_at: STAMP,
        updated_at: STAMP,
      },
    ])
  );
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));

  // ── The drill's training details ──
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/approval')) return json(route, null);
    if (path.endsWith(`/by-event/${DRILL_ID}`)) return json(route, { ...SESSION, is_finalized: !!state.finalizedAt });
    return json(route, { detail: 'Not found' }, 404);
  });
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/courses**', (route) => json(route, []));

  // ── Prospective Members ──
  await page.route('**/api/v1/prospective-members/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/prospective-members/, '');
    if (path === '/pipelines') return json(route, PIPELINES);
    if (path === `/pipelines/${PIPELINE_ID}`) return json(route, PIPELINE);
    if (path === `/pipelines/${PIPELINE_ID}/stats`) return json(route, PIPELINE_STATS);
    if (path === '/prospects') {
      return json(route, { items: PROSPECTS, total: PROSPECTS.length, limit: 50, offset: 0 });
    }
    return json(route, []);
  });

  // ── Reports ──
  await page.route('**/api/v1/reports/available', (route) => json(route, { available_reports: CATALOG }));
  await page.route('**/api/v1/reports/generate', (route) => {
    const sent = route.request().postDataJSON() as { report_type?: string };
    state.generateBodies.push(sent);
    if (sent.report_type === 'certification_expiration') return json(route, CERT_REPORT);
    return json(route, { detail: `Not mocked: ${String(sent.report_type)}` }, 400);
  });
  await page.route(
    (url) => url.pathname === '/api/v1/reports/saved',
    (route) => json(route, [])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-08-daily', async ({ page }) => {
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
  // The morning of the drill, whenever this is rendered.
  await page.clock.setFixedTime(MORNING);
  // Exactly the Chief position: the routine shows what it opens, and no more.
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  // A chief of some years has long since waved off the new-member orientation card.
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto('/dashboard?tab=department');

  const main = page.getByRole('main');
  const tabs = page.getByRole('tablist', { name: 'Dashboard view' });
  const work = main.locator('section[aria-labelledby="your-work-heading"]');
  const workItem = (text: string) => work.getByRole('listitem').filter({ hasText: text });
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };
  const openDashboard = async () => {
    await workItem('minutes action item overdue').waitFor({ timeout: 15_000 });
    await main.getByRole('heading', { name: 'Scheduling Operations' }).waitFor({ timeout: 15_000 });
    await settle(page);
  };
  const openDrill = async () => {
    await page.goto(`/events/${DRILL_ID}`);
    await main.getByRole('heading', { name: DRILL }).first().waitFor({ timeout: 15_000 });
    await main.getByRole('heading', { name: 'Training details', level: 2 }).waitFor({ timeout: 15_000 });
    await settle(page);
  };
  const eventTabs = main.getByRole('tablist', { name: 'Event sections', exact: true });
  const summary = main.getByRole('region', { name: 'Event summary' });
  /** A value in the event's summary strip, by the label above it. */
  const summaryValue = (label: string) =>
    summary.locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');
  const rosterRow = (p: Person) => main.getByRole('listitem').filter({ hasText: nameOf(p) });

  await openDashboard();

  await recordShots(page, '04-chief-08-daily', async (shot) => {
    // ── Every morning ──
    await shot('hook', async () => {
      await expect(tabs.getByRole('tab', { name: /^My Department/ })).toHaveAttribute('aria-selected', 'true');
      await expect(work.getByRole('heading', { name: 'Your work as Fire Chief' })).toBeVisible();
      await expect(work).toContainText(`${COMPLIANCE_PCT}%`);
      await page.waitForTimeout(1500);
      await centre(page, work.getByRole('link', { name: 'Compliance', exact: true }));
      await page.waitForTimeout(1500);
    });

    await shot(
      'tonight',
      async () => {
        const nav = page.getByRole('navigation', { name: 'Side navigation' });
        await tap(page, menuEntry(nav, { name: 'Events', exact: true }));
        await page.waitForURL(/\/events$/);
        const card = main.getByRole('link', { name: new RegExp(`^${DRILL}`) });
        await card.waitFor({ timeout: 15_000 });
        await settle(page);
        await expect(card).toContainText(`${GOING.length} going`);
        await centre(page, card);
        await page.waitForTimeout(900);
      },
      async () => {
        await page.goto('/scheduling/admin');
        await main.getByRole('heading', { name: 'Scheduling Administration', level: 1 }).waitFor({ timeout: 15_000 });
        await attentionButton(page).waitFor();
        await settle(page);
      }
    );

    await shot(
      'swaps',
      async () => {
        const areas = page.getByRole('tablist', { name: 'Scheduling admin areas' });
        await expect(areas.getByRole('tab', { name: 'Overview', exact: true })).toHaveAttribute(
          'aria-selected',
          'true'
        );
        await page.waitForTimeout(900);
        const queue = await openAttention(page);
        const swapItem = queue.getByRole('listitem').filter({ hasText: '2 shift swap requests awaiting review' });
        await centre(page, swapItem);
        await expect(swapItem.getByRole('link', { name: 'Review requests' })).toBeVisible();
        await page.waitForTimeout(1500);
      },
      openDrill
    );

    // ── Before the event ──
    await shot('event', async () => {
      await expect(summary).toContainText(`${GOING.length} going`);
      await expect(summary).toContainText(`${NOT_GOING.length} not going`);
      await expect(summaryValue('Checked In')).toHaveCount(0);
      await centre(page, summary);
      await page.waitForTimeout(900);
      const attendance = eventTabs.getByRole('tab', { name: `Attendance (${EVERYONE.length})` });
      await tap(page, attendance);
      await expect(attendance).toHaveAttribute('aria-selected', 'true');
      await rosterRow(QUINN).waitFor();
      await expect(rosterRow(DANA)).toBeVisible();
      await page.waitForTimeout(900);
    });

    const training = main.locator('div.card').filter({
      has: page.getByRole('heading', { name: 'Training details', level: 2 }),
    });
    await shot(
      'training',
      async () => {
        await tap(page, eventTabs.getByRole('tab', { name: 'Overview', exact: true }));
        await centre(page, training);
        await expect(training).toContainText(COURSE);
        await expect(training).toContainText('Skills Practice');
        await expect(training).toContainText(nameOf(CASEY));
        await expect(training).toContainText('2 hours');
        await page.waitForTimeout(1200);
        const handout = main.getByText(HANDOUT, { exact: true });
        await centre(page, handout);
        await page.waitForTimeout(600);
      },
      async () => {
        // Check-in opened at 6; the drill starts at 7.
        state.phase = 'evening';
        await page.clock.setFixedTime(EVENING);
        await openDrill();
      }
    );

    // ── During the event ──
    await shot(
      'qr',
      async () => {
        await expect(summaryValue('Checked In')).toHaveText(String(EARLY.length));
        await tap(page, main.getByRole('button', { name: 'More', exact: true }));
        await tap(page, main.getByRole('button', { name: 'View QR Code', exact: true }));
        await page.waitForURL(`**/events/${DRILL_ID}/qr-code`);
        await settle(page);
        await expect(main.getByText('Check-in is Active')).toBeVisible();
        // The real code encodes this capture's check-in link; it is swapped for
        // a decoy before the shot shows it.
        const qr = page.locator('.qr-container').first();
        await decoyQr(qr);
        await centre(page, qr);
        await page.waitForTimeout(900);
        await centre(page, main.getByText('Members tap Check In to record their attendance'));
      },
      openDrill
    );

    const checkIn = page.getByRole('dialog', { name: 'Check In Members' });
    await shot(
      'checkin',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Check In', exact: true }));
        await checkIn.waitFor();
        const search = checkIn.getByRole('textbox', { name: 'Search Members' });
        await tap(page, search);
        await search.pressSequentially(QUINN.first, { delay: 60 });
        await tap(page, checkIn.getByRole('button', { name: `Check in ${nameOf(QUINN)}` }));
        await expect.poll(() => state.checkIns.length).toBe(1);
        expect(state.checkIns).toEqual([{ user_id: QUINN.id }]);
        await expect(toasts.filter({ hasText: 'Member checked in' })).toBeVisible();
        await expect(checkIn.getByText('Checked In', { exact: true })).toBeVisible();
        await page.waitForTimeout(600);
        await tap(page, checkIn.getByRole('button', { name: 'Done' }));
        await expect(checkIn).toBeHidden();
        await expect(summaryValue('Checked In')).toHaveText(String(EARLY.length + 1));
        await centre(page, summary);
        await page.waitForTimeout(900);
      },
      async () => {
        // The drill ended at 9.
        state.phase = 'late';
        await page.clock.setFixedTime(LATE);
        await openDrill();
      }
    );

    // ── After the event ──
    await shot('finalize', async () => {
      const attendance = eventTabs.getByRole('tab', { name: /^Attendance/ });
      await tap(page, attendance);
      await rosterRow(TERRY).waitFor();
      await expect(summaryValue('Checked In')).toHaveText(String(GOING.length - 1));
      await page.waitForTimeout(900);
      await tap(page, page.getByRole('button', { name: 'Finalize Attendance' }));
      const confirm = page.getByRole('dialog');
      await expect(
        confirm.getByText(
          'This closes the event and writes a training record for each checked-in member with time to credit.'
        )
      ).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, confirm.getByRole('button', { name: 'Finalize and close' }));
      await expect.poll(() => state.finalizeBodies.length).toBe(1);
      // Finalize posts nothing: the server reads the roster it already holds.
      expect(state.finalizeBodies).toEqual([null]);
      await expect(
        toasts.filter({ hasText: `Attendance finalized. ${GOING.length - 1} training records completed` })
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Finalize Attendance' })).toHaveCount(0);
      await page.waitForTimeout(900);
    });

    await shot(
      'locked',
      async () => {
        await toastsGone();
        await tap(page, eventTabs.getByRole('tab', { name: 'Overview', exact: true }));
        const banner = main.getByText('Attendance finalized', { exact: true });
        await centre(page, banner);
        await expect(main.getByText(/^Use Reopen Attendance to correct times or training details/)).toBeVisible();
        await expect(main.getByRole('button', { name: 'Reopen Attendance' })).toBeVisible();
        await page.waitForTimeout(1200);
        await tap(page, main.getByRole('link', { name: 'Edit', exact: true }));
        await page.waitForURL(`**/events/${DRILL_ID}/edit`);
        const notice = main.getByText('Attendance for this event is finalized', { exact: true });
        await notice.waitFor({ timeout: 15_000 });
        await settle(page);
        await expect(
          main.getByText(/^Its type, category, schedule, check-in rules and training details are locked/)
        ).toBeVisible();
        await centre(page, notice);
        await page.waitForTimeout(1200);
      },
      async () => {
        await page.goto('/events/analytics');
        await main.getByRole('heading', { name: 'Top Events by Attendance' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Every week ──
    await shot(
      'trends',
      async () => {
        await expect(main.getByRole('link', { name: 'Attendance Trends' })).toHaveAttribute('aria-current', 'page');
        await expect(main.getByText('Avg Attendance Rate', { exact: true })).toBeVisible();
        await expect(main.getByText('81%', { exact: true })).toBeVisible();
        await page.waitForTimeout(1200);
        // At this width the table is cards with its header hidden.
        const top = main.getByRole('region', { name: 'Top events by attendance' });
        await centre(page, top);
        await expect(top.locator('td[data-label="Event"]').first()).toContainText(
          `${month(LAST_BUSINESS)} Business Meeting`
        );
        await expect(top.locator('td[data-label="Event"]').nth(1)).toContainText(DRILL);
        await page.waitForTimeout(900);
      },
      async () => {
        await page.goto('/prospective-members');
        await main.getByRole('group', { name: 'Station Visit stage' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot(
      'pipeline',
      async () => {
        await expect(main.getByRole('heading', { name: 'Prospective Members' }).first()).toBeVisible();
        for (const s of STEPS) await expect(main.getByRole('group', { name: `${s.name} stage` })).toBeVisible();
        const visit = main.getByRole('group', { name: 'Station Visit stage' });
        await expect(visit).toContainText('Alex Novak');
        await expect(visit).toContainText('20d in stage');
        await centre(page, visit);
        await page.waitForTimeout(1500);
      },
      async () => {
        await page.goto('/dashboard?tab=department');
        await openDashboard();
      }
    );

    await shot(
      'actions',
      async () => {
        await tap(
          page,
          workItem('minutes action item overdue').getByRole('link', {
            name: /^Review items/,
          })
        );
        await page.waitForURL(/\/action-items\?source=minutes&status=overdue$/);
        const scba = main.getByRole('link', { name: new RegExp(SCBA.replace('.', '\\.')) });
        await scba.waitFor({ timeout: 15_000 });
        await settle(page);
        await page.waitForTimeout(1200);
        await choose(page, main.getByRole('combobox', { name: 'Filter action items by status' }), 'open');
        await choose(page, main.getByRole('combobox', { name: 'Filter action items by source' }), '');
        await main.getByRole('link', { name: /^Book the hall for the awards banquet/ }).waitFor();
        await expect(main.getByTestId('action-items-open')).toHaveText('4');
        await expect(main.getByTestId('action-items-overdue')).toHaveText('1');
        await expect(scba).toContainText(nameOf(CASEY));
        await centre(page, scba);
        await page.waitForTimeout(1200);
      },
      async () => {
        await page.goto('/reports');
        await main.getByRole('heading', { name: 'Reports', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
        await main.getByRole('heading', { name: 'Certification Expiration', exact: true, level: 2 }).waitFor({
          timeout: 15_000,
        });
        await settle(page);
      }
    );

    // ── Every month ──
    await shot(
      'certs',
      async () => {
        const card = main
          .locator('div.card-secondary')
          .filter({ has: page.getByRole('heading', { name: 'Certification Expiration', exact: true, level: 2 }) });
        await tap(page, main.getByRole('button', { name: 'Compliance', exact: true }));
        await expect(card).toBeVisible();
        await tap(page, card.getByRole('button', { name: 'Generate Report' }));
        const certs = page.getByRole('dialog', { name: 'Certification Expiration', exact: true });
        await certs.waitFor({ timeout: 15_000 });
        expect(state.generateBodies).toEqual([{ report_type: 'certification_expiration' }]);
        const rows = certs.getByRole('region', { name: 'Report results' }).locator('tbody tr');
        await expect(rows).toHaveCount(CERT_ENTRIES.length);
        await expect(rows.first()).toContainText(nameOf(TERRY));
        await expect(rows.first()).toContainText('Expired');
        await expect(certs.getByText('Expiring Soon', { exact: true }).first()).toBeVisible();
        await settle(page);
        await page.waitForTimeout(1200);
      },
      async () => {
        await page.goto('/dashboard?tab=department');
        await openDashboard();
      }
    );

    await shot('outro', async () => {
      await tap(page, work.getByRole('button', { name: /^Apparatus 1/ }));
      const maintenance = workItem('2 apparatus due for maintenance');
      await expect(maintenance).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, maintenance);
      await page.waitForTimeout(900);
      await centre(page, tabs);
    });
  });
});
