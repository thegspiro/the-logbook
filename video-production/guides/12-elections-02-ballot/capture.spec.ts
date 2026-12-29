import { expect, test, type Locator, type Page, type Request, type Route } from '@playwright/test';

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
 * Elections Deep Dive, Chapters 4–5 — "Building the Ballot" and "Candidates &
 * Nominations", on a landscape tablet.
 *
 * Picks up where 12-elections-01-setup ends: Riverbend Fire Department, its
 * election settings as that part left them, and the draft annual officer
 * election it created (President, Vice President and Treasurer, Majority
 * Required with runoffs, linked to the annual meeting). Quinn Hollister, the
 * secretary, is signed in with the Secretary position's grants, which include
 * elections.manage.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - The ballot builder offers seven built-in templates
 *   (ElectionService.get_ballot_templates) plus Custom Item. Three item types
 *   exist (General Vote, Membership Approval, Officer Election) and two vote
 *   types (Approve / Deny, Candidate Selection). There is no ranks dropdown
 *   with type-ahead on an item: an officer item's position is a plain list of
 *   this election's offices that have no item yet.
 * - Every edit saves the whole ballot at once (PATCH /elections/{id} with
 *   ballot_items), so each step is asserted on the latest body.
 * - An office with no item is still on the ballot, after the items
 *   (position_ballot_items in election_service).
 * - Candidates are added from the roster or by typed name. There is no photo
 *   field and no display-order control; the order is the order of adding.
 *   An officer's candidate is accepted at once; a manager accepting for a
 *   member is labelled "Accepted by manager" and emails them.
 * - A candidate can be removed only in draft or nominations; once a vote
 *   exists, name, position and acceptance are frozen.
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

const ME_RECORD = {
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

const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-200), 10, 0));
const TODAY_STAMP = iso(zoned(zoneDay(0), 9, 30));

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

// ── The annual meeting and the draft election 12-elections-01-setup created ──

const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
const MEETING_ID = 'meeting-annual';
const MEETING = {
  id: MEETING_ID,
  organization_id: ORG_ID,
  title: 'Annual Meeting',
  meeting_type: 'annual',
  meeting_date: dayKey(MEETING_DAY),
  start_time: '19:00:00',
  end_time: '21:00:00',
  location: 'Station 1 Training Room',
  status: 'scheduled',
  created_at: STAMP,
  updated_at: STAMP,
  attendee_count: 0,
  action_item_count: 0,
};

const TITLE = `${YEAR} Annual Officer Election`;
const DESCRIPTION = 'President, vice president and treasurer, elected at the annual meeting.';
const OFFICES = ['President', 'Vice President', 'Treasurer'];
const NEW_ID = 'el-officers-new';
const PAST_ID = 'el-officers-past';
const LAST_MEETING = zoneDay(30 - 364);

interface BallotItem {
  id: string;
  type: string;
  title: string;
  description?: string;
  position?: string;
  eligible_voter_types: string[];
  vote_type: string;
  require_attendance: boolean;
  victory_condition?: string | null;
  victory_percentage?: number | null;
  eligibility_kind?: string | null;
  eligibility_rules?: unknown;
  eligibility_override_reason?: string | null;
}

/** ElectionResponse for the draft, as the create in part one stored it. */
const ELECTION = {
  id: NEW_ID,
  organization_id: ORG_ID,
  title: TITLE,
  description: DESCRIPTION,
  election_type: 'general',
  positions: OFFICES,
  ballot_items: [] as BallotItem[],
  position_eligibility: null,
  eligibility_rules: structuredClone(SETTINGS.annual_eligibility.rules),
  eligibility_override_reason: null,
  meeting_kind: 'annual',
  meeting_date: MEETING.meeting_date,
  meeting_id: MEETING_ID,
  meeting_title: MEETING.title,
  meeting_type: 'annual',
  event_id: null,
  attendees: null,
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
  enable_runoffs: true,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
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

const LIST = [
  {
    id: NEW_ID,
    title: TITLE,
    election_type: 'general',
    start_date: ELECTION.start_date,
    end_date: ELECTION.end_date,
    closed_at: null as string | null,
    status: 'draft',
    positions: OFFICES,
    total_votes: 0,
    meeting_id: MEETING_ID as string | null,
    meeting_title: MEETING.title as string | null,
    meeting_date: MEETING.meeting_date as string | null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: true,
  },
  {
    id: PAST_ID,
    title: `${YEAR - 1} Annual Officer Election`,
    election_type: 'general',
    start_date: iso(zoned(LAST_MEETING, 19, 0)),
    end_date: iso(zoned(LAST_MEETING, 21, 0)),
    closed_at: iso(zoned(LAST_MEETING, 20, 40)),
    status: 'closed',
    positions: OFFICES,
    total_votes: 102,
    meeting_id: null,
    meeting_title: null,
    meeting_date: null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: false,
  },
];

// ── Built-in ballot templates (ElectionService.get_ballot_templates) ──

const TEMPLATES = [
  {
    id: 'probationary_to_regular',
    name: 'Probationary to Regular Member',
    description: 'Vote to confirm the transition of a probationary member to regular membership.',
    type: 'membership_approval',
    vote_type: 'approval',
    eligible_voter_types: ['regular', 'life'],
    require_attendance: true,
    title_template: 'Approve {name} for Regular Membership',
    description_template: 'Vote to approve the transition of {name} from probationary to regular member status.',
  },
  {
    id: 'admin_member_acceptance',
    name: 'Accept Administrative Member',
    description: 'Vote to accept a new administrative (non-operational) member into the roster.',
    type: 'membership_approval',
    vote_type: 'approval',
    eligible_voter_types: ['all'],
    require_attendance: true,
    title_template: 'Accept {name} as Administrative Member',
    description_template: 'Vote to accept {name} into the organization as an administrative member.',
  },
  {
    id: 'officer_election',
    name: 'Officer Election',
    description: 'Elect an officer for a specific position. Only operational members vote for operational officers.',
    type: 'officer_election',
    vote_type: 'candidate_selection',
    eligible_voter_types: ['operational'],
    require_attendance: true,
    title_template: 'Election for {name}',
    description_template: 'Vote for the {name} position.',
  },
  {
    id: 'board_election',
    name: 'Board/Administrative Election',
    description: 'Elect a board or administrative position. All members may vote.',
    type: 'officer_election',
    vote_type: 'candidate_selection',
    eligible_voter_types: ['all'],
    require_attendance: true,
    title_template: 'Election for {name}',
    description_template: 'Vote for the {name} position.',
  },
  {
    id: 'general_resolution',
    name: 'General Resolution',
    description: 'A general yes/no vote on any topic. All present members can vote.',
    type: 'general_vote',
    vote_type: 'approval',
    eligible_voter_types: ['all'],
    require_attendance: true,
    title_template: '{name}',
    description_template: null,
  },
  {
    id: 'bylaw_amendment',
    name: 'Bylaw Amendment',
    description: "Vote on a proposed change to the organization's bylaws. Typically requires supermajority.",
    type: 'general_vote',
    vote_type: 'approval',
    eligible_voter_types: ['regular', 'life'],
    require_attendance: true,
    title_template: 'Bylaw Amendment: {name}',
    description_template: 'Vote on the proposed bylaw amendment regarding {name}.',
  },
  {
    id: 'budget_approval',
    name: 'Budget Approval',
    description: 'Vote to approve a budget or expenditure. All present members can vote.',
    type: 'general_vote',
    vote_type: 'approval',
    eligible_voter_types: ['all'],
    require_attendance: true,
    title_template: 'Approve {name}',
    description_template: 'Vote to approve the proposed budget/expenditure: {name}.',
  },
];

// ── The items this part builds ──

const BYLAW_TOPIC = 'Station 2 Response Area';
const PRESIDENT_ITEM = {
  type: 'officer_election',
  title: 'Election for President',
  description: 'Vote for the President position.',
  position: 'President',
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
  require_attendance: true,
};
const VICE_ITEM = {
  ...PRESIDENT_ITEM,
  title: 'Election for Vice President',
  description: 'Vote for the Vice President position.',
  position: 'Vice President',
};
const BYLAW_ITEM = {
  type: 'general_vote',
  title: `Bylaw Amendment: ${BYLAW_TOPIC}`,
  description: `Vote on the proposed bylaw amendment regarding ${BYLAW_TOPIC}.`,
  eligible_voter_types: ['regular', 'life'],
  vote_type: 'approval',
  require_attendance: true,
};
const CAMERA_TITLE = 'Purchase a thermal imaging camera';
const CAMERA_ITEM = {
  type: 'general_vote',
  title: CAMERA_TITLE,
  description: 'Up to $9,500 from the equipment reserve, for Engine 2.',
  eligible_voter_types: ['all'],
  vote_type: 'approval',
  require_attendance: true,
};
const TEMPLATE_NAME = 'Annual meeting ballot';
const SAVED_ID = '6f1c2a9e-3b4d-4e8f-9a1b-2c3d4e5f6a7b';

// ── The roster the candidate picker searches ──

const member = (n: number, id: string, first: string, last: string) => ({
  id,
  organization_id: ORG_ID,
  username: `${first[0] ?? ''}${last}`.toLowerCase(),
  email: `${first}.${last}@example.com`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  membership_number: `RFD-${String(100 + n).padStart(4, '0')}`,
  status: 'active',
  membership_type: 'active',
  rank: 'firefighter',
});

const MORALES = 'u-morales';
const ORTEGA = 'u-ortega';
const NANDA = 'u-nandakumar';
const USERS = [
  member(4, ME, SECRETARY.first, SECRETARY.last),
  member(12, MORALES, 'Dana', 'Morales'),
  member(17, 'u-tate', 'Morgan', 'Tate'),
  member(21, ORTEGA, 'Luis', 'Ortega'),
  member(23, NANDA, 'Priya', 'Nandakumar'),
  member(30, 'u-whitaker', 'Sam', 'Whitaker'),
  member(34, 'u-lindqvist', 'Casey', 'Lindqvist'),
  member(41, 'u-ames', 'Jordan', 'Ames'),
];

const STATEMENT =
  'Eight years on the board and two as vice president. I want to finish the Station 2 renovation and keep dues where they are.';

interface Candidate {
  id: string;
  election_id: string;
  user_id: string | null;
  name: string;
  position: string | null;
  statement: string | null;
  photo_url: null;
  nomination_date: string;
  nominated_by: string;
  accepted: boolean;
  accepted_on_behalf_by: string | null;
  accepted_on_behalf_at: string | null;
  is_write_in: boolean;
  display_order: number;
  created_at: string;
  updated_at: string;
}

// ── Positions and ranks, as in 12-elections-01-setup ──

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

// ── State ──

const state = {
  election: structuredClone(ELECTION),
  ballotPatches: [] as { ballot_items: BallotItem[] }[],
  saves: [] as unknown[],
  saved: [] as unknown[],
  candidates: [] as Candidate[],
  candidatePosts: [] as unknown[],
  candidatePatches: [] as { id: string; body: unknown }[],
  logo: '',
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** The id the builder gave the item with this title. */
const idOf = (title: string) => state.election.ballot_items.find((i) => i.title === title)?.id ?? '';

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

/** What update_election stores for a ballot: an item naming a kind takes its rules; empty rule keys are dropped. */
const settleItems = (items: BallotItem[]): BallotItem[] =>
  items.map((raw) => {
    const item = structuredClone(raw);
    if (item.eligibility_rules == null) {
      if (item.eligibility_kind) item.eligibility_rules = structuredClone(SETTINGS.eligibility.rules);
      item.eligibility_override_reason = null;
    }
    for (const key of ['eligibility_kind', 'eligibility_rules', 'eligibility_override_reason'] as const) {
      if (item[key] == null) delete item[key];
    }
    return item;
  });

/** Listed as list_candidates orders them: by position, then display order. */
const candidateList = () =>
  [...state.candidates].sort(
    (a, b) => (a.position ?? '').localeCompare(b.position ?? '') || a.display_order - b.display_order
  );

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();

  if (path === '' && method === 'GET') {
    const status = url.searchParams.get('status_filter');
    return json(
      route,
      LIST.filter((e) => !status || e.status === status)
    );
  }
  if (path === 'settings' && method === 'GET') return json(route, SETTINGS);
  if (path === 'templates/ballot-items' && method === 'GET') return json(route, { templates: TEMPLATES });
  if (path === 'templates/saved-ballots' && method === 'GET') return json(route, state.saved);
  if (path === 'templates/saved-ballots' && method === 'POST') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.saves.push(body);
    const saved = {
      id: SAVED_ID,
      name: body.name,
      description: null,
      ballot_items: body.ballot_items,
      voting_method: body.voting_method,
      allow_write_ins: body.allow_write_ins,
      created_by: ME,
      created_at: TODAY_STAMP,
      updated_at: TODAY_STAMP,
    };
    state.saved.push(saved);
    return json(route, saved, 201);
  }

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id !== NEW_ID) {
    if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
    state.unmocked.add(`GET /elections/${path}`);
    return route.fallback();
  }

  if (sub === '' && method === 'GET') return json(route, state.election);
  if (sub === '' && method === 'PATCH') {
    const body = request.postDataJSON() as Record<string, unknown>;
    if (Object.keys(body).join() !== 'ballot_items') return refuse(route, request, `PATCH /elections/${path}`);
    const items = body.ballot_items as BallotItem[];
    state.ballotPatches.push({ ballot_items: items });
    state.election = { ...state.election, ballot_items: settleItems(items), updated_at: TODAY_STAMP };
    return json(route, state.election);
  }
  if (sub === 'candidates' && method === 'GET') return json(route, candidateList());
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === 'candidates' && method === 'POST') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.candidatePosts.push(body);
    const created: Candidate = {
      id: `cand-${state.candidates.length + 1}`,
      election_id: NEW_ID,
      user_id: (body.user_id as string | undefined) ?? null,
      name: String(body.name),
      position: (body.position as string | undefined) ?? null,
      statement: (body.statement as string | undefined) ?? null,
      photo_url: null,
      nomination_date: TODAY_STAMP,
      nominated_by: ME,
      accepted: true,
      accepted_on_behalf_by: null,
      accepted_on_behalf_at: null,
      is_write_in: Boolean(body.is_write_in),
      display_order: Number(body.display_order ?? 0),
      created_at: TODAY_STAMP,
      updated_at: TODAY_STAMP,
    };
    state.candidates.push(created);
    return json(route, created, 201);
  }
  const candidate = /^candidates\/([^/]+)$/.exec(sub);
  if (candidate && method === 'PATCH') {
    const target = state.candidates.find((c) => c.id === candidate[1]);
    if (!target) return refuse(route, request, `/elections/${path}`);
    const body = request.postDataJSON() as { accepted?: boolean };
    state.candidatePatches.push({ id: target.id, body });
    if (typeof body.accepted === 'boolean' && body.accepted !== target.accepted) {
      // set_candidate_acceptance: an officer accepting for a member is "on behalf".
      target.accepted = body.accepted;
      const onBehalf = body.accepted && target.user_id !== null && target.user_id !== ME;
      target.accepted_on_behalf_by = onBehalf ? ME : null;
      target.accepted_on_behalf_at = onBehalf ? TODAY_STAMP : null;
      target.updated_at = TODAY_STAMP;
    }
    return json(route, target);
  }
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
  await page.route('**/api/v1/auth/me', (route) => json(route, ME_RECORD));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: new Date(Date.now() + 11 * 3_600_000).toISOString(),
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
    (route) => json(route, { meetings: [MEETING], total: 1, skip: 0, limit: 100 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  // Positions and ranks, which the page reads for its office names.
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

type Marker = { __videoTap: (x: number, y: number) => void; __videoRelease: () => void };

/** Drag one ballot card's handle onto another's, with the marker following the finger. */
async function drag(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('drag handle has no bounding box');
  const x = a.x + a.width / 2;
  const y = a.y + a.height / 2;
  const ty = b.y + b.height / 2;
  await page.evaluate(([px, py]) => (window as unknown as Marker).__videoTap(px ?? 0, py ?? 0), [x, y]);
  await page.waitForTimeout(380);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 8, { steps: 4 });
  await page.mouse.move(x, ty - 6, { steps: 24 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.evaluate(() => (window as unknown as Marker).__videoRelease());
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12-elections-02-ballot', async ({ page }) => {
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
  await mockElections(page);
  await mockPastMeetings(page, { pending: [], members: [], confirmed: [] });

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);

  await page.goto('/elections');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Elections', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
  const draft = main.getByRole('link', { name: new RegExp(`^${TITLE}`) });
  await draft.waitFor({ timeout: 15_000 });
  await expect(draft).toContainText('Draft');
  await settle(page);

  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const section = (name: RegExp) => sections.getByRole('link', { name });
  const popover = main.getByTestId('template-popover');
  const useTemplate = main.getByRole('button', { name: 'Use Template', exact: true }).first();
  const templateCard = (name: string) => popover.getByRole('button', { name: new RegExp(`^${name}`) });
  const addToBallot = (scope: Locator) => scope.getByRole('button', { name: 'Add to Ballot', exact: true });
  const card = (title: string) => main.locator('div.group').filter({ hasText: title });
  const toast = (text: string) => page.getByRole('status').filter({ hasText: text }).first();
  const lastItems = () => state.ballotPatches.at(-1)?.ballot_items ?? [];
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  /** Pick a built-in template, give it its name, and add it. */
  const addFromTemplate = async (template: string, pick: (field: Locator) => Promise<void>) => {
    await tap(page, templateCard(template));
    const field = popover.locator('#ballot-template-name');
    await field.waitFor();
    await pick(field);
  };

  await recordShots(page, '12-elections-02-ballot', async (shot) => {
    // ── Building the ballot ──

    await shot('intro', async () => {
      await page.waitForTimeout(600);
      await tap(page, draft);
      await page.waitForURL(`**/elections/${NEW_ID}`);
      await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor();
      const next = main.getByText(/^Next: add at least one candidate on the Candidates tab/);
      await next.waitFor();
      await settle(page);
      await centre(page, next);
    });

    await shot('ballot-empty', async () => {
      await tap(page, section(/^Ballot/));
      await page.waitForURL(`**/elections/${NEW_ID}/ballot`);
      await main.getByRole('heading', { name: 'No ballot items yet' }).waitFor();
      await expect(main.getByText(/Without items, the election's positions are the ballot/)).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Ballot Items (0)' })).toBeVisible();
      await settle(page);
    });

    await shot('templates', async () => {
      await tap(page, useTemplate);
      await popover.waitFor();
      for (const t of TEMPLATES) await expect(templateCard(t.name)).toBeVisible();
      await expect(popover.getByText('Your saved ballots')).toHaveCount(0);
      await page.waitForTimeout(1500);
      await centre(page, templateCard('Budget Approval'));
    });

    await shot('officer-item', async () => {
      const officer = templateCard('Officer Election');
      await centre(page, officer);
      await expect(officer).toContainText('Operational Members (Regular status only)');
      const box = await officer.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await page.waitForTimeout(1500);
      await addFromTemplate('Board/Administrative Election', async (field) => {
        await expect(popover.getByText('Position Name', { exact: true })).toBeVisible();
        await choose(page, field, 'President');
      });
      await expect(popover.getByText('Election for President', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
      await tap(page, addToBallot(popover));
      await expect
        .poll(() => lastItems())
        .toEqual([{ id: expect.stringMatching(/^item_\d+_[a-z0-9]+$/), ...PRESIDENT_ITEM }]);
      await popover.waitFor({ state: 'detached' });
      await expect(main.getByRole('heading', { name: 'Ballot Items (1)' })).toBeVisible();
    });

    await shot('one-per-office', async () => {
      await tap(page, useTemplate);
      await addFromTemplate('Board/Administrative Election', async (field) => {
        await expect(field.locator('option')).toHaveText(['Select position...', 'Vice President', 'Treasurer']);
        await page.waitForTimeout(900);
        await choose(page, field, 'Vice President');
      });
      await tap(page, addToBallot(popover));
      await expect
        .poll(() => lastItems())
        .toEqual([
          { id: idOf(PRESIDENT_ITEM.title), ...PRESIDENT_ITEM },
          { id: expect.stringMatching(/^item_/), ...VICE_ITEM },
        ]);
      await popover.waitFor({ state: 'detached' });
    });

    await shot('bylaw', async () => {
      await tap(page, useTemplate);
      await addFromTemplate('Bylaw Amendment', async (field) => {
        await expect(popover.getByText('Title / Topic', { exact: true })).toBeVisible();
        await field.pressSequentially(BYLAW_TOPIC, { delay: 50 });
      });
      await expect(popover.getByText(BYLAW_ITEM.title, { exact: true })).toBeVisible();
      await tap(page, addToBallot(popover));
      await expect
        .poll(() => lastItems())
        .toEqual([
          { id: idOf(PRESIDENT_ITEM.title), ...PRESIDENT_ITEM },
          { id: idOf(VICE_ITEM.title), ...VICE_ITEM },
          { id: expect.stringMatching(/^item_/), ...BYLAW_ITEM },
        ]);
      await popover.waitFor({ state: 'detached' });
      await centre(page, card(BYLAW_ITEM.title));
    });

    const custom = main.locator('div.card-secondary').filter({ hasText: 'Add Custom Ballot Item' });
    await shot('custom', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Item', exact: true }));
      await custom.waitFor();
      await centre(page, custom);
      await expect(addToBallot(custom)).toBeDisabled();
      const title = custom.locator('#ballot-custom-title');
      await tap(page, title);
      await title.pressSequentially(CAMERA_ITEM.title, { delay: 40 });
      await expect(addToBallot(custom)).toBeEnabled();
      const description = custom.locator('#ballot-custom-description');
      await tap(page, description);
      await description.pressSequentially(CAMERA_ITEM.description, { delay: 25 });
      const itemType = custom.locator('#ballot-custom-item-type');
      await expect(itemType).toHaveValue('general_vote');
      await expect(itemType.locator('option')).toHaveText(['General Vote', 'Membership Approval', 'Officer Election']);
      await centre(page, itemType);
    });

    await shot('custom-vote', async () => {
      const voteType = custom.locator('#ballot-custom-vote-type');
      await expect(voteType).toHaveValue('approval');
      await choose(page, voteType, 'candidate_selection');
      const position = custom.locator('#ballot-custom-position');
      await expect(position.locator('option')).toHaveText(['Select position...', 'Treasurer']);
      await page.waitForTimeout(1500);
      await choose(page, voteType, 'approval');
      await expect(position).toHaveCount(0);
      await expect(custom.locator('#ballot-custom-who-can-vote')).toHaveValue('all');
      await expect(custom.locator('#custom_require_attendance')).toBeChecked();
      await page.waitForTimeout(600);
      await tap(page, addToBallot(custom));
      await expect
        .poll(() => lastItems())
        .toEqual([
          { id: idOf(PRESIDENT_ITEM.title), ...PRESIDENT_ITEM },
          { id: idOf(VICE_ITEM.title), ...VICE_ITEM },
          { id: idOf(BYLAW_ITEM.title), ...BYLAW_ITEM },
          { id: expect.stringMatching(/^item_/), ...CAMERA_ITEM },
        ]);
      await custom.waitFor({ state: 'detached' });
    });

    await shot('cards', async () => {
      await expect(main.getByRole('heading', { name: 'Ballot Items (4)' })).toBeVisible();
      const president = card(PRESIDENT_ITEM.title);
      await centre(page, president);
      for (const tag of [
        'Officer Election',
        'Candidate Selection',
        'All Members',
        'Attendance Req.',
        'Election default',
      ]) {
        // The collapsed card keeps its edit panel in the page, whose options repeat some tags.
        await expect(president.getByText(tag, { exact: true }).first()).toBeVisible();
      }
      await expect(card(BYLAW_ITEM.title).getByText('Approve/Deny Vote', { exact: true })).toBeVisible();
      await expect(card(BYLAW_ITEM.title).getByText('Regular Members (status), Life Members (status)')).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, card(CAMERA_TITLE));
    });

    await shot('reorder', async () => {
      const handle = (title: string) => card(title).getByRole('button', { name: 'Drag to reorder' });
      await drag(page, handle(CAMERA_TITLE), handle(BYLAW_ITEM.title));
      await expect
        .poll(() => lastItems().map((i) => i.title))
        .toEqual([PRESIDENT_ITEM.title, VICE_ITEM.title, CAMERA_TITLE, BYLAW_ITEM.title]);
      expect(lastItems()).toEqual([
        { id: idOf(PRESIDENT_ITEM.title), ...PRESIDENT_ITEM },
        { id: idOf(VICE_ITEM.title), ...VICE_ITEM },
        { id: idOf(CAMERA_TITLE), ...CAMERA_ITEM },
        { id: idOf(BYLAW_ITEM.title), ...BYLAW_ITEM },
      ]);
      await expect(toast('Ballot items saved')).toBeVisible();
    });

    // ── Who votes on each item ──

    const cameraId = () => idOf(CAMERA_TITLE);
    const bylawId = () => idOf(BYLAW_ITEM.title);
    await shot('who-can-vote', async () => {
      const camera = card(CAMERA_TITLE);
      await tap(page, camera.getByRole('button', { name: 'Expand', exact: true }));
      const who = main.locator(`#ballot-item-who-can-vote-${cameraId()}`);
      await who.waitFor();
      await centre(page, who);
      await expect(who).toHaveValue('all');
      await page.waitForTimeout(1500);
      await choose(page, who, 'regular,life');
      await expect
        .poll(() => lastItems()[2])
        .toEqual({ id: cameraId(), ...CAMERA_ITEM, eligible_voter_types: ['regular', 'life'] });
    });

    await shot('attendance', async () => {
      const attendance = main.locator(`#attendance_${cameraId()}`);
      await centre(page, attendance);
      await expect(attendance).toBeChecked();
      await expect(main.locator(`label[for="attendance_${cameraId()}"]`)).toHaveText('Require meeting attendance');
      await page.waitForTimeout(1500);
    });

    await shot('item-rules', async () => {
      const bylaw = card(BYLAW_ITEM.title);
      await tap(page, bylaw.getByRole('button', { name: 'Expand', exact: true }));
      const rules = main.locator(`#ballot-item-${bylawId()}-voter-rules`);
      await rules.waitFor();
      await centre(page, rules);
      await expect(rules).toHaveValue('same');
      await expect(rules.locator('option')).toHaveText([
        'Same as the election',
        'Follow the regular business meeting rules',
        'Follow the annual meeting rules',
        'Follow the bylaws amendment rules',
        'Follow the special meeting rules',
        'Custom for this item',
      ]);
      await page.waitForTimeout(1200);
      const patchesBefore = state.ballotPatches.length;
      await choose(page, rules, 'custom');
      const reason = main.locator(`#ballot-item-${bylawId()}-voter-rules-reason`);
      await reason.waitFor();
      await centre(page, reason);
      await expect(bylaw.getByRole('button', { name: 'Save item rules', exact: true })).toBeDisabled();
      await page.waitForTimeout(1500);
      await tap(page, bylaw.getByRole('button', { name: 'Cancel', exact: true }));
      await expect(reason).toHaveCount(0);
      await expect(rules).toHaveValue('same');
      expect(state.ballotPatches.length).toBe(patchesBefore);
    });

    await shot('override', async () => {
      const bylaw = card(BYLAW_ITEM.title);
      const override = main.locator(`#override_${bylawId()}`);
      await centre(page, override);
      await expect(bylaw.getByText('Using election default:')).toContainText('Majority (>50%)');
      await tap(page, override);
      const condition = main.locator(`#ballot-item-victory-condition-${bylawId()}`);
      await expect(condition).toHaveValue('majority');
      await choose(page, condition, 'supermajority');
      await expect(main.locator(`#ballot-item-percentage-${bylawId()}`)).toHaveValue('67');
      await expect
        .poll(() => lastItems()[3])
        .toEqual({ id: bylawId(), ...BYLAW_ITEM, victory_condition: 'supermajority', victory_percentage: 67 });
      await page.waitForTimeout(600);
      await tap(page, bylaw.getByRole('button', { name: 'Collapse', exact: true }));
      await expect(bylaw.getByText('Supermajority (67%)', { exact: true })).toBeVisible();
      await centre(page, bylaw);
    });

    // ── Saved ballots ──

    await shot('save-template', async () => {
      await tap(page, main.getByRole('button', { name: 'Save as Template', exact: true }));
      const name = main.locator('#saved-ballot-template-name');
      await name.waitFor();
      await name.pressSequentially(TEMPLATE_NAME, { delay: 50 });
      await expect(
        main.getByText('Saves ballot configuration only—never candidates, voters, votes, or attendance.')
      ).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Save Template', exact: true }));
      await expect
        .poll(() => state.saves)
        .toEqual([
          {
            name: TEMPLATE_NAME,
            ballot_items: [
              { id: idOf(PRESIDENT_ITEM.title), ...PRESIDENT_ITEM },
              { id: idOf(VICE_ITEM.title), ...VICE_ITEM },
              { id: cameraId(), ...CAMERA_ITEM, eligible_voter_types: ['regular', 'life'] },
              { id: bylawId(), ...BYLAW_ITEM, victory_condition: 'supermajority', victory_percentage: 67 },
            ],
            voting_method: 'simple_majority',
            allow_write_ins: false,
          },
        ]);
      await expect(toast('Ballot template saved')).toBeVisible();
      await expect(name).toHaveCount(0);
    });

    await shot('saved-list', async () => {
      await tap(page, useTemplate);
      await popover.getByText('Your saved ballots').waitFor();
      const saved = popover.getByRole('button', { name: new RegExp(`^${TEMPLATE_NAME}`) });
      await expect(saved).toContainText('4 items · replaces current ballot');
      await expect(popover.getByRole('button', { name: `Delete saved template ${TEMPLATE_NAME}` })).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, saved);
      const row = popover.locator('div.card-secondary').filter({ hasText: TEMPLATE_NAME });
      await expect(row.getByRole('button', { name: 'Replace', exact: true })).toBeVisible();
      await page.waitForTimeout(1800);
      await tap(page, row.getByRole('button', { name: 'Cancel', exact: true }));
      await expect(row.getByRole('button', { name: 'Replace', exact: true })).toHaveCount(0);
      await tap(page, useTemplate);
      await popover.waitFor({ state: 'detached' });
    });

    // ── Candidates ──

    const form = main.locator('div.card-secondary').filter({ hasText: 'Add New Candidate' });
    const search = form.locator('#candidate-member-search');
    const pickMember = async (typed: string, name: string) => {
      await tap(page, search);
      await search.pressSequentially(typed, { delay: 70 });
      const option = form.getByRole('button', { name: new RegExp(`^${name}`) });
      await tap(page, option);
      await expect(form.getByText(`Selected: ${name}`)).toBeVisible();
    };
    const posted = (n: number, name: string, userId: string, position: string, statement?: string) => ({
      election_id: NEW_ID,
      name,
      position,
      ...(statement ? { statement } : {}),
      user_id: userId,
      is_write_in: false,
      display_order: n,
    });

    await shot('candidates-open', async () => {
      await tap(page, section(/^Candidates/));
      await page.waitForURL(`**/elections/${NEW_ID}/candidates`);
      await main.getByRole('heading', { name: 'Candidates (0)' }).waitFor();
      await tap(page, main.getByRole('button', { name: '+ Add Candidate', exact: true }));
      await form.waitFor();
      await expect(form.getByRole('button', { name: 'Add Candidate', exact: true })).toBeDisabled();
      await choose(page, form.locator('#candidate-position'), 'President');
      await tap(page, search);
      await search.pressSequentially('Mor', { delay: 90 });
      await expect(form.getByRole('button', { name: /^Dana Morales/ })).toContainText('#RFD-0112');
      await expect(form.getByRole('button', { name: /^Morgan Tate/ })).toBeVisible();
    });

    await shot('candidate-added', async () => {
      await tap(page, form.getByRole('button', { name: /^Dana Morales/ }));
      await expect(form.getByText('Selected: Dana Morales')).toBeVisible();
      const statement = form.locator('#candidate-statement');
      await tap(page, statement);
      await statement.pressSequentially(STATEMENT, { delay: 12 });
      await expect(form.getByText(`${5000 - STATEMENT.length} characters remaining`)).toBeVisible();
      await tap(page, form.getByRole('button', { name: 'Add Candidate', exact: true }));
      await expect
        .poll(() => state.candidatePosts)
        .toEqual([posted(0, 'Dana Morales', MORALES, 'President', STATEMENT)]);
      await expect(toast('Candidate added')).toBeVisible();
      await main.getByRole('heading', { name: 'Candidates (1)' }).waitFor();
      await expect(main.getByRole('button', { name: 'Accepted Dana Morales', exact: true })).toBeVisible();
    });

    await shot('more-candidates', async () => {
      const open = main.getByRole('button', { name: '+ Add Candidate', exact: true });
      await tap(page, open);
      await choose(page, form.locator('#candidate-position'), 'President');
      await pickMember('Ort', 'Luis Ortega');
      await centre(page, form.locator('#is_write_in'));
      await expect(form.locator('#candidate-name')).toHaveValue('Luis Ortega');
      await page.waitForTimeout(900);
      await tap(page, form.getByRole('button', { name: 'Add Candidate', exact: true }));
      await main.getByRole('heading', { name: 'Candidates (2)' }).waitFor();
      await tap(page, open);
      await choose(page, form.locator('#candidate-position'), 'Vice President');
      await pickMember('Nand', 'Priya Nandakumar');
      await tap(page, form.getByRole('button', { name: 'Add Candidate', exact: true }));
      await expect
        .poll(() => state.candidatePosts)
        .toEqual([
          posted(0, 'Dana Morales', MORALES, 'President', STATEMENT),
          posted(1, 'Luis Ortega', ORTEGA, 'President'),
          posted(2, 'Priya Nandakumar', NANDA, 'Vice President'),
        ]);
      await main.getByRole('heading', { name: 'Candidates (3)' }).waitFor();
      for (const group of ['President (2)', 'Vice President (1)', 'Treasurer (0)']) {
        await expect(main.getByRole('heading', { name: group, exact: true })).toBeVisible();
      }
      await centre(page, main.getByRole('heading', { name: 'Vice President (1)', exact: true }));
    });

    await shot('decline', async () => {
      const accepted = main.getByRole('button', { name: 'Accepted Luis Ortega', exact: true });
      await centre(page, accepted);
      await tap(page, accepted);
      await expect.poll(() => state.candidatePatches).toEqual([{ id: 'cand-2', body: { accepted: false } }]);
      await expect(toast('Candidate declined')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Accept on behalf of Luis Ortega', exact: true })).toHaveText(
        'Accept on their behalf'
      );
    });

    await shot('on-behalf', async () => {
      await tap(page, main.getByRole('button', { name: 'Accept on behalf of Luis Ortega', exact: true }));
      await expect
        .poll(() => state.candidatePatches)
        .toEqual([
          { id: 'cand-2', body: { accepted: false } },
          { id: 'cand-2', body: { accepted: true } },
        ]);
      await expect(toast("Accepted on Luis Ortega's behalf — they have been emailed")).toBeVisible();
      await expect(main.getByText('Accepted by manager', { exact: true })).toBeVisible();
    });

    await shot('remove', async () => {
      await tap(page, main.getByRole('button', { name: 'Remove Priya Nandakumar', exact: true }));
      const ask = page.getByRole('dialog').filter({ hasText: 'Remove Priya Nandakumar from this election?' });
      await ask.getByRole('button', { name: 'Keep it' }).waitFor();
      await page.waitForTimeout(1800);
      await tap(page, ask.getByRole('button', { name: 'Keep it' }));
      await ask.waitFor({ state: 'detached' });
      await expect(main.getByRole('heading', { name: 'Candidates (3)' })).toBeVisible();
    });

    // ── Nominations ──

    await shot('nominations', async () => {
      await tap(page, section(/^Nominations/));
      await page.waitForURL(`**/elections/${NEW_ID}/nominations`);
      const list = main.getByRole('list').filter({ hasText: 'Dana Morales' });
      await list.waitFor();
      for (const name of ['Dana Morales', 'Luis Ortega', 'Priya Nandakumar']) {
        await expect(list.getByRole('listitem').filter({ hasText: name })).toContainText('Accepted');
      }
      await expect(main.getByText('Submit a Nomination')).toHaveCount(0);
      await centre(page, list);
      await noDevOrigin();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
