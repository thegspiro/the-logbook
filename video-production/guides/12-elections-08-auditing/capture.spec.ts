import { createHash } from 'node:crypto';

import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { mockPastMeetings } from '../../lib/pastMeetings';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Elections Deep Dive, Chapter 13 — "Auditing: Integrity, Forensics &
 * Disputes", on a landscape tablet.
 *
 * Picks up where 12-elections-07-runoffs ends: Riverbend Fire Department's
 * annual officer election closed at 7:40 PM with results, and the trustee
 * election and its runoff closed by 7:58 PM. The browser clock is fixed at
 * 9:15 the next morning. The fund drive chair election, invented for this
 * chapter, was opened at the same meeting to run for a week and closed by
 * mistake at 7:50 PM, before anyone voted. Quinn Hollister, the secretary,
 * holds the Secretary position's grants, which include elections.manage:
 * the integrity, forensics and rollback endpoints all require it.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - The Security section of Election Settings reports the protections; none
 *   is configurable. _sign_vote: an HMAC-SHA256 over the vote id, election,
 *   candidate, voter hash, position, rank, proxy flag and delegator, cast
 *   time and paper flag. _compute_chain_hash: SHA-256 of the previous chain
 *   hash and this vote's signature, from GENESIS.
 * - close_election destroys the anonymity salt and, for an anonymous
 *   election, nulls every vote's IP address and user agent.
 * - verify_vote_integrity reports PASS, FAIL (a tampered signature) or
 *   CHAIN_BROKEN, and writes a vote_integrity_check audit row only when an
 *   officer runs it; the forensics report embeds the check unaudited and
 *   writes forensics_report_generated after reading the log, so a read shows
 *   up on the next one.
 * - The Integrity & Audit section shows the check, Void a Vote, Voided
 *   Votes, Suspicious IP Addresses (only when an address has more than five
 *   votes, each item a vote), the Voting Timeline, Ballot Tokens and the
 *   latest fifty audit entries. The report's rollback history, per-token
 *   access counts and proxy summary are in the response but not on screen,
 *   and there is no download of the report.
 * - Ballot tokens expire at the scheduled end, not at an early close.
 * - verify-receipt reports counted, test, voided or no match, with the
 *   contest and the cast time (an hour bucket for an anonymous vote).
 * - rollback_election: CLOSED -> OPEN, refused for an anonymous election
 *   with votes; with no votes the salt is regenerated and every unexpired
 *   link retired. OPEN -> DRAFT otherwise. A reason of ten characters is
 *   required, leadership is emailed, and filed minutes are withdrawn.
 *
 * Every write is asserted; any write this capture does not expect, and any
 * read none of its routes answers, fails the run at the end. Names are
 * invented, emails are at example.com, addresses are never shown, and the
 * receipts are SHA-256 hex of fixed phrases.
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

// ── Meeting night, and the morning after ──

const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
const at = (h: number, m: number) => iso(zoned(MEETING_DAY, h, m));
const OPENED = zoned(MEETING_DAY, 18, 40);
const SENT = zoned(MEETING_DAY, 18, 41);
const END = zoned(MEETING_DAY, 21, 0);
const OFFICER_CLOSED = at(19, 40);
const TRUSTEE_CLOSED = at(19, 45);
const RUNOFF_START = at(19, 45);
const RUNOFF_END = at(20, 0);
const RUNOFF_CLOSED = at(19, 58);
const FUND_CLOSED = at(19, 50);
/** The fund drive vote was to run for a week. */
const FUND_END = zoned(zoneDay(37), 21, 0);
/** The browser's clock for the whole capture: 9:15 the next morning. */
const NOW = zoned(zoneDay(31), 9, 15);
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

// ── The members, as 12-elections-03-voters left them ──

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
/** The officer election's voters. */
const VOTED = [VANCE, LINDQVIST, TATE, MORALES, ORTEGA];
const pct = (n: number, of: number) => Math.round((n / of) * 10000) / 100;
/** share_percentage: a candidate's share is cut, not rounded, to two decimals. */
const share = (n: number, of: number) => Math.floor((n * 10000) / of) / 100;
const TURNOUT = pct(VOTED.length, ELIGIBLE);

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

// ── The meeting, and the officer election held at it ──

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
const candidate = (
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
const OFFICER_CANDIDATES = [
  candidate(OFFICER_ID, DANA_ID, MORALES, 'Dana Morales', 'President', 0, DANA_STATEMENT),
  candidate(OFFICER_ID, LUIS_ID, ORTEGA, 'Luis Ortega', 'President', 1),
  candidate(OFFICER_ID, PRIYA_ID, NANDA, 'Priya Nandakumar', 'Vice President', 0),
];

// ── The officer election's tally, as 12-elections-06-results read it ──

const contest = (
  position: string,
  label: string | null,
  itemId: string | null,
  voteType: string,
  rows: [string, string, number][],
  bar: (count: number, total: number) => boolean
) => {
  const total = rows.reduce((sum, [, , n]) => sum + n, 0);
  return {
    position,
    label,
    ballot_item_id: itemId,
    vote_type: voteType,
    total_votes: total,
    candidates: rows.map(([id, name, n]) => ({
      candidate_id: id,
      candidate_name: name,
      position,
      vote_count: n,
      percentage: total ? share(n, total) : 0,
      is_winner: total > 0 && bar(n, total),
      is_tied: false,
    })),
    is_tie: false,
  };
};

const majority = (n: number, total: number) => n >= Math.floor(total / 2) + 1;
// _clears_bar compares the counts, not the share shown.
const twoThirds = (n: number, total: number) => total > 0 && n * 100 >= 67 * total;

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
  election_id: OFFICER_ID,
  election_title: OFFICER_TITLE,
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

// ── The integrity check, as verify_vote_integrity reports it ──

/** Every vote is signed with the current key, and the chain links all eighteen. */
const PASS = {
  election_id: OFFICER_ID,
  total_votes: TOTAL_VOTES,
  counted_votes: TOTAL_VOTES,
  pending_paper_votes: 0,
  test_votes: 0,
  valid_signatures: TOTAL_VOTES,
  unsigned_votes: 0,
  tampered_votes: 0,
  tampered_vote_ids: [] as string[],
  chain_verified: true,
  chain_break_at: null,
  integrity_status: 'PASS',
  voided_votes: 0,
  voids: [],
};
/** The staged failure: one vote's stored fields no longer match its signature. */
const ALTERED_VOTE = 'c41e7a2b-9d35-4f08-8b6a-1e2d3c4b5a60';
const STAGED_FAIL = {
  ...PASS,
  valid_signatures: TOTAL_VOTES - 1,
  tampered_votes: 1,
  tampered_vote_ids: [ALTERED_VOTE],
  integrity_status: 'FAIL',
};

// ── Drew Vance's receipts: SHA-256 hex of a fixed phrase, as in 12-elections-04-voting ──

const receipt = (n: number) => createHash('sha256').update(`video receipt ${n}`).digest('hex');
const DREW_RECEIPT = receipt(1);
/** The same receipt with its last character mistyped. */
const MISTYPED = `${DREW_RECEIPT.slice(0, -1)}${DREW_RECEIPT.endsWith('0') ? '1' : '0'}`;
/** An anonymous vote keeps only the hour it was cast. */
const VOTED_HOUR = zoned(MEETING_DAY, 19, 0);

// ── The other elections held that night ──

const TRUSTEE_ID = '3c5e7a9b-2d4f-4b6a-8c1e-5f7a9b2d4c31';
const TRUSTEE_TITLE = `${YEAR} Trustee Election`;
const RUNOFF_ID = '4d6f8b0c-3e5a-4c7b-9d2f-6a8b0c3e5d41';
const RUNOFF_TITLE = `${TRUSTEE_TITLE} - Runoff Round 1`;
const SPECIAL_ID = '9b2e4c6a-1d3f-4a5b-8c7d-2e4f6a8b0c21';
const SPECIAL_TITLE = 'Special Election: Station 2 Lieutenant';
const SPECIAL_DAY = zoneDay(-20);

const FUND_ID = '5e7a9c1d-4f6b-4d8a-8e3f-7b9c1d4f6e51';
const FUND_TITLE = 'Fund Drive Chair Election';
const FUND_ITEM = {
  id: 'item_1_fund_drive_chair',
  type: 'officer_election',
  title: 'Election for Fund Drive Chair',
  description: 'Vote for the Fund Drive Chair position.',
  position: 'Fund Drive Chair',
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
  require_attendance: false,
};
const FUND_CANDIDATES = [
  candidate(FUND_ID, 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a71', WHITAKER, 'Sam Whitaker', 'Fund Drive Chair', 0),
  candidate(FUND_ID, 'f2a3b4c5-d6e7-4f8a-9b0c-1d2e3f4a5b72', GRANT, 'Riley Grant', 'Fund Drive Chair', 1),
];
const ROLLBACK_REASON = 'Closed by mistake last night, before anyone voted.';
const LEADERSHIP_NOTIFIED = 3;

// ── State ──

type Status = 'open' | 'closed';

const state = {
  fund: 'closed' as Status,
  /** The integrity check answers with the staged failure once this is set. */
  staged: false,
  integrityRuns: [] as string[],
  forensicsReads: 0,
  /** Audit rows this capture's own actions wrote, oldest first. */
  logged: [] as { type: string; severity: string }[],
  receiptChecks: [] as unknown[],
  rollbacks: [] as { id: string; body: unknown }[],
  resultsReads: 0,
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
  ballots_resend_reason: null as string | null,
  nominations_announcement: null,
  tie_policy: 'co_winners',
  created_by: ME,
  results_revisions: null,
  created_at: STAMP,
  email_sent: true,
  email_sent_at: iso(SENT),
  email_recipients: FROZEN,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  meeting_kind: 'annual',
  meeting_date: MEETING.meeting_date,
  meeting_id: MEETING_ID,
  meeting_title: MEETING.title,
  meeting_type: 'annual',
  attendees: [],
  start_date: iso(OPENED),
};

/** ElectionResponse for the closed officer election, as its manager reads it. */
const officer = () => ({
  ...BASE,
  id: OFFICER_ID,
  title: OFFICER_TITLE,
  description: 'President, vice president and treasurer, elected at the annual meeting.',
  positions: OFFICES,
  ballot_items: ITEMS,
  end_date: iso(END),
  enable_runoffs: true,
  reminder_sent_at: at(19, 25),
  status: 'closed',
  closed_at: OFFICER_CLOSED,
  closed_by: ME,
  closed_by_name: SECRETARY_NAME,
  updated_at: OFFICER_CLOSED,
  total_votes: TOTAL_VOTES,
  total_voters: VOTED.length,
  voter_turnout_percentage: TURNOUT,
});

/**
 * ElectionResponse for the fund drive vote. After the rollback, the detail
 * read reports the retired links (ballot_resend_state: "reopened"); the
 * rollback's own response is the row before that is derived.
 */
const fund = (resendState: boolean) => {
  const closed = state.fund === 'closed';
  return {
    ...BASE,
    id: FUND_ID,
    title: FUND_TITLE,
    description: 'Chair of the spring fund drive. Voting runs for a week after the annual meeting.',
    positions: ['Fund Drive Chair'],
    ballot_items: [FUND_ITEM],
    end_date: iso(FUND_END),
    enable_runoffs: false,
    reminder_sent_at: null,
    status: state.fund,
    closed_at: closed ? FUND_CLOSED : null,
    closed_by: closed ? ME : null,
    closed_by_name: closed ? SECRETARY_NAME : null,
    updated_at: closed ? FUND_CLOSED : NOW_STAMP,
    ballots_must_be_resent: resendState && !closed,
    ballots_resend_reason: resendState && !closed ? 'reopened' : null,
    total_votes: 0,
    total_voters: 0,
    voter_turnout_percentage: 0,
  };
};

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
    runoff: boolean,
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
    is_runoff: runoff,
    parent_election_id: runoff ? TRUSTEE_ID : null,
    runoff_round: runoff ? 1 : 0,
    enable_runoffs: runoffs,
  });
  return [
    item(RUNOFF_ID, RUNOFF_TITLE, 'closed', RUNOFF_START, RUNOFF_END, RUNOFF_CLOSED, 6, true, true, ['Trustee'], true),
    item(
      FUND_ID,
      FUND_TITLE,
      state.fund,
      iso(OPENED),
      iso(FUND_END),
      state.fund === 'closed' ? FUND_CLOSED : null,
      0,
      true,
      false,
      ['Fund Drive Chair'],
      false
    ),
    item(TRUSTEE_ID, TRUSTEE_TITLE, 'closed', iso(OPENED), iso(END), TRUSTEE_CLOSED, 5, true, false, ['Trustee'], true),
    item(
      OFFICER_ID,
      OFFICER_TITLE,
      'closed',
      iso(OPENED),
      iso(END),
      OFFICER_CLOSED,
      TOTAL_VOTES,
      true,
      false,
      OFFICES,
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
      false,
      ['Lieutenant'],
      false
    ),
  ];
}

// ── The forensics report Integrity & Audit loads ──

/** The officer election's trail from last night, newest first, as get_election_forensics reads it. */
const NIGHT_ENTRIES: [string, string, string][] = [
  [at(19, 44), 'Certified results downloaded', 'info'],
  // Building the certified copy runs the integrity check, audited.
  [at(19, 44), 'vote_integrity_check', 'info'],
  [OFFICER_CLOSED, 'election_closed', 'info'],
  [at(19, 31), 'vote_cast', 'info'],
  [at(19, 25), 'election_reminder_sent', 'info'],
  [at(19, 23), 'proxy_vote_cast', 'info'],
  [at(19, 23), 'proxy_vote_cast', 'info'],
  [at(19, 23), 'proxy_vote_cast', 'info'],
  [at(19, 21), 'proxy_authorization_revoked', 'info'],
  [at(19, 20), 'proxy_authorization_granted', 'warning'],
  [at(19, 19), 'proxy_authorization_granted', 'warning'],
  [at(19, 16), 'vote_cast', 'info'],
  [at(19, 14), 'vote_cast', 'info'],
  [at(19, 12), 'vote_cast', 'info'],
  [at(19, 8), 'vote_cast', 'info'],
  [at(19, 8), 'vote_cast', 'info'],
  [at(19, 5), 'ballot_submitted_token', 'info'],
  [iso(SENT), 'ballot_emails_sent', 'info'],
  [iso(OPENED), 'election_opened', 'info'],
];

function forensics() {
  const fresh = [...state.logged].reverse().map(({ type, severity }) => [NOW_STAMP, type, severity] as const);
  const entries = [...fresh, ...NIGHT_ENTRIES].map(([when, type, severity], i, all) => ({
    id: String(9000 + all.length - i),
    timestamp: when,
    event_type: type,
    severity,
    // Anonymous: voter actions carry neither the member nor the address.
    user_id: null,
    ip_address: null,
    event_data: { election_id: OFFICER_ID },
  }));
  return {
    election_id: OFFICER_ID,
    election_title: OFFICER_TITLE,
    election_status: 'closed',
    anonymous_voting: true,
    voting_method: 'simple_majority',
    created_at: STAMP,
    vote_integrity: PASS,
    deleted_votes: { count: 0, paper_batch_count: 0, records: [] },
    rollback_history: [],
    // Nine ballots and four reminders: Drew's link was used, the four reminded
    // members' first links were replaced, and the rest passed the 9 PM end.
    voting_tokens: {
      total_issued: 13,
      total_used: 1,
      total_superseded: 4,
      total_expired: 8,
      total_live: 0,
      records: [],
    },
    audit_log: { total_entries: entries.length, entries },
    // Closing an anonymous election nulled every vote's address.
    anomaly_detection: { suspicious_ips: {}, unique_ip_count: 0, ip_metadata_purged: true },
    proxy_voting: { authorizations: [], total_proxy_votes: 3, proxy_votes: [] },
    voting_timeline: { [`${dayKey(MEETING_DAY)} 19:00`]: TOTAL_VOTES },
    voting_timeline_timezone: ZONE,
  };
}

/** One audit row per action; a development build's doubled mount reads twice, a production build once. */
const logOnce = (type: string, severity = 'info') => {
  const last = state.logged.at(-1);
  if (type === 'forensics_report_generated' && last?.type === type) return;
  state.logged.push({ type, severity });
};

// ── Routes ──

function officerRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (method !== 'GET') return null;
  if (sub === '') return json(route, officer());
  if (sub === 'candidates') return json(route, OFFICER_CANDIDATES);
  if (sub === 'manual-ballots') return json(route, { batches: [] });
  if (sub === 'results') {
    state.resultsReads += 1;
    return json(route, RESULTS);
  }
  if (sub === 'integrity') {
    state.integrityRuns.push(state.staged ? 'staged' : 'pass');
    if (state.staged) {
      logOnce('vote_integrity_check', 'critical');
      return json(route, STAGED_FAIL);
    }
    logOnce('vote_integrity_check');
    return json(route, PASS);
  }
  if (sub === 'forensics') {
    state.forensicsReads += 1;
    // The report reads the log before it writes its own row.
    const report = forensics();
    logOnce('forensics_report_generated');
    return json(route, report);
  }
  return null;
}

function fundRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (sub === '' && method === 'GET') return json(route, fund(true));
  if (sub === 'candidates' && method === 'GET') return json(route, FUND_CANDIDATES);
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === 'rollback' && method === 'POST') {
    const body: unknown = request.postDataJSON();
    state.rollbacks.push({ id: FUND_ID, body });
    if (state.fund !== 'closed') return refuse(route, request, `/elections/${FUND_ID}/rollback`);
    state.fund = 'open';
    return json(route, {
      success: true,
      election: fund(false),
      message: `Election rolled back successfully. ${LEADERSHIP_NOTIFIED} leadership members notified.`,
      notifications_sent: LEADERSHIP_NOTIFIED,
    });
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

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (sub === 'verify-receipt' && method === 'POST' && id === OFFICER_ID) {
    const body = request.postDataJSON() as { receipt: string };
    state.receiptChecks.push(body);
    if (body.receipt === DREW_RECEIPT) {
      return json(route, {
        verified: true,
        counted: true,
        message: 'Your vote has been recorded and is counted',
        voted_at: iso(VOTED_HOUR),
        position: 'President',
      });
    }
    return json(route, { verified: false, counted: false, message: 'No matching vote found for this receipt' });
  }
  const answer =
    id === OFFICER_ID ? officerRoute(route, request, sub) : id === FUND_ID ? fundRoute(route, request, sub) : null;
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

test('capture 12-elections-08-auditing', async ({ page }) => {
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
  // 9:15 the morning after the meeting. Timers still run.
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
  const listed = (title: string) => main.getByRole('link', { name: new RegExp(`^${title}\\s*(Closed|Open)`) });
  await main.getByRole('heading', { name: 'Elections', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
  await listed(OFFICER_TITLE).waitFor({ timeout: 15_000 });
  await settle(page);

  const areaNav = main.getByRole('navigation', { name: 'Elections pages' });
  const settingsSections = main.getByRole('navigation', { name: 'Election settings sections' });
  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const section = (name: string) => sections.getByRole('link', { name: new RegExp(`^${name}`) });
  const toast = (text: string) => page.getByRole('status').filter({ hasText: text }).first();
  const checkButton = (name: string) => main.getByRole('button', { name, exact: true });
  const result = main.locator('div.rounded-lg.border.p-4').filter({ hasText: 'valid signatures' });
  const block = (heading: string | RegExp) =>
    main.locator('div.border-t.pt-4').filter({ has: page.getByRole('heading', { name: heading, level: 3 }) });
  const banner = main.getByRole('heading', { name: 'Vote Integrity Issue Detected', level: 3 });
  const verify = main.getByRole('region', { name: 'Verify a vote receipt' });
  const verdict = verify.getByRole('status');

  await recordShots(page, '12-elections-08-auditing', async (shot) => {
    // ── The integrity model ──

    await shot('intro', async () => {
      for (const title of [OFFICER_TITLE, TRUSTEE_TITLE, RUNOFF_TITLE, FUND_TITLE]) {
        await expect(listed(title)).toContainText('Closed');
      }
      await expect(listed(OFFICER_TITLE)).toContainText(`${TOTAL_VOTES} votes`);
      await page.waitForTimeout(1500);
      await centre(page, listed(OFFICER_TITLE));
    });

    await shot('signed', async () => {
      await tap(page, areaNav.getByRole('link', { name: 'Settings', exact: true }));
      await page.waitForURL('**/elections/settings');
      await settingsSections.getByRole('button', { name: 'Security', exact: true }).waitFor();
      await tap(page, settingsSections.getByRole('button', { name: 'Security', exact: true }));
      await main.getByRole('heading', { name: 'Security & Integrity' }).waitFor();
      await expect(
        main.getByText(
          'Integrity measures the platform applies to every ballot, as reported by the server. These are not configurable here.'
        )
      ).toBeVisible();
      await expect(main.getByTestId('security-vote-signatures')).toHaveText('HMAC-SHA256, dedicated signing key');
    });

    await shot('chained', async () => {
      await expect(main.getByTestId('security-chain-hashing')).toHaveText('Enabled');
      await expect(main.getByText('DB-level unique constraint', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
      const receipts = main.getByText('Voter Receipt Hashes', { exact: true });
      await expect(receipts).toBeVisible();
      await centre(page, receipts);
    });

    await shot(
      'anonymity',
      async () => {
        const salt = main.getByTestId('security-salt-rotation');
        await expect(salt).toHaveText('Auto-destroyed on close');
        await centre(page, salt);
        await page.waitForTimeout(1500);
        // Nothing on the Security section can be changed.
        await expect(main.getByRole('switch')).toHaveCount(0);
        expect(state.unexpected).toEqual([]);
      },
      async () => {
        await page.goto(`/elections/${OFFICER_ID}`);
        await main.getByRole('heading', { name: OFFICER_TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await sections.waitFor();
        await settle(page);
      }
    );

    // ── Running an integrity check ──

    await shot('integrity', async () => {
      const link = section('Integrity & Audit');
      await centre(page, link);
      await page.waitForTimeout(1000);
      await tap(page, link);
      await page.waitForURL(`**/elections/${OFFICER_ID}/integrity`);
      await main.getByRole('heading', { name: 'Integrity & Audit', level: 2 }).waitFor();
      await main.getByRole('heading', { name: /^Audit Log \(\d+ entries\)$/ }).waitFor({ timeout: 15_000 });
      expect(state.forensicsReads).toBeGreaterThanOrEqual(1);
      // Loading the report runs no audited check.
      expect(state.integrityRuns).toEqual([]);
      await centre(page, main.getByRole('heading', { name: 'Integrity & Audit', level: 2 }));
    });

    await shot('run-check', async () => {
      await tap(page, checkButton('Run Check'));
      await expect.poll(() => state.integrityRuns).toEqual(['pass']);
      await expect(result).toBeVisible();
      await expect(result.getByText('PASS', { exact: true })).toBeVisible();
      await expect(result).toContainText(`(${TOTAL_VOTES}/${TOTAL_VOTES} valid signatures)`);
      await expect(checkButton('Re-run Check')).toBeVisible();
      await expect(banner).toHaveCount(0);
    });

    await shot('read-result', async () => {
      await expect(result).toContainText(
        `Votes checked: ${TOTAL_VOTES} (${TOTAL_VOTES} counted, 0 pending paper, 0 test)`
      );
      await expect(result).toContainText(`Valid: ${TOTAL_VOTES}`);
      await expect(result).toContainText('Unsigned: 0');
      await expect(result).toContainText('Tampered: 0');
      await expect(result).toContainText(/Vote Chain:\s*Verified/);
      await page.waitForTimeout(1200);
      await centre(page, result.getByText('Vote Chain:', { exact: true }));
    });

    // ── The forensics report ──

    await shot('void', async () => {
      const form = main.getByRole('heading', { name: 'Void a Vote', level: 3 });
      await centre(page, form);
      await expect(
        main.getByText(
          'Removes a vote from the results. The vote record is kept, and the void is logged in the audit trail. A voter receipt can only be used while the election is open and results are hidden.'
        )
      ).toBeVisible();
      await expect(main.getByRole('textbox', { name: 'Vote ID or voter receipt' })).toHaveValue('');
      await expect(checkButton('Void Vote')).toBeDisabled();
      await page.waitForTimeout(1500);
      const voided = block('Voided Votes (0)');
      await expect(voided).toContainText('No votes have been voided.');
      await centre(page, voided);
    });

    await shot('addresses', async () => {
      // No address passed the threshold, and closing erased them all.
      await expect(main.getByRole('heading', { name: 'Suspicious IP Addresses' })).toHaveCount(0);
      await centre(page, block(/^Voting Timeline/));
      await page.waitForTimeout(1500);
    });

    await shot('timeline', async () => {
      const timeline = block(/^Voting Timeline/);
      await expect(timeline).toContainText(`(times in ${ZONE})`);
      await expect(timeline).toContainText(`${dayKey(MEETING_DAY)} 19:00`);
      await expect(timeline).toContainText(String(TOTAL_VOTES));
      await centre(page, timeline);
    });

    await shot('tokens', async () => {
      const tokens = block('Ballot Tokens');
      await centre(page, tokens);
      for (const [label, n] of [
        ['Issued', 13],
        ['Live', 0],
        ['Superseded', 4],
        ['Used', 1],
        ['Expired', 8],
      ] as const) {
        await expect(tokens.getByText(label, { exact: true })).toBeVisible();
        await expect(tokens.getByText(label, { exact: true }).locator('xpath=following-sibling::div')).toHaveText(
          String(n)
        );
      }
    });

    const log = main.getByRole('table', { name: 'Audit log entries' });
    await shot('audit-log', async () => {
      await centre(page, main.getByRole('heading', { name: /^Audit Log/ }));
      await expect(main.getByRole('heading', { name: `Audit Log (${NIGHT_ENTRIES.length} entries)` })).toBeVisible();
      await expect(log.getByRole('row').nth(1)).toContainText('Certified results downloaded');
      await expect(log.getByText('Election closed', { exact: true })).toBeVisible();
      await expect(log.getByText('Election opened', { exact: true })).toHaveCount(1);
      await page.waitForTimeout(1200);
      await centre(page, log.getByText('Election closed', { exact: true }));
    });

    await shot('refresh', async () => {
      const reads = state.forensicsReads;
      const refresh = checkButton('Refresh Forensics Report');
      await centre(page, refresh);
      await tap(page, refresh);
      await expect.poll(() => state.forensicsReads).toBeGreaterThan(reads);
      await expect(
        main.getByRole('heading', { name: `Audit Log (${NIGHT_ENTRIES.length + 2} entries)` })
      ).toBeVisible();
      await expect(log.getByRole('row').nth(1)).toContainText('Vote integrity check');
      await expect(log.getByRole('row').nth(2)).toContainText('Forensics report generated');
      await expect(main.getByRole('button', { name: /Download|Export/ })).toHaveCount(0);
      // The log scrolls inside its own box: back to its newest entries.
      await log.evaluate((table) => table.parentElement?.scrollTo({ top: 0, behavior: 'smooth' }));
      await centre(page, main.getByRole('heading', { name: /^Audit Log/ }));
      await expect(log.getByText('Forensics report generated', { exact: true })).toBeInViewport();
    });

    // ── What a failure looks like ──

    await shot('staged', async () => {
      state.staged = true;
      await centre(page, checkButton('Re-run Check'));
      await tap(page, checkButton('Re-run Check'));
      await expect.poll(() => state.integrityRuns).toEqual(['pass', 'staged']);
      await expect(result.getByText('FAIL', { exact: true })).toBeVisible();
      await expect(result).toContainText(`(${TOTAL_VOTES - 1}/${TOTAL_VOTES} valid signatures)`);
      await expect(result).toContainText('Tampered: 1');
      await expect(banner).toBeVisible();
      await expect(main.getByText('1 tampered vote detected.', { exact: false })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, banner);
    });

    await shot(
      'tampered',
      async () => {
        const ids = result.getByText('Tampered Vote IDs:', { exact: true });
        await centre(page, ids);
        await expect(result.getByText(ALTERED_VOTE, { exact: true })).toBeVisible();
        await page.waitForTimeout(1000);
        await tap(page, result.getByRole('button', { name: 'Void this vote', exact: true }));
        const field = main.getByRole('textbox', { name: 'Vote ID or voter receipt' });
        await expect(field).toHaveValue(ALTERED_VOTE);
        await centre(page, field);
        // Nothing is voided: the button stays off without a reason.
        await expect(checkButton('Void Vote')).toBeDisabled();
      },
      async () => {
        // Off camera, back to the real data: the staged result is gone with the reload.
        state.staged = false;
        await page.goto(`/elections/${OFFICER_ID}/results`);
        await main.getByRole('heading', { name: 'Election Summary' }).waitFor({ timeout: 15_000 });
        await verify.waitFor();
        await settle(page);
      }
    );

    // ── Checking a receipt ──

    const receiptField = verify.getByRole('textbox', { name: 'Receipt' });
    await shot('receipt', async () => {
      await expect(banner).toHaveCount(0);
      await expect(main.getByLabel('Dana Morales: 3 votes, 60%, winner', { exact: true })).toBeVisible();
      await centre(page, verify);
      await tap(page, receiptField);
      await receiptField.fill(DREW_RECEIPT);
      await page.waitForTimeout(600);
    });

    await shot('counted', async () => {
      await tap(page, verify.getByRole('button', { name: 'Verify', exact: true }));
      await expect.poll(() => state.receiptChecks).toEqual([{ receipt: DREW_RECEIPT }]);
      await expect(verdict).toContainText('Vote counted');
      await expect(verdict).toContainText('Your vote has been recorded and is counted');
      await expect(verdict).toContainText(/Recorded .*7:00\sPM/);
      await expect(verdict).toContainText('Position: President');
      await centre(page, verify);
    });

    await shot(
      'unknown',
      async () => {
        await tap(page, receiptField);
        await receiptField.fill(MISTYPED);
        await tap(page, verify.getByRole('button', { name: 'Verify', exact: true }));
        await expect.poll(() => state.receiptChecks).toEqual([{ receipt: DREW_RECEIPT }, { receipt: MISTYPED }]);
        await expect(verdict).toContainText('No matching vote');
        await expect(verdict).toContainText('No matching vote found for this receipt');
        await centre(page, verify);
      },
      async () => {
        await page.goto(`/elections/${OFFICER_ID}`);
        await main.getByRole('heading', { name: OFFICER_TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await checkButton('Roll Back').waitFor();
        await settle(page);
      }
    );

    // ── Disputes and the rollback rule ──

    await shot(
      'blocked',
      async () => {
        const rollBack = checkButton('Roll Back');
        await centre(page, rollBack);
        await expect(rollBack).toBeDisabled();
        await expect(main.locator('#rollback-blocked-reason')).toHaveText(
          'This election cannot be reopened: its anonymity salt was destroyed when it closed, so members who already voted could vote again undetected. Create a new election instead.'
        );
        expect(state.rollbacks).toEqual([]);
      },
      async () => {
        await page.goto(`/elections/${FUND_ID}`);
        await main.getByRole('heading', { name: FUND_TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await checkButton('Roll Back').waitFor();
        await settle(page);
      }
    );

    const modal = page.getByRole('dialog', { name: 'Roll Back Election' });
    await shot('zero-vote', async () => {
      const rollBack = checkButton('Roll Back');
      await centre(page, rollBack);
      await expect(rollBack).toBeEnabled();
      await expect(main.locator('#rollback-blocked-reason')).toHaveCount(0);
      await page.waitForTimeout(1000);
      await tap(page, rollBack);
      await modal.waitFor();
      await expect(modal).toContainText('Change the election status from CLOSED to OPEN');
      await expect(modal).toContainText('Send email notifications to all leadership members');
      await expect(modal).toContainText('Create an audit trail entry with your reason');
      await expect(modal).toContainText(
        'Reopen voting. Every ballot link already emailed stops working, so ballots must be sent again'
      );
    });

    await shot('rollback', async () => {
      const reason = modal.locator('#rollback-reason');
      const submit = modal.getByRole('button', { name: 'Roll Back Election', exact: true });
      await expect(modal.getByText('(minimum 10 characters)')).toBeVisible();
      await tap(page, reason);
      await reason.pressSequentially('Closed by', { delay: 20 });
      await expect(submit).toBeDisabled();
      await reason.pressSequentially(ROLLBACK_REASON.slice('Closed by'.length), { delay: 15 });
      await expect(submit).toBeEnabled();
      await tap(page, submit);
      await expect.poll(() => state.rollbacks).toEqual([{ id: FUND_ID, body: { reason: ROLLBACK_REASON } }]);
    });

    await shot('rolled', async () => {
      await modal.waitFor({ state: 'detached' });
      await expect(toast(`Election rolled back. ${LEADERSHIP_NOTIFIED} leadership members notified.`)).toBeVisible();
      const resend = main.getByTestId('rollback-resend-banner');
      await expect(resend).toContainText('Every ballot link already sent was invalidated by the rollback');
      await expect(resend).toContainText('Reopening regenerated the anonymity salt');
      await expect(resend.getByRole('button', { name: 'Resend Ballot Emails', exact: true })).toBeVisible();
      await centre(page, resend);
    });

    await shot('rules', async () => {
      // Open now, so Roll Back would return it to a draft; Extend Time is beside it.
      await expect(checkButton('Extend Time')).toBeVisible();
      const rollBack = checkButton('Roll Back');
      await expect(rollBack).toBeEnabled();
      await centre(page, rollBack);
      await page.waitForTimeout(1500);
      await noDevOrigin();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  // The staged failure was answered, never written anywhere else.
  expect(state.integrityRuns).toEqual(['pass', 'staged']);
  expect(state.resultsReads).toBeGreaterThanOrEqual(1);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
