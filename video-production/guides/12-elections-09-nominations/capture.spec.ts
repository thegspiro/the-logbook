import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { mockPastMeetings } from '../../lib/pastMeetings';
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
 * Elections Deep Dive, Chapter 14 — "Nominations: Let the Membership Build
 * the Ballot", on a landscape tablet.
 *
 * A year after 12-elections-08-auditing: Riverbend Fire Department's next
 * annual meeting is four weeks away, and Quinn Hollister, the secretary
 * (the Secretary position's grants, elections.manage among them), has
 * drafted next year's officer election. Drew Vance and Sam Whitaker sign in
 * with the Member position's grants only (DEFAULT_POSITIONS["member"] in
 * backend/app/core/permissions.py), whose elections.view is all the
 * nomination routes ask for.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - open_nominations: elections.manage; only a DRAFT with positions, and
 *   only while Election Settings' Nomination phase switch is on. The
 *   announcement is a background job emailing each active member who
 *   receives election notices; its result is on the election response for
 *   managers only. Opening again from a draft re-announces.
 * - No screen sets nomination_deadline (create, Edit Dates and clone all
 *   omit it), so the form reads "Nominations stay open until an officer
 *   closes them." The server's lifecycle tick would close at a deadline
 *   set through the API.
 * - create_nomination: elections.view. The position must be one of the
 *   election's; the nominee an active member whose tier may hold office;
 *   one row per member per position; at most ten pending third-party
 *   nominations per nominator per election. A self-nomination is accepted;
 *   any other is pending and the nominee gets an email and a bell notice,
 *   both linking to /elections/{id}?tab=nominations. There are no seconds.
 * - respond_to_nomination: only the nominee, during nominations (or a draft
 *   never closed). Accept re-checks the tier; decline deletes the row (and
 *   its test ballots), refused if it holds real votes, and is audited.
 * - A manager's Accept on their behalf (PATCH accepted: true) labels the
 *   row Accepted by manager and emails the nominee.
 * - close_nominations: back to DRAFT with nominations_closed_at set; the
 *   slate is frozen, so pending rows stay off the ballot and no acceptance
 *   or removal is possible until nominations are opened again. Ballots and
 *   open_election count accepted candidates only.
 *
 * Every write is asserted; any write this capture does not expect, and any
 * read none of its routes answers, fails the run at the end. Names are
 * invented and emails are at example.com.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Riverbend Fire Department';
const ORG_ID = 'org-1';
const ME = TEST_USER.id;

const SECRETARY = {
  first: 'Quinn',
  last: 'Hollister',
  username: 'qhollister',
  email: 'quinn.hollister@example.com',
};

/** The Secretary position's grants, as in 12-elections-01-setup. */
const SECRETARY_PERMISSIONS = [
  'users.view',
  'users.create',
  'users.view_contact',
  'users.update_positions',
  'members.view',
  'members.manage',
  'members.manage_id_cards',
  'members.check_in',
  'prospective_members.manage',
  'prospective_members.view_all',
  'members.assign_positions',
  'positions.view',
  'organization.view',
  'storefront.view',
  'storefront.order',
  'settings.view',
  'legal.propose',
  'settings.manage_contact_visibility',
  'meetings.view',
  'meetings.manage',
  'compliance.view',
  'compliance.manage',
  'training.view',
  'elections.view',
  'elections.manage',
  'events.view',
  'apparatus_events.signup',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'locations.view',
  'forms.view',
  'forms.manage',
  'minutes.view',
  'minutes.manage',
  'documents.view',
  'documents.manage',
  'apparatus.view',
  'facilities.view',
  'notifications.view',
  'reports.view',
  'reports.manage',
  'members.create',
];

/** The Member position's grants: every member holds these and nothing more. */
const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'training.view',
  'scheduling.view',
  'scheduling.swap',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'events.view',
  'apparatus_events.signup',
  'forms.view',
  'minutes.view',
  'documents.view',
  'locations.view',
  'finance.request',
];

const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-200), 10, 0));

// ── Last year's meeting, and next year's ──

const LAST_MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(LAST_MEETING_DAY).slice(0, 4));
/** Fifty-two weeks on: the same weekday a year later. */
const NEXT_MEETING_DAY = zoneDay(30 + 364);
const NEXT_YEAR = YEAR + 1;
/** The browser's clock: 7:30 PM, four weeks before the next annual meeting. */
const NOW = zoned(zoneDay(30 + 364 - 28), 19, 30);
const NOW_STAMP = iso(NOW);
const DRAFTED = iso(zoned(zoneDay(30 + 364 - 30), 10, 0));

// ── Modules ──

const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: false,
  forms: true,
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

// ── Election settings, as 12-elections-01-setup left them ──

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
].map(([key = '', label = '', decidedBy = '']) => ({ key, label, decided_by: decidedBy, counts_as: null }));

interface TypeRule {
  may_vote: boolean;
  wait: { months: number; counted_from: string } | null;
  attendance: Record<string, unknown>[];
}

const SETTINGS = (() => {
  const types = Object.fromEntries(
    VOTER_ROWS.map((row): [string, TypeRule] => [row.key, { may_vote: true, wait: null, attendance: [] }])
  );
  types.regular = { may_vote: true, wait: null, attendance: [{ mode: 'count', min_meetings: 3, of_last_meetings: 6 }] };
  types.probationary = { may_vote: true, wait: { months: 12, counted_from: 'joined' }, attendance: [] };
  types.honorary = { may_vote: false, wait: null, attendance: [] };
  const eligibility = {
    rules: {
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
      types,
    },
    default_require_attendance: true,
    default_voter_types: ['all'],
    position_voter_types: { Captain: ['operational'] } as Record<string, string[]>,
  };
  return {
    default_voting_method: 'simple_majority',
    default_victory_condition: 'majority',
    default_victory_percentage: null,
    default_anonymous_voting: true,
    default_allow_write_ins: false,
    default_quorum_type: 'percentage',
    default_quorum_value: 51,
    proxy_voting_enabled: true,
    max_proxies_per_person: 2,
    nominations_enabled: true,
    paper_ballots_enabled: true,
    reminders_enabled: true,
    auto_open_enabled: true,
    paper_ballot_attestations_required: 2,
    eligibility,
    annual_eligibility: structuredClone(eligibility),
    bylaws_eligibility: null,
    special_eligibility: null,
    voter_rows: VOTER_ROWS,
    tier_voting_rules: [],
    security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
  };
})();

// ── The create form's pickers, which the list preloads, as in 12-elections-01-setup ──

const ROLES = [
  ['role-president', 'President', 'president'],
  ['role-vice-president', 'Vice President', 'vice_president'],
  ['role-secretary', 'Secretary', 'secretary'],
  ['role-treasurer', 'Treasurer', 'treasurer'],
  ['role-fire-chief', 'Fire Chief', 'fire_chief'],
  ['role-member', 'Member', 'member'],
].map(([id, name, slug], i) => ({
  id,
  organization_id: ORG_ID,
  name,
  slug,
  description: null,
  permissions: [],
  is_system: true,
  priority: 90 - i * 10,
  created_at: STAMP,
  updated_at: STAMP,
}));

const RANKS = [
  ['fire_chief', 'Chief'],
  ['deputy_chief', 'Deputy Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['engineer', 'Driver Operator'],
  ['firefighter', 'Firefighter'],
].map(([code = '', name = ''], i) => ({
  id: `rank-${code}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 1,
  is_built_in: true,
  created_at: STAMP,
  updated_at: STAMP,
}));

// ── The members, as 12-elections-03-voters named them ──

const AMES = '0b6f3a52-1c4e-4d7a-9e21-5a8c7d3e1f01';
const BRANDT = '1c7a4b63-2d5f-4e8b-8f32-6b9d8e4f2a02';
const GRANT = '2d8b5c74-3e6a-4f9c-9a43-7cae9f5a3b03';
const LINDQVIST = '3e9c6d85-4f7b-4a1d-8b54-8dbfa06b4c04';
const MORALES = '4fad7e96-5a8c-4b2e-9c65-9ec0b17c5d05';
const NANDA = '5abe8fa7-6b9d-4c3f-8d76-afd1c28d6e06';
const ORTEGA = '6bcf9ab8-7cae-4d4a-9e87-b0e2d39e7f07';
const TATE = '7cd0abc9-8dbf-4e5b-8f98-c1f3e4af8a08';
const VANCE = '8de1bcda-9ec0-4f6c-9aa9-d204f5b09b09';
const WHITAKER = '9ef2cdeb-afd1-4a7d-8bba-e31506c1ac10';

interface Member {
  id: string;
  n: number;
  first: string;
  last: string;
  type: string;
}

/** Every active member, by last name. */
const MEMBERS: Member[] = [
  { id: AMES, n: 41, first: 'Jordan', last: 'Ames', type: 'honorary' },
  { id: BRANDT, n: 47, first: 'Avery', last: 'Brandt', type: 'active' },
  { id: GRANT, n: 52, first: 'Riley', last: 'Grant', type: 'administrative' },
  { id: ME, n: 4, first: SECRETARY.first, last: SECRETARY.last, type: 'active' },
  { id: LINDQVIST, n: 34, first: 'Casey', last: 'Lindqvist', type: 'probationary' },
  { id: MORALES, n: 12, first: 'Dana', last: 'Morales', type: 'active' },
  { id: NANDA, n: 23, first: 'Priya', last: 'Nandakumar', type: 'active' },
  { id: ORTEGA, n: 21, first: 'Luis', last: 'Ortega', type: 'active' },
  { id: TATE, n: 17, first: 'Morgan', last: 'Tate', type: 'life' },
  { id: VANCE, n: 58, first: 'Drew', last: 'Vance', type: 'life' },
  { id: WHITAKER, n: 30, first: 'Sam', last: 'Whitaker', type: 'active' },
];

const nameOf = (id: string) => {
  const m = MEMBERS.find((x) => x.id === id);
  if (!m) throw new Error(`no member ${id}`);
  return `${m.first} ${m.last}`;
};
const emailOf = (m: Member) => `${m.first}.${m.last}@example.com`.toLowerCase();

/** The /users list the nominee and candidate pickers read. */
const USERS = MEMBERS.map((m) => ({
  id: m.id,
  organization_id: ORG_ID,
  username: `${m.first[0] ?? ''}${m.last}`.toLowerCase(),
  email: emailOf(m),
  first_name: m.first,
  last_name: m.last,
  full_name: `${m.first} ${m.last}`,
  membership_number: `RFD-${String(100 + m.n).padStart(4, '0')}`,
  status: 'active',
  membership_type: m.type,
  rank: 'firefighter',
}));

type Who = 'quinn' | 'drew' | 'sam';

const QUINN_RECORD = {
  ...TEST_USER,
  id: ME,
  organization_id: ORG_ID,
  username: SECRETARY.username,
  email: SECRETARY.email,
  first_name: SECRETARY.first,
  last_name: SECRETARY.last,
  membership_type: 'active',
  rank: 'firefighter',
  timezone: ZONE,
  permissions: SECRETARY_PERMISSIONS,
};

const memberRecord = (id: string, type: string) => {
  const m = MEMBERS.find((x) => x.id === id);
  if (!m) throw new Error(`no member ${id}`);
  return {
    id,
    organization_id: ORG_ID,
    username: `${m.first[0] ?? ''}${m.last}`.toLowerCase(),
    email: emailOf(m),
    first_name: m.first,
    last_name: m.last,
    full_name: `${m.first} ${m.last}`,
    is_active: true,
    status: 'active',
    membership_type: type,
    rank: 'firefighter',
    timezone: ZONE,
    roles: [],
    positions: [],
    permissions: MEMBER_PERMISSIONS,
  };
};

const RECORDS: Record<Who, object> = {
  quinn: QUINN_RECORD,
  drew: memberRecord(VANCE, 'life'),
  sam: memberRecord(WHITAKER, 'active'),
};
const USER_OF: Record<Who, string> = { quinn: ME, drew: VANCE, sam: WHITAKER };

// ── Next year's officer election ──

const ELECTION_ID = '7a2e4c6b-9d1f-4e3a-8b5c-1d3f5a7b9c21';
const TITLE = `${NEXT_YEAR} Annual Officer Election`;
const OFFICES = ['President', 'Vice President', 'Treasurer'];
const START = zoned(NEXT_MEETING_DAY, 19, 0);
const END = zoned(NEXT_MEETING_DAY, 21, 0);

const ITEMS = OFFICES.map((office, i) => ({
  id: `item_${i + 1}_${office.toLowerCase().replace(/ /g, '_')}`,
  type: 'officer_election',
  title: `Election for ${office}`,
  description: `Vote for the ${office} position.`,
  position: office,
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
  require_attendance: true,
}));

/** Last year's election, closed, as 12-elections-08-auditing left it. */
const LAST_ID = '6f1d2c3b-8a4e-4b7f-9c21-0e5d7a9b3c11';
const LAST_TITLE = `${YEAR} Annual Officer Election`;

const ANNOUNCEMENT_JOB = '3b8d1f6a-5c2e-4a7b-9d0f-2e4a6c8b1d31';
const ANNOUNCED_TO = MEMBERS.length;

// ── The nominations ──

interface Row {
  id: string;
  user_id: string;
  position: string;
  statement: string | null;
  nominated_by: string;
  accepted: boolean;
  accepted_on_behalf_by: string | null;
  accepted_on_behalf_at: string | null;
  display_order: number;
}

const DANA_STATEMENT =
  'Eight years on the board and two as vice president. I want to finish the Station 2 renovation and keep dues where they are.';
const PRIYA_STATEMENT = 'Priya has run the training calendar for two years, and every drill started on time.';
const SAM_STATEMENT = "Sam has kept the fund drive's books for two years, and every report was in on time.";

const DANA_ROW = 'c1a2b3d4-e5f6-4a7b-8c9d-0e1f2a3b4c51';
const PRIYA_ROW = 'c2b3c4d5-f6a7-4b8c-9d0e-1f2a3b4c5d52';
const SAM_VICE_ROW = 'c3c4d5e6-a7b8-4c9d-8e1f-2a3b4c5d6e53';
const CASEY_ROW = 'c4d5e6f7-b8c9-4d0e-9f2a-3b4c5d6e7f54';
const SAM_TREASURER_ROW = 'c5e6f7a8-c9d0-4e1f-8a3b-4c5d6e7f8a55';
const DREW_ROW = 'c6f7a8b9-d0e1-4f2a-9b4c-5d6e7f8a9b56';

const row = (
  id: string,
  userId: string,
  position: string,
  nominatedBy: string,
  order: number,
  statement: string | null = null
): Row => ({
  id,
  user_id: userId,
  position,
  statement,
  nominated_by: nominatedBy,
  accepted: userId === nominatedBy,
  accepted_on_behalf_by: null,
  accepted_on_behalf_at: null,
  display_order: order,
});

/** Made between the opening and Drew's visit, by members this capture never signs in as. */
const EARLIER_ROWS = () => [
  row(DANA_ROW, MORALES, 'President', MORALES, 0, DANA_STATEMENT),
  row(PRIYA_ROW, NANDA, 'Vice President', ORTEGA, 1, PRIYA_STATEMENT),
  row(SAM_VICE_ROW, WHITAKER, 'Vice President', GRANT, 2),
  row(CASEY_ROW, LINDQVIST, 'Treasurer', TATE, 3),
];
/** The ids a nomination made on camera receives, in order. */
const NEW_ROW_IDS = [SAM_TREASURER_ROW, DREW_ROW];

// ── State ──

const state = {
  who: 'quinn' as Who,
  status: 'draft' as 'draft' | 'nominations',
  closedAt: null as string | null,
  announcement: null as 'queued' | 'completed' | null,
  rows: [] as Row[],
  opens: 0,
  closes: 0,
  nominations: [] as { who: Who; body: unknown }[],
  responses: [] as { who: Who; candidate: string; action: string; body: string | null }[],
  patches: [] as { candidate: string; body: unknown }[],
  logo: '',
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

const isManager = () => state.who === 'quinn';

const job = () => ({
  id: ANNOUNCEMENT_JOB,
  election_id: ELECTION_ID,
  kind: 'announcement',
  status: state.announcement === 'completed' ? 'completed' : 'queued',
  created_at: NOW_STAMP,
  started_at: state.announcement === 'completed' ? NOW_STAMP : null,
  finished_at: state.announcement === 'completed' ? NOW_STAMP : null,
  result:
    state.announcement === 'completed'
      ? {
          success: true,
          recipients_count: ANNOUNCED_TO,
          failed_count: 0,
          skipped_count: 0,
          skipped_details: [],
          message: `Nominations announcement emailed to ${ANNOUNCED_TO} member(s).`,
        }
      : null,
  error: null,
});

/** ElectionResponse for next year's election, as the signed-in member reads it. */
const election = () => ({
  id: ELECTION_ID,
  organization_id: ORG_ID,
  title: TITLE,
  description: 'President, vice president and treasurer, elected at next year’s annual meeting.',
  election_type: 'general',
  positions: OFFICES,
  ballot_items: ITEMS,
  position_eligibility: null,
  eligibility_rules: structuredClone(SETTINGS.annual_eligibility.rules),
  eligibility_override_reason: null,
  event_id: null,
  meeting_id: null,
  meeting_kind: 'annual',
  meeting_date: dayKey(NEXT_MEETING_DAY),
  attendees: [],
  start_date: iso(START),
  end_date: iso(END),
  status: state.status,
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
  enable_runoffs: true,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  quorum_type: 'percentage',
  quorum_value: 51,
  auto_open: false,
  reminder_hours_before_close: null,
  reminder_sent_at: null,
  nomination_deadline: null,
  nominations_closed_at: state.closedAt,
  ballots_must_be_resent: false,
  ballots_resend_reason: null,
  // Managers only: the endpoint withholds the announcement from members.
  nominations_announcement: isManager() && state.announcement ? job() : null,
  tie_policy: 'co_winners',
  created_by: ME,
  results_revisions: null,
  created_at: DRAFTED,
  updated_at: state.closedAt ?? (state.status === 'draft' ? DRAFTED : NOW_STAMP),
  closed_at: null,
  closed_by: null,
  closed_by_name: null,
  email_sent: false,
  email_sent_at: null,
  email_recipients: null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  total_votes: 0,
  total_voters: 0,
  voter_turnout_percentage: 0,
});

/** CandidateResponse rows, ordered as list_candidates orders them: by office, then display order. */
const candidates = (acceptedOnly: boolean) =>
  state.rows
    .filter((r) => !acceptedOnly || r.accepted)
    .sort((a, b) => a.position.localeCompare(b.position) || a.display_order - b.display_order)
    .map((r) => ({
      id: r.id,
      election_id: ELECTION_ID,
      user_id: r.user_id,
      name: nameOf(r.user_id),
      position: r.position,
      statement: r.statement,
      photo_url: null,
      display_order: r.display_order,
      nomination_date: NOW_STAMP,
      nominated_by: r.nominated_by,
      merged_into_candidate_id: null,
      accepted: r.accepted,
      accepted_on_behalf_by: r.accepted_on_behalf_by,
      accepted_on_behalf_at: r.accepted_on_behalf_at,
      is_write_in: false,
      created_at: NOW_STAMP,
      updated_at: NOW_STAMP,
    }));

const candidateById = (id: string) => candidates(false).find((c) => c.id === id);

/** The elections list, newest first. */
const listItems = () => [
  {
    id: ELECTION_ID,
    title: TITLE,
    election_type: 'general',
    start_date: iso(START),
    end_date: iso(END),
    closed_at: null,
    status: state.status,
    positions: OFFICES,
    total_votes: 0,
    meeting_id: null,
    meeting_title: null,
    meeting_date: dayKey(NEXT_MEETING_DAY),
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: true,
  },
  {
    id: LAST_ID,
    title: LAST_TITLE,
    election_type: 'general',
    start_date: iso(zoned(LAST_MEETING_DAY, 18, 40)),
    end_date: iso(zoned(LAST_MEETING_DAY, 21, 0)),
    closed_at: iso(zoned(LAST_MEETING_DAY, 19, 40)),
    status: 'closed',
    positions: OFFICES,
    total_votes: 18,
    meeting_id: null,
    meeting_title: null,
    meeting_date: dayKey(LAST_MEETING_DAY),
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: true,
  },
];

// ── Routes ──

function nominate(route: Route, request: Request) {
  const body = request.postDataJSON() as { position: string; nominee_user_id?: string; statement?: string };
  state.nominations.push({ who: state.who, body });
  if (state.status !== 'nominations') return json(route, { detail: 'Nominations are not open for this election' }, 400);
  const nominator = USER_OF[state.who];
  const nominee = body.nominee_user_id ?? nominator;
  if (state.rows.some((r) => r.user_id === nominee && r.position === body.position)) {
    return json(route, { detail: `${nameOf(nominee)} is already nominated for ${body.position}` }, 400);
  }
  const id = NEW_ROW_IDS.shift();
  if (!id) return refuse(route, request, `/elections/${ELECTION_ID}/nominations`);
  const created = row(id, nominee, body.position, nominator, state.rows.length, body.statement ?? null);
  state.rows.push(created);
  return json(route, candidateById(id), 201);
}

function respond(route: Route, request: Request, candidateId: string, action: string) {
  state.responses.push({ who: state.who, candidate: candidateId, action, body: request.postData() });
  const target = state.rows.find((r) => r.id === candidateId);
  if (!target || target.user_id !== USER_OF[state.who] || state.status !== 'nominations') {
    return refuse(route, request, `/elections/${ELECTION_ID}/nominations/${candidateId}/${action}`);
  }
  if (action === 'accept') {
    target.accepted = true;
    return json(route, { success: true, message: 'Nomination accepted' });
  }
  state.rows = state.rows.filter((r) => r.id !== candidateId);
  return json(route, { success: true, message: 'Nomination declined' });
}

function electionRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (method === 'GET') {
    if (sub === '') return json(route, election());
    if (sub === 'candidates') {
      // Members see pending nominations only while nominations are open.
      return json(route, candidates(!isManager() && state.status !== 'nominations'));
    }
    if (sub === 'manual-ballots' && isManager()) return json(route, { batches: [] });
    if (sub === `ballot-send-jobs/${ANNOUNCEMENT_JOB}` && isManager()) {
      state.announcement = 'completed';
      return json(route, job());
    }
    return null;
  }
  if (method === 'POST' && sub === 'open-nominations' && isManager()) {
    state.opens += 1;
    if (state.status !== 'draft') return refuse(route, request, `/elections/${ELECTION_ID}/${sub}`);
    state.status = 'nominations';
    state.closedAt = null;
    state.announcement = 'queued';
    return json(route, election());
  }
  if (method === 'POST' && sub === 'close-nominations' && isManager()) {
    state.closes += 1;
    if (state.status !== 'nominations') return refuse(route, request, `/elections/${ELECTION_ID}/${sub}`);
    state.status = 'draft';
    state.closedAt = NOW_STAMP;
    return json(route, election());
  }
  if (method === 'POST' && sub === 'nominations') return nominate(route, request);
  const answer = /^nominations\/([^/]+)\/(accept|decline)$/.exec(sub);
  if (method === 'POST' && answer) return respond(route, request, answer[1] ?? '', answer[2] ?? '');
  const patch = /^candidates\/([^/]+)$/.exec(sub);
  if (method === 'PATCH' && patch && isManager()) {
    const candidateId = patch[1] ?? '';
    const body: unknown = request.postDataJSON();
    state.patches.push({ candidate: candidateId, body });
    const target = state.rows.find((r) => r.id === candidateId);
    if (!target || state.closedAt) return refuse(route, request, `/elections/${ELECTION_ID}/${sub}`);
    target.accepted = true;
    target.accepted_on_behalf_by = ME;
    target.accepted_on_behalf_at = NOW_STAMP;
    return json(route, candidateById(candidateId));
  }
  return null;
}

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();

  if (path === '' && method === 'GET') {
    const status = url.searchParams.get('status_filter');
    return json(
      route,
      listItems().filter((e) => !status || e.status === status)
    );
  }
  if (path === 'settings' && method === 'GET' && isManager()) return json(route, SETTINGS);

  const [id = '', ...rest] = path.split('/');
  const answer = id === ELECTION_ID ? electionRoute(route, request, rest.join('/')) : null;
  if (answer) return answer;
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  state.unmocked.add(`GET /elections/${path}`);
  return route.fallback();
}

async function mockElections(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: SECRETARY_PERMISSIONS });
  // Every request that reaches here was answered by no route of this guide's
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
  await page.route('**/api/v1/auth/me', (route) => json(route, RECORDS[state.who]));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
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
    (url) => url.pathname === '/api/v1/users',
    (route) => {
      if (route.request().method() !== 'GET') return refuse(route, route.request(), '/users');
      return json(route, USERS);
    }
  );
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
  // The election page's meeting and event lookups.
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => json(route, { meetings: [], total: 0, skip: 0, limit: 100 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  // The list's create form preloads its pickers.
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, ROLES)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );
}

/** A plain round logo, drawn on the app origin. */
async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#991b1b';
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('RFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12-elections-09-nominations', async ({ page }) => {
  test.setTimeout(600_000);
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
  await mockElections(page);
  await mockPastMeetings(page, { pending: [], members: [], confirmed: [] });

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  await page.evaluate((ids) => {
    for (const who of ids) localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${who}`, '1');
  }, Object.values(USER_OF));
  const devOrigin = new URL(page.url()).origin;
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await page.goto('/elections');
  const main = page.getByRole('main');
  const listed = (title: string) => main.getByRole('link', { name: new RegExp(`^${title}\\s*(Draft|Closed)`) });
  await main.getByRole('heading', { name: 'Elections', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
  await listed(TITLE).waitFor({ timeout: 15_000 });
  await settle(page);

  const areaNav = main.getByRole('navigation', { name: 'Elections pages' });
  const settingsSections = main.getByRole('navigation', { name: 'Election settings sections' });
  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const section = (name: string) => sections.getByRole('link', { name: new RegExp(`^${name}`) });
  const toast = (text: string) =>
    page.getByRole('status').or(page.getByRole('alert')).filter({ hasText: text }).first();
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const progress = main.getByRole('list', { name: 'Election progress' });
  const form = main.locator('form').filter({ has: page.getByRole('heading', { name: 'Submit a Nomination' }) });
  const position = main.locator('#nomination-position');
  const nominee = main.locator('#nomination-nominee');
  const statement = main.locator('#nomination-statement');
  /** One entry of the Nominations list, by name and office. */
  const entry = (name: string, office: string) => main.getByRole('listitem').filter({ hasText: `${name} — ${office}` });
  /** One row of the Candidates tab, by name. */
  const card = (name: string) =>
    main.locator('div.rounded-lg.border.p-4').filter({ has: page.getByText(name, { exact: true }) });

  /** Sign in as someone else: off camera, with a fresh page load. */
  const signInAs = async (who: Who, path: string) => {
    state.who = who;
    await page.goto(path);
    await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
    await settle(page);
  };

  await recordShots(page, '12-elections-09-nominations', async (shot) => {
    // ── Turning nominations on ──

    await shot('intro', async () => {
      await expect(listed(TITLE)).toContainText('Draft');
      await expect(listed(LAST_TITLE)).toContainText('Closed');
      await page.waitForTimeout(1500);
      await centre(page, listed(TITLE));
    });

    await shot(
      'switch',
      async () => {
        await tap(page, areaNav.getByRole('link', { name: 'Settings', exact: true }));
        await page.waitForURL('**/elections/settings');
        const features = settingsSections.getByRole('button', { name: 'Features', exact: true });
        await features.waitFor();
        await tap(page, features);
        await main.getByText('Members nominate candidates (with accept/decline) before the ballot opens.').waitFor();
        const toggle = main.getByRole('switch', { name: 'Nomination phase' });
        await expect(toggle).toBeChecked();
        await centre(page, toggle);
        // Shown, not changed.
        expect(state.unexpected).toEqual([]);
      },
      async () => {
        await page.goto(`/elections/${ELECTION_ID}`);
        await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await sections.waitFor();
        await settle(page);
      }
    );

    await shot('draft', async () => {
      // A draft that never took nominations shows no Nominations step.
      await expect(progress.getByRole('listitem')).toHaveCount(3);
      await expect(progress).not.toContainText('Nominations');
      const open = button('Open Nominations');
      await expect(main.getByRole('heading', { name: 'Lifecycle' })).toBeVisible();
      await centre(page, open);
    });

    const ask = page.getByRole('dialog', { name: 'Open nominations' });
    await shot('confirm', async () => {
      await tap(page, button('Open Nominations'));
      await ask.waitFor();
      await expect(ask).toContainText(
        'Open nominations now? Every active member is emailed that nominations are open, and the election leaves draft until nominations close.'
      );
      await expect(ask.getByRole('button', { name: 'Keep as draft', exact: true })).toBeVisible();
    });

    await shot('opened', async () => {
      await tap(page, ask.getByRole('button', { name: 'Open nominations and email members', exact: true }));
      await expect.poll(() => state.opens).toBe(1);
      await expect(toast('Nominations opened')).toBeVisible();
      await page.waitForURL(`**/elections/${ELECTION_ID}/nominations`);
      await expect(progress.getByRole('listitem')).toHaveCount(4);
      await expect(progress).toContainText('Nominations');
      await expect(main.getByText('Emailing members that nominations are open…')).toBeVisible();
      await main
        .getByText(`Nominations announcement emailed to ${ANNOUNCED_TO} member(s).`)
        .waitFor({ timeout: 15_000 });
      await expect(main.getByText('No nominations yet.')).toBeVisible();
    });

    await shot(
      'window',
      async () => {
        await expect(main.getByTestId('nominations-close')).toHaveText(
          'Nominations stay open until an officer closes them.'
        );
        await centre(page, main.getByTestId('nominations-close'));
        await page.waitForTimeout(2500);
        const close = button('Close Nominations');
        await centre(page, close);
        await expect(button('Open Election')).toHaveCount(0);
      },
      async () => {
        // Over the next few days, four nominations come in from other members.
        state.rows = EARLIER_ROWS();
        // Drew follows the announcement's link on his own device.
        await signInAs('drew', `/elections/${ELECTION_ID}?tab=nominations`);
        await page.waitForURL(`**/elections/${ELECTION_ID}/nominations`);
        await form.waitFor();
      }
    );

    // ── Submitting a nomination ──

    await shot('member-view', async () => {
      // A member has no section links and no lifecycle controls.
      await expect(sections).toHaveCount(0);
      await expect(button('Close Nominations')).toHaveCount(0);
      await expect(entry('Dana Morales', 'President')).toContainText('Accepted');
      await expect(entry('Priya Nandakumar', 'Vice President')).toContainText('Pending');
      await expect(entry('Sam Whitaker', 'Vice President')).toContainText('Pending');
      await expect(entry('Casey Lindqvist', 'Treasurer')).toContainText('Pending');
      // Nobody but the nominee may answer.
      await expect(main.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
      await centre(page, form);
      await page.waitForTimeout(2500);
      await centre(page, main.getByRole('heading', { name: 'Nominations', exact: true }));
    });

    await shot('form', async () => {
      await centre(page, form);
      await expect(nominee).toHaveValue('');
      await expect(nominee.locator('option').first()).toHaveText('Myself');
      // Everyone but Drew himself.
      await expect(nominee.locator('option')).toHaveCount(MEMBERS.length);
      await expect(button('Nominate')).toBeDisabled();
      await choose(page, position, 'Treasurer');
      await page.waitForTimeout(700);
      await choose(page, nominee, WHITAKER);
      await page.waitForTimeout(700);
      await tap(page, statement);
      await statement.pressSequentially(SAM_STATEMENT, { delay: 25 });
    });

    await shot('nominate', async () => {
      await tap(page, button('Nominate'));
      await expect
        .poll(() => state.nominations)
        .toEqual([
          { who: 'drew', body: { position: 'Treasurer', nominee_user_id: WHITAKER, statement: SAM_STATEMENT } },
        ]);
      await expect(toast('Sam Whitaker has been nominated for Treasurer and will be asked to accept')).toBeVisible();
      const sam = entry('Sam Whitaker', 'Treasurer');
      await expect(sam).toContainText('Pending');
      await expect(sam).toContainText(SAM_STATEMENT);
      // The form is cleared for the next one.
      await expect(position).toHaveValue('');
      await expect(statement).toHaveValue('');
      await centre(page, sam);
    });

    await shot('self', async () => {
      await centre(page, form);
      await choose(page, position, 'Vice President');
      await expect(nominee).toHaveValue('');
      await page.waitForTimeout(600);
      await tap(page, button('Nominate'));
      await expect.poll(() => state.nominations.length).toBe(2);
      expect(state.nominations[1]).toEqual({ who: 'drew', body: { position: 'Vice President' } });
      await expect(toast('You are now a candidate for Vice President')).toBeVisible();
      const drew = entry('Drew Vance', 'Vice President');
      await expect(drew).toContainText('Accepted');
      await centre(page, drew);
    });

    await shot(
      'refused',
      async () => {
        await centre(page, form);
        await choose(page, position, 'President');
        await choose(page, nominee, MORALES);
        await page.waitForTimeout(500);
        await tap(page, button('Nominate'));
        await expect.poll(() => state.nominations.length).toBe(3);
        expect(state.nominations[2]).toEqual({
          who: 'drew',
          body: { position: 'President', nominee_user_id: MORALES },
        });
        await expect(toast('Dana Morales is already nominated for President')).toBeVisible();
        // A refusal keeps what was entered, and adds nothing.
        await expect(position).toHaveValue('President');
        await expect(main.getByRole('listitem').filter({ hasText: 'Dana Morales — President' })).toHaveCount(1);
      },
      async () => {
        // Sam opens the link in the email he was sent.
        await signInAs('sam', `/elections/${ELECTION_ID}?tab=nominations`);
        await page.waitForURL(`**/elections/${ELECTION_ID}/nominations`);
        await form.waitFor();
      }
    );

    // ── Accepting or declining ──

    const samTreasurer = entry('Sam Whitaker', 'Treasurer');
    const samVice = entry('Sam Whitaker', 'Vice President');
    await shot('nominee', async () => {
      await expect(samTreasurer).toContainText('Pending');
      await expect(samVice).toContainText('Pending');
      // Accept and Decline on Sam's own two, and on nobody else's.
      await expect(main.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(2);
      await expect(main.getByRole('button', { name: 'Decline', exact: true })).toHaveCount(2);
      await centre(page, samVice);
      await page.waitForTimeout(1500);
      await centre(page, samTreasurer);
    });

    await shot('accept', async () => {
      await tap(page, samTreasurer.getByRole('button', { name: 'Accept', exact: true }));
      await expect
        .poll(() => state.responses)
        .toEqual([{ who: 'sam', candidate: SAM_TREASURER_ROW, action: 'accept', body: null }]);
      await expect(toast('Nomination accepted')).toBeVisible();
      await expect(samTreasurer).toContainText('Accepted');
      // Accepted, it keeps Decline until nominations close.
      await expect(samTreasurer.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
      await expect(samTreasurer.getByRole('button', { name: 'Decline', exact: true })).toBeVisible();
    });

    const decline = page.getByRole('dialog', { name: 'Decline this nomination?' });
    await shot('decline-ask', async () => {
      await centre(page, samVice);
      await tap(page, samVice.getByRole('button', { name: 'Decline', exact: true }));
      await decline.waitFor();
      await expect(decline).toContainText(
        'Your nomination for Vice President will be removed from the election. Whoever nominated you would have to nominate you again.'
      );
      await expect(decline.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      expect(state.responses).toHaveLength(1);
    });

    await shot(
      'declined',
      async () => {
        await tap(page, decline.getByRole('button', { name: 'Decline nomination', exact: true }));
        await expect.poll(() => state.responses.length).toBe(2);
        expect(state.responses[1]).toEqual({ who: 'sam', candidate: SAM_VICE_ROW, action: 'decline', body: null });
        await expect(toast('Nomination declined')).toBeVisible();
        await expect(samVice).toHaveCount(0);
        await expect(main.getByRole('button', { name: 'Decline', exact: true })).toHaveCount(1);
        await centre(page, samTreasurer);
      },
      async () => {
        await signInAs('quinn', `/elections/${ELECTION_ID}/nominations`);
        await sections.waitFor();
        await main.getByText(`Nominations announcement emailed to ${ANNOUNCED_TO} member(s).`).waitFor();
      }
    );

    // ── Reviewing nominations ──

    await shot('review', async () => {
      await expect(entry('Dana Morales', 'President')).toContainText('Accepted');
      await expect(entry('Sam Whitaker', 'Treasurer')).toContainText('Accepted');
      await expect(entry('Drew Vance', 'Vice President')).toContainText('Accepted');
      await expect(entry('Priya Nandakumar', 'Vice President')).toContainText('Pending');
      await expect(entry('Casey Lindqvist', 'Treasurer')).toContainText('Pending');
      await expect(entry('Sam Whitaker', 'Vice President')).toHaveCount(0);
      // Quinn was nominated for nothing, so has nothing to answer.
      await expect(main.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
      await centre(page, entry('Priya Nandakumar', 'Vice President'));
      await page.waitForTimeout(1500);
      await centre(page, entry('Casey Lindqvist', 'Treasurer'));
    });

    await shot('candidates', async () => {
      await tap(page, section('Candidates'));
      await page.waitForURL(`**/elections/${ELECTION_ID}/candidates`);
      await main.getByRole('heading', { name: 'Candidates (5)' }).waitFor();
      for (const [office, n] of [
        ['President', 1],
        ['Vice President', 2],
        ['Treasurer', 2],
      ] as const) {
        await expect(main.getByRole('heading', { name: `${office} (${n})`, level: 4 })).toBeVisible();
      }
      await expect(card('Priya Nandakumar')).toContainText('Pending');
      await expect(card('Casey Lindqvist')).toContainText('Pending');
      await expect(
        main.getByRole('button', { name: 'Accept on behalf of Priya Nandakumar', exact: true })
      ).toBeVisible();
      await expect(main.getByRole('button', { name: 'Edit Priya Nandakumar', exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Remove Priya Nandakumar', exact: true })).toBeVisible();
      await centre(page, card('Priya Nandakumar'));
    });

    await shot('on-behalf', async () => {
      await tap(page, main.getByRole('button', { name: 'Accept on behalf of Priya Nandakumar', exact: true }));
      await expect.poll(() => state.patches).toEqual([{ candidate: PRIYA_ROW, body: { accepted: true } }]);
      await expect(toast("Accepted on Priya Nandakumar's behalf — they have been emailed")).toBeVisible();
      await expect(card('Priya Nandakumar')).toContainText('Accepted by manager');
      await expect(card('Priya Nandakumar')).not.toContainText('Pending');
    });

    // ── Closing nominations ──

    await shot('close', async () => {
      const close = button('Close Nominations');
      await centre(page, close);
      await tap(page, close);
      await expect.poll(() => state.closes).toBe(1);
      await expect(toast('Nominations closed — the slate is final. Order the ballot, then open voting')).toBeVisible();
      // Straight back to draft: no question was asked.
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(progress.getByRole('listitem')).toHaveCount(3);
      await expect(button('Open Election')).toBeVisible();
    });

    await shot('frozen', async () => {
      const casey = card('Casey Lindqvist');
      await expect(casey).toContainText('Not accepted before nominations closed');
      const frozen = main.getByRole('button', { name: 'Accept on behalf of Casey Lindqvist', exact: true });
      await expect(frozen).toBeDisabled();
      await expect(frozen).toHaveAttribute('title', 'Nominations have closed — the slate is final');
      await centre(page, casey);
      await page.waitForTimeout(3000);
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    });

    await shot('ballot', async () => {
      await expect(card('Dana Morales')).toContainText(DANA_STATEMENT.slice(0, 20));
      await centre(page, main.getByRole('heading', { name: 'Candidates (5)' }));
      await page.waitForTimeout(1500);
      await tap(page, section('Overview'));
      await page.waitForURL(`**/elections/${ELECTION_ID}`);
      const lifecycle = main.getByRole('heading', { name: 'Lifecycle' });
      await lifecycle.waitFor();
      await expect(button('Open Nominations')).toBeVisible();
      await centre(page, lifecycle);
      await noDevOrigin();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  // Nothing pending reached the slate, and no other write was made.
  expect(candidates(true).map((c) => `${c.name}: ${c.position ?? ''}`)).toEqual([
    'Dana Morales: President',
    'Sam Whitaker: Treasurer',
    'Priya Nandakumar: Vice President',
    'Drew Vance: Vice President',
  ]);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
