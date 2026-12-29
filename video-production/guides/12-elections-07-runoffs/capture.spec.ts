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
 * Elections Deep Dive, Chapter 12 — "Runoffs", on a landscape tablet.
 *
 * Picks up where 12-elections-06-results ends: Riverbend Fire Department's
 * annual officer election closed at 7:40 PM with results and needed no
 * runoff. The trustee election, invented for this chapter, was held at the
 * same meeting with runoffs on (Top Two, three rounds): Sam Whitaker, Drew
 * Vance and Morgan Tate ran, and the same five members voted, two, two and
 * one. Quinn Hollister, the secretary, holds the Secretary position's grants.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - Runoff settings exist only on the Create Election form; the election's
 *   page neither shows nor edits them afterwards.
 * - _declare_seat_winners: a majority is total // 2 + 1. Under it, two
 *   leaders level below the bar are not flagged as tied (only qualifiers
 *   tie), so the runoff description says no one reached the required votes.
 * - _check_and_create_runoff: each candidate race with no winner (no
 *   majority, or a tie under any policy but co_winners; not a failed quorum) is
 *   re-run; approval items never are, and a race needs more candidates than
 *   seats. The child is a draft titled "<base> - Runoff Round N", starting an
 *   hour after the close and lasting a day, with write-ins off, a fresh
 *   salt, and the parent's rules, overrides and meeting link. Nothing is
 *   emailed. The check runs while runoff_round < max_runoff_rounds.
 * - open_election freezes a roll for the runoff and clamps a later start.
 * - Nothing on the page tells the officer a runoff was drafted except the
 *   Multi-Stage Election Chain on the Overview.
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
const SECRETARY_NAME = `${SECRETARY.first} ${SECRETARY.last}`;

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
const STAMP = iso(zoned(zoneDay(-200), 10, 0));

// ── Meeting night ──

const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
const OPENED = zoned(MEETING_DAY, 18, 40);
const SENT = zoned(MEETING_DAY, 18, 41);
const END = zoned(MEETING_DAY, 21, 0);
const OFFICER_CLOSED = iso(zoned(MEETING_DAY, 19, 40));
/** The browser's clock until the runoff has been sent: five minutes after the officer election closed. */
const NOW = zoned(MEETING_DAY, 19, 45);
const NOW_STAMP = iso(NOW);
/** Where the drafted runoff starts and ends: an hour after the close, for a day. */
const DRAFT_START = zoned(MEETING_DAY, 20, 45);
const DRAFT_END = zoned(zoneDay(31), 20, 45);
/** The floor vote's window: Start Now, then fifteen minutes. */
const FLOOR_END = zoned(MEETING_DAY, 20, 0);
/** The browser's clock when the runoff closes. */
const LATER = zoned(MEETING_DAY, 19, 58);
const LATER_STAMP = iso(LATER);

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

/** POST /elections/eligibility-preview, as the create form counts its electorate. */
const PREVIEW = { eligible: 9, total: 11 };

// ── The create form's pickers, as in 12-elections-01-setup ──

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

// ── The members, as 12-elections-03-voters left them ──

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
const nameOf = (m: Member) => `${m.first} ${m.last}`;
const emailOf = (m: Member) => `${m.first}.${m.last}@example.com`.toLowerCase();

/** The /users list the candidate picker reads. */
const USERS = MEMBERS.map((m) => ({
  id: m.id,
  organization_id: ORG_ID,
  username: `${m.first[0] ?? ''}${m.last}`.toLowerCase(),
  email: emailOf(m),
  first_name: m.first,
  last_name: m.last,
  full_name: nameOf(m),
  membership_number: `RFD-${String(100 + m.n).padStart(4, '0')}`,
  status: 'active',
  membership_type: m.type,
  rank: 'firefighter',
}));

/** Every active member but Jordan Ames (honorary) and Avery Brandt (not checked in): the roll frozen at opening. */
const FROZEN = [GRANT, ME, LINDQVIST, MORALES, NANDA, ORTEGA, TATE, VANCE, WHITAKER];
const ELIGIBLE = FROZEN.length;
const HONORARY = 'Honorary members may not vote';
const OFF_ROLL = 'Not on the voter roll frozen when the election opened';
const SKIPPED = [
  { user_id: AMES, name: 'Jordan Ames', reason: HONORARY },
  { user_id: BRANDT, name: 'Avery Brandt', reason: OFF_ROLL },
];
/** The trustee race's voters: the five who voted on the officer election. */
const VOTED = [VANCE, LINDQVIST, TATE, MORALES, ORTEGA];
/** The runoff's: those five and Riley Grant. */
const RUNOFF_VOTED = [...VOTED, GRANT];

const pct = (n: number, of: number) => Math.round((n / of) * 10000) / 100;
/** share_percentage: a candidate's share is cut, not rounded, to two decimals. */
const share = (n: number, of: number) => Math.floor((n * 10000) / of) / 100;
const TURNOUT = pct(VOTED.length, ELIGIBLE);
const RUNOFF_TURNOUT = pct(RUNOFF_VOTED.length, ELIGIBLE);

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

// ── The meeting, and the elections held at it ──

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

const OFFICER_ID = '6f1d2c3b-8a4e-4b7f-9c21-0e5d7a9b3c11';
const OFFICER_TITLE = `${YEAR} Annual Officer Election`;
const SPECIAL_ID = '9b2e4c6a-1d3f-4a5b-8c7d-2e4f6a8b0c21';
const SPECIAL_TITLE = 'Special Election: Station 2 Lieutenant';
const SPECIAL_DAY = zoneDay(-20);

const TRUSTEE_ID = '3c5e7a9b-2d4f-4b6a-8c1e-5f7a9b2d4c31';
const TRUSTEE_TITLE = `${YEAR} Trustee Election`;
const RUNOFF_ID = '4d6f8b0c-3e5a-4c7b-9d2f-6a8b0c3e5d41';
const RUNOFF_TITLE = `${TRUSTEE_TITLE} - Runoff Round 1`;
const RUNOFF_DESCRIPTION = `Runoff election for ${TRUSTEE_TITLE}. No candidate received the required votes in the previous round.`;

const TRUSTEE_ITEM = {
  id: 'item_1_trustee',
  type: 'officer_election',
  title: 'Election for Trustee',
  description: 'Vote for the Trustee position.',
  position: 'Trustee',
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
  require_attendance: true,
};

const SAM_STATEMENT = 'Six years on the budget committee. I want a five-year plan for the apparatus fund.';
const DREW_STATEMENT = 'Life member and retired captain. I will keep the station fund audited every year.';

/** CandidateResponse rows, as the secretary's candidate list reads them. */
const candidate = (
  electionId: string,
  id: string,
  userId: string,
  name: string,
  order: number,
  statement: string | null
) => ({
  id,
  election_id: electionId,
  user_id: userId,
  name,
  position: 'Trustee',
  statement,
  photo_url: null,
  display_order: order,
  nomination_date: STAMP,
  nominated_by: ME,
  accepted_on_behalf_by: null,
  accepted_on_behalf_at: null,
  merged_into_candidate_id: null,
  accepted: true,
  is_write_in: false,
  created_at: STAMP,
  updated_at: STAMP,
});
const SAM_ID = 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c51';
const DREW_ID = 'b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d52';
const MORGAN_ID = 'c3d4e5f6-7a8b-4c9d-8e1f-2a3b4c5d6e53';
const TRUSTEE_CANDIDATES = [
  candidate(TRUSTEE_ID, SAM_ID, WHITAKER, 'Sam Whitaker', 0, SAM_STATEMENT),
  candidate(TRUSTEE_ID, DREW_ID, VANCE, 'Drew Vance', 1, DREW_STATEMENT),
  candidate(TRUSTEE_ID, MORGAN_ID, TATE, 'Morgan Tate', 2, null),
];
/** The runoff's own rows: the top two, re-created with their statements and ballot order. */
const RUNOFF_SAM = 'd4e5f6a7-8b9c-4d0e-9f2a-3b4c5d6e7f61';
const RUNOFF_DREW = 'e5f6a7b8-9c0d-4e1f-8a3b-4c5d6e7f8a62';
const RUNOFF_CANDIDATES = [
  { ...candidate(RUNOFF_ID, RUNOFF_SAM, WHITAKER, 'Sam Whitaker', 0, SAM_STATEMENT), nomination_date: NOW_STAMP },
  { ...candidate(RUNOFF_ID, RUNOFF_DREW, VANCE, 'Drew Vance', 1, DREW_STATEMENT), nomination_date: NOW_STAMP },
];

// ── The tallies, as get_election_results computes them ──

const majority = (n: number, total: number) => n >= Math.floor(total / 2) + 1;

const trusteeContest = (rows: [string, string, number][]) => {
  const total = rows.reduce((sum, [, , n]) => sum + n, 0);
  return {
    position: 'Trustee',
    label: null,
    ballot_item_id: TRUSTEE_ITEM.id,
    vote_type: 'candidate_selection',
    total_votes: total,
    candidates: rows.map(([id, name, n]) => ({
      candidate_id: id,
      candidate_name: name,
      position: 'Trustee',
      vote_count: n,
      percentage: share(n, total),
      is_winner: majority(n, total),
      is_tied: false,
    })),
    is_tie: false,
  };
};

/** Sam two, Drew two, Morgan one: nobody reaches three of five. */
const TRUSTEE_CONTEST = trusteeContest([
  [SAM_ID, 'Sam Whitaker', 2],
  [DREW_ID, 'Drew Vance', 2],
  [MORGAN_ID, 'Morgan Tate', 1],
]);
/** Drew four, Sam two: a majority of six. */
const RUNOFF_CONTEST = trusteeContest([
  [RUNOFF_DREW, 'Drew Vance', 4],
  [RUNOFF_SAM, 'Sam Whitaker', 2],
]);

const results = (id: string, title: string, contest: typeof TRUSTEE_CONTEST, voters: number, turnout: number) => ({
  election_id: id,
  election_title: title,
  status: 'closed',
  total_votes: contest.total_votes,
  total_eligible_voters: ELIGIBLE,
  voter_turnout_percentage: turnout,
  results_by_position: [contest],
  overall_results: [],
  quorum_met: true,
  quorum_detail: `Quorum requires 51% turnout. Actual: ${turnout}% (${voters}/${ELIGIBLE}).`,
  tie_policy: 'co_winners',
  voter_rule_exceptions: [],
});
const TRUSTEE_RESULTS = results(TRUSTEE_ID, TRUSTEE_TITLE, TRUSTEE_CONTEST, VOTED.length, TURNOUT);
const RUNOFF_RESULTS = results(RUNOFF_ID, RUNOFF_TITLE, RUNOFF_CONTEST, RUNOFF_VOTED.length, RUNOFF_TURNOUT);

// ── State ──

type Status = 'draft' | 'open' | 'closed';

const state = {
  trustee: 'open' as Status,
  trusteeClosedAt: null as string | null,
  runoff: null as null | {
    status: Status;
    start: string;
    end: string;
    closedAt: string | null;
    sentAt: string | null;
    voted: number;
  },
  previews: [] as unknown[],
  closes: [] as { id: string; body: string | null }[],
  patches: [] as unknown[],
  opens: [] as (string | null)[],
  sends: [] as unknown[],
  jobPolls: 0,
  resultsReads: [] as string[],
  logo: '',
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

const BASE = {
  organization_id: ORG_ID,
  election_type: 'general',
  position_eligibility: null,
  eligibility_rules: structuredClone(SETTINGS.annual_eligibility.rules),
  eligibility_override_reason: null,
  event_id: null,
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
  nomination_deadline: null,
  nominations_closed_at: null,
  ballots_must_be_resent: false,
  ballots_resend_reason: null,
  nominations_announcement: null,
  tie_policy: 'co_winners',
  created_by: ME,
  results_revisions: null,
  created_at: STAMP,
  positions: ['Trustee'],
  ballot_items: [TRUSTEE_ITEM],
  meeting_kind: 'annual',
  meeting_date: MEETING.meeting_date,
  meeting_id: MEETING_ID,
  meeting_title: MEETING.title,
  meeting_type: 'annual',
  attendees: [],
  reminder_sent_at: null,
};

/** ElectionResponse for the trustee election, as its manager reads it. */
function trustee() {
  const closed = state.trustee === 'closed';
  return {
    ...BASE,
    id: TRUSTEE_ID,
    title: TRUSTEE_TITLE,
    description: 'One seat on the board of trustees, elected at the annual meeting.',
    start_date: iso(OPENED),
    end_date: iso(END),
    status: state.trustee,
    closed_at: state.trusteeClosedAt,
    closed_by: closed ? ME : null,
    closed_by_name: closed ? SECRETARY_NAME : null,
    updated_at: state.trusteeClosedAt ?? iso(OPENED),
    email_sent: true,
    email_sent_at: iso(SENT),
    email_recipients: FROZEN,
    total_votes: TRUSTEE_CONTEST.total_votes,
    total_voters: VOTED.length,
    voter_turnout_percentage: TURNOUT,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
  };
}

/** ElectionResponse for the drafted runoff (_check_and_create_runoff), as it moves on. */
function runoff() {
  const r = state.runoff;
  if (!r) throw new Error('no runoff yet');
  const closed = r.status === 'closed';
  return {
    ...BASE,
    id: RUNOFF_ID,
    title: RUNOFF_TITLE,
    description: RUNOFF_DESCRIPTION,
    start_date: r.start,
    end_date: r.end,
    status: r.status,
    closed_at: r.closedAt,
    closed_by: closed ? ME : null,
    closed_by_name: closed ? SECRETARY_NAME : null,
    updated_at: r.closedAt ?? r.sentAt ?? NOW_STAMP,
    email_sent: r.sentAt !== null,
    email_sent_at: r.sentAt,
    email_recipients: r.sentAt ? FROZEN : null,
    total_votes: r.voted,
    total_voters: r.voted,
    voter_turnout_percentage: pct(r.voted, ELIGIBLE),
    is_runoff: true,
    parent_election_id: TRUSTEE_ID,
    runoff_round: 1,
  };
}

/** The elections as the list reads them, newest first. */
function listItems() {
  const item = (
    id: string,
    title: string,
    status: Status,
    start: string,
    end: string,
    closedAt: string | null,
    votes: number,
    meeting: boolean,
    runoff: { parent: string; round: number } | null,
    positions: string[],
    runoffs: boolean
  ) => ({
    id,
    title,
    election_type: 'general',
    start_date: start,
    end_date: end,
    closed_at: closedAt,
    status,
    positions,
    total_votes: votes,
    meeting_id: meeting ? MEETING_ID : null,
    meeting_title: meeting ? MEETING.title : null,
    meeting_date: meeting ? MEETING.meeting_date : null,
    is_runoff: runoff !== null,
    parent_election_id: runoff?.parent ?? null,
    runoff_round: runoff?.round ?? 0,
    enable_runoffs: runoffs,
  });
  const r = state.runoff;
  return [
    ...(r
      ? [
          item(
            RUNOFF_ID,
            RUNOFF_TITLE,
            r.status,
            r.start,
            r.end,
            r.closedAt,
            r.voted,
            true,
            { parent: TRUSTEE_ID, round: 1 },
            ['Trustee'],
            true
          ),
        ]
      : []),
    item(
      TRUSTEE_ID,
      TRUSTEE_TITLE,
      state.trustee,
      iso(OPENED),
      iso(END),
      state.trusteeClosedAt,
      TRUSTEE_CONTEST.total_votes,
      true,
      null,
      ['Trustee'],
      true
    ),
    item(
      OFFICER_ID,
      OFFICER_TITLE,
      'closed',
      iso(OPENED),
      iso(END),
      OFFICER_CLOSED,
      18,
      true,
      null,
      ['President', 'Vice President', 'Treasurer'],
      true
    ),
    item(
      SPECIAL_ID,
      SPECIAL_TITLE,
      'closed',
      iso(zoned(SPECIAL_DAY, 19, 0)),
      iso(zoned(SPECIAL_DAY, 21, 0)),
      iso(zoned(SPECIAL_DAY, 20, 15)),
      3,
      false,
      null,
      ['Lieutenant'],
      false
    ),
  ];
}

/** The runoff's ballot send, as BallotSendJobResponse reports it. */
function sendJob(status: 'queued' | 'running' | 'completed') {
  return {
    id: 'job-runoff-ballots',
    election_id: RUNOFF_ID,
    kind: 'ballots',
    status,
    created_at: NOW_STAMP,
    started_at: status === 'queued' ? null : NOW_STAMP,
    finished_at: status === 'completed' ? NOW_STAMP : null,
    result:
      status === 'completed'
        ? {
            success: true,
            recipients_count: FROZEN.length,
            failed_count: 0,
            skipped_count: SKIPPED.length,
            skipped_details: SKIPPED,
            message: `Ballot emails sent to ${FROZEN.length} recipient(s). ${SKIPPED.length} skipped (1: ${HONORARY}; 1: ${OFF_ROLL}). Eligibility summary emailed to you`,
          }
        : null,
    error: null,
  };
}

// ── Routes ──

function trusteeRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (sub === '' && method === 'GET') return json(route, trustee());
  if (sub === 'candidates' && method === 'GET') return json(route, TRUSTEE_CANDIDATES);
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === 'results' && method === 'GET') {
    state.resultsReads.push(`trustee:${state.trustee}`);
    if (state.trustee !== 'closed') return json(route, { detail: 'Results not available yet' }, 403);
    return json(route, TRUSTEE_RESULTS);
  }
  if (sub === 'close' && method === 'POST') {
    state.closes.push({ id: TRUSTEE_ID, body: request.postData() });
    if (state.trustee !== 'open') return refuse(route, request, `/elections/${TRUSTEE_ID}/close`);
    state.trustee = 'closed';
    state.trusteeClosedAt = NOW_STAMP;
    // No majority, runoffs on, round 0 of 3: the runoff is drafted at close.
    state.runoff = {
      status: 'draft',
      start: iso(DRAFT_START),
      end: iso(DRAFT_END),
      closedAt: null,
      sentAt: null,
      voted: 0,
    };
    return json(route, trustee());
  }
  return null;
}

function runoffRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  const r = state.runoff;
  if (!r) return null;
  if (sub === '' && method === 'GET') return json(route, runoff());
  if (sub === 'candidates' && method === 'GET') return json(route, RUNOFF_CANDIDATES);
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === '' && method === 'PATCH') {
    const body = request.postDataJSON() as { start_date: string; end_date: string };
    state.patches.push(body);
    if (r.status !== 'draft') return refuse(route, request, `/elections/${RUNOFF_ID}`);
    r.start = body.start_date;
    r.end = body.end_date;
    return json(route, runoff());
  }
  if (sub === 'open' && method === 'POST') {
    state.opens.push(request.postData());
    if (r.status !== 'draft') return refuse(route, request, `/elections/${RUNOFF_ID}/open`);
    r.status = 'open';
    return json(route, runoff());
  }
  if (sub === 'ballot-send-jobs' && method === 'POST') {
    state.sends.push(request.postDataJSON());
    return json(route, sendJob('queued'), 202);
  }
  if (sub === 'ballot-send-jobs/job-runoff-ballots' && method === 'GET') {
    state.jobPolls += 1;
    if (state.jobPolls === 1) return json(route, sendJob('running'));
    r.sentAt = NOW_STAMP;
    return json(route, sendJob('completed'));
  }
  if (sub === 'results' && method === 'GET') {
    state.resultsReads.push(`runoff:${r.status}`);
    if (r.status !== 'closed') return json(route, { detail: 'Results not available yet' }, 403);
    return json(route, RUNOFF_RESULTS);
  }
  if (sub === 'close' && method === 'POST') {
    state.closes.push({ id: RUNOFF_ID, body: request.postData() });
    if (r.status !== 'open') return refuse(route, request, `/elections/${RUNOFF_ID}/close`);
    r.status = 'closed';
    r.closedAt = LATER_STAMP;
    return json(route, runoff());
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
  if (path === 'settings' && method === 'GET') return json(route, SETTINGS);
  if (path === 'eligibility-preview' && method === 'POST') {
    state.previews.push(request.postDataJSON());
    return json(route, PREVIEW);
  }

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  const answer =
    id === TRUSTEE_ID ? trusteeRoute(route, request, sub) : id === RUNOFF_ID ? runoffRoute(route, request, sub) : null;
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
    (route) => json(route, { meetings: [MEETING], total: 1, skip: 0, limit: 100 })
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12-elections-07-runoffs', async ({ page }) => {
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
  // 7:45 PM on meeting night. Timers still run.
  await page.clock.setFixedTime(NOW);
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
  await listed(TRUSTEE_TITLE, 'Open').waitFor({ timeout: 15_000 });
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Create New Election' });
  const field = (id: string) => dialog.locator(`#${id}`);
  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const section = (name: string) => sections.getByRole('link', { name: new RegExp(`^${name}`) });
  const toast = (text: string) => page.getByRole('status').filter({ hasText: text }).first();
  const facts = main.locator('dl').first();
  const chain = main
    .locator('div.rounded-lg.p-4')
    .filter({ has: page.getByRole('heading', { name: 'Multi-Stage Election Chain' }) });
  const node = (label: string) => chain.getByRole('link').filter({ hasText: label });
  const contestCard = (name: string) =>
    main.locator('div.rounded-lg.p-6').filter({ has: page.getByRole('heading', { name, exact: true, level: 4 }) });
  const row = (label: string) => main.getByLabel(label, { exact: true });
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };

  await recordShots(page, '12-elections-07-runoffs', async (shot) => {
    // ── Runoff settings ──

    await shot('intro', async () => {
      await expect(listed(OFFICER_TITLE, 'Closed')).toContainText('18 votes');
      await expect(listed(TRUSTEE_TITLE, 'Open')).toContainText('5 votes');
      await page.waitForTimeout(1500);
      await centre(page, listed(TRUSTEE_TITLE, 'Open'));
    });

    await shot('form', async () => {
      await tap(page, main.getByRole('button', { name: 'Create Election', exact: true }));
      await dialog.getByRole('heading', { name: 'Create New Election' }).waitFor();
      // The kind's electorate count arrives after its debounce.
      await expect.poll(() => state.previews.at(-1)).toEqual({ meeting_kind: 'regular' });
      await expect(field('election-voting-method')).toHaveValue('simple_majority|majority');
      const runoffs = field('election-enable-runoffs');
      await centre(page, runoffs);
      await expect(runoffs).not.toBeChecked();
      await expect(field('election-runoff-type')).toHaveCount(0);
      await expect(dialog.locator('#election-enable-runoffs-help')).toHaveText(
        'If no candidate meets the winning rule when voting closes, a runoff election is created automatically.'
      );
    });

    await shot('enable', async () => {
      const runoffs = field('election-enable-runoffs');
      await tap(page, runoffs);
      await expect(runoffs).toBeChecked();
      await expect(field('election-runoff-type')).toBeVisible();
      await expect(field('election-max-runoff-rounds')).toBeVisible();
      await centre(page, field('election-max-runoff-rounds'));
    });

    await shot('runoff-type', async () => {
      const type = field('election-runoff-type');
      await expect(type).toHaveValue('top_two');
      await expect(type.locator('option')).toHaveText([
        'Top Two (top 2 candidates advance)',
        'Eliminate Lowest (remove lowest, others continue)',
      ]);
      await expect(
        dialog.getByText('Who moves on to the runoff when no candidate meets the winning condition')
      ).toBeVisible();
      await page.waitForTimeout(1500);
      await choose(page, type, 'eliminate_lowest');
      await expect(type).toHaveValue('eliminate_lowest');
      await page.waitForTimeout(1800);
      await choose(page, type, 'top_two');
      await expect(type).toHaveValue('top_two');
    });

    await shot('rounds', async () => {
      const rounds = field('election-max-runoff-rounds');
      await expect(rounds).toHaveValue('3');
      await expect(rounds).toHaveAttribute('min', '1');
      await expect(rounds).toHaveAttribute('max', '10');
      await expect(dialog.getByText('No more runoffs are created after this many rounds')).toBeVisible();
      await tap(page, rounds);
      await page.waitForTimeout(1200);
    });

    await shot(
      'ties',
      async () => {
        const ties = field('election-tie-policy');
        await centre(page, ties);
        await expect(ties).toHaveValue('co_winners');
        await expect(ties.locator('option')).toHaveText([
          'Declare all tied candidates winners',
          'Hold a runoff round',
          'Revote at the meeting',
          'Chair decides per bylaws',
        ]);
        await expect(
          dialog.getByText(
            'With any option other than co-winners, a tie is flagged in the results with no winner declared.'
          )
        ).toBeVisible();
        await page.waitForTimeout(1500);
        await choose(page, ties, 'runoff');
        await page.waitForTimeout(1500);
        await choose(page, ties, 'co_winners');
      },
      async () => {
        // Nothing is created: Cancel, and discard the ticked box.
        await tap(page, dialog.getByRole('button', { name: 'Cancel', exact: true }));
        const discard = page.getByRole('dialog', { name: 'Discard your changes?' });
        await tap(page, discard.getByRole('button', { name: 'Discard changes', exact: true }));
        await dialog.waitFor({ state: 'detached' });
        await page.goto(`/elections/${TRUSTEE_ID}`);
        await main.getByRole('heading', { name: TRUSTEE_TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await main.getByRole('button', { name: 'Close Election', exact: true }).waitFor();
        await settle(page);
      }
    );

    // ── When a runoff is drafted ──

    await shot('trustee', async () => {
      await expect(facts).toContainText('Voting closes');
      await expect(facts).toContainText(`${VOTED.length} voted · ${TURNOUT}%`);
      await expect(facts).toContainText('Majority (>50% of votes)');
      // The election's page has no runoff setting to show.
      await expect(main.getByText(/Runoff/)).toHaveCount(0);
      await page.waitForTimeout(1200);
      await tap(page, section('Candidates'));
      await main.getByText(SAM_STATEMENT).waitFor();
      await expect(main.getByText('Drew Vance', { exact: true })).toBeVisible();
      await expect(main.getByText('Morgan Tate', { exact: true })).toBeVisible();
    });

    const confirm = page.getByRole('dialog', { name: 'Close election' });
    await shot('close', async () => {
      await tap(page, main.getByRole('button', { name: 'Close Election', exact: true }));
      await confirm.waitFor();
      await expect(confirm).toContainText('Close this election? Voting ends immediately.');
      await page.waitForTimeout(1500);
      await tap(page, confirm.getByRole('button', { name: 'Close election', exact: true }));
      await expect.poll(() => state.closes).toEqual([{ id: TRUSTEE_ID, body: null }]);
      await expect(toast('Election closed')).toBeVisible();
      await page.waitForURL(`**/elections/${TRUSTEE_ID}/results`);
      await main.getByRole('heading', { name: 'Election Summary' }).waitFor();
    });

    await shot('no-majority', async () => {
      const card = contestCard('Trustee');
      await expect(card).toContainText('5 votes');
      await expect(row('Sam Whitaker: 2 votes, 40%')).toBeVisible();
      await expect(row('Drew Vance: 2 votes, 40%')).toBeVisible();
      await expect(row('Morgan Tate: 1 vote, 20%')).toBeVisible();
      await expect(card).not.toContainText('Winner');
      await expect(card).not.toContainText('Tie');
      await centre(page, card);
    });

    await shot('which', async () => {
      const banner = main
        .locator('div.rounded-lg.border.p-4')
        .filter({ has: page.getByText('Quorum Met', { exact: true }) });
      await expect(banner).toContainText(TRUSTEE_RESULTS.quorum_detail);
      await centre(page, banner);
      await page.waitForTimeout(1500);
      await centre(page, contestCard('Trustee'));
    });

    await shot('chain', async () => {
      await toastsGone();
      await tap(page, section('Overview'));
      await page.waitForURL(`**/elections/${TRUSTEE_ID}`);
      await chain.waitFor();
      await centre(page, chain);
      const original = node('Original');
      await expect(original).toHaveAttribute('aria-current', 'page');
      await expect(original).toContainText('Closed · 5 votes');
      const round = node('Runoff 1');
      await expect(round).toContainText('Draft');
      await expect(round).not.toContainText('vote');
      expect(state.sends).toEqual([]);
    });

    // ── The runoff election ──

    await shot('runoff-page', async () => {
      await tap(page, node('Runoff 1'));
      await page.waitForURL(`**/elections/${RUNOFF_ID}`);
      await main.getByRole('heading', { name: RUNOFF_TITLE, level: 1 }).waitFor({ timeout: 15_000 });
      await expect(main.getByRole('link', { name: '← View original election', exact: true })).toHaveAttribute(
        'href',
        `/elections/${TRUSTEE_ID}`
      );
      await expect(main.getByText(RUNOFF_DESCRIPTION, { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Open Election', exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, main.getByText(RUNOFF_DESCRIPTION, { exact: true }));
    });

    await shot(
      'carried',
      async () => {
        await tap(page, section('Candidates'));
        await main.getByText(SAM_STATEMENT).waitFor();
        await expect(main.getByText(DREW_STATEMENT)).toBeVisible();
        await expect(main.getByText('Morgan Tate', { exact: true })).toHaveCount(0);
        await expect(main.getByRole('heading', { name: 'Candidates (2)' })).toBeVisible();
      },
      async () => {
        await tap(page, section('Overview'));
        await page.waitForURL(`**/elections/${RUNOFF_ID}`);
        await chain.waitFor();
        await expect(node('Runoff 1')).toHaveAttribute('aria-current', 'page');
        await settle(page);
      }
    );

    // ── Opening the runoff ──

    const editWindow = page.getByRole('dialog', { name: 'Edit Voting Window' });
    await shot('dates', async () => {
      await expect(facts).toContainText('Voting opens');
      await expect(facts).toContainText('8:45 PM');
      const edit = main.getByRole('button', { name: 'Edit Dates', exact: true });
      await centre(page, edit);
      await page.waitForTimeout(1000);
      await tap(page, edit);
      await editWindow.waitFor();
      await expect(editWindow.getByRole('combobox', { name: 'Voting opens time hour' })).toHaveValue('8');
      await page.waitForTimeout(1200);
      await tap(page, editWindow.getByRole('button', { name: 'Start Now', exact: true }));
      await expect(editWindow.getByRole('combobox', { name: 'Voting opens time hour' })).toHaveValue('7');
      await tap(page, editWindow.getByRole('button', { name: '15 Min', exact: true }));
      await expect(editWindow.getByRole('combobox', { name: 'Voting closes time hour' })).toHaveValue('8');
    });

    await shot('saved', async () => {
      await tap(page, editWindow.getByRole('button', { name: 'Save Window', exact: true }));
      await expect.poll(() => state.patches).toEqual([{ start_date: NOW_STAMP, end_date: iso(FLOOR_END) }]);
      await expect(toast('Voting window updated')).toBeVisible();
      await editWindow.waitFor({ state: 'detached' });
      await expect(facts).toContainText('7:45 PM');
      await centre(page, facts);
    });

    const openConfirm = page.getByRole('dialog', { name: 'Open election' });
    await shot('open', async () => {
      await toastsGone();
      await tap(page, main.getByRole('button', { name: 'Open Election', exact: true }));
      await openConfirm.waitFor();
      await expect(openConfirm).toContainText(
        'Open voting now? The voter roll is frozen and the ballot locks. Ballot emails are not sent by this step — use Send Ballot Emails afterwards.'
      );
      await page.waitForTimeout(1500);
      await tap(page, openConfirm.getByRole('button', { name: 'Open election', exact: true }));
      await expect.poll(() => state.opens).toEqual([null]);
      await expect(toast('Election opened')).toBeVisible();
      await main.getByRole('button', { name: 'Close Election', exact: true }).waitFor();
      await expect(facts).toContainText('Voting closes');
      await expect(facts).toContainText('8:00 PM');
    });

    const modal = page.getByRole('dialog', { name: 'Send Ballot Emails' });
    const MESSAGE = 'Runoff for trustee, between Sam Whitaker and Drew Vance. Voting closes at eight.';
    await shot(
      'send',
      async () => {
        await toastsGone();
        await tap(page, main.getByRole('button', { name: 'Send Ballot Emails', exact: true }));
        await modal.waitFor();
        await expect(modal.locator('#ballot-email-subject')).toHaveAttribute(
          'placeholder',
          `Ballot Available: ${RUNOFF_TITLE}`
        );
        const message = modal.locator('#ballot-email-message');
        await tap(page, message);
        await message.pressSequentially(MESSAGE, { delay: 15 });
        await tap(page, modal.getByRole('button', { name: 'Send Ballots', exact: true }));
        await expect
          .poll(() => state.sends)
          .toEqual([{ message: MESSAGE, include_ballot_link: true, send_eligibility_summary: true }]);
        await expect(toast('Ballots sent to 9 voters, 2 skipped (see banner below)')).toBeVisible({
          timeout: 15_000,
        });
        await modal.waitFor({ state: 'detached' });
        const banner = main.getByText('2 members skipped when sending ballots');
        await banner.waitFor();
        await centre(page, banner);
      },
      async () => {
        // Six members vote; then the clock moves on to 7:58.
        if (state.runoff) state.runoff.voted = RUNOFF_VOTED.length;
        await page.clock.setFixedTime(LATER);
        await page.reload();
        await main.getByRole('heading', { name: RUNOFF_TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await main.getByRole('button', { name: 'Close Election', exact: true }).waitFor();
        await settle(page);
      }
    );

    // ── The runoff's result ──

    await shot('result', async () => {
      await expect(facts).toContainText(`${RUNOFF_VOTED.length} voted · ${RUNOFF_TURNOUT}%`);
      await page.waitForTimeout(1200);
      await tap(page, main.getByRole('button', { name: 'Close Election', exact: true }));
      await confirm.waitFor();
      await tap(page, confirm.getByRole('button', { name: 'Close election', exact: true }));
      await expect
        .poll(() => state.closes)
        .toEqual([
          { id: TRUSTEE_ID, body: null },
          { id: RUNOFF_ID, body: null },
        ]);
      await page.waitForURL(`**/elections/${RUNOFF_ID}/results`);
      await main.getByRole('heading', { name: 'Election Summary' }).waitFor();
      const card = contestCard('Trustee');
      await expect(row('Drew Vance: 4 votes, 66.66%, winner')).toContainText('Winner');
      await expect(row('Sam Whitaker: 2 votes, 33.33%')).not.toContainText('Winner');
      await centre(page, card);
    });

    await shot('chain-final', async () => {
      await toastsGone();
      await tap(page, section('Overview'));
      await page.waitForURL(`**/elections/${RUNOFF_ID}`);
      await chain.waitFor();
      await expect(node('Original')).toContainText('Closed · 5 votes');
      await expect(node('Runoff 1')).toContainText('Closed · 6 votes');
      await expect(chain.getByRole('link')).toHaveCount(2);
      await centre(page, chain);
    });

    // ── If the runoff is inconclusive ──

    await shot('inconclusive', async () => {
      await page.waitForTimeout(1500);
      const round = node('Runoff 1');
      const box = await round.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await page.waitForTimeout(1500);
      await noDevOrigin();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  expect(new Set(state.resultsReads)).toEqual(new Set(['trustee:closed', 'runoff:closed']));
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
