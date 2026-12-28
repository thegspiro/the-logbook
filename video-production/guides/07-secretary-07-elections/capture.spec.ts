import { expect, test, type Locator, type Page } from '@playwright/test';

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
import { businessMeetingDates, mockPastMeetings, type PastMeetings } from '../../lib/pastMeetings';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 6 (first part) — "Elections,
 * Messages and the Public Portal", on a landscape tablet. Email Templates, the
 * rest of the chapter, is its own guide.
 *
 * Elections: Election Settings opens on Voter Eligibility, version 2 rules
 * with a row per member type (regular: three of the last six meetings;
 * probationary: the same and a twelve-month wait; honorary: may not vote).
 * Test Ballot sends one for the draft annual-meeting election (asserted: one
 * POST). On that election the Eligibility roster is filtered to Ineligible and
 * a row opened to its per-item reasons, worded as voter_rules.py words them.
 * Overrides adds one for Sam Okafor (asserted: the body). The Overview's
 * Pre-Meeting Package is prefilled with Leadership and sent (asserted: the
 * addresses and the full roster). A closed election's Results & Publishing
 * panel sends the report again (asserted: one POST).
 *
 * Communications: Department Messages composes an important message to two
 * roles, needing acknowledgment and scheduled for tomorrow morning (asserted:
 * the create body, the schedule as a UTC instant), then opens another
 * message's acknowledgment report.
 *
 * Public portal: Data Control turns on the event location (asserted: one
 * PATCH), and Public Website is shown unpublished; nothing is saved there.
 *
 * The sign-in adds elections.view and elections.manage, which the Secretary
 * position holds, and notifications.manage and settings.manage, which it does
 * not: Department Messages and both public settings pages ask for them, and
 * the narration says who grants them. No elections, messages, public-portal or
 * public-site schema uses an alias generator, so every body is snake_case.
 * Names, emails (example.com) and the department's website (example.org) are
 * invented.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();

/** "Mar 2, 2027", as voter_rules.row_wait_reason writes an eligible-from date. */
const shortDate = (day: Date) =>
  day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// ── Members ──────────────────────────────────────────────────────────────────

function member(n: number, id: string, first: string, last: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    organization_id: ORG,
    username: `${first}_${last}`.toLowerCase(),
    email: id === ME ? TEST_USER.email : `${first}.${last}@example.com`.toLowerCase(),
    first_name: first,
    middle_name: null,
    last_name: last,
    preferred_name: null,
    full_name: `${first} ${last}`,
    display_name: `${first} ${last}`,
    membership_number: `OFD-${String(140 + n).padStart(4, '0')}`,
    phone: `555-01${String(10 + n).padStart(2, '0')}`,
    mobile: null,
    photo_url: null,
    status: 'active',
    membership_type: 'active',
    member_class: 'operational',
    member_status: 'regular',
    compliance_exempt: false,
    hire_date: '2015-04-06',
    rank: 'firefighter',
    station: n % 2 ? 'Station 1' : 'Station 2',
    platoon: null,
    ...extra,
  };
}

const BROOKS = 'u-brooks';
const OKAFOR = 'u-okafor';
const RIVERA = 'u-rivera';
const users = [
  member(0, ME, 'Alex', 'Tester', { rank: 'lieutenant' }),
  member(1, 'u-morgan', 'Pat', 'Morgan', { rank: 'fire_chief' }),
  member(2, 'u-whitfield', 'Dana', 'Whitfield', { rank: 'captain' }),
  member(3, 'u-reyes', 'Marco', 'Reyes', { rank: 'lieutenant' }),
  member(4, 'u-natarajan', 'Priya', 'Natarajan'),
  member(5, 'u-patel', 'Chris', 'Patel'),
  member(6, 'u-shah', 'Riya', 'Shah'),
  member(7, 'u-lee', 'Morgan', 'Lee'),
  member(8, OKAFOR, 'Sam', 'Okafor'),
  member(9, BROOKS, 'Taylor', 'Brooks', {
    status: 'probationary',
    membership_type: 'probationary',
    member_status: 'probationary',
    rank: 'probationary_firefighter',
    hire_date: dayKey(zoneDay(-270)),
  }),
  member(10, RIVERA, 'Jamie', 'Rivera', { membership_type: 'honorary', member_status: 'honorary' }),
  member(11, 'u-nguyen', 'Casey', 'Nguyen'),
];
const nameOf = (id: string) => users.find((u) => u.id === id)?.full_name ?? id;

// ── Election settings ────────────────────────────────────────────────────────

const ATTEND_3_OF_6 = { mode: 'count', min_meetings: 3, of_last_meetings: 6, meeting_types: null };

/** Version 2 rules, a row per member type, as get_election_settings returns them. */
const RULES = {
  version: 2,
  attendance: { mode: 'none' },
  types: {
    regular: { may_vote: true, wait: null, attendance: [ATTEND_3_OF_6] },
    life: { may_vote: true, wait: null, attendance: [] },
    probationary: { may_vote: true, wait: { months: 12, counted_from: 'joined' }, attendance: [ATTEND_3_OF_6] },
    retired: { may_vote: true, wait: null, attendance: [] },
    honorary: { may_vote: false, wait: null, attendance: [] },
    junior: { may_vote: false, wait: null, attendance: [] },
    prospective: { may_vote: false, wait: null, attendance: [] },
    administrative: { may_vote: true, wait: null, attendance: [] },
    social: { may_vote: false, wait: null, attendance: [] },
  },
};

const VOTER_ROWS = [
  ['regular', 'Regular', 'status'],
  ['life', 'Life', 'status'],
  ['probationary', 'Probationary', 'status'],
  ['retired', 'Retired', 'status'],
  ['honorary', 'Honorary', 'status'],
  ['junior', 'Junior', 'status'],
  ['prospective', 'Prospective', 'status'],
  ['administrative', 'Administrative', 'class'],
  ['social', 'Social', 'class'],
].map(([key, label, decidedBy]) => ({ key, label, decided_by: decidedBy, counts_as: null }));

const SETTINGS = {
  default_voting_method: 'simple_majority',
  default_victory_condition: 'most_votes',
  default_victory_percentage: null,
  default_anonymous_voting: true,
  default_allow_write_ins: false,
  default_quorum_type: 'none',
  default_quorum_value: null,
  proxy_voting_enabled: false,
  max_proxies_per_person: 1,
  nominations_enabled: true,
  paper_ballots_enabled: true,
  reminders_enabled: true,
  auto_open_enabled: true,
  paper_ballot_attestations_required: 2,
  eligibility: {
    rules: RULES,
    default_require_attendance: false,
    default_voter_types: ['all'],
    position_voter_types: {},
  },
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: VOTER_ROWS,
  tier_voting_rules: [],
  security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
};

// ── Elections ────────────────────────────────────────────────────────────────

const ANNUAL = 'el-annual-2027';
const OFFICERS = 'el-officers-2026';
const MEETING = zoneDay(14);
const PAST = zoneDay(-35);

const item = (id: string, position: string, requireAttendance: boolean) => ({
  id,
  type: 'officer_election',
  title: position,
  position,
  vote_type: 'candidate_selection',
  eligible_voter_types: ['all'],
  require_attendance: requireAttendance,
});

function election(id: string, extra: Record<string, unknown>) {
  return {
    id,
    organization_id: ORG,
    title: '',
    description: null,
    election_type: 'officer',
    positions: ['Captain', 'Lieutenant', 'Treasurer'],
    ballot_items: [] as ReturnType<typeof item>[],
    position_eligibility: null,
    eligibility_rules: RULES,
    eligibility_override_reason: null,
    meeting_kind: 'annual',
    meeting_date: null,
    meeting_id: null,
    meeting_title: null,
    meeting_type: null,
    event_id: null,
    attendees: null,
    start_date: '',
    end_date: '',
    anonymous_voting: true,
    allow_write_ins: false,
    max_votes_per_position: 1,
    seats_per_position: 1,
    results_visible_immediately: false,
    eligible_voters: null,
    voting_method: 'simple_majority',
    victory_condition: 'most_votes',
    victory_threshold: null,
    victory_percentage: null,
    enable_runoffs: false,
    runoff_type: 'top_two',
    max_runoff_rounds: 3,
    quorum_type: 'none',
    quorum_value: null,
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
    ...extra,
  };
}

// A pre-meeting draft: no item requires a check-in yet, so the roster's
// reasons are the voter rules' own rather than "Not checked in for meeting".
const annual = election(ANNUAL, {
  title: '2027 Annual Meeting Election',
  description: 'Line officers and treasurer, elected at the annual meeting.',
  ballot_items: [
    item('item-captain', 'Captain', false),
    item('item-lieutenant', 'Lieutenant', false),
    item('item-treasurer', 'Treasurer', false),
  ],
  start_date: zoned(MEETING, 19, 30).toISOString(),
  end_date: zoned(MEETING, 21, 0).toISOString(),
  created_at: zoned(zoneDay(-10), 9, 0).toISOString(),
  updated_at: zoned(zoneDay(-1), 9, 0).toISOString(),
});

// Closed at the end of the meeting, well before its scheduled end.
const officers = election(OFFICERS, {
  title: '2026 Special Meeting Election',
  description: 'Filling the vacant lieutenant seat.',
  positions: ['Lieutenant'],
  ballot_items: [item('item-lt-2026', 'Lieutenant', true)],
  meeting_kind: 'special',
  start_date: zoned(PAST, 19, 30).toISOString(),
  end_date: zoned(PAST, 23, 0).toISOString(),
  status: 'closed',
  closed_at: zoned(PAST, 20, 40).toISOString(),
  closed_by: ME,
  closed_by_name: 'Alex Tester',
  email_sent: true,
  email_sent_at: zoned(PAST, 19, 32).toISOString(),
  created_at: zoned(zoneDay(-50), 9, 0).toISOString(),
  updated_at: zoned(PAST, 20, 40).toISOString(),
  total_votes: 9,
  total_voters: 9,
  voter_turnout_percentage: 81.8,
});

const elections = [annual, officers];
const listItem = (e: (typeof elections)[number]) => ({
  id: e.id,
  title: e.title,
  election_type: e.election_type,
  start_date: e.start_date,
  end_date: e.end_date,
  closed_at: e.closed_at,
  status: e.status,
  positions: e.positions,
  total_votes: e.total_votes,
  meeting_id: null,
  meeting_title: null,
  meeting_date: null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  enable_runoffs: false,
});

function candidate(n: number, electionId: string, name: string, position: string) {
  return {
    id: `cand-${electionId}-${n}`,
    election_id: electionId,
    name,
    position,
    nomination_date: STAMP,
    accepted: true,
    is_write_in: false,
    display_order: n,
    created_at: STAMP,
    updated_at: STAMP,
  };
}
const CANDIDATES: Record<string, unknown[]> = {
  [ANNUAL]: [
    candidate(1, ANNUAL, 'Dana Whitfield', 'Captain'),
    candidate(2, ANNUAL, 'Marco Reyes', 'Lieutenant'),
    candidate(3, ANNUAL, 'Priya Natarajan', 'Lieutenant'),
    candidate(4, ANNUAL, 'Chris Patel', 'Treasurer'),
  ],
  [OFFICERS]: [candidate(1, OFFICERS, 'Marco Reyes', 'Lieutenant'), candidate(2, OFFICERS, 'Riya Shah', 'Lieutenant')],
};

// ── Eligibility roster ───────────────────────────────────────────────────────

const BROOKS_FROM = zoneDay(-270 + 365);
const REASONS: Record<string, { type: string; reason: string }> = {
  [BROOKS]: {
    type: 'probationary',
    reason: `Probationary members may vote 12 months after joining the department; eligible from ${shortDate(BROOKS_FROM)}`,
  },
  [OKAFOR]: { type: 'active', reason: 'Attended 1 of the last 6 meetings; 3 required to vote' },
  [RIVERA]: { type: 'honorary', reason: 'Honorary members may not vote' },
};

function rosterRow(user: (typeof users)[number]) {
  const refused = REASONS[user.id];
  const items = annual.ballot_items.map((i) => ({
    ballot_item_id: i.id,
    ballot_item_title: i.title,
    eligible: !refused,
    reason: refused ? refused.reason : null,
  }));
  return {
    user_id: user.id,
    full_name: user.full_name,
    email: user.email,
    membership_type: refused?.type ?? 'active',
    has_override: false,
    has_voted: false,
    is_attending: false,
    will_receive_ballot: !refused,
    ballot_sent: false,
    eligible_item_count: refused ? 0 : items.length,
    total_item_count: items.length,
    ineligibility_reason: refused ? refused.reason : null,
    item_eligibility: items,
  };
}

const eligibilityRoster = () => {
  const roster = users.map(rosterRow);
  const eligible = roster.filter((r) => r.will_receive_ballot).length;
  return {
    election_id: ANNUAL,
    election_title: annual.title,
    election_status: 'draft',
    total_members: roster.length,
    total_eligible: eligible,
    total_ineligible: roster.length - eligible,
    total_voted: 0,
    total_overrides: 0,
    total_ballots_sent: 0,
    email_sent_at: null,
    roster,
  };
};

const OVERRIDE_REASON = 'Attended the October and November meetings; the sign-in sheets were never entered.';

const LEADERSHIP = ['u-morgan', 'u-whitfield', 'u-reyes', ME].map((id) => {
  const u = users.find((x) => x.id === id);
  return { user_id: id, name: u?.full_name ?? id, email: u?.email ?? '' };
});

// ── Department messages ──────────────────────────────────────────────────────

const ROLES = [
  ['role-chief', 'Fire Chief', 'fire_chief'],
  ['role-captain', 'Captain', 'captain'],
  ['role-lieutenant', 'Lieutenant', 'lieutenant'],
  ['role-driver', 'Driver Operator', 'driver_operator'],
  ['role-firefighter', 'Firefighter', 'firefighter'],
  ['role-probationary', 'Probationary Firefighter', 'probationary_firefighter'],
  ['role-secretary', 'Secretary', 'secretary'],
].map(([id, name, slug]) => ({ id: id ?? '', name: name ?? '', slug: slug ?? '' }));

type Message = Record<string, unknown> & { id: string; title: string; created_at: string };

function message(id: string, title: string, body: string, daysAgo: number, extra: Partial<Message> = {}): Message {
  const at = zoned(zoneDay(-daysAgo), 18, 15).toISOString();
  return {
    id,
    organization_id: ORG,
    title,
    body,
    priority: 'normal',
    target_type: 'all',
    target_roles: null,
    target_statuses: null,
    target_member_ids: null,
    is_pinned: false,
    is_active: true,
    is_persistent: false,
    requires_acknowledgment: false,
    posted_by: ME,
    expires_at: null,
    scheduled_at: null,
    created_at: at,
    updated_at: at,
    ...extra,
  };
}

const RADIO = 'msg-radio';
const messages: Message[] = [
  message(
    'msg-annual',
    'Annual meeting and officer election',
    'The annual meeting is at Station 1 at half past seven. Officer elections follow the business meeting.',
    1,
    { is_pinned: true, is_persistent: true }
  ),
  message(
    RADIO,
    'Radio channel changes',
    'County dispatch moves fireground operations to channel 4 from Monday. Read the updated channel plan.',
    6,
    { priority: 'important', requires_acknowledgment: true }
  ),
  message('msg-bay-door', 'Station 2 bay door repair', 'Bay door 3 is out of service until Thursday.', 11),
];

const NEW_MESSAGE = {
  title: 'Revised hose testing procedure',
  body: 'Annual hose testing now follows the revised procedure in Documents, under SOPs. Read it before the drill on Saturday.',
};
const SCHEDULE_DAY = zoneDay(1);

const ACKNOWLEDGED = 8;
const READ = 10;
const ackReport = () => ({
  message_id: RADIO,
  requires_acknowledgment: true,
  total_targeted: users.length,
  total_read: READ,
  total_acknowledged: ACKNOWLEDGED,
  recipients: users.map((u, i) => {
    const at = zoned(zoneDay(-5), 8, 10 + i * 3).toISOString();
    return {
      user_id: u.id,
      name: u.full_name,
      status: u.status,
      is_read: i < READ,
      read_at: i < READ ? at : null,
      is_acknowledged: i < ACKNOWLEDGED,
      acknowledged_at: i < ACKNOWLEDGED ? at : null,
      removed_from_audience: false,
      email_delivery: { status: 'delivered', attempts: 1, next_attempt_at: null, delivered_at: at, error: null },
      sms_delivery: null,
    };
  }),
});

// ── Public portal ────────────────────────────────────────────────────────────

const WEBSITE = 'https://www.oakvillefire.example.org';

const PORTAL_CONFIG = {
  id: '6b1d2e4f-0a3c-4d5e-8f70-112233445566',
  organization_id: ORG,
  enabled: true,
  allowed_origins: [WEBSITE],
  default_rate_limit: 1000,
  cache_ttl_seconds: 300,
  settings: {},
  created_at: STAMP,
  updated_at: STAMP,
};

/** backend/app/core/public_portal_fields.py, in its order. */
const CATALOGUE: [string, string, string, boolean][] = [
  ['organization', 'name', "The department's name.", false],
  ['organization', 'organization_type', 'The kind of organization, such as fire department or EMS agency.', false],
  ['organization', 'logo', "URL of the department's logo image.", false],
  ['organization', 'description', "The department's public description.", false],
  ['organization', 'phone', "Published contact number. Often an officer's personal mobile.", true],
  ['organization', 'email', "Published contact address. Often an individual's inbox.", true],
  ['organization', 'website', "The department's public website.", false],
  [
    'organization',
    'mailing_address',
    "Full mailing address. Often a member's home for a department without premises.",
    true,
  ],
  ['organization', 'physical_address', "Full street address of the department's premises.", true],
  [
    'stats',
    'total_volunteer_hours',
    'Volunteer hours this calendar year, in whole hours: approved admin hours, completed training, and shift and event attendance.',
    false,
  ],
  ['stats', 'total_calls_ytd', 'Calls recorded in call tracking so far this calendar year.', false],
  ['stats', 'total_members', 'Number of active members. A count only; no member is named.', false],
  ['stats', 'stations', 'Number of Fire Station facilities, not counting archived ones.', false],
  ['stats', 'apparatus', 'Number of apparatus in the fleet.', false],
  ['stats', 'founded_year', 'The year the department was founded.', false],
  ['events', 'id', "The event's identifier, for a consumer that needs a stable key.", false],
  ['events', 'title', 'Event title.', false],
  ['events', 'description', 'Event description.', false],
  ['events', 'start_datetime', 'When the event starts.', false],
  ['events', 'end_datetime', 'When the event ends.', false],
  ['events', 'location', 'Where the event is held. Only public-education events are listed.', false],
  ['events', 'event_type', "The event's type.", false],
];
const ON_ALREADY = new Set([
  'organization.name',
  'organization.logo',
  'organization.description',
  'organization.website',
  'stats.total_members',
  'stats.founded_year',
  'events.title',
  'events.description',
  'events.start_datetime',
  'events.end_datetime',
]);
const whitelist = CATALOGUE.map(([category, field, description, sensitive]) => ({
  id: `wl-${category}-${field}`,
  organization_id: ORG,
  data_category: category,
  category,
  field_name: field,
  description,
  is_sensitive: sensitive,
  is_enabled: ON_ALREADY.has(`${category}.${field}`),
  created_at: STAMP,
  updated_at: STAMP,
}));
const LOCATION = 'wl-events-location';

/** As _view builds it for a department that has saved nothing yet: every switch off. */
const PUBLIC_SITE = {
  enabled: false,
  show_about: false,
  show_contact: false,
  show_phone: false,
  show_email: false,
  show_address: false,
  show_member_login: false,
  show_events: false,
  show_join: false,
  show_news: false,
  show_minutes: false,
  show_support: false,
  show_history: false,
  show_fundraising: false,
  tagline: null,
  welcome_text: null,
  about_text: null,
  emergency_notice: null,
  join_text: null,
  public_url: null,
  support_text: null,
  paypal_url: null,
  venmo_url: null,
  zeffy_url: null,
  join_form_id: null,
  program_request_form_id: null,
  theme: 'classic',
  themes: [
    { value: 'classic', label: 'Classic', description: 'White pages under a deep red header.' },
    { value: 'modern', label: 'Modern', description: 'Cool greys under a navy header, with blue accents.' },
    { value: 'heritage', label: 'Heritage', description: 'Cream pages, serif headings and a dark green header.' },
    { value: 'station', label: 'Fire station', description: 'The front of your station, in your colors.' },
  ],
  form_options: [{ id: 'form-membership', name: 'Membership Application' }],
  form_links_available: true,
  minutes_posted_publicly: true,
  history_parts_public: false,
  fundraising_goals_public: false,
  contact_on_record: {
    phone: '555-0100',
    email: 'info@oakvillefire.example.org',
    address_lines: ['100 Main Street', 'Oakville, ST 00000'],
  },
  servable: true,
};

const state = {
  settingsPatches: [] as unknown[],
  testBallots: [] as string[],
  overrides: [] as unknown[],
  packages: [] as unknown[],
  reports: [] as string[],
  messages: [] as unknown[],
  whitelistPatches: [] as { id: string; body: unknown }[],
  siteSaves: [] as unknown[],
};

const overridesFor: Record<string, unknown[]> = { [ANNUAL]: [], [OFFICERS]: [] };

function job(status: string, result: unknown) {
  const now = new Date().toISOString();
  return {
    id: 'job-package',
    election_id: ANNUAL,
    kind: 'package',
    status,
    created_at: now,
    started_at: status === 'queued' ? null : now,
    finished_at: status === 'completed' ? now : null,
    result,
    error: null,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  // ── Elections ──
  await page.route(
    (url) => url.pathname === '/api/v1/elections' || url.pathname.startsWith('/api/v1/elections/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
      const method = req.method();

      if (path === '' && method === 'GET') {
        const status = url.searchParams.get('status_filter');
        return json(route, elections.filter((e) => !status || e.status === status).map(listItem));
      }
      if (path === 'settings' && method === 'PATCH') {
        state.settingsPatches.push(req.postDataJSON());
        return json(route, SETTINGS);
      }
      if (path === 'settings') return json(route, SETTINGS);

      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      const target = elections.find((e) => e.id === id);
      if (!target) return json(route, { detail: 'Election not found' }, 404);

      if (sub === '' && method === 'GET') return json(route, target);
      if (sub === 'candidates') return json(route, CANDIDATES[id] ?? []);
      if (sub === 'manual-ballots') return json(route, { batches: [] });
      if (sub === 'eligibility-roster') return json(route, eligibilityRoster());
      if (sub === 'voter-overrides' && method === 'POST') {
        const body = req.postDataJSON() as { user_id: string; reason: string };
        state.overrides.push(body);
        const record = {
          user_id: body.user_id,
          member_name: nameOf(body.user_id),
          reason: body.reason,
          overridden_by: ME,
          overridden_by_name: 'Alex Tester',
          overridden_at: new Date().toISOString(),
        };
        overridesFor[id]?.push(record);
        return json(route, record, 201);
      }
      if (sub === 'voter-overrides') {
        return json(route, { election_id: id, election_title: target.title, overrides: overridesFor[id] ?? [] });
      }
      if (sub === 'send-test-ballot' && method === 'POST') {
        state.testBallots.push(id);
        return json(route, { success: true, message: 'Test ballot sent to your email' });
      }
      if (sub === 'package-recipients') {
        // Only the Leadership prefill is pressed in this capture.
        if (url.searchParams.get('mode') !== 'leadership') return json(route, { detail: 'Not expected' }, 400);
        return json(route, { recipients: LEADERSHIP });
      }
      if (sub === 'package-send-jobs' && method === 'POST') {
        state.packages.push(req.postDataJSON());
        return json(route, job('queued', null), 202);
      }
      if (sub === 'ballot-send-jobs/job-package') {
        const sent = state.packages[0] as { recipient_emails?: string[] } | undefined;
        const count = sent?.recipient_emails?.length ?? 0;
        return json(
          route,
          job('completed', {
            success: true,
            recipients_count: count,
            failed_count: 0,
            skipped_count: 0,
            skipped_details: [],
            message: `Pre-meeting package sent to ${count} recipient(s)`,
          })
        );
      }
      if (sub === 'send-report' && method === 'POST') {
        state.reports.push(id);
        return json(route, { success: true, message: `Election report sent to ${TEST_USER.email}` });
      }
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );
  // The election page looks up upcoming events for its meeting link.
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );

  // ── Members, for the override picker and the message audience ──
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, users)
  );

  // ── Department messages ──
  await page.route(
    (url) => url.pathname === '/api/v1/messages' || /^\/api\/v1\/messages\/(roles|msg-[^/]+)/.test(url.pathname),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/messages\/?/, '');
      const method = req.method();

      if (path === 'roles') return json(route, ROLES);
      if (path === '' && method === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.messages.push(body);
        const now = new Date().toISOString();
        const created = message('msg-hose', String(body.title), String(body.body), 0, {
          ...body,
          created_at: now,
          updated_at: now,
        });
        messages.unshift(created);
        return json(route, created, 201);
      }
      if (path === '') {
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 20);
        return json(route, { messages: messages.slice(skip, skip + limit), total: messages.length });
      }
      if (path === `${RADIO}/acknowledgments`) return json(route, ackReport());
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );

  // ── Public portal and public website ──
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/public-portal/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace('/api/v1/public-portal/', '');
      const method = req.method();
      if (path === 'config' && method === 'GET') return json(route, PORTAL_CONFIG);
      if (path === 'whitelist' && method === 'GET') return json(route, whitelist);
      if (path.startsWith('whitelist/') && method === 'PATCH') {
        const id = path.slice('whitelist/'.length);
        const body = req.postDataJSON() as { is_enabled: boolean };
        state.whitelistPatches.push({ id, body });
        const entry = whitelist.find((w) => w.id === id);
        if (!entry) return json(route, { detail: 'Whitelist entry not found' }, 404);
        entry.is_enabled = body.is_enabled;
        entry.updated_at = new Date().toISOString();
        return json(route, entry);
      }
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );
  await page.route('**/api/v1/public-site/photos', (route) => json(route, { photos: {} }));
  await page.route(
    (url) => url.pathname === '/api/v1/public-site/settings',
    async (route) => {
      if (route.request().method() !== 'GET') {
        state.siteSaves.push(route.request().postDataJSON());
        return json(route, { detail: 'Not expected in this capture' }, 400);
      }
      return json(route, PUBLIC_SITE);
    }
  );
}

async function type(page: Page, box: Locator, text: string) {
  await tap(page, box);
  await box.pressSequentially(text, { delay: 30 });
}

/** A react-hot-toast notice, which is rendered outside main with role="status". */
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-07-elections', async ({ page }) => {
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
  // elections.*: the Secretary position holds both. notifications.manage
  // (Department Messages) and settings.manage (Public Portal, Public Website)
  // it does not, and the narration says so.
  await signIn(page, {
    permissions: [
      ...TEST_USER.permissions,
      'elections.view',
      'elections.manage',
      'meetings.manage',
      'notifications.manage',
      'settings.manage',
    ],
  });
  await mock(page);
  // Three meetings from the old system. The import found all but two of those
  // the minutes name; the minutes write one of the two as "P. Natarajan".
  const past: PastMeetings = {
    pending: businessMeetingDates(dayKey(zoneDay(0)), 3),
    members: users.map((u) => ({
      id: u.id,
      name: u.full_name,
      present: !['u-lee', 'u-natarajan', OKAFOR, RIVERA].includes(u.id),
    })),
    unclear: { text: 'P. Natarajan', id: 'u-natarajan' },
    confirmed: [],
  };
  await mockPastMeetings(page, past);
  await page.goto('/elections/settings');

  const main = page.getByRole('main');
  const sections = page.getByRole('navigation', { name: 'Election settings sections' });
  await main.getByRole('heading', { name: 'Election Settings' }).first().waitFor({ timeout: 15_000 });
  await sections.getByRole('button', { name: 'Voter Eligibility' }).waitFor({ timeout: 15_000 });
  await settle(page);

  const electionNav = page.getByRole('navigation', { name: 'Election sections' });

  await recordShots(page, '07-secretary-07-elections', async (shot) => {
    // ── Election administration ──
    const row = (label: string) => main.getByRole('group', { name: `${label} members`, exact: true });
    await shot('settings', async () => {
      await page.waitForTimeout(900);
      await tap(page, sections.getByRole('button', { name: 'Voter Eligibility' }));
      await main.getByRole('heading', { name: 'Voter Eligibility', exact: true }).waitFor();
      await expect(
        main.getByRole('group', { name: 'Which meetings these rules are for' }).getByRole('button', {
          name: 'Regular business meeting',
        })
      ).toHaveAttribute('aria-pressed', 'true');
      const regular = row('Regular');
      await centre(page, regular);
      await expect(main.locator('#regular-eligibility-rules-regular-att-0-min_meetings')).toHaveValue('3');
      await expect(main.locator('#regular-eligibility-rules-regular-att-0-of_last_meetings')).toHaveValue('6');
      await page.waitForTimeout(1500);
      const probationary = row('Probationary');
      await centre(page, probationary);
      await expect(main.locator('#regular-eligibility-rules-probationary-wait-months')).toHaveValue('12');
      await expect(main.locator('#regular-eligibility-rules-probationary-wait-from')).toHaveValue('joined');
    });

    await shot('copied', async () => {
      const honorary = row('Honorary');
      await centre(page, honorary);
      await expect(main.locator('#regular-eligibility-rules-honorary-may-vote')).toHaveValue('no');
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('heading', { name: 'Voter Eligibility', exact: true }));
    });

    await shot('past', async () => {
      const area = page.getByRole('navigation', { name: 'Elections pages' });
      await tap(page, area.getByRole('link', { name: 'All Elections', exact: true }));
      const notice = main.getByText('3 past meetings are not confirmed');
      await notice.waitFor();
      await expect(main.getByText('Confirm before the next election.')).toBeVisible();
      await centre(page, notice);
      await page.waitForTimeout(4200);
      await tap(page, main.getByRole('link', { name: 'Confirm past meetings' }));
      await main.getByText('Finish this before the next election.').waitFor();
      await page.waitForTimeout(1600);
      await tap(page, main.getByRole('link', { name: /^Check attendance/ }).first());
      await main.getByRole('heading', { name: 'Paste names from the minutes' }).waitFor();
    });

    await shot(
      'past-confirm',
      async () => {
        const box = main.getByLabel('Members present');
        await centre(page, box);
        await tap(page, box);
        // Pasted whole, as from the minutes.
        await box.fill(
          past.members
            .filter((m) => m.present || m.id === 'u-lee')
            .map((m) => m.name)
            .concat('P. Natarajan')
            .join('\n')
        );
        await page.waitForTimeout(900);
        await tap(page, main.getByRole('button', { name: 'Tick these names' }));
        await expect(main.getByText('1 name to check.', { exact: false })).toBeVisible();
        await page.waitForTimeout(900);
        await tap(page, main.getByRole('button', { name: 'P. Natarajan is Priya Natarajan' }));
        await expect(main.getByRole('checkbox', { name: 'Priya Natarajan' })).toBeChecked();
        await page.waitForTimeout(900);
        await tap(page, main.getByRole('button', { name: 'Confirm and next' }));
        await expect.poll(() => past.confirmed.length).toBe(1);
        await expect(main.getByText('2 meetings left to confirm', { exact: false })).toBeVisible();
        expect((past.confirmed[0]?.roll as { present_user_ids: string[] }).present_user_ids).toHaveLength(10);
      },
      async () => {
        await page.goto('/elections/settings');
        await sections.getByRole('button', { name: 'Voter Eligibility' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'test-ballot',
      async () => {
        await tap(page, sections.getByRole('button', { name: 'Test Ballot' }));
        const select = main.locator('#test-ballot-election');
        await select.waitFor();
        await choose(page, select, ANNUAL);
        const send = main.getByRole('button', { name: 'Send Test Ballot' });
        await expect(send).toBeEnabled();
        await tap(page, send);
        await toast(page, 'Test ballot sent to your email').waitFor();
        expect(state.testBallots).toEqual([ANNUAL]);
        // Looking is all this capture does on Election Settings.
        expect(state.settingsPatches).toEqual([]);
      },
      async () => {
        await page.goto(`/elections/${ANNUAL}/eligibility`);
        await main.getByRole('table', { name: 'Voter eligibility roster' }).waitFor({ timeout: 15_000 });
        await settle(page);
        await centre(page, main.getByRole('button', { name: /^Voter Eligibility Roster/ }));
      }
    );

    const table = main.getByRole('table', { name: 'Voter eligibility roster' });
    await shot('roster', async () => {
      const header = main.getByRole('button', { name: /^Voter Eligibility Roster/ });
      await expect(header).toContainText('9 eligible / 12 total');
      await expect(main.getByText('3 members', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      const filters = main.getByRole('group', { name: 'Filter members by status' });
      await tap(page, filters.getByRole('button', { name: 'Ineligible', exact: true }));
      await expect(table.getByRole('row').filter({ hasText: 'Okafor' })).toHaveCount(1);
      await expect(table.getByRole('row').filter({ hasText: 'Dana Whitfield' })).toHaveCount(0);
      const brooks = table.getByRole('row').filter({ hasText: 'Taylor Brooks' }).first();
      await centre(page, brooks);
      await tap(page, brooks);
      await expect(brooks).toHaveAttribute('aria-expanded', 'true');
      await main.getByText('Per-Item Eligibility').waitFor();
      await page.waitForTimeout(1400);
      const okafor = table.getByRole('row').filter({ hasText: 'Sam Okafor' }).first();
      await centre(page, okafor);
      await expect(okafor).toContainText(REASONS[OKAFOR]?.reason ?? '');
    });

    await shot('override', async () => {
      await tap(page, electionNav.getByRole('link', { name: 'Overrides' }));
      await main.getByRole('heading', { name: 'Voter Overrides (0)' }).waitFor();
      await tap(page, main.getByRole('button', { name: '+ Add Override' }));
      const picker = main.locator('#voter-override-member');
      await expect(picker.locator(`option[value="${OKAFOR}"]`)).toHaveCount(1);
      await choose(page, picker, OKAFOR);
      await type(page, main.locator('#voter-override-reason'), OVERRIDE_REASON);
      await tap(page, main.getByRole('button', { name: 'Add Override', exact: true }));
      await expect.poll(() => state.overrides.length).toBe(1);
      expect(state.overrides[0]).toEqual({ user_id: OKAFOR, reason: OVERRIDE_REASON });
      await toast(page, 'Voter override added').waitFor();
      await main.getByRole('heading', { name: 'Voter Overrides (1)' }).waitFor();
      await expect(main.getByText('Overridden by Alex Tester', { exact: false })).toBeVisible();
    });

    const packageDialog = page.getByRole('dialog', { name: 'Email Pre-Meeting Package' });
    await shot(
      'package',
      async () => {
        await tap(page, electionNav.getByRole('link', { name: 'Overview', exact: true }));
        const open = main.getByRole('button', { name: 'Pre-Meeting Package' });
        await open.waitFor();
        await centre(page, open);
        await tap(page, open);
        await packageDialog.waitFor();
        await tap(page, packageDialog.getByRole('button', { name: 'Leadership', exact: true }));
        await packageDialog.getByText(`Recipients (${LEADERSHIP.length})`).waitFor();
        const full = packageDialog.getByRole('checkbox', { name: /^Include full roster detail/ });
        await expect(full).toBeChecked();
        await page.waitForTimeout(1500);
        const send = packageDialog.getByRole('button', { name: `Send to ${LEADERSHIP.length} recipients` });
        await centre(page, send);
        await tap(page, send);
        await expect.poll(() => state.packages.length).toBe(1);
        expect(state.packages[0]).toEqual({
          recipient_emails: LEADERSHIP.map((r) => r.email),
          include_full_roster: true,
        });
        // The job is polled every two seconds before the toast can show.
        await toast(page, `Pre-meeting package sent to ${LEADERSHIP.length} recipient(s)`).waitFor({ timeout: 10_000 });
        await packageDialog.waitFor({ state: 'detached' });
      },
      async () => {
        await page.goto(`/elections/${OFFICERS}`);
        await main.getByRole('heading', { name: 'Results & Publishing' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot(
      'results',
      async () => {
        const panel = main.getByRole('heading', { name: 'Results & Publishing' });
        await centre(page, panel);
        await expect(main.getByText('Election is closed — results are finalized')).toBeVisible();
        await expect(main.getByText('Results are visible to members', { exact: true })).toBeVisible();
        await page.waitForTimeout(1500);
        const copy = main.getByRole('button', { name: 'Send Me a Copy' });
        await centre(page, copy);
        await tap(page, copy);
        await toast(page, `Election report sent to ${TEST_USER.email}`).waitFor();
        expect(state.reports).toEqual([OFFICERS]);
        await page.waitForTimeout(1000);
        await centre(page, main.getByRole('button', { name: 'Certified Results (PDF)' }));
      },
      async () => {
        await page.goto('/communications/messages');
        await main.getByRole('heading', { name: 'Department Messages' }).waitFor({ timeout: 15_000 });
        await main.getByText('Radio channel changes', { exact: true }).waitFor();
        await settle(page);
      }
    );

    // ── Communications ──
    await shot('compose', async () => {
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'New message' }));
      await main.getByRole('heading', { name: 'New message' }).waitFor();
      await type(page, main.locator('#msg-title'), NEW_MESSAGE.title);
      await type(page, main.locator('#msg-body'), NEW_MESSAGE.body);
      await choose(page, main.locator('#msg-priority'), 'important');
      await choose(page, main.locator('#msg-target'), 'roles');
      const roles = main.getByRole('group', { name: 'Roles' });
      await roles.waitFor();
      await centre(page, roles);
      await tap(page, roles.getByRole('checkbox', { name: 'Driver Operator' }));
      await tap(page, roles.getByRole('checkbox', { name: 'Firefighter', exact: true }));
      await expect(roles.getByRole('checkbox', { checked: true })).toHaveCount(2);
    });

    await shot('acknowledge', async () => {
      const ack = main.getByRole('checkbox', { name: 'Require acknowledgment' });
      await centre(page, ack);
      await tap(page, ack);
      await expect(ack).toBeChecked();
      const when = main.locator('#msg-schedule');
      await tap(page, when);
      await when.fill(`${dayKey(SCHEDULE_DAY)}T07:00`);
      await page.waitForTimeout(600);
      const post = main.getByRole('button', { name: 'Schedule message' });
      await centre(page, post);
      await tap(page, post);
      await expect.poll(() => state.messages.length).toBe(1);
      expect(state.messages[0]).toEqual({
        title: NEW_MESSAGE.title,
        body: NEW_MESSAGE.body,
        priority: 'important',
        target_type: 'roles',
        is_pinned: false,
        is_persistent: false,
        requires_acknowledgment: true,
        target_roles: ['role-driver', 'role-firefighter'],
        scheduled_at: zoned(SCHEDULE_DAY, 7, 0).toISOString(),
      });
      await toast(page, 'Message scheduled').waitFor();
      const card = main.getByRole('listitem').filter({ hasText: NEW_MESSAGE.title });
      await card.waitFor();
      await expect(card).toContainText('Needs acknowledgment');
      await expect(card).toContainText('Scheduled ·');
      await expect(card).toContainText('Roles: Driver Operator, Firefighter');
      await centre(page, card);
    });

    await shot(
      'report',
      async () => {
        const open = main.getByRole('button', { name: 'View acknowledgments for Radio channel changes' });
        await centre(page, open);
        await tap(page, open);
        const card = main.getByRole('listitem').filter({ hasText: 'Radio channel changes' }).first();
        await card.getByText(`${ACKNOWLEDGED}/${users.length}`).waitFor();
        await expect(card.getByText(`${READ}/${users.length}`)).toBeVisible();
        await expect(card.getByText('Not acknowledged', { exact: true })).toHaveCount(users.length - READ);
        await centre(page, card);
        await page.waitForTimeout(1200);
        await expect(main.getByRole('button', { name: 'Edit Radio channel changes' })).toBeVisible();
        await expect(main.getByRole('button', { name: 'Delete Radio channel changes' })).toBeVisible();
      },
      async () => {
        await page.goto('/admin/public-portal');
        await main.getByRole('heading', { name: 'Public Portal' }).first().waitFor({ timeout: 15_000 });
        await main.getByText('Portal Enabled', { exact: true }).waitFor();
        await settle(page);
      }
    );

    // ── Public portal ──
    await shot(
      'portal',
      async () => {
        await page.waitForTimeout(1500);
        await tap(page, main.getByRole('tab', { name: 'Data Control' }));
        await main.getByRole('heading', { name: 'Data Exposure Control' }).waitFor();
        const location = main.getByRole('checkbox', { name: 'Enable Events location' });
        await expect(location).not.toBeChecked();
        const field = main.getByRole('group', { name: 'location', exact: true });
        await centre(page, field);
        // The checkbox itself is visually hidden; its label draws the switch.
        await tap(page, location.locator('xpath=..'));
        await expect.poll(() => state.whitelistPatches.length).toBe(1);
        expect(state.whitelistPatches[0]).toEqual({ id: LOCATION, body: { is_enabled: true } });
        await toast(page, 'Field enabled').waitFor();
        await expect(location).toBeChecked();
        await expect(main.getByText('5 of 7 fields enabled')).toBeVisible();
      },
      async () => {
        await page.goto('/admin/public-website');
        await main.getByRole('heading', { name: 'The website is set to not published' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot('website', async () => {
      await expect(main.getByRole('switch', { name: 'Publish the website' })).toHaveAttribute('aria-checked', 'false');
      await page.waitForTimeout(1500);
      const sections = page.getByRole('navigation', { name: 'Public website sections' });
      const listed = main.getByRole('region', { name: 'Pages' });
      await centre(page, listed);
      await expect(listed.getByRole('listitem')).toHaveCount(9);
      await page.waitForTimeout(1800);
      await tap(page, sections.getByRole('button', { name: 'Look' }));
      const look = main.getByRole('radiogroup', { name: 'Look' });
      await centre(page, look);
      await expect(look.getByRole('radio')).toHaveCount(4);
      await expect(look.getByRole('radio', { name: /^Classic/ })).toBeChecked();
      await page.waitForTimeout(1500);
      await tap(page, sections.getByRole('button', { name: 'Pages' }));
      await tap(
        page,
        page.getByRole('navigation', { name: 'Website pages' }).getByRole('button', { name: /^Support/ })
      );
      await main.getByRole('heading', { name: 'Support page' }).waitFor();
      await expect(main.getByRole('switch', { name: 'Show the Support page' })).toHaveAttribute(
        'aria-checked',
        'false'
      );
      expect(state.siteSaves).toEqual([]);
    });
  });
});
