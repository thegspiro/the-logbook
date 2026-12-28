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
 * Elections Deep Dive, Chapter 17 — "Ties: Ranked Choice and Motions", on a
 * landscape tablet. Riverbend Fire Department, as the earlier chapters left
 * it; Quinn Hollister, the secretary, holds the Secretary position's grants,
 * which include elections.manage.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - Election Settings → Defaults → "Ranked choice: if candidates tie for last
 *   in a round" (default_rcv_last_place_tie, #5299). The create form shows
 *   "If Candidates Tie for Last in a Round" only for Ranked Choice Voting and
 *   starts it from the department's choice (electionDefaultsFrom). Its hint
 *   says a tie between the last two follows the tie rule above it.
 * - _calculate_ranked_choice_results (#5189, #5255): a round in which every
 *   remaining candidate is level is a tie for the seat (is_tied), decided by
 *   tie_policy; anything but co_winners declares no winner. Results carry only
 *   the final round, so an eliminated candidate reads 0. A race with no
 *   ballots elects nobody. A contest's total_votes counts vote rows, one per
 *   ranking, not ballots.
 * - BallotBuilder (#5375): a ranked candidate race shows "Decided by instant
 *   runoff … cannot set its own victory condition." and no override box; an
 *   Approve/Deny item on the same ballot is never ranked and keeps it.
 * - #5368: under co_winners a tied Approve/Deny item has no winner (both rows
 *   is_tied, neither is_winner), the results read "Tie for … — the motion
 *   fails; a tied question does not carry.", and the close report
 *   (_build_results_tables) prints the tie line and "Motion failed". The
 *   certified PDF prints the tie line only. Only most_votes (or a bar of 50%
 *   or less) flags a tied motion: under a majority bar nobody qualifies and
 *   no tie is flagged, so the business meeting ballot here is plurality.
 *   This capture shows the report's plain-text lines on a card, never an
 *   email.
 *
 * Nothing is written: the create form is cancelled and discarded. Any write,
 * and any read none of this guide's routes answers, fails the run at the end.
 * Names are invented and emails are at example.com.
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

const iso = (d: Date) => d.toISOString();
/** A Python float in an f-string: 100.0 prints as "100.0", 66.67 as "66.67". */
const pyFloat = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

// ── The days ──

/** The business meeting ballot, held three weeks ago and closed that night. */
const BUSINESS_DAY = zoneDay(-21);
const BUSINESS_DRAFTED = iso(zoned(zoneDay(-35), 10, 0));
const BUSINESS_OPENED = zoned(BUSINESS_DAY, 19, 0);
const BUSINESS_END = zoned(BUSINESS_DAY, 21, 0);
const BUSINESS_CLOSED = zoned(BUSINESS_DAY, 20, 40);

/** The line officer election: drafted last week, held a week from today. */
const LINE_DRAFTED = iso(zoned(zoneDay(-6), 14, 0));
const LINE_DAY = zoneDay(7);
const LINE_OPENED = zoned(LINE_DAY, 19, 0);
const LINE_END = zoned(LINE_DAY, 21, 0);
const LINE_CLOSED = zoned(LINE_DAY, 20, 45);

/** The browser's clock: this morning, then the morning after the meeting. */
const THIS_MORNING = zoned(zoneDay(0), 10, 0);
const MORNING_AFTER = zoned(zoneDay(8), 9, 0);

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
    default_rcv_last_place_tie: 'earlier_rounds',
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

const STAMP = iso(zoned(zoneDay(-200), 10, 0));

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

const emailOf = (m: Member) => `${m.first}.${m.last}@example.com`.toLowerCase();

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

/** Every roll freezes without Jordan, an honorary member who may not vote. */
const ELIGIBLE = MEMBERS.filter((m) => m.id !== AMES).length;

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
const SECRETARY_NAME = `${SECRETARY.first} ${SECRETARY.last}`;

// ── Results, as get_election_results shapes them ──

interface CandidateRow {
  candidate_id: string;
  candidate_name: string;
  position: string;
  vote_count: number;
  percentage: number;
  is_winner: boolean;
  is_tied: boolean;
  tied_for_last: boolean;
}

const pct = (n: number, of: number) => Math.round((n / of) * 10000) / 100;
/** share_percentage: a candidate's share is cut, not rounded, to two decimals. */
const share = (n: number, of: number) => (of > 0 ? Math.floor((n * 10000) / of) / 100 : 0);

/** One row; the share is of `counted`, the ballots still counted in the final round. */
const row = (
  id: string,
  name: string,
  position: string,
  votes: number,
  counted: number,
  flags: { winner?: boolean; tied?: boolean } = {}
): CandidateRow => ({
  candidate_id: id,
  candidate_name: name,
  position,
  vote_count: votes,
  percentage: share(votes, counted),
  is_winner: flags.winner ?? false,
  is_tied: flags.tied ?? false,
  tied_for_last: false,
});

/** A contest; `rows` is the number of vote rows, one per ranking on a ranked ballot. */
const contest = (
  position: string,
  label: string | null,
  itemId: string,
  voteType: string,
  candidates: CandidateRow[],
  rows = candidates.reduce((sum, r) => sum + r.vote_count, 0)
) => ({
  position,
  label,
  ballot_item_id: itemId,
  vote_type: voteType,
  total_votes: rows,
  candidates,
  is_tie: candidates.some((r) => r.is_tied),
  is_last_place_tie: false,
  awaiting_ballot_count: false,
});

const results = (
  electionId: string,
  title: string,
  contests: ReturnType<typeof contest>[],
  voters: number,
  tiePolicy: string
) => {
  const turnout = pct(voters, ELIGIBLE);
  return {
    election_id: electionId,
    election_title: title,
    status: 'closed',
    total_votes: contests.reduce((sum, c) => sum + c.total_votes, 0),
    total_eligible_voters: ELIGIBLE,
    voter_turnout_percentage: turnout,
    results_by_position: contests,
    overall_results: [],
    quorum_met: true,
    quorum_detail: `Quorum requires 51% turnout. Actual: ${pyFloat(turnout)}% (${voters}/${ELIGIBLE}).`,
    tie_policy: tiePolicy,
    runoff_allowed: false,
    overall_runoff_allowed: false,
    voter_rule_exceptions: [],
  };
};

const ELECTION_BASE = {
  organization_id: ORG_ID,
  election_type: 'general',
  position_eligibility: null,
  eligibility_rules: structuredClone(SETTINGS.eligibility.rules),
  eligibility_override_reason: null,
  event_id: null,
  meeting_id: null,
  attendees: [],
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  seats_per_position: 1,
  results_visible_immediately: false,
  eligible_voters: null,
  victory_threshold: null,
  victory_percentage: null,
  quorum_type: 'percentage',
  quorum_value: 51,
  nomination_deadline: null,
  nominations_closed_at: null,
  ballots_must_be_resent: false,
  ballots_resend_reason: null,
  nominations_announcement: null,
  created_by: ME,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  auto_open: false,
  reminder_hours_before_close: null,
  reminder_sent_at: null,
  results_revisions: null,
  rcv_last_place_tie: 'earlier_rounds',
  meeting_kind: 'regular',
};

const candidateRecord = (
  electionId: string,
  id: string,
  user: string | null,
  name: string,
  position: string,
  order: number,
  at: string
) => ({
  id,
  election_id: electionId,
  user_id: user,
  name,
  position,
  statement: null,
  photo_url: null,
  display_order: order,
  nomination_date: at,
  nominated_by: ME,
  merged_into_candidate_id: null,
  accepted: true,
  accepted_on_behalf_by: null,
  accepted_on_behalf_at: null,
  is_write_in: false,
  created_at: at,
  updated_at: at,
});

// ── The line officer election: ranked choice, tie rule Revote at the meeting ──

const LINE_ID = '3c5e7a9b-1d2f-4a6c-8e0b-2d4f6a8c0e12';
const LINE_TITLE = 'Line Officer Election';
const SCHEDULE_TITLE = 'Adopt the revised duty crew schedule';
const LINE_ITEMS = [
  {
    id: 'item_1_captain',
    type: 'officer_election',
    title: 'Election for Captain',
    description: 'Rank the candidates for Captain in order of preference.',
    position: 'Captain',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  },
  {
    id: 'item_2_lieutenant',
    type: 'officer_election',
    title: 'Election for Lieutenant',
    description: 'Rank the candidates for Lieutenant in order of preference.',
    position: 'Lieutenant',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  },
  {
    id: 'item_3_duty_crew',
    type: 'general_vote',
    title: SCHEDULE_TITLE,
    description: 'Moves the weekend duty crew to twelve-hour blocks from the first of next month.',
    eligible_voter_types: ['all'],
    vote_type: 'approval',
    require_attendance: true,
  },
];
const [CAPTAIN_ITEM, LIEUTENANT_ITEM, SCHEDULE_ITEM] = LINE_ITEMS as [
  (typeof LINE_ITEMS)[number],
  (typeof LINE_ITEMS)[number],
  (typeof LINE_ITEMS)[number],
];

const AVERY_ROW = 'a1b2c3d4-0001-4a7b-8c9d-0e1f2a3b4c01';
const LUIS_ROW = 'a1b2c3d4-0002-4a7b-8c9d-0e1f2a3b4c02';
const SAM_ROW = 'a1b2c3d4-0003-4a7b-8c9d-0e1f2a3b4c03';
const PRIYA_ROW = 'a1b2c3d4-0004-4a7b-8c9d-0e1f2a3b4c04';
const DREW_ROW = 'a1b2c3d4-0005-4a7b-8c9d-0e1f2a3b4c05';
const CASEY_ROW = 'a1b2c3d4-0006-4a7b-8c9d-0e1f2a3b4c06';
const SCHEDULE_APPROVE = 'a1b2c3d4-0007-4a7b-8c9d-0e1f2a3b4c07';
const SCHEDULE_DENY = 'a1b2c3d4-0008-4a7b-8c9d-0e1f2a3b4c08';

const LINE_NOMINEES: [string, string, string, string][] = [
  [AVERY_ROW, BRANDT, 'Avery Brandt', 'Captain'],
  [LUIS_ROW, ORTEGA, 'Luis Ortega', 'Captain'],
  [SAM_ROW, WHITAKER, 'Sam Whitaker', 'Captain'],
  [PRIYA_ROW, NANDA, 'Priya Nandakumar', 'Lieutenant'],
  [DREW_ROW, VANCE, 'Drew Vance', 'Lieutenant'],
  [CASEY_ROW, LINDQVIST, 'Casey Lindqvist', 'Lieutenant'],
];
const lineCandidates = () =>
  LINE_NOMINEES.map(([id, user, name, position], i) =>
    candidateRecord(LINE_ID, id, user, name, position, i % 3, LINE_DRAFTED)
  );

/**
 * All ten on the roll voted. Captain, round 1: Avery 4, Luis 4, Sam 2; Sam is
 * eliminated alone, and his two voters ranked Avery and Luis second, one each.
 * Round 2: five each, every remaining candidate level, so a tie for the seat.
 * Eight voters ranked one Captain and two ranked two: twelve vote rows.
 * Lieutenant: Priya holds six of ten first choices, a majority in round 1;
 * nobody ranked a second. The schedule: seven approve, three deny.
 */
const LINE_VOTERS = 10;
const LINE_RESULTS = results(
  LINE_ID,
  LINE_TITLE,
  [
    contest(
      'Captain',
      null,
      CAPTAIN_ITEM.id,
      'candidate_selection',
      [
        row(AVERY_ROW, 'Avery Brandt', 'Captain', 5, 10, { tied: true }),
        row(LUIS_ROW, 'Luis Ortega', 'Captain', 5, 10, { tied: true }),
        row(SAM_ROW, 'Sam Whitaker', 'Captain', 0, 10),
      ],
      12
    ),
    contest('Lieutenant', null, LIEUTENANT_ITEM.id, 'candidate_selection', [
      row(PRIYA_ROW, 'Priya Nandakumar', 'Lieutenant', 6, 10, { winner: true }),
      row(DREW_ROW, 'Drew Vance', 'Lieutenant', 3, 10),
      row(CASEY_ROW, 'Casey Lindqvist', 'Lieutenant', 1, 10),
    ]),
    contest(SCHEDULE_ITEM.id, SCHEDULE_TITLE, SCHEDULE_ITEM.id, 'approval', [
      row(SCHEDULE_APPROVE, 'Approve', SCHEDULE_ITEM.id, 7, 10, { winner: true }),
      row(SCHEDULE_DENY, 'Deny', SCHEDULE_ITEM.id, 3, 10),
    ]),
  ],
  LINE_VOTERS,
  'revote'
);

const line = () => {
  const closed = state.line === 'closed';
  return {
    ...ELECTION_BASE,
    id: LINE_ID,
    title: LINE_TITLE,
    description: 'Captain and lieutenant, ranked, with the duty crew question on the same ballot.',
    positions: ['Captain', 'Lieutenant'],
    ballot_items: LINE_ITEMS,
    meeting_date: dayKey(LINE_DAY),
    start_date: iso(LINE_OPENED),
    end_date: iso(LINE_END),
    status: state.line,
    voting_method: 'ranked_choice',
    victory_condition: 'majority',
    tie_policy: 'revote',
    created_at: LINE_DRAFTED,
    updated_at: closed ? iso(LINE_CLOSED) : LINE_DRAFTED,
    closed_at: closed ? iso(LINE_CLOSED) : null,
    closed_by: closed ? ME : null,
    closed_by_name: closed ? SECRETARY_NAME : null,
    email_sent: closed,
    email_sent_at: closed ? iso(zoned(LINE_DAY, 19, 1)) : null,
    email_recipients: closed ? MEMBERS.filter((m) => m.id !== AMES).map((m) => m.id) : [],
    total_votes: closed ? LINE_RESULTS.total_votes : 0,
    total_voters: closed ? LINE_VOTERS : 0,
    voter_turnout_percentage: closed ? pct(LINE_VOTERS, ELIGIBLE) : 0,
  };
};

// ── The business meeting ballot: most votes wins, tie rule co-winners ──

const BUSINESS_ID = '4d6f8b0c-2e3a-4b7d-9f1c-3e5a7b9d1f23';
const BUSINESS_TITLE = 'Business Meeting Ballot';
const CHAIR = 'Fundraising Chair';
const BREAKFAST_TITLE = 'Fund the spring pancake breakfast';
const BUSINESS_ITEMS = [
  {
    id: 'item_1_fundraising_chair',
    type: 'officer_election',
    title: `Election for ${CHAIR}`,
    description: `Vote for the ${CHAIR} position.`,
    position: CHAIR,
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  },
  {
    id: 'item_2_pancake_breakfast',
    type: 'general_vote',
    title: BREAKFAST_TITLE,
    description: 'Up to $1,200 from the social fund for the spring pancake breakfast.',
    eligible_voter_types: ['all'],
    vote_type: 'approval',
    require_attendance: true,
  },
];
const [CHAIR_ITEM, BREAKFAST_ITEM] = BUSINESS_ITEMS as [
  (typeof BUSINESS_ITEMS)[number],
  (typeof BUSINESS_ITEMS)[number],
];

const MORGAN_ROW = 'b1c2d3e4-0001-4b8c-9d0e-1f2a3b4c5d01';
const DANA_ROW = 'b1c2d3e4-0002-4b8c-9d0e-1f2a3b4c5d02';
const BREAKFAST_APPROVE = 'b1c2d3e4-0003-4b8c-9d0e-1f2a3b4c5d03';
const BREAKFAST_DENY = 'b1c2d3e4-0004-4b8c-9d0e-1f2a3b4c5d04';

/** Eight of ten voted. Both contests split four to four. */
const BUSINESS_VOTERS = 8;
const BUSINESS_RESULTS = results(
  BUSINESS_ID,
  BUSINESS_TITLE,
  [
    // most_votes under co_winners: both tied, both seated.
    contest(CHAIR, null, CHAIR_ITEM.id, 'candidate_selection', [
      row(MORGAN_ROW, 'Morgan Tate', CHAIR, 4, 8, { winner: true, tied: true }),
      row(DANA_ROW, 'Dana Morales', CHAIR, 4, 8, { winner: true, tied: true }),
    ]),
    // A Yes/No item has no seat: the tally turns both "winners" into a tie.
    contest(BREAKFAST_ITEM.id, BREAKFAST_TITLE, BREAKFAST_ITEM.id, 'approval', [
      row(BREAKFAST_APPROVE, 'Approve', BREAKFAST_ITEM.id, 4, 8, { tied: true }),
      row(BREAKFAST_DENY, 'Deny', BREAKFAST_ITEM.id, 4, 8, { tied: true }),
    ]),
  ],
  BUSINESS_VOTERS,
  'co_winners'
);

const business = () => ({
  ...ELECTION_BASE,
  id: BUSINESS_ID,
  title: BUSINESS_TITLE,
  description: 'The fundraising chair and the pancake breakfast budget, decided at the business meeting.',
  positions: [CHAIR],
  ballot_items: BUSINESS_ITEMS,
  meeting_date: dayKey(BUSINESS_DAY),
  start_date: iso(BUSINESS_OPENED),
  end_date: iso(BUSINESS_END),
  status: 'closed',
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  tie_policy: 'co_winners',
  created_at: BUSINESS_DRAFTED,
  updated_at: iso(BUSINESS_CLOSED),
  closed_at: iso(BUSINESS_CLOSED),
  closed_by: ME,
  closed_by_name: SECRETARY_NAME,
  email_sent: true,
  email_sent_at: iso(zoned(BUSINESS_DAY, 19, 1)),
  email_recipients: MEMBERS.filter((m) => m.id !== AMES).map((m) => m.id),
  total_votes: BUSINESS_RESULTS.total_votes,
  total_voters: BUSINESS_VOTERS,
  voter_turnout_percentage: pct(BUSINESS_VOTERS, ELIGIBLE),
});
const businessCandidates = () => [
  candidateRecord(BUSINESS_ID, MORGAN_ROW, TATE, 'Morgan Tate', CHAIR, 0, BUSINESS_DRAFTED),
  candidateRecord(BUSINESS_ID, DANA_ROW, MORALES, 'Dana Morales', CHAIR, 1, BUSINESS_DRAFTED),
];

// ── State ──

const state = {
  now: THIS_MORNING,
  line: 'draft' as 'draft' | 'closed',
  previews: [] as unknown[],
  logo: '',
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

interface Listed {
  id: string;
  title: string;
  election_type: string;
  start_date: string;
  end_date: string;
  closed_at: string | null;
  status: string;
  positions: string[];
  total_votes: number;
  meeting_date: string | null;
  enable_runoffs: boolean;
}

const listItem = (e: Listed) => ({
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
  meeting_date: e.meeting_date,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  enable_runoffs: e.enable_runoffs,
});
const listItems = () => [listItem(line()), listItem(business())];

// ── Routes ──

function lineRoute(route: Route, request: Request, sub: string) {
  if (request.method() !== 'GET') return null;
  if (sub === '') return json(route, line());
  if (sub === 'candidates') return json(route, lineCandidates());
  if (sub === 'manual-ballots') return json(route, { batches: [] });
  if (sub === 'results') {
    if (state.line !== 'closed') return json(route, { detail: 'Results not available yet' }, 403);
    return json(route, LINE_RESULTS);
  }
  return null;
}

function businessRoute(route: Route, request: Request, sub: string) {
  if (request.method() !== 'GET') return null;
  if (sub === '') return json(route, business());
  if (sub === 'candidates') return json(route, businessCandidates());
  if (sub === 'manual-ballots') return json(route, { batches: [] });
  if (sub === 'results') return json(route, BUSINESS_RESULTS);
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
  if (path === 'settings' && method === 'GET') return json(route, SETTINGS);
  if (path === 'eligibility-preview' && method === 'POST') {
    state.previews.push(request.postDataJSON());
    return json(route, { eligible: ELIGIBLE, total: MEMBERS.length });
  }
  if (path === 'templates/ballot-items' && method === 'GET') return json(route, { templates: [] });
  if (path === 'templates/saved-ballots' && method === 'GET') return json(route, []);

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  const answer =
    id === LINE_ID ? lineRoute(route, request, sub) : id === BUSINESS_ID ? businessRoute(route, request, sub) : null;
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
  await page.route('**/api/v1/auth/me', (route) => json(route, ME_RECORD));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      // Measured from the browser's fixed clock, not the machine's.
      session_ends_at: new Date(state.now.getTime() + 11 * 3_600_000).toISOString(),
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
    (url) => url.pathname === '/api/v1/users' || url.pathname.startsWith('/api/v1/users/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/users\/?/, '');
      if (route.request().method() !== 'GET') return refuse(route, route.request(), `/users/${path}`);
      if (path === '') return json(route, USERS);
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
  // The election page's meeting and event lookups, and the create form's pickers.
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

// ── The card that shows the close report's lines for the tied motion ──

const esc = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The plain-text part of the results report, as _build_results_tables writes it for this item. */
const REPORT_LINES = [
  `Position: ${BREAKFAST_TITLE}`,
  '  Approve — 4 votes (50%) — TIED',
  '  Deny — 4 votes (50%) — TIED',
  '  Tie — the motion fails; a tied question does not carry',
  '  Motion failed',
];
const REPORT_TITLE = 'The results report, for the motion';

function reportHtml(): string {
  const [head = '', ...rest] = REPORT_LINES;
  const lines = rest
    .map((text, i) => {
      const strong = i >= 2;
      return `<li class="${strong ? 'strong' : ''}">${esc(text.trim())}</li>`;
    })
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(REPORT_TITLE)}</title>
<style>
  :root {
    --bg-from: #f1f5f9; --bg-via: #fef2f2; --bg-to: #f1f5f9;
    --surface: #ffffff; --border: #e2e8f0;
    --text: #0f172a; --text-2: #334155; --muted: #475569; --accent: #991b1b;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  body {
    font-family: Inter, 'DejaVu Sans', system-ui, sans-serif;
    background: linear-gradient(135deg, var(--bg-from), var(--bg-via), var(--bg-to));
    color: var(--text);
    display: flex; align-items: center; justify-content: center;
    padding: 40px;
  }
  .card {
    width: 100%; max-width: 1000px;
    background: var(--surface); border: 1px solid var(--border); border-radius: 16px;
    box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    padding: 40px 48px;
    animation: rise 0.45s ease-out both;
  }
  @keyframes rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
  .kicker {
    color: var(--accent); font-size: 17px; font-weight: 700; letter-spacing: 0.08em;
    text-transform: uppercase; margin-bottom: 10px;
  }
  h1 { font-size: 38px; font-weight: 700; line-height: 1.15; margin-bottom: 24px; }
  .item { font-size: 24px; font-weight: 700; margin-bottom: 14px; }
  ul { list-style: none; display: grid; gap: 12px; padding-left: 24px; border-left: 4px solid var(--border); }
  li { font-size: 24px; line-height: 1.4; color: var(--text-2); }
  li.strong { font-weight: 700; color: var(--text); }
  .note { margin-top: 26px; font-size: 18px; color: var(--muted); }
</style>
</head>
<body>
  <main class="card">
    <p class="kicker">${esc(`${BUSINESS_TITLE} · Results report`)}</p>
    <h1>${esc(REPORT_TITLE)}</h1>
    <p class="item">${esc(head.replace(/^Position: /, ''))}</p>
    <ul>${lines}</ul>
    <p class="note">${esc('The lines the emailed results report prints for this item. The certified results print the same tie line.')}</p>
  </main>
</body>
</html>`;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12-elections-12-ties', async ({ page }) => {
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
  await page.clock.setFixedTime(state.now);
  await mockElections(page);
  await mockPastMeetings(page, { pending: [], members: [], confirmed: [] });

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  await page.evaluate((who) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${who}`, '1'), ME);
  const devOrigin = new URL(page.url()).origin;
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await page.goto('/elections');
  const main = page.getByRole('main');
  const listed = (title: string, status: string) =>
    main.getByRole('link', { name: new RegExp(`^${title}\\s*${status}`) });
  await main.getByRole('heading', { name: 'Elections', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
  await listed(LINE_TITLE, 'Draft').waitFor({ timeout: 15_000 });
  await settle(page);

  const areaNav = main.getByRole('navigation', { name: 'Elections pages' });
  const settingsSections = main.getByRole('navigation', { name: 'Election settings sections' });
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const heading = (title: string) => main.getByRole('heading', { name: title, level: 1 });
  const create = page.getByRole('dialog', { name: 'Create New Election' });
  const field = (id: string) => create.locator(`#${id}`);
  const contestCard = (name: string) =>
    main.locator('div.rounded-lg.p-6').filter({ has: page.getByRole('heading', { name, exact: true, level: 4 }) });
  const card = (title: string) => main.locator('div.group').filter({ hasText: title });

  /** Move the browser's clock on and reload the page, off camera. */
  const later = async (now: Date, path: string, title: string) => {
    state.now = now;
    await page.clock.setFixedTime(now);
    await page.goto(path);
    await heading(title).waitFor({ timeout: 15_000 });
    await settle(page);
  };

  const defaultTie = main.locator('#election-default-rcv-last-place-tie');
  const defaultHint = main.locator('#election-default-rcv-last-place-tie-hint');
  const method = field('election-voting-method');
  const topTie = field('election-tie-policy');
  const lastTie = field('election-rcv-last-place-tie');
  const lastHint = lastTie.locator('xpath=following-sibling::p[1]');

  await recordShots(page, '12-elections-12-ties', async (shot) => {
    // ── Deciding the rule before the vote ──

    await shot('intro', async () => {
      await expect(listed(LINE_TITLE, 'Draft')).toBeVisible();
      await expect(listed(BUSINESS_TITLE, 'Closed')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, listed(LINE_TITLE, 'Draft'));
    });

    await shot('defaults', async () => {
      await tap(page, areaNav.getByRole('link', { name: 'Settings', exact: true }));
      await page.waitForURL('**/elections/settings');
      const defaults = settingsSections.getByRole('button', { name: 'Defaults', exact: true });
      await defaults.waitFor();
      await tap(page, defaults);
      await expect(main.locator('label[for="election-default-rcv-last-place-tie"]')).toHaveText(
        'Ranked choice: if candidates tie for last in a round'
      );
      await expect(defaultTie).toHaveValue('earlier_rounds');
      await expect(defaultTie.locator('option')).toHaveText([
        'Look back at earlier rounds',
        'Remove all of the tied candidates',
        'Stop the count and hold a runoff',
      ]);
      await centre(page, defaultTie);
    });

    await shot('defaults-hint', async () => {
      await expect(defaultHint).toHaveText(
        'The tied candidate with fewer votes in the most recent round that separated them is removed. If no round did, a fixed draw decides. Applies to every new ranked-choice election; an officer can change it for one election.'
      );
      await page.waitForTimeout(1500);
      await centre(page, defaultHint);
    });

    await shot('form-ranked', async () => {
      await tap(page, areaNav.getByRole('link', { name: 'All Elections', exact: true }));
      await page.waitForURL('**/elections');
      await tap(page, button('Create Election'));
      await create.getByRole('heading', { name: 'Create New Election' }).waitFor();
      // The kind's electorate count arrives after its debounce.
      await expect.poll(() => state.previews[state.previews.length - 1]).toEqual({ meeting_kind: 'regular' });
      await centre(page, method);
      await expect(method).toHaveValue('simple_majority|majority');
      await expect(lastTie).toHaveCount(0);
      await page.waitForTimeout(800);
      await choose(page, method, 'ranked_choice|majority');
      await expect(lastTie).toBeVisible();
      await expect(lastTie).toHaveValue('earlier_rounds');
      await page.waitForTimeout(600);
      await centre(page, lastTie);
    });

    await shot('form-top', async () => {
      await expect(create.locator('label[for="election-tie-policy"]')).toHaveText('If the Top Candidates Tie');
      await expect(topTie).toHaveValue('co_winners');
      await expect(topTie.locator('option')).toHaveText([
        'Declare all tied candidates winners',
        'Hold a runoff round',
        'Revote at the meeting',
        'Chair decides per bylaws',
      ]);
      await expect(
        create.getByText(
          'With any option other than co-winners, a tie is flagged in the results with no winner declared.'
        )
      ).toBeVisible();
      await centre(page, topTie);
    });

    await shot('form-last', async () => {
      await expect(create.locator('label[for="election-rcv-last-place-tie"]')).toHaveText(
        'If Candidates Tie for Last in a Round'
      );
      await centre(page, lastTie);
      await page.waitForTimeout(600);
      await choose(page, lastTie, 'eliminate_all');
      await expect(lastHint).toHaveText(
        "Every candidate tied for last is removed in that round together. Starts from the department's choice in Election Settings. A tie between the last two candidates follows the tie rule above."
      );
    });

    await shot(
      'form-stop',
      async () => {
        await page.waitForTimeout(400);
        await choose(page, lastTie, 'runoff');
        await expect(lastHint).toHaveText(
          "The count stops with no winner, and the candidates still in the count go to a runoff round. Starts from the department's choice in Election Settings. A tie between the last two candidates follows the tie rule above."
        );
        await page.waitForTimeout(1500);
        await centre(page, lastHint);
      },
      async () => {
        // Nothing is created: Cancel, and discard what was set.
        await tap(page, create.getByRole('button', { name: 'Cancel', exact: true }));
        const discard = page.getByRole('dialog', { name: 'Discard your changes?' });
        await tap(page, discard.getByRole('button', { name: 'Discard changes', exact: true }));
        await create.waitFor({ state: 'detached' });
        await later(THIS_MORNING, `/elections/${LINE_ID}/ballot`, LINE_TITLE);
      }
    );

    // ── A ranked race takes no override ──

    const captain = card(CAPTAIN_ITEM.title);
    const schedule = card(SCHEDULE_TITLE);
    await shot('ballot', async () => {
      await expect(main.getByRole('heading', { name: 'Ballot Items (3)' })).toBeVisible();
      await centre(page, captain);
      await tap(page, captain.getByRole('button', { name: 'Expand', exact: true }));
      const ranked = captain.getByText(
        'Decided by instant runoff: the candidate holding a majority of the ballots still counted wins, so this race cannot set its own victory condition.'
      );
      await ranked.waitFor();
      // The card opens with a height transition; centred mid-way, the text lands below the screen.
      await page.waitForTimeout(900);
      await expect(main.locator(`#override_${CAPTAIN_ITEM.id}`)).toHaveCount(0);
      await centre(page, ranked);
    });

    await shot(
      'ballot-motion',
      async () => {
        await tap(page, captain.getByRole('button', { name: 'Collapse', exact: true }));
        await centre(page, schedule);
        await tap(page, schedule.getByRole('button', { name: 'Expand', exact: true }));
        const override = main.locator(`#override_${SCHEDULE_ITEM.id}`);
        await override.waitFor();
        await page.waitForTimeout(900);
        await expect(override).not.toBeChecked();
        await expect(main.locator(`label[for="override_${SCHEDULE_ITEM.id}"]`)).toHaveText('Override election default');
        await centre(page, override);
        await page.waitForTimeout(1500);
      },
      async () => {
        state.line = 'closed';
        await later(MORNING_AFTER, `/elections/${LINE_ID}/results`, LINE_TITLE);
        await contestCard('Captain').waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── A tie in the final round ──

    const captainContest = contestCard('Captain');
    const lieutenantContest = contestCard('Lieutenant');
    await shot('line-closed', async () => {
      await expect(
        lieutenantContest.getByLabel('Priya Nandakumar: 6 votes, 60%, winner', { exact: true })
      ).toContainText('Winner');
      await expect(main.getByTestId('stat-grid').getByText('Majority (>50% of votes)', { exact: true })).toBeVisible();
      await centre(page, lieutenantContest);
    });

    await shot('captain', async () => {
      await expect(captainContest.getByLabel('Avery Brandt: 5 votes, 50%', { exact: true })).toBeVisible();
      await expect(captainContest.getByLabel('Luis Ortega: 5 votes, 50%', { exact: true })).toBeVisible();
      await expect(captainContest.getByLabel('Sam Whitaker: 0 votes, 0%', { exact: true })).toBeVisible();
      await centre(page, captainContest);
    });

    const captainAlert = captainContest.getByRole('alert');
    await shot(
      'captain-tie',
      async () => {
        await expect(captainAlert).toHaveText(
          'Unresolved tie for Captain — no winner is declared. Resolution: the department re-votes at the meeting.'
        );
        await expect(captainContest.getByText('Tied', { exact: true })).toHaveCount(2);
        await expect(captainContest.getByText('Winner', { exact: true })).toHaveCount(0);
        await page.waitForTimeout(1200);
        await centre(page, captainAlert);
      },
      async () => {
        await page.goto(`/elections/${BUSINESS_ID}/results`);
        await heading(BUSINESS_TITLE).waitFor({ timeout: 15_000 });
        await contestCard(CHAIR).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── A tied motion fails ──

    const chairContest = contestCard(CHAIR);
    const breakfastContest = contestCard(BREAKFAST_TITLE);
    await shot('chair-tie', async () => {
      await expect(main.getByTestId('stat-grid').getByText('Most Votes (Plurality)', { exact: true })).toBeVisible();
      await expect(chairContest.getByText('Co-winner (tie)', { exact: true })).toHaveCount(2);
      await expect(chairContest.getByRole('alert')).toHaveText(
        `Tie for ${CHAIR} — the tied candidates are declared co-winners per the election's tie policy.`
      );
      await centre(page, chairContest);
    });

    await shot('motion-tie', async () => {
      const alert = breakfastContest.getByRole('alert');
      await expect(alert).toHaveText(`Tie for ${BREAKFAST_TITLE} — the motion fails; a tied question does not carry.`);
      await expect(breakfastContest.getByLabel('Approve: 4 votes, 50%', { exact: true })).toContainText('Tied');
      await expect(breakfastContest.getByLabel('Deny: 4 votes, 50%', { exact: true })).toContainText('Tied');
      await expect(breakfastContest.getByText('Winner', { exact: true })).toHaveCount(0);
      await centre(page, breakfastContest);
      await noDevOrigin();
    });

    await shot(
      'report',
      async () => {
        await page.setContent(reportHtml());
        await page.evaluate(() => document.fonts.ready);
        await expect(page.getByRole('heading', { name: REPORT_TITLE, level: 1, exact: true })).toBeVisible();
        await expect(page.getByText('Motion failed', { exact: true })).toBeVisible();
        // A card taller than the screen would hide its last rows.
        const overflow = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
        expect(overflow).toBe(false);
      },
      async () => {
        await page.goto('/elections');
        await listed(LINE_TITLE, 'Closed').waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
