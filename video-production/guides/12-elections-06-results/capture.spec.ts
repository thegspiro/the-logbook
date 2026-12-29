import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { mockPastMeetings } from '../../lib/pastMeetings';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Elections Deep Dive, Chapter 11 — "Closing, Results & Quorum", on a
 * landscape tablet.
 *
 * Picks up where 12-elections-05-proxy-monitor ends: Riverbend Fire
 * Department's annual officer election is open, its roll frozen at nine
 * members. Drew Vance, Casey Lindqvist, Dana Morales, Morgan Tate (partly by
 * proxy, through Riley Grant) and Luis Ortega have voted. The browser clock
 * is fixed at 7:40 PM on the meeting day, eighty minutes before the
 * scheduled end. Quinn Hollister, the secretary, holds the Secretary
 * position's grants; Riley Grant holds only the baseline Member position's.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - Closing early releases the results at once (get_election_results gates
 *   on CLOSED alone); there is no publish or hide control.
 * - A majority is more than half the votes cast on that contest
 *   (_declare_seat_winners: total // 2 + 1). An item's own victory condition
 *   (the bylaw amendment's two thirds) decides that item, while the summary
 *   card and the header show only the election's rule.
 * - An abstention stores no vote, so the results have no abstention count;
 *   Treasurer, with no candidate, reads zero votes and no winner, and with
 *   nobody to advance it draws no runoff.
 * - Turnout and quorum count voters over the roll frozen at opening, plus
 *   overrides; a failed quorum clears every winner flag.
 * - The results report is emailed at close to the creator and leadership;
 *   Send Me a Copy mails the officer who presses it. Members are not emailed.
 * - Roll Back is disabled once an anonymous election with votes has closed.
 *
 * The special election that missed quorum is invented for this chapter and
 * has runoffs off: with them on, a quorum failure that clears a two-candidate
 * race drafts a runoff at close (_check_and_create_runoff).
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

/** The baseline Member position's grants, as in 12-elections-04-voting. */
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

// ── Meeting night ──

const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
const OPENED = zoned(MEETING_DAY, 18, 40);
const SENT = zoned(MEETING_DAY, 18, 41);
const END = zoned(MEETING_DAY, 21, 0);
/** The browser's clock for the whole capture: eighty minutes before the scheduled end. */
const NOW = zoned(MEETING_DAY, 19, 40);
const NOW_STAMP = iso(NOW);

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

// ── The members, as 12-elections-03-voters left them ──

const BRANDT = '1c7a4b63-2d5f-4e8b-8f32-6b9d8e4f2a02';
const GRANT = '2d8b5c74-3e6a-4f9c-9a43-7cae9f5a3b03';
const LINDQVIST = '3e9c6d85-4f7b-4a1d-8b54-8dbfa06b4c04';
const MORALES = '4fad7e96-5a8c-4b2e-9c65-9ec0b17c5d05';
const NANDA = '5abe8fa7-6b9d-4c3f-8d76-afd1c28d6e06';
const ORTEGA = '6bcf9ab8-7cae-4d4a-9e87-b0e2d39e7f07';
const TATE = '7cd0abc9-8dbf-4e5b-8f98-c1f3e4af8a08';
const VANCE = '8de1bcda-9ec0-4f6c-9aa9-d204f5b09b09';
const WHITAKER = '9ef2cdeb-afd1-4a7d-8bba-e31506c1ac10';

/** Every active member but Jordan Ames (honorary) and Avery Brandt (not checked in): the roll frozen at opening. */
const FROZEN = [GRANT, ME, LINDQVIST, MORALES, NANDA, ORTEGA, TATE, VANCE, WHITAKER];
const ELIGIBLE = FROZEN.length;
/** Members with a vote on file when the chapter opens. */
const VOTED = [VANCE, LINDQVIST, TATE, MORALES, ORTEGA];
const TURNOUT = Math.round((VOTED.length / ELIGIBLE) * 10000) / 100;

const RILEY_RECORD = {
  id: GRANT,
  organization_id: ORG_ID,
  username: 'rgrant',
  email: 'riley.grant@example.com',
  first_name: 'Riley',
  last_name: 'Grant',
  full_name: 'Riley Grant',
  is_active: true,
  status: 'active',
  membership_type: 'administrative',
  rank: 'firefighter',
  timezone: ZONE,
  roles: [],
  positions: [],
  permissions: MEMBER_PERMISSIONS,
};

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

// ── The meeting, the election and its ballot ──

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

const ELECTION_ID = '6f1d2c3b-8a4e-4b7f-9c21-0e5d7a9b3c11';
const TITLE = `${YEAR} Annual Officer Election`;
const DESCRIPTION = 'President, vice president and treasurer, elected at the annual meeting.';
const OFFICES = ['President', 'Vice President', 'Treasurer'];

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
}

const CAMERA_TITLE = 'Purchase a thermal imaging camera';
const BYLAW_TITLE = 'Bylaw Amendment: Station 2 Response Area';
const ITEMS: BallotItem[] = [
  {
    id: 'item_1_president',
    type: 'officer_election',
    title: 'Election for President',
    description: 'Vote for the President position.',
    position: 'President',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  },
  {
    id: 'item_2_vice',
    type: 'officer_election',
    title: 'Election for Vice President',
    description: 'Vote for the Vice President position.',
    position: 'Vice President',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  },
  {
    id: 'item_3_camera',
    type: 'general_vote',
    title: CAMERA_TITLE,
    description: 'Up to $9,500 from the equipment reserve, for Engine 2.',
    eligible_voter_types: ['regular', 'life'],
    vote_type: 'approval',
    require_attendance: true,
  },
  {
    id: 'item_4_bylaw',
    type: 'general_vote',
    title: BYLAW_TITLE,
    description: 'Vote on the proposed bylaw amendment regarding Station 2 Response Area.',
    eligible_voter_types: ['regular', 'life'],
    vote_type: 'approval',
    require_attendance: true,
    victory_condition: 'supermajority',
    victory_percentage: 67,
  },
];
const [PRESIDENT, VICE, CAMERA, BYLAW] = ITEMS as [BallotItem, BallotItem, BallotItem, BallotItem];

const DANA_ID = '0d1c7e52-6a3b-4f8e-9b14-2c5a8e7f3d01';
const LUIS_ID = '1e2d8f63-7b4c-4a9f-8c25-3d6b9f8a4e02';
const PRIYA_ID = '2f3e9a74-8c5d-4b1a-9d36-4e7cab9b5f03';
const CAMERA_APPROVE = '3a4fab85-9d6e-4c2b-8e47-5f8dbcac6a04';
const CAMERA_DENY = '4b5abc96-ae7f-4d3c-9f58-6a9ecdbd7b05';
const BYLAW_APPROVE = '5c6bcda7-bf8a-4e4d-8a69-7bafdece8c06';
const BYLAW_DENY = '6d7cdeb8-ca9b-4f5e-9b7a-8cbaefdf9d07';

const DANA_STATEMENT =
  'Eight years on the board and two as vice president. I want to finish the Station 2 renovation and keep dues where they are.';

/** CandidateResponse rows, as the secretary's candidate list reads them. */
const managerCandidate = (
  electionId: string,
  id: string,
  userId: string,
  name: string,
  position: string,
  order: number,
  statement: string | null = null
) => ({
  id,
  election_id: electionId,
  user_id: userId,
  name,
  position,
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
const MANAGER_CANDIDATES = [
  managerCandidate(ELECTION_ID, DANA_ID, MORALES, 'Dana Morales', 'President', 0, DANA_STATEMENT),
  managerCandidate(ELECTION_ID, LUIS_ID, ORTEGA, 'Luis Ortega', 'President', 1),
  managerCandidate(ELECTION_ID, PRIYA_ID, NANDA, 'Priya Nandakumar', 'Vice President', 0),
];

// ── The tally, as get_election_results computes it ──

interface CandidateRow {
  candidate_id: string;
  candidate_name: string;
  position: string;
  vote_count: number;
  percentage: number;
  is_winner: boolean;
  is_tied: boolean;
}

const pct = (n: number, of: number) => Math.round((n / of) * 10000) / 100;
/** share_percentage: a candidate's share is cut, not rounded, to two decimals. */
const share = (n: number, of: number) => Math.floor((n * 10000) / of) / 100;

/** Rows sorted by votes, highest first; the winners as _declare_seat_winners marks them. */
const contest = (
  position: string,
  label: string | null,
  itemId: string | null,
  voteType: string,
  rows: [string, string, number][],
  bar: (count: number, total: number) => boolean
) => {
  const total = rows.reduce((sum, [, , n]) => sum + n, 0);
  const candidates: CandidateRow[] = rows.map(([id, name, n]) => ({
    candidate_id: id,
    candidate_name: name,
    position,
    vote_count: n,
    percentage: total ? share(n, total) : 0,
    is_winner: total > 0 && bar(n, total),
    is_tied: false,
  }));
  return {
    position,
    label,
    ballot_item_id: itemId,
    vote_type: voteType,
    total_votes: total,
    candidates,
    is_tie: false,
  };
};

const majority = (n: number, total: number) => n >= Math.floor(total / 2) + 1;
// _clears_bar compares the counts, not the share shown.
const twoThirds = (n: number, total: number) => total > 0 && n * 100 >= 67 * total;

/**
 * President: Drew, Dana and Morgan for Dana; Casey and Luis for Luis. Vice
 * president: all five for Priya. The camera: Drew, Dana and Morgan approve,
 * Luis denies. The amendment: Dana and Luis approve, Drew and Morgan deny.
 * Treasurer: no candidate, every voter abstained.
 */
const CONTESTS = [
  contest(
    'President',
    null,
    PRESIDENT.id,
    'candidate_selection',
    [
      [DANA_ID, 'Dana Morales', 3],
      [LUIS_ID, 'Luis Ortega', 2],
    ],
    majority
  ),
  contest('Vice President', null, VICE.id, 'candidate_selection', [[PRIYA_ID, 'Priya Nandakumar', 5]], majority),
  contest('Treasurer', null, null, 'candidate_selection', [], majority),
  contest(
    CAMERA.id,
    CAMERA_TITLE,
    CAMERA.id,
    'approval',
    [
      [CAMERA_APPROVE, 'Approve', 3],
      [CAMERA_DENY, 'Deny', 1],
    ],
    majority
  ),
  contest(
    BYLAW.id,
    BYLAW_TITLE,
    BYLAW.id,
    'approval',
    [
      [BYLAW_APPROVE, 'Approve', 2],
      [BYLAW_DENY, 'Deny', 2],
    ],
    twoThirds
  ),
];
const TOTAL_VOTES = CONTESTS.reduce((sum, c) => sum + c.total_votes, 0);

const RESULTS = {
  election_id: ELECTION_ID,
  election_title: TITLE,
  status: 'closed',
  total_votes: TOTAL_VOTES,
  total_eligible_voters: ELIGIBLE,
  voter_turnout_percentage: TURNOUT,
  results_by_position: CONTESTS,
  overall_results: [],
  quorum_met: true,
  quorum_detail: `Quorum requires 51% turnout. Actual: ${TURNOUT}% (${VOTED.length}/${ELIGIBLE}).`,
  tie_policy: 'co_winners',
  voter_rule_exceptions: [],
};

// ── An earlier special election that missed quorum ──

const SPECIAL_ID = '9b2e4c6a-1d3f-4a5b-8c7d-2e4f6a8b0c21';
const SPECIAL_TITLE = 'Special Election: Station 2 Lieutenant';
const SPECIAL_DAY = zoneDay(-20);
const SPECIAL_ITEM: BallotItem = {
  id: 'item_1_lieutenant',
  type: 'officer_election',
  title: 'Election for Lieutenant',
  description: 'Vote for the Lieutenant position.',
  position: 'Lieutenant',
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
  require_attendance: false,
};
const SAM_ID = '7e8f9a0b-1c2d-4e3f-9a4b-5c6d7e8f9a12';
const AVERY_ID = '8f9a0b1c-2d3e-4f4a-8b5c-6d7e8f9a0b13';
const SPECIAL_VOTERS = 3;
const SPECIAL_TURNOUT = pct(SPECIAL_VOTERS, ELIGIBLE);
const SPECIAL_CANDIDATES = [
  managerCandidate(SPECIAL_ID, SAM_ID, WHITAKER, 'Sam Whitaker', 'Lieutenant', 0),
  managerCandidate(SPECIAL_ID, AVERY_ID, BRANDT, 'Avery Brandt', 'Lieutenant', 1),
];
/** Sam two, Avery one: a majority, cleared because quorum failed. */
const SPECIAL_CONTEST = contest(
  'Lieutenant',
  null,
  SPECIAL_ITEM.id,
  'candidate_selection',
  [
    [SAM_ID, 'Sam Whitaker', 2],
    [AVERY_ID, 'Avery Brandt', 1],
  ],
  () => false
);
const SPECIAL_RESULTS = {
  election_id: SPECIAL_ID,
  election_title: SPECIAL_TITLE,
  status: 'closed',
  total_votes: SPECIAL_CONTEST.total_votes,
  total_eligible_voters: ELIGIBLE,
  voter_turnout_percentage: SPECIAL_TURNOUT,
  results_by_position: [SPECIAL_CONTEST],
  overall_results: [],
  quorum_met: false,
  quorum_detail: `Quorum requires 51% turnout. Actual: ${SPECIAL_TURNOUT}% (${SPECIAL_VOTERS}/${ELIGIBLE}). Quorum NOT met — results are advisory only.`,
  tie_policy: 'co_winners',
  voter_rule_exceptions: [],
};

/** A certified results package, as invented bytes: its content is never shown. */
const CERTIFIED_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'
);
const CERTIFIED_FILE = `certified_results_${TITLE.replace(/[^A-Za-z0-9_-]+/g, '_')}.pdf`;

// ── State ──

const state = {
  user: 'secretary' as 'secretary' | 'riley',
  status: 'open' as 'open' | 'closed',
  closedAt: null as string | null,
  closes: [] as (string | null)[],
  reports: [] as (string | null)[],
  certifiedReads: 0,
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
  email_sent: true,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
};

/** ElectionResponse for the officer election; a member's copy withholds the live counts while it is open (W50-70). */
function election(forManager: boolean) {
  const closed = state.status === 'closed';
  const counts = forManager || closed;
  return {
    ...BASE,
    id: ELECTION_ID,
    title: TITLE,
    description: DESCRIPTION,
    positions: OFFICES,
    ballot_items: ITEMS,
    meeting_kind: 'annual',
    meeting_date: MEETING.meeting_date,
    meeting_id: MEETING_ID,
    meeting_title: MEETING.title,
    meeting_type: 'annual',
    attendees: [],
    start_date: iso(OPENED),
    end_date: iso(END),
    enable_runoffs: true,
    reminder_sent_at: NOW_STAMP,
    status: state.status,
    closed_at: state.closedAt,
    closed_by: closed ? ME : null,
    closed_by_name: closed ? SECRETARY_NAME : null,
    updated_at: state.closedAt ?? iso(OPENED),
    email_sent_at: iso(SENT),
    email_recipients: counts ? FROZEN : null,
    total_votes: counts ? TOTAL_VOTES : null,
    total_voters: counts ? VOTED.length : null,
    voter_turnout_percentage: counts ? TURNOUT : null,
  };
}

const SPECIAL_OPENED = zoned(SPECIAL_DAY, 19, 0);
const SPECIAL_END = zoned(SPECIAL_DAY, 21, 0);
const SPECIAL_CLOSED = iso(zoned(SPECIAL_DAY, 20, 15));

function specialElection() {
  return {
    ...BASE,
    id: SPECIAL_ID,
    title: SPECIAL_TITLE,
    description: 'Fills the Station 2 lieutenant vacancy.',
    election_type: 'general',
    positions: ['Lieutenant'],
    ballot_items: [SPECIAL_ITEM],
    meeting_kind: 'special',
    meeting_date: dayKey(SPECIAL_DAY),
    meeting_id: null,
    meeting_title: null,
    meeting_type: null,
    attendees: [],
    start_date: iso(SPECIAL_OPENED),
    end_date: iso(SPECIAL_END),
    enable_runoffs: false,
    reminder_sent_at: null,
    status: 'closed',
    closed_at: SPECIAL_CLOSED,
    closed_by: ME,
    closed_by_name: SECRETARY_NAME,
    updated_at: SPECIAL_CLOSED,
    email_sent_at: iso(SPECIAL_OPENED),
    email_recipients: FROZEN,
    total_votes: SPECIAL_CONTEST.total_votes,
    total_voters: SPECIAL_VOTERS,
    voter_turnout_percentage: SPECIAL_TURNOUT,
  };
}

/** The elections as the list reads them, newest first. */
const listItems = () => [
  {
    id: ELECTION_ID,
    title: TITLE,
    election_type: 'general',
    start_date: iso(OPENED),
    end_date: iso(END),
    closed_at: state.closedAt,
    status: state.status,
    positions: OFFICES,
    total_votes: state.user === 'secretary' || state.status === 'closed' ? TOTAL_VOTES : null,
    meeting_id: MEETING_ID,
    meeting_title: MEETING.title,
    meeting_date: MEETING.meeting_date,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: true,
  },
  {
    id: SPECIAL_ID,
    title: SPECIAL_TITLE,
    election_type: 'general',
    start_date: iso(SPECIAL_OPENED),
    end_date: iso(SPECIAL_END),
    closed_at: SPECIAL_CLOSED,
    status: 'closed',
    positions: ['Lieutenant'],
    total_votes: SPECIAL_CONTEST.total_votes,
    meeting_id: null,
    meeting_title: null,
    meeting_date: null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: false,
  },
];

// ── Routes ──

function officerRoute(route: Route, request: Request, sub: string, manager: boolean) {
  const method = request.method();
  if (sub === '' && method === 'GET') return json(route, election(manager));
  if (sub === 'results' && method === 'GET') {
    state.resultsReads.push(`${state.user}:${state.status}`);
    if (state.status !== 'closed') return json(route, { detail: 'Results not available yet' }, 403);
    return json(route, RESULTS);
  }
  if (!manager) return null;
  if (sub === 'candidates' && method === 'GET') return json(route, MANAGER_CANDIDATES);
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === 'close' && method === 'POST') {
    state.closes.push(request.postData());
    if (state.status !== 'open') return refuse(route, request, `/elections/${ELECTION_ID}/close`);
    state.status = 'closed';
    state.closedAt = NOW_STAMP;
    return json(route, election(true));
  }
  if (sub === 'send-report' && method === 'POST') {
    state.reports.push(request.postData());
    if (state.status !== 'closed') {
      return json(route, { detail: 'Election report is only available after the election closes' }, 400);
    }
    return json(route, { success: true, message: `Election report sent to ${SECRETARY.email}` });
  }
  if (sub === 'certified-results' && method === 'GET') {
    state.certifiedReads += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      headers: { 'Content-Disposition': `attachment; filename="${CERTIFIED_FILE}"` },
      body: CERTIFIED_PDF,
    });
  }
  return null;
}

function specialRoute(route: Route, request: Request, sub: string, manager: boolean) {
  const method = request.method();
  if (method !== 'GET') return null;
  if (sub === '') return json(route, specialElection());
  if (sub === 'results') {
    state.resultsReads.push(`${state.user}:special`);
    return json(route, SPECIAL_RESULTS);
  }
  if (manager && sub === 'candidates') return json(route, SPECIAL_CANDIDATES);
  if (manager && sub === 'manual-ballots') return json(route, { batches: [] });
  return null;
}

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();
  const manager = state.user === 'secretary';

  if (path === '' && method === 'GET') {
    const status = url.searchParams.get('status_filter');
    return json(
      route,
      listItems().filter((e) => !status || e.status === status)
    );
  }
  if (path === 'settings' && method === 'GET' && manager) return json(route, SETTINGS);

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  const answer =
    id === ELECTION_ID
      ? officerRoute(route, request, sub, manager)
      : id === SPECIAL_ID
        ? specialRoute(route, request, sub, manager)
        : null;
  if (answer) return answer;
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  state.unmocked.add(`GET /elections/${path} (${state.user})`);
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
  await page.route('**/api/v1/auth/me', (route) => json(route, state.user === 'secretary' ? ME_RECORD : RILEY_RECORD));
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, acceptDownloads: true });

test('capture 12-elections-06-results', async ({ page }) => {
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
  // 7:40 PM on meeting night. Timers still run.
  await page.clock.setFixedTime(NOW);
  await mockElections(page);
  await mockPastMeetings(page, { pending: [], members: [], confirmed: [] });

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  for (const id of [ME, GRANT]) {
    await page.evaluate((who) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${who}`, '1'), id);
  }
  const devOrigin = new URL(page.url()).origin;
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await page.goto(`/elections/${ELECTION_ID}`);
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
  await main.getByRole('button', { name: 'Close Election', exact: true }).waitFor();
  await settle(page);

  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const toast = (text: string) => page.getByRole('status').filter({ hasText: text }).first();
  const facts = main.locator('dl').first();
  const contestCard = (name: string) =>
    main.locator('div.rounded-lg.p-6').filter({ has: page.getByRole('heading', { name, exact: true, level: 4 }) });
  const row = (label: string) => main.getByLabel(label, { exact: true });
  const quorumBanner = (text: string) =>
    main.locator('div.rounded-lg.border.p-4').filter({ has: page.getByText(text, { exact: true }) });
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };

  await recordShots(page, '12-elections-06-results', async (shot) => {
    // ── Closing the election ──

    await shot('intro', async () => {
      await expect(facts).toContainText('Voting closes');
      await expect(facts).toContainText('9:00 PM');
      await expect(facts).toContainText(`${VOTED.length} voted · ${TURNOUT}%`);
      await page.waitForTimeout(1500);
      await centre(page, facts);
    });

    const confirm = page.getByRole('dialog', { name: 'Close election' });
    await shot('confirm', async () => {
      await tap(page, main.getByRole('button', { name: 'Close Election', exact: true }));
      await confirm.waitFor();
      await expect(confirm).toContainText(
        'Close this election? Voting ends immediately. Because ballots are anonymous, closing is final: once any vote has been recorded the election cannot be reopened, and a recount needs a new election.'
      );
      await expect(confirm.getByRole('button', { name: 'Keep it open', exact: true })).toBeVisible();
      expect(state.closes).toEqual([]);
    });

    await shot('closed', async () => {
      await tap(page, confirm.getByRole('button', { name: 'Close election', exact: true }));
      await expect.poll(() => state.closes).toEqual([null]);
      await expect(toast('Election closed')).toBeVisible();
      await page.waitForURL(`**/elections/${ELECTION_ID}/results`);
      await main.getByRole('heading', { name: 'Election Summary' }).waitFor();
      const steps = main.getByRole('list', { name: 'Election progress' });
      await expect(steps.locator('[aria-current="step"]')).toContainText('Closed');
      await expect(facts).toContainText(/Closed.*7:40\sPM/);
      await expect(facts).not.toContainText('Voting closes');
      await expect(main.getByRole('button', { name: 'Close Election', exact: true })).toHaveCount(0);
      await centre(page, steps);
      await page.waitForTimeout(1500);
      await centre(page, facts);
    });

    // ── Reading the results ──

    await shot('summary', async () => {
      const summary = main.getByRole('heading', { name: 'Election Summary' });
      await centre(page, summary);
      await expect(row(`Total votes: ${TOTAL_VOTES}`)).toBeVisible();
      await expect(row(`Eligible voters: ${ELIGIBLE}`)).toBeVisible();
      await expect(row(`Voter turnout: ${TURNOUT}%`)).toBeVisible();
      await expect(main.getByText('Majority (>50% of votes)', { exact: true }).first()).toBeVisible();
      // Read only once closed (a development build may read it twice).
      expect(new Set(state.resultsReads)).toEqual(new Set(['secretary:closed']));
    });

    await shot('quorum', async () => {
      const banner = quorumBanner('Quorum Met');
      await expect(banner).toContainText(RESULTS.quorum_detail);
      await expect(main.getByText('Results are not valid until quorum is reached.')).toHaveCount(0);
      await centre(page, banner);
    });

    await shot('president', async () => {
      await expect(main.getByRole('heading', { name: 'Results by Ballot Item' })).toBeVisible();
      const president = contestCard('President');
      await expect(president).toContainText('5 votes');
      await expect(row('Dana Morales: 3 votes, 60%, winner')).toContainText('Winner');
      await expect(row('Luis Ortega: 2 votes, 40%')).not.toContainText('Winner');
      await centre(page, president);
    });

    await shot('questions', async () => {
      const vice = contestCard('Vice President');
      await expect(row('Priya Nandakumar: 5 votes, 100%, winner')).toBeVisible();
      await centre(page, vice);
      await page.waitForTimeout(1500);
      const camera = contestCard(CAMERA_TITLE);
      await expect(camera).toContainText('4 votes');
      await expect(camera.getByLabel('Approve: 3 votes, 75%, winner', { exact: true })).toContainText('Winner');
      await expect(camera.getByLabel('Deny: 1 vote, 25%', { exact: true })).toBeVisible();
      await centre(page, camera);
    });

    await shot('bylaw', async () => {
      const bylaw = contestCard(BYLAW_TITLE);
      await expect(bylaw).toContainText('4 votes');
      await expect(bylaw.getByLabel('Approve: 2 votes, 50%', { exact: true })).toBeVisible();
      await expect(bylaw.getByLabel('Deny: 2 votes, 50%', { exact: true })).toBeVisible();
      await expect(bylaw).not.toContainText('Winner');
      await expect(bylaw).not.toContainText('Tie');
      await centre(page, bylaw);
    });

    await shot(
      'treasurer',
      async () => {
        const treasurer = contestCard('Treasurer');
        await expect(treasurer).toContainText('0 votes');
        await expect(treasurer.getByRole('progressbar')).toHaveCount(0);
        await centre(page, treasurer);
        await page.waitForTimeout(1500);
        // No runoff was drafted, so the Overview shows no runoff chain.
        await expect(main.getByText(/Runoff/)).toHaveCount(0);
        await noDevOrigin();
      },
      async () => {
        await page.goto(`/elections/${SPECIAL_ID}/results`);
        await main.getByRole('heading', { name: SPECIAL_TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await main.getByRole('heading', { name: 'Election Summary' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── When quorum fails ──

    await shot('quorum-failed', async () => {
      await expect(row(`Voter turnout: ${SPECIAL_TURNOUT}%`)).toBeVisible();
      const banner = quorumBanner('Quorum Not Met');
      await expect(banner).toContainText(SPECIAL_RESULTS.quorum_detail);
      await expect(banner).toContainText('Results are not valid until quorum is reached.');
      await page.waitForTimeout(1200);
      await centre(page, banner);
    });

    await shot(
      'advisory',
      async () => {
        const lieutenant = contestCard('Lieutenant');
        await expect(row('Sam Whitaker: 2 votes, 66.66%')).toBeVisible();
        await expect(row('Avery Brandt: 1 vote, 33.33%')).toBeVisible();
        await expect(lieutenant).not.toContainText('Winner');
        await centre(page, lieutenant);
        expect(state.resultsReads.at(-1)).toBe('secretary:special');
      },
      async () => {
        await page.goto(`/elections/${ELECTION_ID}`);
        await main.getByRole('heading', { name: 'Results & Publishing' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── After the close ──

    await shot('stamp', async () => {
      const ended = main.getByText('Scheduled End', { exact: true });
      await centre(page, ended);
      await expect(main.getByText(new RegExp(`^Closed .*7:40\\sPM by ${SECRETARY_NAME}$`))).toBeVisible();
      await expect(main.getByText(/9:00\sPM/).first()).toBeVisible();
    });

    const publishing = main
      .locator('div.overflow-hidden.rounded-lg')
      .filter({ has: page.getByRole('heading', { name: 'Results & Publishing' }) });
    await shot('publishing', async () => {
      await centre(page, publishing);
      await expect(publishing).toContainText('Election is closed — results are finalized');
      await expect(publishing.getByText('Results are visible to members', { exact: true })).toBeVisible();
      await expect(
        publishing.getByText('Closing the election released them, early or at the scheduled end alike.')
      ).toBeVisible();
      await expect(publishing.getByRole('button', { name: /Publish|Hide/ })).toHaveCount(0);
    });

    await shot('report', async () => {
      await expect(publishing).toContainText(
        "Emailed to the election's creator and leadership when it closed. Send yourself another copy."
      );
      const send = publishing.getByRole('button', { name: 'Send Me a Copy', exact: true });
      await centre(page, send);
      await page.waitForTimeout(1500);
      await tap(page, send);
      await expect.poll(() => state.reports).toEqual([null]);
      await expect(toast(`Election report sent to ${SECRETARY.email}`)).toBeVisible();
    });

    await shot('certified', async () => {
      await toastsGone();
      const certified = main.getByRole('button', { name: 'Certified Results (PDF)', exact: true });
      await centre(page, certified);
      await page.waitForTimeout(1200);
      const [download] = await Promise.all([page.waitForEvent('download'), tap(page, certified)]);
      expect(download.suggestedFilename()).toBe(CERTIFIED_FILE);
      expect(state.certifiedReads).toBe(1);
    });

    // ── What can't be undone ──

    await shot(
      'reopen',
      async () => {
        const rollBack = main.getByRole('button', { name: 'Roll Back', exact: true });
        await centre(page, rollBack);
        await expect(rollBack).toBeDisabled();
        await expect(main.locator('#rollback-blocked-reason')).toHaveText(
          'This election cannot be reopened: its anonymity salt was destroyed when it closed, so members who already voted could vote again undetected. Create a new election instead.'
        );
      },
      async () => {
        // Riley signs in on his own device.
        state.user = 'riley';
        await page.goto('/elections');
        await main.getByRole('link', { name: new RegExp(`^${TITLE}`) }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── What members see ──

    const listed = (title: string) => main.getByRole('link', { name: new RegExp(`^${title}`) });
    await shot('member-list', async () => {
      const card = listed(TITLE);
      await expect(card).toContainText('Closed');
      await expect(card).toContainText(/Closed .*7:40\sPM/);
      await expect(card).toContainText(`${TOTAL_VOTES} votes`);
      await page.waitForTimeout(1500);
      await tap(page, card);
      await page.waitForURL(`**/elections/${ELECTION_ID}`);
      await main.getByRole('heading', { name: 'Election Summary' }).waitFor({ timeout: 15_000 });
    });

    await shot('member-results', async () => {
      await expect(sections).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Results & Publishing' })).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Roll Back', exact: true })).toHaveCount(0);
      const banner = quorumBanner('Quorum Met');
      await centre(page, banner);
      await page.waitForTimeout(1500);
      await centre(page, contestCard('President'));
      await page.waitForTimeout(1200);
      const verify = page.getByRole('region', { name: 'Verify a vote receipt' });
      await centre(page, verify);
      expect(state.resultsReads.at(-1)).toBe('riley:closed');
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
