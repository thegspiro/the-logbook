import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { monthsBefore } from '../../../frontend/src/modules/elections/attendancePeriod';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { businessMeetingDates, mockPastMeetings, type PastMeetings } from '../../lib/pastMeetings';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EF — "Who Came to Meetings, Before the Vote", on a phone.
 *
 * A draft special-meeting election on a dues increase, as the secretary,
 * opened at its Eligibility section. Its voter rules (version 2) hold
 * Regular members to 6 of the last 12 meetings and make Probationary members
 * wait 12 months from joining. **Meeting attendance**, beside the heading
 * (ElectionEligibilityRulesPanel), opens /elections/attendance?election=<id>
 * (ElectionAttendancePage), which reads GET /elections/{id}/attendance with
 * the period's start and end and, once Business meeting is ticked, a
 * repeated meeting_type. The capture asserts the query of every read.
 *
 * The attendance figures are worked out here the way tally_attendance
 * (backend/app/services/membership_tier_service.py) classifies meetings:
 * only meetings since the member joined, a waived meeting the member missed
 * is excused, a meeting inside an active leave is on leave, and neither
 * counts toward Attended's denominator. "May vote" and its reason are the
 * eligibility roster's (the answer ElectionAttendanceService copies), worded
 * as voter_rules.py words them: the rules count the last 12 meetings of any
 * type, whatever period the page shows. The page itself makes no writes;
 * any write fails the run, as does any GET none of these routes answer.
 *
 * Names are invented; emails are at example.com.
 */

const DEPARTMENT = 'Riverbend Fire Department';
const ORG_ID = 'org-1';
const ME = TEST_USER.id;

const PERMISSIONS = [
  'members.view',
  'users.view',
  'meetings.view',
  'meetings.manage',
  'elections.view',
  'elections.manage',
  'events.view',
  'settings.view',
  'minutes.view',
];

const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const TODAY_KEY = dayKey(TODAY);
/** The browser's clock: mid-morning, three weeks before the meeting. */
const NOW = zoned(TODAY, 10, 15);
const STAMP = iso(zoned(zoneDay(-40), 9, 0));
const MEETING_DAY = zoneDay(21);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
const daysBefore = (n: number) => {
  const day = new Date(TODAY);
  day.setUTCDate(day.getUTCDate() - n);
  return day;
};
/** "Mar 2, 2027", as voter_rules.row_wait_reason writes a date. */
const shortDate = (day: Date) =>
  day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthName = (day: Date) => day.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

const SECRETARY = { first: 'Quinn', last: 'Hollister', email: 'quinn.hollister@example.com' };
const SECRETARY_NAME = `${SECRETARY.first} ${SECRETARY.last}`;

const ME_RECORD = {
  ...TEST_USER,
  id: ME,
  organization_id: ORG_ID,
  username: 'qhollister',
  email: SECRETARY.email,
  first_name: SECRETARY.first,
  last_name: SECRETARY.last,
  membership_type: 'active',
  rank: 'firefighter',
  timezone: ZONE,
  permissions: PERMISSIONS,
};

const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: false,
  scheduling: true,
  apparatus: false,
  minutes: true,
  reports: false,
  notifications: false,
  forms: false,
  integrations: false,
  facilities: false,
  prospective_members: false,
  public_info: false,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

const enabledModules = () => [
  'members',
  'events',
  'documents',
  'roles',
  'settings',
  ...Object.entries(MODULE_SETTINGS)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

// ── The voter rules ──

const ROW_KEYS = [
  'regular',
  'life',
  'probationary',
  'retired',
  'honorary',
  'junior',
  'prospective',
  'administrative',
  'social',
];

const ROW_LABELS: Record<string, string> = {
  regular: 'Regular',
  life: 'Life',
  probationary: 'Probationary',
  retired: 'Retired',
  honorary: 'Honorary',
  junior: 'Junior',
  prospective: 'Prospective',
  administrative: 'Administrative',
  social: 'Social',
};

interface TypeRule {
  may_vote: boolean;
  wait: { months: number; counted_from: string } | null;
  attendance: Record<string, unknown>[];
}

const RULES = {
  version: 2,
  attendance: {
    mode: 'none',
    min_meetings: null,
    of_last_meetings: null,
    min_pct: null,
    period_months: null,
    meeting_types: null,
  },
  waiting_periods: {},
  types: {
    ...Object.fromEntries(
      ROW_KEYS.map((key): [string, TypeRule] => [key, { may_vote: true, wait: null, attendance: [] }])
    ),
    regular: { may_vote: true, wait: null, attendance: [{ mode: 'count', min_meetings: 6, of_last_meetings: 12 }] },
    probationary: { may_vote: true, wait: { months: 12, counted_from: 'joined' }, attendance: [] },
  } as Record<string, TypeRule>,
};

const SETTINGS = {
  default_voting_method: 'simple_majority',
  default_victory_condition: 'majority',
  default_victory_percentage: null,
  default_anonymous_voting: true,
  default_allow_write_ins: false,
  default_quorum_type: 'percentage',
  default_quorum_value: 51,
  proxy_voting_enabled: false,
  max_proxies_per_person: 1,
  nominations_enabled: false,
  paper_ballots_enabled: false,
  reminders_enabled: true,
  auto_open_enabled: false,
  paper_ballot_attestations_required: 2,
  eligibility: {
    rules: structuredClone(RULES),
    default_require_attendance: false,
    default_voter_types: ['all'],
    position_voter_types: {},
  },
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: ROW_KEYS.map((key) => ({
    key,
    label: ROW_LABELS[key] ?? key,
    decided_by: key === 'administrative' || key === 'social' ? 'class' : 'status',
    counts_as: null,
  })),
  tier_voting_rules: [],
  security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
};

// ── The meetings: a business meeting a month, and two committee meetings ──

interface Meeting {
  id: string;
  title: string;
  type: 'business' | 'committee';
  day: Date;
}

const BUSINESS: Meeting[] = Array.from({ length: 12 }, (_, k) => {
  const day = daysBefore(30 * k + 10);
  return { id: `mtg-b${k}`, title: `${monthName(day)} business meeting`, type: 'business', day };
});
const COMMITTEE: Meeting[] = [
  { id: 'mtg-c0', title: 'Training committee', type: 'committee', day: daysBefore(55) },
  { id: 'mtg-c1', title: 'Fundraising committee', type: 'committee', day: daysBefore(200) },
];
/** Newest first, as ElectionAttendanceService orders them. */
const MEETINGS = [...BUSINESS, ...COMMITTEE].sort((a, b) => b.day.getTime() - a.day.getTime());
const b = (...ks: number[]) => ks.map((k) => `mtg-b${k}`);
const ALL_BUSINESS = b(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11);

// ── The members ──

interface Member {
  id: string;
  first: string;
  last: string;
  /** The voter row that judges them (voter_rules.member_row_keys). */
  row: 'regular' | 'life' | 'probationary';
  /** membership_type, as the eligibility roster prints it. */
  type: string;
  joined: Date;
  present: string[];
  waived?: Record<string, string>;
  leave?: { start: Date; end: Date };
  /** Why the election's rules turn them away, or null. */
  reason: string | null;
}

const AMES = '0b6f3a52-1c4e-4d7a-9e21-5a8c7d3e1f01';
const GRANT = '2d8b5c74-3e6a-4f9c-9a43-7cae9f5a3b03';
const LINDQVIST = '3e9c6d85-4f7b-4a1d-8b54-8dbfa06b4c04';
const MORALES = '4fad7e96-5a8c-4b2e-9c65-9ec0b17c5d05';
const WHITAKER = '9ef2cdeb-afd1-4a7d-8bba-e31506c1ac10';

const CASEY_JOINED = daysBefore(243);
const CASEY_FROM = (() => {
  const day = new Date(CASEY_JOINED);
  day.setUTCMonth(day.getUTCMonth() + 12);
  return day;
})();
const CASEY_WAIT = `Probationary members may vote 12 months after joining the department; eligible from ${shortDate(CASEY_FROM)}`;
// The rule's own look-back: the last 12 meetings of any type (b0-b9 and both
// committees), of which Sam attended b1, c0, b4 and b7.
const SAM_ATTENDANCE = 'Attended 4 of the last 12 meetings; 6 required to vote';
const DANA_WAIVER = 'Out of town for work';

/** Ordered as the page orders them: by last name. */
const MEMBERS: Member[] = [
  {
    id: AMES,
    first: 'Jordan',
    last: 'Ames',
    row: 'life',
    type: 'life',
    joined: new Date(Date.UTC(2009, 3, 6)),
    present: [...b(0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11), 'mtg-c0'],
    reason: null,
  },
  {
    id: GRANT,
    first: 'Riley',
    last: 'Grant',
    row: 'regular',
    type: 'active',
    joined: new Date(Date.UTC(2016, 8, 12)),
    present: b(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    reason: null,
  },
  {
    id: ME,
    first: SECRETARY.first,
    last: SECRETARY.last,
    row: 'regular',
    type: 'active',
    joined: new Date(Date.UTC(2019, 1, 18)),
    present: [...ALL_BUSINESS, 'mtg-c0', 'mtg-c1'],
    reason: null,
  },
  {
    id: LINDQVIST,
    first: 'Casey',
    last: 'Lindqvist',
    row: 'probationary',
    type: 'probationary',
    joined: CASEY_JOINED,
    present: b(0, 1, 2, 3, 4, 5, 6),
    reason: CASEY_WAIT,
  },
  {
    id: MORALES,
    first: 'Dana',
    last: 'Morales',
    row: 'regular',
    type: 'active',
    joined: new Date(Date.UTC(2014, 4, 3)),
    present: b(0, 1, 3, 4, 6, 7, 9, 10, 11),
    waived: { 'mtg-b2': DANA_WAIVER },
    // Covers b5 (160 days ago) and no other meeting.
    leave: { start: daysBefore(175), end: daysBefore(145) },
    reason: null,
  },
  {
    id: WHITAKER,
    first: 'Sam',
    last: 'Whitaker',
    row: 'regular',
    type: 'active',
    joined: new Date(Date.UTC(2018, 9, 22)),
    present: [...b(1, 4, 7, 10), 'mtg-c0'],
    reason: SAM_ATTENDANCE,
  },
];

const nameOf = (m: Member) => `${m.first} ${m.last}`;
const emailOf = (m: Member) => `${m.first}.${m.last}@example.com`.toLowerCase();
const DANA = MEMBERS.find((m) => m.id === MORALES) as Member;

// ── The election ──

const ELECTION_ID = 'el-dues-2027';
const TITLE = `${YEAR} Dues Increase`;
const ITEM = {
  id: 'item_1_dues',
  type: 'general_vote',
  title: 'Raise annual dues to $60',
  description: 'From $45, starting with the next billing year.',
  eligible_voter_types: ['all'],
  vote_type: 'approval',
  require_attendance: false,
  victory_condition: null,
  victory_percentage: null,
};

const ELECTION = {
  id: ELECTION_ID,
  organization_id: ORG_ID,
  title: TITLE,
  description: 'The dues increase the board proposed, put to the members at a special meeting.',
  election_type: 'general',
  positions: [] as string[],
  ballot_items: [ITEM],
  position_eligibility: null,
  eligibility_rules: structuredClone(RULES),
  eligibility_override_reason: 'Bylaws Article 6 sets these rules for a dues vote.',
  meeting_kind: 'special',
  meeting_date: dayKey(MEETING_DAY),
  meeting_id: null,
  meeting_title: null,
  meeting_type: null,
  event_id: null,
  attendees: [],
  start_date: iso(zoned(MEETING_DAY, 19, 0)),
  end_date: iso(zoned(MEETING_DAY, 21, 0)),
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  seats_per_position: 1,
  results_visible_immediately: false,
  eligible_voters: null,
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  victory_threshold: null,
  victory_percentage: null,
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  quorum_type: 'percentage',
  quorum_value: 51,
  auto_open: false,
  reminder_hours_before_close: null,
  reminder_sent_at: null,
  nomination_deadline: null,
  nominations_closed_at: null,
  ballots_must_be_resent: false,
  ballots_resend_reason: null,
  nominations_announcement: null,
  tie_policy: 'co_winners',
  status: 'draft',
  created_by: ME,
  closed_at: null,
  closed_by: null,
  closed_by_name: null,
  results_revisions: null,
  created_at: STAMP,
  updated_at: STAMP,
  email_sent: false,
  email_sent_at: null,
  email_recipients: null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  total_votes: 0,
  total_voters: 0,
  voter_turnout_percentage: null,
};

/** GET /elections: this one, and last spring's officer election, closed. */
const ELECTION_LIST = [
  {
    id: ELECTION_ID,
    title: TITLE,
    election_type: 'general',
    start_date: ELECTION.start_date,
    end_date: ELECTION.end_date,
    status: 'draft',
    positions: [],
    total_votes: 0,
    runoff_round: 0,
  },
  {
    id: 'el-officers',
    title: `${YEAR - 1} Officer Election`,
    election_type: 'general',
    start_date: iso(zoned(daysBefore(230), 19, 0)),
    end_date: iso(zoned(daysBefore(230), 21, 0)),
    closed_at: iso(zoned(daysBefore(230), 21, 0)),
    status: 'closed',
    positions: ['Chief', 'Secretary'],
    total_votes: 31,
    runoff_round: 0,
  },
];

// ── The tally, as tally_attendance classifies it ──

interface Period {
  start: string;
  end: string;
  types: string[];
}

function tally(m: Member, period: Period) {
  const from = dayKey(m.joined) > period.start ? dayKey(m.joined) : period.start;
  const to = period.end < TODAY_KEY ? period.end : TODAY_KEY;
  const inWindow = MEETINGS.filter(
    (mt) =>
      (period.types.length === 0 || period.types.includes(mt.type)) && dayKey(mt.day) >= from && dayKey(mt.day) <= to
  );
  const status = (mt: Meeting): 'present' | 'absent' | 'excused' | 'on_leave' => {
    if (m.present.includes(mt.id)) {
      const onLeave = m.leave && mt.day >= m.leave.start && mt.day <= m.leave.end;
      return onLeave ? 'on_leave' : 'present';
    }
    if (m.waived?.[mt.id]) return 'excused';
    if (m.leave && mt.day >= m.leave.start && mt.day <= m.leave.end) return 'on_leave';
    return 'absent';
  };
  const statuses = inWindow.map((mt) => ({ mt, status: status(mt) }));
  const count = (s: string) => statuses.filter((x) => x.status === s).length;
  const attended = count('present');
  const absent = count('absent');
  const eligible = attended + absent;
  return {
    statuses,
    attended,
    absent,
    excused: count('excused'),
    on_leave: count('on_leave'),
    meetings_in_period: inWindow.length,
    attendance_pct: eligible === 0 ? 100 : Math.round((attended / eligible) * 1000) / 10,
  };
}

const periodOf = (url: URL): Period => ({
  start: url.searchParams.get('start') ?? '',
  end: url.searchParams.get('end') ?? '',
  types: url.searchParams.getAll('meeting_type'),
});

function attendance(period: Period) {
  const inPeriod = MEETINGS.filter(
    (mt) =>
      (period.types.length === 0 || period.types.includes(mt.type)) &&
      dayKey(mt.day) >= period.start &&
      dayKey(mt.day) <= period.end
  );
  return {
    election_id: ELECTION_ID,
    election_title: TITLE,
    start: period.start,
    end: period.end < TODAY_KEY ? period.end : TODAY_KEY,
    meeting_types: period.types.length > 0 ? period.types : null,
    total_meetings: inPeriod.length,
    members: MEMBERS.map((m) => {
      const t = tally(m, period);
      return {
        user_id: m.id,
        name: nameOf(m),
        member_type: ROW_LABELS[m.row],
        member_since: dayKey(m.joined),
        meetings_in_period: t.meetings_in_period,
        attended: t.attended,
        absent: t.absent,
        excused: t.excused,
        on_leave: t.on_leave,
        attendance_pct: t.attendance_pct,
        may_vote: m.reason === null,
        reason: m.reason,
      };
    }),
  };
}

/** One member's meetings, newest first, as member_meetings lists them. */
function memberMeetings(m: Member, period: Period) {
  return {
    user_id: m.id,
    name: nameOf(m),
    start: period.start,
    end: period.end,
    meetings: tally(m, period).statuses.map(({ mt, status }, i) => {
      const present = status === 'present';
      const waived = m.waived?.[mt.id] ?? null;
      const onLeave = status === 'on_leave' && m.leave;
      // The newest meetings were checked in at the event; one was entered by
      // hand on the meeting record, with no check-in time.
      const byHand = present && i === 1;
      return {
        meeting_id: mt.id,
        title: mt.title,
        meeting_type: mt.type,
        meeting_date: dayKey(mt.day),
        status,
        checked_in_at: present && !byHand ? iso(zoned(mt.day, 18, 52 + (i % 6))) : null,
        recorded_by_name: present || waived ? SECRETARY_NAME : null,
        recorded_via: present ? (byHand ? 'manual' : 'event_check_in') : waived ? 'waiver' : null,
        waiver_reason: waived,
        leave_start: onLeave ? dayKey(onLeave.start) : null,
        leave_end: onLeave ? dayKey(onLeave.end) : null,
      };
    }),
  };
}

/** The eligibility roster on the election's page, for an item open to all. */
function roster() {
  const rows = MEMBERS.map((m) => {
    const eligible = m.reason === null;
    return {
      user_id: m.id,
      full_name: nameOf(m),
      email: emailOf(m),
      membership_type: m.type,
      has_override: false,
      has_voted: false,
      is_attending: false,
      will_receive_ballot: eligible,
      ballot_sent: false,
      eligible_item_count: eligible ? 1 : 0,
      total_item_count: 1,
      ineligibility_reason: m.reason,
      item_eligibility: [{ ballot_item_id: ITEM.id, ballot_item_title: ITEM.title, eligible, reason: m.reason }],
    };
  });
  const eligible = rows.filter((r) => r.will_receive_ballot).length;
  return {
    election_id: ELECTION_ID,
    election_title: TITLE,
    election_status: ELECTION.status,
    total_members: rows.length,
    total_eligible: eligible,
    total_ineligible: rows.length - eligible,
    total_voted: 0,
    total_overrides: 0,
    total_ballots_sent: 0,
    email_sent_at: null,
    roster: rows,
  };
}

// ── State ──

const state = {
  attendanceReads: [] as Period[],
  meetingReads: [] as { userId: string; period: Period }[],
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this short' }, 404);
};

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  if (path === '') return json(route, ELECTION_LIST);
  if (path === 'settings') return json(route, SETTINGS);
  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id !== ELECTION_ID) {
    state.unmocked.add(`GET /elections/${path}`);
    return route.fallback();
  }
  if (sub === '') return json(route, ELECTION);
  if (sub === 'candidates') return json(route, []);
  if (sub === 'manual-ballots') return json(route, { batches: [] });
  if (sub === 'eligibility-roster') return json(route, roster());
  if (sub === 'voter-overrides') return json(route, { election_id: ELECTION_ID, election_title: TITLE, overrides: [] });
  if (sub === 'attendance') {
    const period = periodOf(url);
    state.attendanceReads.push(period);
    return json(route, attendance(period));
  }
  const meetings = /^attendance\/([^/]+)\/meetings$/.exec(sub);
  const member = meetings && MEMBERS.find((m) => m.id === meetings[1]);
  if (member) {
    const period = periodOf(url);
    state.meetingReads.push({ userId: member.id, period });
    return json(route, memberMeetings(member, period));
  }
  state.unmocked.add(`GET /elections/${path}`);
  return route.fallback();
}

async function mockAttendance(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: PERMISSIONS });
  // Every request that reaches here was answered by no route of this short's
  // and would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The routes below are registered later, so they win where they overlap.
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route(
    (url) => url.pathname === '/api/v1/elections' || url.pathname.startsWith('/api/v1/elections/'),
    (route) => electionsRoute(route, route.request())
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, ME_RECORD));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: '', navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      // Measured from the browser's fixed clock, not the machine's.
      session_ends_at: new Date(NOW.getTime() + 11 * 3_600_000).toISOString(),
      is_kiosk: false,
      kiosk_available: true,
    })
  );
  await page.route('**/api/v1/onboarding/status', (route) =>
    json(route, {
      needs_onboarding: false,
      is_completed: true,
      current_step: 12,
      total_steps: 12,
      steps_completed: {},
      organization_name: DEPARTMENT,
    })
  );
  await page.route('**/api/v1/organization/modules', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/modules');
    return json(route, { enabled_modules: enabledModules(), module_settings: MODULE_SETTINGS, configured: true });
  });
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 0, total_count: 0, enabled_modules: enabledModules() })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/system-notices',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/users/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/users\//, '');
      if (route.request().method() !== 'GET') return refuse(route, route.request(), `/users/${path}`);
      if (path === 'leave-requests/summary') {
        return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
      }
      if (path === 'me/crew') return json(route, { members: [] });
      if (path === 'membership-tiers/names') return json(route, { tiers: [] });
      if (path === 'property-return-reminders/overdue') return json(route, { overdue_count: 0, members: [] });
      state.unmocked.add(`GET /users/${path}`);
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => json(route, { meetings: [], total: 0, skip: 0, limit: 100 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, [])
  );
}

/** Two meetings from before The Logbook that nobody has confirmed, so neither is in the counts. */
const past: PastMeetings = { pending: businessMeetingDates(TODAY_KEY, 14).slice(12), members: [], confirmed: [] };

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ef-meeting-attendance-page', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await mockAttendance(page);
  await mockPastMeetings(page, past);

  // Off camera: plant the session on the app origin.
  await page.goto('/privacy');
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);

  await page.goto(`/elections/${ELECTION_ID}/eligibility`);
  const main = page.getByRole('main');
  const panel = main.locator('section[aria-labelledby="election-eligibility-rules-heading"]');
  const heading = panel.getByRole('heading', { name: 'Voter rules by member type' });
  const link = panel.getByRole('link', { name: 'Meeting attendance', exact: true });
  await heading.waitFor();
  await expect(link).toHaveAttribute('href', `/elections/attendance?election=${ELECTION_ID}`);
  await settle(page);

  const yearAgo = monthsBefore(TODAY_KEY, 12);
  const card = (name: string) => main.locator('tbody tr').filter({ hasText: name }).first();
  const cell = (name: string, label: string) => card(name).locator(`td[data-label="${label}"]`);

  await recordShots(page, '8ef-meeting-attendance-page', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await centre(page, heading);
      await page.waitForTimeout(2600);
      await tap(page, link);
      await expect(page).toHaveURL(new RegExp(`/elections/attendance\\?election=${ELECTION_ID}$`));
      await main.getByTestId('attendance-total-meetings').waitFor();
    });

    await shot('filters', async () => {
      const election = main.locator('#attendance-election');
      await expect(election).toHaveValue(ELECTION_ID);
      await expect(main.locator('#attendance-period')).toHaveValue('12');
      await expect(main.getByTestId('attendance-total-meetings')).toHaveText('14');
      expect(state.attendanceReads.at(-1)).toEqual({ start: yearAgo, end: TODAY_KEY, types: [] });
      await page.waitForTimeout(2200);
      const business = main.getByRole('checkbox', { name: 'Business meeting' });
      await centre(page, business);
      await tap(page, business);
      await expect(business).toBeChecked();
      await expect(main.getByText('Counting the checked types only.')).toBeVisible();
      await expect(main.getByTestId('attendance-total-meetings')).toHaveText('12');
      expect(state.attendanceReads.at(-1)).toEqual({ start: yearAgo, end: TODAY_KEY, types: ['business'] });
    });

    await shot('tiles', async () => {
      await centre(page, main.getByTestId('attendance-total-meetings'));
      await expect(main.getByTestId('attendance-may-vote')).toHaveText('4 of 6');
      await page.waitForTimeout(1600);
      await centre(page, main.getByTestId('attendance-may-vote'));
    });

    await shot('member', async () => {
      const dana = nameOf(DANA);
      await expect(cell(dana, 'Attended')).toContainText('9 of 10');
      await expect(cell(dana, 'Attended')).toContainText('90%');
      await expect(cell(dana, 'Excused')).toHaveText('1');
      await expect(cell(dana, 'On leave')).toHaveText('1');
      await expect(cell(dana, 'May vote')).toHaveText('Yes');
      await expect(cell(dana, 'Member')).toContainText('Regular');
      await centre(page, card(dana));
      await page.waitForTimeout(3200);
      const note = main.getByText(/^Excused meetings and meetings during a leave of absence are not counted/);
      await centre(page, note);
    });

    await shot('novote', async () => {
      const sam = 'Sam Whitaker';
      await expect(cell(sam, 'May vote')).toContainText('No');
      await expect(cell(sam, 'May vote')).toContainText(SAM_ATTENDANCE);
      await expect(cell(sam, 'Attended')).toContainText('4 of 12');
      await expect(cell('Casey Lindqvist', 'May vote')).toContainText(CASEY_WAIT);
      await centre(page, cell(sam, 'May vote'));
      await page.waitForTimeout(2600);
      await centre(page, cell('Casey Lindqvist', 'May vote'));
    });

    await shot('meetings', async () => {
      const dana = nameOf(DANA);
      const button = main.getByRole('button', { name: `Meetings for ${dana}` });
      await centre(page, card(dana));
      await page.waitForTimeout(500);
      await tap(page, button);
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      const list = main.getByRole('list', { name: `Meetings for ${dana}` });
      await expect(list.getByRole('listitem')).toHaveCount(12);
      expect(state.meetingReads.at(-1)).toEqual({
        userId: MORALES,
        period: { start: yearAgo, end: TODAY_KEY, types: ['business'] },
      });
      const items = list.getByRole('listitem');
      await expect(items.nth(0)).toContainText('Attended');
      await expect(items.nth(0)).toContainText(`Recorded by ${SECRETARY_NAME}`);
      await expect(items.nth(0)).toContainText('Event check-in');
      await expect(items.nth(0)).toContainText(/Checked in \d{1,2}:\d{2}/);
      await expect(items.nth(1)).toContainText('Entered on the meeting');
      await expect(items.nth(2)).toContainText('Excused');
      await expect(items.nth(2)).toContainText(`Reason: ${DANA_WAIVER}`);
      await expect(items.nth(5)).toContainText('On leave');
      await expect(items.nth(5)).toContainText('Leave ');
      await centre(page, items.nth(0));
      await page.waitForTimeout(2400);
      await centre(page, items.nth(4));
    });

    await shot('past', async () => {
      const notice = main.getByText('2 past meetings are not confirmed');
      await centre(page, notice);
      await expect(main.getByText('Confirm before the next election.')).toBeVisible();
      await expect(main.getByRole('link', { name: 'Confirm past meetings' })).toBeVisible();
    });
  });

  await expect(page.locator('body')).not.toContainText(devOrigin);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
