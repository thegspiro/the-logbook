import { createHash } from 'node:crypto';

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
 * Elections Deep Dive, Chapters 9–10 — "Proxy Voting" and "Monitoring While
 * Voting Is Open", on a landscape tablet.
 *
 * Picks up where 12-elections-04-voting ends: Riverbend Fire Department's
 * annual officer election is open, its roll frozen at nine members, ballots
 * emailed. Drew Vance and Casey Lindqvist have voted, and so has Dana
 * Morales; Morgan Tate, a life member, checked in and voted for president in
 * the app before he was called out on a run. The browser clock is fixed at
 * 7:25 PM on the meeting day. Quinn Hollister, the secretary, holds the
 * Secretary position's grants; Riley Grant, an administrative member, holds
 * only the baseline Member position's.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - Only the delegating member is emailed when a proxy is authorized
 *   (_notify_proxy_delegator, the "Proxy authorized" template). The holder is
 *   not; they are Cc'd on ballot emails sent to the delegating member after
 *   the authorization (send_ballot_emails' proxy_cc_map), and the in-app
 *   ballot offers them "Voting for".
 * - On an anonymous election the authorization needs the delegating
 *   member's acknowledgement (PROXY_ANONYMITY_ACK_REQUIRED).
 * - The proxy type is stored and shown only; either type covers this
 *   election's authorizations alone.
 * - Revoking is refused once a proxy vote used the authorization; it never
 *   un-casts a vote. The capture revokes an unused one.
 * - A proxy ballot is the delegating member's: their eligibility (including
 *   check-in for items requiring attendance) and their votes so far. A proxy
 *   vote is signed without the hourly rounding, so its receipt keeps its
 *   exact time.
 * - There is no non-voters list on screen: the roster marks who voted, and
 *   Remind Non-Voters shows only a count, which get_non_voters takes over
 *   every active member, so it includes members off the roll; the send then
 *   skips them with the reason.
 * - A receipt for an Approve/Deny item reports the item's title (main, with
 *   this video).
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
const BALLOT_DAY_STAMP = iso(zoned(zoneDay(0), 9, 30));

// ── Meeting night ──

const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
const OPENED = zoned(MEETING_DAY, 18, 40);
const SENT = zoned(MEETING_DAY, 18, 41);
const START = zoned(MEETING_DAY, 19, 0);
const END = zoned(MEETING_DAY, 21, 0);
/** The browser's clock for the whole capture. */
const NOW = zoned(MEETING_DAY, 19, 25);
const NOW_STAMP = iso(NOW);
const at = (h: number, m: number) => iso(zoned(MEETING_DAY, h, m));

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

interface Member {
  id: string;
  first: string;
  last: string;
  type: 'active' | 'life' | 'honorary' | 'administrative' | 'probationary';
  present: boolean;
}

const member = (id: string, first: string, last: string, type: Member['type'], present = true): Member => ({
  id,
  first,
  last,
  type,
  present,
});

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

/** Every active member, ordered as the roster orders them: by last name. */
const MEMBERS: Member[] = [
  member(AMES, 'Jordan', 'Ames', 'honorary'),
  member(BRANDT, 'Avery', 'Brandt', 'active', false),
  member(GRANT, 'Riley', 'Grant', 'administrative'),
  member(ME, SECRETARY.first, SECRETARY.last, 'active'),
  member(LINDQVIST, 'Casey', 'Lindqvist', 'probationary'),
  member(MORALES, 'Dana', 'Morales', 'active'),
  member(NANDA, 'Priya', 'Nandakumar', 'active'),
  member(ORTEGA, 'Luis', 'Ortega', 'active'),
  member(TATE, 'Morgan', 'Tate', 'life'),
  member(VANCE, 'Drew', 'Vance', 'life'),
  member(WHITAKER, 'Sam', 'Whitaker', 'active'),
];

const nameOf = (m: Member) => `${m.first} ${m.last}`;
const emailOf = (m: Member) => `${m.first}.${m.last}@example.com`.toLowerCase();
const byId = (id: string) => MEMBERS.find((m) => m.id === id);
const nameById = (id: string) => {
  const m = byId(id);
  return m ? nameOf(m) : id;
};

const HONORARY = 'Honorary members may not vote';
const OFF_ROLL = 'Not on the voter roll frozen when the election opened';
const SAM_OVERRIDE_REASON = 'Attended the September and October meetings; the sign-in sheets were never entered.';
/** Opening froze the roll without Jordan (honorary) and Avery (not checked in). */
const FROZEN = MEMBERS.filter((m) => m.id !== AMES && m.id !== BRANDT).map((m) => m.id);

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

const PRESIDENT_TITLE = 'Election for President';
const VICE_TITLE = 'Election for Vice President';
const CAMERA_TITLE = 'Purchase a thermal imaging camera';
const BYLAW_TITLE = 'Bylaw Amendment: Station 2 Response Area';
const ITEMS: BallotItem[] = [
  {
    id: 'item_1_president',
    type: 'officer_election',
    title: PRESIDENT_TITLE,
    description: 'Vote for the President position.',
    position: 'President',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  },
  {
    id: 'item_2_vice',
    type: 'officer_election',
    title: VICE_TITLE,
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

/** Treasurer, a plain position, served as an item the way position_ballot_items builds it. */
const TREASURER_ID = `position-${createHash('sha256').update('Treasurer').digest('hex').slice(0, 24)}`;
const TREASURER: BallotItem = {
  id: TREASURER_ID,
  type: 'officer_election',
  title: 'Treasurer',
  position: 'Treasurer',
  vote_type: 'candidate_selection',
  eligible_voter_types: ['all'],
  require_attendance: false,
};
const ALL_ITEMS = [...ITEMS, TREASURER];

const DANA_ID = '0d1c7e52-6a3b-4f8e-9b14-2c5a8e7f3d01';
const LUIS_ID = '1e2d8f63-7b4c-4a9f-8c25-3d6b9f8a4e02';
const PRIYA_ID = '2f3e9a74-8c5d-4b1a-9d36-4e7cab9b5f03';

const ballotCandidate = (
  id: string,
  name: string,
  position: string,
  order: number,
  statement: string | null = null
) => ({
  id,
  election_id: ELECTION_ID,
  name,
  position,
  statement,
  photo_url: null,
  display_order: order,
  nomination_date: BALLOT_DAY_STAMP,
  merged_into_candidate_id: null,
  accepted: true,
  is_write_in: false,
  created_at: BALLOT_DAY_STAMP,
  updated_at: BALLOT_DAY_STAMP,
});

const DANA_STATEMENT =
  'Eight years on the board and two as vice president. I want to finish the Station 2 renovation and keep dues where they are.';

/** BallotCandidateResponse rows, as the ballot reads return them, ordered by position. */
const BALLOT_CANDIDATES = [
  ballotCandidate(DANA_ID, 'Dana Morales', 'President', 0, DANA_STATEMENT),
  ballotCandidate(LUIS_ID, 'Luis Ortega', 'President', 1),
  ballotCandidate(PRIYA_ID, 'Priya Nandakumar', 'Vice President', 0),
  // The Approve and Deny rows each approval item is voted through, created at open.
  ballotCandidate('3a4fab85-9d6e-4c2b-8e47-5f8dbcac6a04', 'Approve', CAMERA.id, 0),
  ballotCandidate('4b5abc96-ae7f-4d3c-9f58-6a9ecdbd7b05', 'Deny', CAMERA.id, 1),
  ballotCandidate('5c6bcda7-bf8a-4e4d-8a69-7bafdece8c06', 'Approve', BYLAW.id, 0),
  ballotCandidate('6d7cdeb8-ca9b-4f5e-9b7a-8cbaefdf9d07', 'Deny', BYLAW.id, 1),
];

/** CandidateResponse rows, as the secretary's candidate list reads them. */
const managerCandidate = (id: string, userId: string, name: string, position: string, order: number) => ({
  ...ballotCandidate(id, name, position, order, order === 0 && position === 'President' ? DANA_STATEMENT : null),
  user_id: userId,
  nominated_by: ME,
  accepted_on_behalf_by: userId === ORTEGA ? ME : null,
  accepted_on_behalf_at: userId === ORTEGA ? BALLOT_DAY_STAMP : null,
});
const MANAGER_CANDIDATES = [
  managerCandidate(DANA_ID, MORALES, 'Dana Morales', 'President', 0),
  managerCandidate(LUIS_ID, ORTEGA, 'Luis Ortega', 'President', 1),
  managerCandidate(PRIYA_ID, NANDA, 'Priya Nandakumar', 'Vice President', 0),
];

// ── Proxy authorizations ──

const AUTH_MORGAN = 'b7e2c4a1-5d3f-4e8a-9c61-2f4a7b9d0e11';
const AUTH_SAM = 'c8f3d5b2-6e4a-4f9b-8d72-3a5b8c0e1f22';
const AUTH_IDS: Record<string, string> = { [TATE]: AUTH_MORGAN, [WHITAKER]: AUTH_SAM };
const MORGAN_REASON = 'Called out on a run after checking in at the meeting.';
const SAM_REASON = 'May have to leave early for a shift at Station 2.';
const ANONYMITY_NOTE =
  'This is an anonymous election, but a proxy ballot is not anonymous: the proxy holder will see how the member votes, and the ballot cast for them is stored linked to their name.';
const DELEGATOR_WARNING =
  'This is an anonymous election, but a proxy ballot is not anonymous: your proxy holder will see how you vote, and the ballot they cast for you is stored linked to your name.';
const MAX_PROXIES = 2;

interface ProxyRecord {
  id: string;
  delegating_user_id: string;
  delegating_user_name: string;
  proxy_user_id: string;
  proxy_user_name: string;
  proxy_type: string;
  reason: string;
  authorized_by: string;
  authorized_by_name: string;
  authorized_at: string;
  revoked_at: string | null;
  anonymity_acknowledged_at: string | null;
}

// ── Receipts: SHA-256 hex of a fixed phrase, one per proxy vote ──

const receipt = (n: number) => createHash('sha256').update(`video proxy receipt ${n}`).digest('hex');
const PROXY_RECEIPTS = [1, 2, 3].map(receipt);
const CAMERA_RECEIPT = PROXY_RECEIPTS[1] ?? '';

const RILEY_TYPE_REASON =
  'This ballot item requires one of these voter types: regular, life. Your current membership type (administrative) does not qualify.';
const REMINDER_MESSAGE = 'This is a reminder to cast your vote. The voting window will be closing soon.';
const ELIGIBLE = FROZEN.length;

// ── State ──

const state = {
  user: 'secretary' as 'secretary' | 'riley',
  authorizations: [] as ProxyRecord[],
  proxyPosts: [] as unknown[],
  proxyDeletes: [] as string[],
  /** Members with a vote on file. */
  voted: new Set<string>([VANCE, LINDQVIST, TATE, MORALES]),
  /** Items Morgan has a vote on: president, cast in the app before he left. */
  morganVoted: [PRESIDENT.id] as string[],
  ballotReads: [] as (string | null)[],
  memberBallots: [] as unknown[],
  receiptChecks: [] as unknown[],
  statsReads: 0,
  nonVoterReads: 0,
  reminders: [] as unknown[],
  jobPolls: 0,
  reminderSentAt: null as string | null,
  logo: '',
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

const turnout = () => Math.round((state.voted.size / ELIGIBLE) * 10000) / 100;

/** ElectionResponse; a member's copy withholds the live counts and lists (W50-70). */
function election(forManager: boolean) {
  return {
    id: ELECTION_ID,
    organization_id: ORG_ID,
    title: TITLE,
    description: DESCRIPTION,
    election_type: 'general',
    positions: OFFICES,
    ballot_items: ITEMS,
    position_eligibility: null,
    eligibility_rules: structuredClone(SETTINGS.annual_eligibility.rules),
    eligibility_override_reason: null,
    meeting_kind: 'annual',
    meeting_date: MEETING.meeting_date,
    meeting_id: MEETING_ID,
    meeting_title: MEETING.title,
    meeting_type: 'annual',
    event_id: null,
    attendees: MEMBERS.filter((m) => m.present).map((m, i) => ({
      user_id: m.id,
      name: nameOf(m),
      checked_in_at: at(18, 10 + i * 2),
      checked_in_by: ME,
    })),
    start_date: iso(OPENED),
    end_date: iso(END),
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
    reminder_sent_at: state.reminderSentAt,
    nomination_deadline: null,
    nominations_closed_at: null,
    ballots_must_be_resent: false,
    ballots_resend_reason: null,
    nominations_announcement: null,
    tie_policy: 'co_winners',
    status: 'open',
    created_by: ME,
    closed_at: null,
    closed_by: null,
    closed_by_name: null,
    results_revisions: null,
    created_at: STAMP,
    updated_at: iso(OPENED),
    email_sent: true,
    email_sent_at: iso(SENT),
    email_recipients: forManager ? FROZEN : null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    total_votes: forManager ? votesCast() : null,
    total_voters: forManager ? state.voted.size : null,
    voter_turnout_percentage: forManager ? turnout() : null,
  };
}

/** The election as the elections list reads it. */
const listItem = () => ({
  id: ELECTION_ID,
  title: TITLE,
  election_type: 'general',
  start_date: iso(OPENED),
  end_date: iso(END),
  closed_at: null,
  status: 'open',
  positions: OFFICES,
  total_votes: state.user === 'secretary' ? votesCast() : null,
  meeting_id: MEETING_ID,
  meeting_title: MEETING.title,
  meeting_date: MEETING.meeting_date,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  enable_runoffs: true,
});

/**
 * Votes on file, by position: Drew four, Casey two, Dana four, Morgan one in
 * the app and whatever Riley casts for him, Luis four once he has voted.
 */
function votesByPosition(): Record<string, number> {
  const tally: Record<string, number> = {
    President: 4,
    'Vice President': 3,
    [CAMERA.id]: 2,
    [BYLAW.id]: 2,
  };
  for (const id of state.morganVoted.slice(1)) {
    const key = ALL_ITEMS.find((i) => i.id === id)?.position ?? id;
    tally[key] = (tally[key] ?? 0) + 1;
  }
  if (state.voted.has(ORTEGA)) {
    for (const key of ['President', 'Vice President', CAMERA.id, BYLAW.id]) tally[key] = (tally[key] ?? 0) + 1;
  }
  return tally;
}
const votesCast = () => Object.values(votesByPosition()).reduce((a, b) => a + b, 0);

/** ElectionStats: participation only, no candidate counts. */
const stats = () => ({
  election_id: ELECTION_ID,
  total_candidates: BALLOT_CANDIDATES.length,
  total_votes_cast: votesCast(),
  total_eligible_voters: ELIGIBLE,
  total_voters: state.voted.size,
  voter_turnout_percentage: turnout(),
  votes_by_position: votesByPosition(),
  voting_timeline: null,
});

// ── The roster, as get_eligibility_roster builds it with the roll frozen ──

const typeAllows = (m: Member, types: string[]) =>
  types.includes('all') || (types.includes('regular') && (m.type === 'active' || m.type === 'life'));

function rosterRow(m: Member) {
  const override = m.id === WHITAKER;
  const onRoll = FROZEN.includes(m.id) || override;
  const gate = m.id === AMES ? HONORARY : null;
  const items = ITEMS.map((item) => {
    const eligible =
      onRoll &&
      (override ||
        (gate === null && typeAllows(m, item.eligible_voter_types) && (!item.require_attendance || m.present)));
    let reason: string | null = null;
    if (!eligible) {
      if (!typeAllows(m, item.eligible_voter_types)) {
        reason = `Membership type '${m.type}' not in required: ${item.eligible_voter_types.join(', ')}`;
      } else if (item.require_attendance && !m.present) {
        reason = 'Not checked in for meeting';
      } else {
        reason = gate;
      }
    }
    return { ballot_item_id: item.id, ballot_item_title: item.title, eligible, reason };
  });
  const count = items.filter((i) => i.eligible).length;
  return {
    user_id: m.id,
    full_name: nameOf(m),
    email: emailOf(m),
    membership_type: m.type,
    has_override: override,
    has_voted: state.voted.has(m.id),
    is_attending: m.present,
    will_receive_ballot: onRoll,
    ballot_sent: FROZEN.includes(m.id),
    eligible_item_count: onRoll ? count : 0,
    total_item_count: ITEMS.length,
    ineligibility_reason: onRoll ? null : (gate ?? OFF_ROLL),
    item_eligibility: items,
  };
}

function roster() {
  const rows = MEMBERS.map(rosterRow);
  const eligible = rows.filter((r) => r.will_receive_ballot).length;
  return {
    election_id: ELECTION_ID,
    election_title: TITLE,
    election_status: 'open',
    total_members: rows.length,
    total_eligible: eligible,
    total_ineligible: rows.length - eligible,
    total_voted: rows.filter((r) => r.has_voted).length,
    total_overrides: rows.filter((r) => r.has_override).length,
    total_ballots_sent: rows.filter((r) => r.ballot_sent).length,
    email_sent_at: iso(SENT),
    roster: rows,
  };
}

const nonVoters = () => MEMBERS.filter((m) => !state.voted.has(m.id));

// ── The in-app ballot, Riley's own or Morgan's by proxy ──

function memberBallot(proxyId: string | null) {
  const forMorgan = proxyId === AUTH_MORGAN;
  return {
    election: {
      id: ELECTION_ID,
      title: TITLE,
      description: DESCRIPTION,
      election_type: 'general',
      meeting_date: iso(START),
      start_date: iso(OPENED),
      end_date: iso(END),
      status: 'open',
      positions: OFFICES,
      ballot_items: ALL_ITEMS,
      allow_write_ins: false,
      voting_method: 'simple_majority',
      max_votes_per_position: 1,
      seats_per_position: 1,
    },
    candidates: BALLOT_CANDIDATES,
    items: ALL_ITEMS.map((item) => {
      // Morgan is a life member and checked in; Riley is administrative.
      const eligible = forMorgan || item.vote_type !== 'approval';
      return {
        ballot_item_id: item.id,
        eligible,
        reason: eligible ? null : RILEY_TYPE_REASON,
        voted: forMorgan && state.morganVoted.includes(item.id),
      };
    }),
    proxy: forMorgan
      ? { authorization_id: AUTH_MORGAN, delegating_user_id: TATE, delegating_user_name: 'Morgan Tate' }
      : null,
  };
}

// ── The forensics report Integrity & Audit loads ──

function forensics() {
  const entry = (n: number, when: string, type: string, severity = 'info') => ({
    id: String(9000 + n),
    timestamp: when,
    event_type: type,
    severity,
    user_id: null,
    ip_address: null,
    event_data: { election_id: ELECTION_ID },
  });
  const entries = [
    entry(14, NOW_STAMP, 'proxy_vote_cast'),
    entry(13, NOW_STAMP, 'proxy_vote_cast'),
    entry(12, NOW_STAMP, 'proxy_vote_cast'),
    entry(11, NOW_STAMP, 'proxy_authorization_revoked'),
    entry(10, NOW_STAMP, 'proxy_authorization_granted', 'warning'),
    entry(9, NOW_STAMP, 'proxy_authorization_granted', 'warning'),
    entry(8, at(19, 16), 'vote_cast'),
    entry(7, at(19, 14), 'vote_cast'),
    entry(6, at(19, 12), 'vote_cast'),
    entry(5, at(19, 8), 'vote_cast'),
    entry(4, at(19, 8), 'vote_cast'),
    entry(3, at(19, 5), 'ballot_submitted_token'),
    entry(2, iso(SENT), 'ballot_emails_sent'),
    entry(1, iso(OPENED), 'election_opened'),
  ];
  return {
    election_id: ELECTION_ID,
    election_title: TITLE,
    election_status: 'open',
    anonymous_voting: true,
    voting_method: 'simple_majority',
    created_at: STAMP,
    vote_integrity: {
      election_id: ELECTION_ID,
      total_votes: votesCast(),
      counted_votes: votesCast(),
      pending_paper_votes: 0,
      test_votes: 0,
      valid_signatures: votesCast(),
      unsigned_votes: 0,
      tampered_votes: 0,
      tampered_vote_ids: [],
      chain_verified: true,
      chain_break_at: null,
      integrity_status: 'PASS',
    },
    deleted_votes: { count: 0, paper_batch_count: 0, records: [] },
    rollback_history: [],
    voting_tokens: {
      total_issued: 9,
      total_used: 1,
      total_superseded: 0,
      total_expired: 0,
      total_live: 8,
      records: [],
    },
    audit_log: { total_entries: entries.length, entries },
    anomaly_detection: { suspicious_ips: {}, unique_ip_count: 5, ip_metadata_purged: false },
    voting_timeline: { [`${dayKey(MEETING_DAY)} 19:00`]: votesCast() },
    voting_timeline_timezone: ZONE,
  };
}

// ── The reminder send ──

function reminderSend() {
  const sent: string[] = [];
  const skipped: { user_id: string; name: string; reason: string }[] = [];
  for (const m of nonVoters()) {
    if (FROZEN.includes(m.id)) sent.push(m.id);
    else skipped.push({ user_id: m.id, name: nameOf(m), reason: m.id === AMES ? HONORARY : OFF_ROLL });
  }
  return { sent, skipped };
}

function reminderJob(status: 'queued' | 'running' | 'completed') {
  const { sent, skipped } = reminderSend();
  return {
    id: 'job-reminder',
    election_id: ELECTION_ID,
    kind: 'reminder',
    status,
    created_at: NOW_STAMP,
    started_at: status === 'queued' ? null : NOW_STAMP,
    finished_at: status === 'completed' ? NOW_STAMP : null,
    result:
      status === 'completed'
        ? {
            success: true,
            recipients_count: sent.length,
            failed_count: 0,
            skipped_count: skipped.length,
            skipped_details: skipped,
            message: `Reminder sent to ${sent.length} non-voter(s). ${skipped.length} skipped (${skipped
              .map((s) => `1: ${s.reason}`)
              .join('; ')})`,
          }
        : null,
    error: null,
  };
}

// ── Routes ──

function proxyRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (sub === 'proxy-authorizations' && method === 'GET') {
    return json(route, {
      election_id: ELECTION_ID,
      election_title: TITLE,
      proxy_voting_enabled: true,
      anonymous_voting: true,
      authorizations: state.authorizations,
    });
  }
  if (sub === 'proxy-authorizations' && method === 'POST') {
    const body = request.postDataJSON() as {
      delegating_user_id: string;
      proxy_user_id: string;
      proxy_type: string;
      reason: string;
      anonymity_acknowledged?: boolean;
    };
    state.proxyPosts.push(body);
    const live = state.authorizations.filter((a) => !a.revoked_at);
    // add_proxy_authorization's refusals, in its order.
    if (body.delegating_user_id === body.proxy_user_id) {
      return json(route, { detail: 'A member cannot be their own proxy' }, 400);
    }
    if (!body.anonymity_acknowledged) {
      return json(route, { detail: 'This is an anonymous election: confirm the acknowledgement.' }, 400);
    }
    if (live.some((a) => a.delegating_user_id === body.delegating_user_id)) {
      return json(
        route,
        {
          detail: `${nameById(body.delegating_user_id)} already has an active proxy authorization for this election`,
        },
        400
      );
    }
    if (live.filter((a) => a.proxy_user_id === body.proxy_user_id).length >= MAX_PROXIES) {
      return json(
        route,
        {
          detail: `${nameById(body.proxy_user_id)} already holds the maximum of ${MAX_PROXIES} proxy authorization(s) for this election`,
        },
        400
      );
    }
    const id = AUTH_IDS[body.delegating_user_id];
    if (!id) return refuse(route, request, `/elections/${ELECTION_ID}/${sub}`);
    const record: ProxyRecord = {
      id,
      delegating_user_id: body.delegating_user_id,
      delegating_user_name: nameById(body.delegating_user_id),
      proxy_user_id: body.proxy_user_id,
      proxy_user_name: nameById(body.proxy_user_id),
      proxy_type: body.proxy_type,
      reason: body.reason,
      authorized_by: ME,
      authorized_by_name: SECRETARY_NAME,
      authorized_at: NOW_STAMP,
      revoked_at: null,
      anonymity_acknowledged_at: NOW_STAMP,
    };
    state.authorizations.push(record);
    return json(route, record, 201);
  }
  const revoke = /^proxy-authorizations\/([^/]+)$/.exec(sub);
  if (revoke && method === 'DELETE') {
    const id = revoke[1] ?? '';
    state.proxyDeletes.push(id);
    const auth = state.authorizations.find((a) => a.id === id);
    if (!auth) return json(route, { detail: 'Proxy authorization not found' }, 404);
    if (auth.revoked_at) return json(route, { detail: 'This proxy authorization has already been revoked' }, 400);
    if (id === AUTH_MORGAN && state.morganVoted.length > 1) {
      return json(route, { detail: 'Cannot revoke — the proxy has already cast a vote using this authorization' }, 400);
    }
    auth.revoked_at = NOW_STAMP;
    return json(route, { success: true, message: 'Proxy authorization revoked' });
  }
  return null;
}

function memberRoute(route: Route, request: Request, sub: string, url: URL) {
  const method = request.method();
  if (sub === 'ballot' && method === 'GET') {
    const proxyId = url.searchParams.get('proxy_authorization_id');
    state.ballotReads.push(proxyId);
    if (proxyId !== null && !state.authorizations.some((a) => a.id === proxyId && !a.revoked_at)) {
      return json(route, { detail: 'Proxy authorization not found' }, 400);
    }
    return json(route, memberBallot(proxyId));
  }
  if (sub === 'ballot/proxies' && method === 'GET') {
    const mine = state.authorizations.filter((a) => a.proxy_user_id === GRANT && !a.revoked_at);
    return json(route, {
      proxies: mine.map((a) => ({
        authorization_id: a.id,
        delegating_user_id: a.delegating_user_id,
        delegating_user_name: a.delegating_user_name,
      })),
      unavailable_reason: null,
    });
  }
  if (sub === 'ballot' && method === 'POST') {
    const body = request.postDataJSON() as {
      votes: { ballot_item_id: string; choice?: string }[];
      proxy_authorization_id?: string;
    };
    state.memberBallots.push(body);
    if (body.proxy_authorization_id !== AUTH_MORGAN) return refuse(route, request, `/elections/${ELECTION_ID}/${sub}`);
    const cast = body.votes.filter((v) => v.choice !== 'abstain').map((v) => v.ballot_item_id);
    state.morganVoted.push(...cast);
    return json(
      route,
      {
        success: true,
        votes_cast: cast.length,
        abstentions: body.votes.length - cast.length,
        message: `Ballot recorded. ${cast.length} vote(s) cast, ${body.votes.length - cast.length} item(s) left open.`,
        receipt_hashes: PROXY_RECEIPTS.slice(0, cast.length),
      },
      201
    );
  }
  if (sub === 'verify-receipt' && method === 'POST') {
    const body = request.postDataJSON() as { receipt: string };
    state.receiptChecks.push(body);
    if (body.receipt === CAMERA_RECEIPT) {
      return json(route, {
        verified: true,
        counted: true,
        message: 'Your vote has been recorded and is counted',
        // A proxy vote is signed without the hourly rounding.
        voted_at: NOW_STAMP,
        position: CAMERA_TITLE,
      });
    }
    return json(route, { verified: false, counted: false, message: 'No matching vote found for this receipt' });
  }
  return null;
}

function secretaryRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (sub === 'candidates' && method === 'GET') return json(route, MANAGER_CANDIDATES);
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === 'eligibility-roster' && method === 'GET') return json(route, roster());
  if (sub === 'voter-overrides' && method === 'GET') {
    return json(route, {
      election_id: ELECTION_ID,
      election_title: TITLE,
      overrides: [
        {
          user_id: WHITAKER,
          member_name: 'Sam Whitaker',
          reason: SAM_OVERRIDE_REASON,
          overridden_by: ME,
          overridden_by_name: SECRETARY_NAME,
          overridden_at: at(18, 30),
        },
      ],
    });
  }
  if (sub === 'stats' && method === 'GET') {
    state.statsReads += 1;
    return json(route, stats());
  }
  if (sub === 'forensics' && method === 'GET') return json(route, forensics());
  if (sub === 'non-voters' && method === 'GET') {
    state.nonVoterReads += 1;
    const list = nonVoters().map((m) => ({ id: m.id, full_name: nameOf(m), email: emailOf(m) }));
    return json(route, { non_voters: list, count: list.length });
  }
  if (sub === 'reminder-send-jobs' && method === 'POST') {
    state.reminders.push(request.postDataJSON());
    return json(route, reminderJob('queued'), 202);
  }
  if (sub === 'ballot-send-jobs/job-reminder' && method === 'GET') {
    state.jobPolls += 1;
    if (state.jobPolls === 1) return json(route, reminderJob('running'));
    state.reminderSentAt = NOW_STAMP;
    return json(route, reminderJob('completed'));
  }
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
      [listItem()].filter((e) => !status || e.status === status)
    );
  }
  if (path === 'settings' && method === 'GET' && manager) return json(route, SETTINGS);

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id !== ELECTION_ID) {
    if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
    state.unmocked.add(`GET /elections/${path}`);
    return route.fallback();
  }
  if (sub === '' && method === 'GET') return json(route, election(manager));

  const answer = manager
    ? (proxyRoute(route, request, sub) ?? secretaryRoute(route, request, sub))
    : memberRoute(route, request, sub, url);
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
  // Morgan's inbox, on the app's own origin.
  await page.route('**/proxy-email', (route) => route.fulfill({ contentType: 'text/html', body: proxyEmail() }));
}

/** The "Proxy authorized" notice, worded as the built-in template renders it for Morgan. */
function proxyEmail(): string {
  const subject = `Proxy authorized — ${TITLE}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<title>${subject}</title>
<style>
  body { margin: 0; background: #e5e7eb; font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #334155; }
  .client { display: flex; min-height: 100vh; }
  .folders { width: 200px; background: #1f2937; color: #e5e7eb; padding: 20px 16px; font-size: 14px; }
  .folders p { margin: 0 0 12px 0; }
  .folders .on { background: #374151; border-radius: 6px; padding: 6px 10px; margin-left: -10px; font-weight: 600; }
  .reader { flex: 1; overflow: auto; max-height: 100vh; }
  .headers { background: #ffffff; border-bottom: 1px solid #d1d5db; padding: 16px 28px; }
  .headers h1 { margin: 0 0 8px 0; font-size: 20px; color: #0f172a; }
  .headers p { margin: 2px 0; font-size: 14px; color: #475569; }
  .mail { background: #eef0f3; padding: 24px 16px 40px 16px; }
  .container { max-width: 600px; margin: 0 auto; }
  .masthead { text-align: center; padding: 0 0 16px 0; font-size: 14px; font-weight: 700; color: #0f172a; }
  .tab { display: flex; justify-content: space-between; background: #b45309; color: #ffffff; border-radius: 12px 12px 0 0; padding: 11px 24px; font-size: 13px; }
  .tab b { font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; }
  .summary { background: #fef3c7; padding: 20px 24px 22px 24px; }
  .summary h2 { margin: 0; font-size: 24px; color: #0f172a; }
  .content { background: #ffffff; border-radius: 0 0 12px 12px; padding: 22px 24px 24px 24px; }
  .content p { margin: 0 0 18px 0; line-height: 1.6; }
  .callout { background: #fffbeb; border-radius: 12px; padding: 16px 24px; margin: 12px 0 0 0; }
  .callout b { display: block; color: #92400e; font-size: 15px; }
  .callout span { color: #78350f; font-size: 15px; }
  .footer { text-align: center; font-size: 12px; color: #4b5563; padding: 18px 8px 4px 8px; }
</style></head>
<body><div class="client">
  <nav class="folders" aria-label="Mail folders"><p class="on">Inbox</p><p>Sent</p><p>Archive</p></nav>
  <main class="reader">
    <section class="headers" aria-label="Message headers">
      <h1>${subject}</h1>
      <p><strong>From:</strong> ${DEPARTMENT} &lt;elections@riverbend.example.org&gt;</p>
      <p><strong>To:</strong> Morgan Tate &lt;morgan.tate@example.com&gt;</p>
    </section>
    <div class="mail"><div class="container" role="article" aria-label="${subject}">
      <div class="masthead">${DEPARTMENT}</div>
      <div class="tab"><b>Election</b></div>
      <div class="summary"><h2>A Proxy Was Authorized for You</h2></div>
      <div class="content" data-testid="email-body">
        <p>Hello Morgan,</p>
        <p>Riley Grant has been authorized to vote on your behalf in <strong>${TITLE}</strong>.</p>
        <p data-testid="anonymity-warning"><strong>${DELEGATOR_WARNING}</strong></p>
      </div>
      <div class="callout"><b>Didn't ask for this?</b><span>Contact your secretary before voting opens.</span></div>
      <div class="footer">This is an automated message from ${DEPARTMENT}.</div>
    </div></div>
  </main>
</div></body></html>`;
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

test('capture 12-elections-05-proxy-monitor', async ({ page }) => {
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
  // 7:25 PM on meeting night. Timers still run.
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

  await page.goto('/elections/settings');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Election Settings' }).first().waitFor({ timeout: 15_000 });
  await settle(page);

  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const section = (name: RegExp) => sections.getByRole('link', { name });
  const toast = (text: string) => page.getByRole('status').filter({ hasText: text }).first();
  const proxyHeading = (n: number) => main.getByRole('heading', { name: `Proxy Voting (${n} active)` });
  const delegating = main.getByRole('combobox', { name: 'Delegating Member (Absent) *' });
  const holder = main.getByRole('combobox', { name: 'Proxy Member (Voting on behalf) *' });
  const reason = main.getByRole('textbox', { name: 'Reason *' });
  const acknowledge = main.getByRole('checkbox', { name: /^The delegating member has been told this and accepts it/ });
  const addAuthorization = main.getByRole('button', { name: 'Add Authorization', exact: true });
  const card = (name: string) => main.locator('div.card-secondary').filter({ hasText: `${name}via` });
  const group = (title: string) => page.getByRole('group', { name: `Voting options for ${title}`, exact: true });
  const itemCard = (title: string) =>
    main.locator('div.card.overflow-hidden').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

  await recordShots(page, '12-elections-05-proxy-monitor', async (shot) => {
    // ── Turning proxy voting on ──

    await shot(
      'intro',
      async () => {
        const allow = main.getByRole('switch', { name: 'Allow proxy voting' });
        await expect(allow).toHaveAttribute('aria-checked', 'true');
        await expect(
          main.getByText(
            'When enabled, a secretary can authorize one member to vote on behalf of another absent member.'
          )
        ).toBeVisible();
        await page.waitForTimeout(2500);
        const max = main.locator('#election-max-proxies');
        await expect(max).toHaveValue(String(MAX_PROXIES));
        await expect(main.locator('#election-max-proxies-hint')).toHaveText(
          'Maximum number of members one person can vote on behalf of, from 1 to 10.'
        );
        await centre(page, max);
      },
      async () => {
        await page.goto(`/elections/${ELECTION_ID}`);
        await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await main.getByRole('button', { name: 'Close Election', exact: true }).waitFor();
        await settle(page);
      }
    );

    // ── Authorizing a proxy ──

    await shot('tab', async () => {
      await tap(page, section(/^Proxy Voting/));
      await page.waitForURL(`**/elections/${ELECTION_ID}/proxies`);
      await proxyHeading(0).waitFor();
      await expect(main.getByText('Proxy voting is enabled for this organization.')).toBeVisible();
      await expect(main.getByText('No proxy authorizations for this election.')).toBeVisible();
      await page.waitForTimeout(1200);
      await tap(page, main.getByRole('button', { name: '+ Add Authorization', exact: true }));
      await main.getByRole('heading', { name: 'New Proxy Authorization' }).waitFor();
      await expect(delegating.locator(`option[value="${TATE}"]`)).toHaveText('Morgan Tate');
      await expect(addAuthorization).toBeDisabled();
    });

    await shot('members', async () => {
      await expect(delegating.locator('option')).toHaveCount(MEMBERS.length + 1);
      await choose(page, delegating, TATE);
      await expect(holder.locator(`option[value="${TATE}"]`)).toHaveCount(0);
      await choose(page, holder, GRANT);
      await expect(delegating.locator(`option[value="${GRANT}"]`)).toHaveCount(0);
      const type = main.getByRole('combobox', { name: 'Type *' });
      await expect(type.locator('option')).toHaveText(['Single Election', 'Standing Proxy']);
      await expect(type).toHaveValue('single_election');
      await centre(page, type);
      await tap(page, reason);
      await reason.pressSequentially(MORGAN_REASON, { delay: 25 });
    });

    await shot('anonymous', async () => {
      const note = main.getByRole('note').filter({ hasText: ANONYMITY_NOTE });
      await centre(page, note);
      await expect(note).toContainText('They will also be emailed this warning.');
      await expect(addAuthorization).toBeDisabled();
      await page.waitForTimeout(1500);
      await tap(page, acknowledge);
      await expect(acknowledge).toBeChecked();
      await expect(addAuthorization).toBeEnabled();
    });

    await shot('added', async () => {
      await tap(page, addAuthorization);
      await expect
        .poll(() => state.proxyPosts)
        .toEqual([
          {
            delegating_user_id: TATE,
            proxy_user_id: GRANT,
            proxy_type: 'single_election',
            reason: MORGAN_REASON,
            anonymity_acknowledged: true,
          },
        ]);
      await expect(toast('Proxy authorization added')).toBeVisible();
      await proxyHeading(1).waitFor();
      const morgan = card('Morgan Tate');
      await expect(morgan).toContainText('Riley Grant');
      await expect(morgan).toContainText('Single Election');
      await expect(morgan).toContainText('Active');
      await expect(morgan).toContainText(MORGAN_REASON);
      await expect(morgan).toContainText(new RegExp(`Authorized .+ by ${SECRETARY_NAME}`));
      await centre(page, morgan);
    });

    await shot('limits', async () => {
      await tap(page, main.getByRole('button', { name: '+ Add Authorization', exact: true }));
      await main.getByRole('heading', { name: 'New Proxy Authorization' }).waitFor();
      await choose(page, delegating, WHITAKER);
      await choose(page, holder, GRANT);
      await tap(page, reason);
      await reason.pressSequentially(SAM_REASON, { delay: 15 });
      await tap(page, acknowledge);
      await tap(page, addAuthorization);
      await expect.poll(() => state.proxyPosts.length).toBe(2);
      expect(state.proxyPosts[1]).toEqual({
        delegating_user_id: WHITAKER,
        proxy_user_id: GRANT,
        proxy_type: 'single_election',
        reason: SAM_REASON,
        anonymity_acknowledged: true,
      });
      await proxyHeading(2).waitFor();
      await centre(page, card('Sam Whitaker'));
    });

    const revokeDialog = page.getByRole('dialog', { name: 'Revoke proxy authorization' });
    await shot(
      'revoke',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Revoke proxy authorization for Sam Whitaker', exact: true }));
        await revokeDialog.waitFor();
        await expect(revokeDialog).toContainText(
          'Revoke the proxy authorization for Sam Whitaker? Their proxy will no longer be able to vote on their behalf.'
        );
        await expect(revokeDialog.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
        await page.waitForTimeout(1500);
        await tap(page, revokeDialog.getByRole('button', { name: 'Revoke', exact: true }));
        await expect.poll(() => state.proxyDeletes).toEqual([AUTH_SAM]);
        await expect(toast('Proxy authorization revoked')).toBeVisible();
        await proxyHeading(1).waitFor();
        const revoked = main.getByRole('heading', { name: 'Revoked (1)' });
        await centre(page, revoked);
        await expect(main.locator('div.card-secondary.opacity-50')).toContainText('Sam Whitaker');
        await expect(main.locator('div.card-secondary.opacity-50')).toContainText(/Revoked \w/);
      },
      async () => {
        await page.goto('/proxy-email');
        await page.getByRole('article', { name: `Proxy authorized — ${TITLE}` }).waitFor();
        await settle(page);
      }
    );

    // ── Who is told ──

    await shot(
      'told',
      async () => {
        await expect(page.getByRole('heading', { name: `Proxy authorized — ${TITLE}`, level: 1 })).toBeVisible();
        const body = page.getByTestId('email-body');
        await expect(body).toContainText(`Riley Grant has been authorized to vote on your behalf in ${TITLE}.`);
        await page.waitForTimeout(1500);
        await centre(page, page.getByTestId('anonymity-warning'));
        await noDevOrigin();
      },
      async () => {
        // Riley signs in on his own device.
        state.user = 'riley';
        await page.goto(`/elections/${ELECTION_ID}`);
        await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await main.getByRole('heading', { name: 'Cast Your Vote' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Casting a proxy ballot ──

    const votingFor = main.getByRole('combobox', { name: 'Voting for' });
    await shot('holder', async () => {
      await expect(sections).toHaveCount(0);
      await expect(main.getByText('Turnout', { exact: true })).toHaveCount(0);
      await expect(main.getByRole('link', { name: /^Results/ })).toHaveCount(0);
      await expect(itemCard(CAMERA_TITLE)).toContainText(RILEY_TYPE_REASON);
      await page.waitForTimeout(1500);
      await centre(page, votingFor);
      await expect(votingFor).toHaveValue('');
      await expect(votingFor.locator('option')).toHaveText(['Myself', 'Morgan Tate (as their proxy)']);
      // Riley's own ballot only, so far (a development build may read it twice).
      expect(new Set(state.ballotReads)).toEqual(new Set([null]));
    });

    await shot('proxy-ballot', async () => {
      await choose(page, votingFor, AUTH_MORGAN);
      const banner = main.getByRole('status').filter({ hasText: 'Voting as proxy for: Morgan Tate' });
      await banner.waitFor();
      await expect(banner).toContainText('This is their ballot. The votes are recorded as theirs, cast by you.');
      await expect.poll(() => state.ballotReads.at(-1)).toBe(AUTH_MORGAN);
      await expect(group(CAMERA_TITLE)).toBeVisible();
      await expect(group(BYLAW_TITLE)).toBeVisible();
      await expect(group(PRESIDENT_TITLE)).toHaveCount(0);
      await centre(page, banner);
      await page.waitForTimeout(1500);
      const president = itemCard(PRESIDENT_TITLE);
      await expect(president).toContainText('Morgan Tate has already voted on this item.');
      await centre(page, president);
    });

    const castDialog = page.getByRole('dialog', { name: "Cast Morgan Tate's ballot" });
    await shot('proxy-choose', async () => {
      const priya = group(VICE_TITLE).getByRole('radio', { name: 'Priya Nandakumar', exact: true });
      await tap(page, priya);
      await expect(priya).toBeChecked();
      const approve = group(CAMERA_TITLE).getByRole('radio', { name: 'Approve', exact: true });
      await tap(page, approve);
      await expect(approve).toBeChecked();
      const deny = group(BYLAW_TITLE).getByRole('radio', { name: 'Deny', exact: true });
      await tap(page, deny);
      await expect(deny).toBeChecked();
      const abstain = group('Treasurer').getByRole('radio', {
        name: 'Abstain (Do not vote on this item)',
        exact: true,
      });
      await tap(page, abstain);
      await expect(abstain).toBeChecked();
      const cast = main.getByRole('button', { name: "Cast Morgan Tate's Ballot", exact: true });
      await expect(cast).toBeEnabled();
      await centre(page, cast);
      await tap(page, cast);
      await castDialog.waitFor();
      await expect(castDialog).toContainText(
        `${VICE_TITLE}: Priya Nandakumar; ${CAMERA_TITLE}: Approve; ${BYLAW_TITLE}: Deny; Treasurer: Abstain (No Vote). Votes cannot be changed once cast; an item you abstain on stays open to vote on later.`
      );
      await expect(castDialog.getByRole('button', { name: 'Change ballot', exact: true })).toBeVisible();
      expect(state.memberBallots).toEqual([]);
    });

    await shot('proxy-cast', async () => {
      await tap(page, castDialog.getByRole('button', { name: 'Cast ballot', exact: true }));
      await expect
        .poll(() => state.memberBallots)
        .toEqual([
          {
            votes: [
              { ballot_item_id: VICE.id, choice: PRIYA_ID },
              { ballot_item_id: CAMERA.id, choice: 'approve' },
              { ballot_item_id: BYLAW.id, choice: 'deny' },
              { ballot_item_id: TREASURER_ID, choice: 'abstain' },
            ],
            proxy_authorization_id: AUTH_MORGAN,
          },
        ]);
      await expect(toast('Ballot recorded. 3 vote(s) cast, 1 item(s) left open.')).toBeVisible();
      await expect(main.getByText('Morgan Tate has already voted on this item.')).toHaveCount(4);
      await expect(group('Treasurer')).toBeVisible();
      const receipts = main.getByTestId('ballot-receipts');
      for (const hash of PROXY_RECEIPTS) await expect(receipts.getByText(hash, { exact: true })).toBeVisible();
      await centre(page, itemCard(CAMERA_TITLE));
      await page.waitForTimeout(1200);
      await centre(page, receipts);
    });

    await shot(
      'stored',
      async () => {
        const form = page.getByRole('region', { name: 'Verify a vote receipt' });
        await centre(page, form);
        const field = form.getByRole('textbox', { name: 'Receipt' });
        await tap(page, field);
        await field.fill(CAMERA_RECEIPT);
        await page.waitForTimeout(600);
        await tap(page, form.getByRole('button', { name: 'Verify', exact: true }));
        await expect.poll(() => state.receiptChecks).toEqual([{ receipt: CAMERA_RECEIPT }]);
        const result = form.getByRole('status');
        await expect(result).toContainText('Vote counted');
        await expect(result).toContainText(/Recorded .*7:25\sPM/);
        await expect(result).toContainText(`Position: ${CAMERA_TITLE}`);
        await centre(page, result);
      },
      async () => {
        // Back to the secretary's tablet.
        state.user = 'secretary';
        await page.goto(`/elections/${ELECTION_ID}/integrity`);
        await main.getByRole('heading', { name: /^Audit Log \(\d+ entries\)$/ }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot(
      'audit',
      async () => {
        const log = main.getByRole('table', { name: 'Audit log entries' });
        await centre(page, main.getByRole('heading', { name: /^Audit Log/ }));
        await expect(log.getByText('Proxy vote cast', { exact: true })).toHaveCount(3);
        await expect(log.getByText('Proxy authorization revoked', { exact: true })).toHaveCount(1);
        await expect(log.getByText('Proxy authorization granted', { exact: true })).toHaveCount(2);
        await expect(log.getByRole('row').filter({ hasText: 'Proxy authorization granted' }).first()).toContainText(
          'warning'
        );
        await page.waitForTimeout(1200);
        await centre(page, log);
      },
      async () => {
        // Luis votes in the room while the secretary moves to the Overview.
        state.voted.add(ORTEGA);
        await page.goto(`/elections/${ELECTION_ID}`);
        await main.getByRole('button', { name: 'Live Turnout', exact: true }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Watching the vote ──

    const panel = main.getByRole('status').filter({ has: page.getByRole('heading', { name: 'Live Turnout' }) });
    await shot('turnout', async () => {
      await expect(main.locator('dl').first()).toContainText('5 voted · 55.56%');
      await page.waitForTimeout(1500);
      const live = main.getByRole('button', { name: 'Live Turnout', exact: true });
      await centre(page, live);
      await tap(page, live);
      await panel.waitFor();
      await expect(panel).toContainText('5Ballots received');
      await expect(panel).toContainText(`${ELIGIBLE}Eligible voters`);
      await expect(panel).toContainText('56%Turnout');
      await expect(panel).toContainText('Quorum met (target 51%)');
      await expect(panel).toContainText('MET');
      await centre(page, panel);
    });

    await shot('sealed', async () => {
      const before = state.statsReads;
      await tap(page, panel.getByRole('button', { name: 'Refresh turnout', exact: true }));
      await expect.poll(() => state.statsReads).toBeGreaterThan(before);
      await expect(panel.getByRole('button', { name: 'Toggle fullscreen', exact: true })).toBeVisible();
      await expect(panel).toContainText(
        'Auto-refreshes every 15 seconds. Candidate tallies stay sealed until the election closes.'
      );
      await expect(section(/^Results/)).toHaveCount(0);
      await page.waitForTimeout(1500);
      await centre(page, sections);
    });

    const rosterHeader = main.getByRole('button', { name: /^Voter Eligibility Roster/ });
    const table = main.getByRole('table', { name: 'Voter eligibility roster' });
    const tile = (label: string) =>
      main.locator('div.rounded-lg.p-3.text-center').filter({ has: page.getByText(label, { exact: true }) });
    await shot(
      'roster',
      async () => {
        await tap(page, section(/^Eligibility/));
        await page.waitForURL(`**/elections/${ELECTION_ID}/eligibility`);
        await rosterHeader.waitFor();
        await centre(page, rosterHeader);
        await expect(tile('Already Voted')).toContainText('5');
        const filters = main.getByRole('group', { name: 'Filter members by status' });
        await tap(page, filters.getByRole('button', { name: 'Already Voted', exact: true }));
        for (const name of ['Drew Vance', 'Casey Lindqvist', 'Morgan Tate', 'Dana Morales', 'Luis Ortega']) {
          await expect(table.getByRole('row').filter({ hasText: name }).first()).toContainText('Voted');
        }
        await expect(table.getByRole('row').filter({ hasText: 'Riley Grant' })).toHaveCount(0);
        await page.waitForTimeout(1200);
        await centre(page, table);
      },
      async () => {
        await tap(page, section(/^Overview/));
        await page.waitForURL(`**/elections/${ELECTION_ID}`);
        await main.getByRole('button', { name: 'Remind Non-Voters', exact: true }).waitFor();
        await settle(page);
      }
    );

    // ── Reminders ──

    const remind = page.getByRole('dialog', { name: 'Remind Non-Voters' });
    await shot('remind', async () => {
      const button = main.getByRole('button', { name: 'Remind Non-Voters', exact: true });
      await centre(page, button);
      await tap(page, button);
      await remind.waitFor();
      expect(state.nonVoterReads).toBe(1);
      await expect(remind).toContainText(
        '6 eligible voters have no electronic ballot on file. Paper ballots are not matched to members, so anyone who voted on paper is included.'
      );
      await expect(remind.getByTestId('reminder-cooldown')).toHaveText(
        'Reminders can be sent at most once every 60 minutes.'
      );
      await expect(remind.getByRole('textbox', { name: 'Reminder message' })).toHaveAttribute(
        'placeholder',
        REMINDER_MESSAGE
      );
      await expect(remind.getByRole('button', { name: 'Send Reminders (6)', exact: true })).toBeEnabled();
    });

    await shot('reminded', async () => {
      await tap(page, remind.getByRole('button', { name: 'Send Reminders (6)', exact: true }));
      await expect.poll(() => state.reminders).toEqual([{ message: REMINDER_MESSAGE }]);
      await expect(toast('Reminders sent to 4 non-voters, 2 skipped (see banner)')).toBeVisible({
        timeout: 15_000,
      });
      await remind.waitFor({ state: 'detached' });
      const banner = main.getByText('2 members skipped when sending reminders');
      await banner.waitFor();
      await expect(main.getByText(HONORARY).first()).toBeVisible();
      await expect(main.getByText(OFF_ROLL).first()).toBeVisible();
      await centre(page, banner);
      await page.waitForTimeout(1200);
      const stamp = main.getByText(/^Reminder sent /);
      await stamp.waitFor();
      await centre(page, stamp);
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
