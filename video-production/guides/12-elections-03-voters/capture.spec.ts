import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { mockClearance } from '../../lib/clearance';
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
import { mockPastMeetings } from '../../lib/pastMeetings';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Elections Deep Dive, Chapters 6–7 — "Who Can Vote" and "Test Ballots &
 * Opening the Election", on a landscape tablet.
 *
 * Picks up where 12-elections-02-ballot ends: Riverbend Fire Department, the
 * draft annual officer election with its four ballot items (President and
 * Vice President for all members, a camera purchase and a bylaw amendment for
 * regular and life members, every one requiring attendance) and Treasurer as
 * a plain race, and its three accepted candidates. Quinn Hollister, the
 * secretary, is signed in with the Secretary position's grants. The browser
 * clock is fixed at 6:40 PM on the meeting day, twenty minutes before the
 * scheduled start.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - The roster's reasons are worded as ElectionService.get_eligibility_roster
 *   words them: the item's voter types first ("Membership type '…' not in
 *   required: …"), then "Not checked in for meeting", then the election's
 *   voter rules (voter_rules.py). The row's Reason is
 *   _get_ineligibility_reason_for_user's.
 * - There is no per-member ballot preview in the app (the backend's
 *   preview-ballot endpoint has no screen); Preview Ballot shows the ballot
 *   items once, for everyone.
 * - An override is added on the Overrides tab with a member picker and a
 *   reason of ten characters or more; it is removed with an inline Confirm
 *   and no reason.
 * - Test Ballot lives in Election Settings and lists draft elections only.
 * - Opening freezes the roll from the roster's will_receive_ballot, so the
 *   send skips anyone off it without an override, with _off_roll_reason.
 * - The eligible-voters list layer has no screen, so it is not narrated.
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

const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-200), 10, 0));
const BALLOT_DAY_STAMP = iso(zoned(zoneDay(0), 9, 30));

// ── Meeting night ──

const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
/** The browser's clock for the whole capture: twenty minutes before the vote. */
const NOW = zoned(MEETING_DAY, 18, 40);
const NOW_STAMP = iso(NOW);
const daysBefore = (n: number) => {
  const day = new Date(MEETING_DAY);
  day.setUTCDate(day.getUTCDate() - n);
  return day;
};
/** "Mar 2, 2027", as voter_rules.row_wait_reason writes a date. */
const shortDate = (day: Date) =>
  day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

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

// ── The members ──

interface Member {
  id: string;
  n: number;
  first: string;
  last: string;
  /** membership_type, as the roster prints it. */
  type: 'active' | 'life' | 'honorary' | 'administrative' | 'probationary';
  present: boolean;
}

const member = (id: string, n: number, first: string, last: string, type: Member['type'], present = true): Member => ({
  id,
  n,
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
  member(AMES, 41, 'Jordan', 'Ames', 'honorary'),
  member(BRANDT, 47, 'Avery', 'Brandt', 'active', false),
  member(GRANT, 52, 'Riley', 'Grant', 'administrative'),
  member(ME, 4, SECRETARY.first, SECRETARY.last, 'active'),
  member(LINDQVIST, 34, 'Casey', 'Lindqvist', 'probationary'),
  member(MORALES, 12, 'Dana', 'Morales', 'active'),
  member(NANDA, 23, 'Priya', 'Nandakumar', 'active'),
  member(ORTEGA, 21, 'Luis', 'Ortega', 'active'),
  member(TATE, 17, 'Morgan', 'Tate', 'life'),
  member(VANCE, 58, 'Drew', 'Vance', 'life'),
  member(WHITAKER, 30, 'Sam', 'Whitaker', 'active'),
];

const nameOf = (m: Member) => `${m.first} ${m.last}`;
const emailOf = (m: Member) => `${m.first}.${m.last}@example.com`.toLowerCase();
const byId = (id: string) => MEMBERS.find((m) => m.id === id);
const numberOf = (m: Member) => `RFD-${String(100 + m.n).padStart(4, '0')}`;

/** The /users list the override picker reads. */
const USERS = MEMBERS.map((m) => ({
  id: m.id,
  organization_id: ORG_ID,
  username: `${m.first[0] ?? ''}${m.last}`.toLowerCase(),
  email: emailOf(m),
  first_name: m.first,
  last_name: m.last,
  full_name: nameOf(m),
  membership_number: numberOf(m),
  status: 'active',
  membership_type: m.type,
  rank: 'firefighter',
}));

// Casey joined eight months ago; probationary members wait twelve.
const CASEY_JOINED = daysBefore(243);
const CASEY_FROM = (() => {
  const day = new Date(CASEY_JOINED);
  day.setUTCMonth(day.getUTCMonth() + 12);
  return day;
})();
const CASEY_WAIT = `Probationary members may vote 12 months after joining the department; eligible from ${shortDate(CASEY_FROM)}`;
const SAM_ATTENDANCE = 'Attended 1 of the last 6 meetings; 3 required to vote';
const HONORARY = 'Honorary members may not vote';
const OFF_ROLL = 'Not on the voter roll frozen when the election opened';
const WAIVER_REASON = 'Transferred from Lakeside Fire Department after six years as a regular member.';
const SAM_NUMBER = 'RFD-0130';
const OVERRIDE_REASON = 'Attended the September and October meetings; the sign-in sheets were never entered.';

// ── The meeting, the election and its ballot, as 12-elections-02-ballot left them ──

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
const START = iso(zoned(MEETING_DAY, 19, 0));
const END = iso(zoned(MEETING_DAY, 21, 0));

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

/** ElectionResponse for the draft, with tonight's check-ins on it. */
const ELECTION = {
  id: NEW_ID,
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
    checked_in_at: iso(new Date(NOW.getTime() - (25 - i) * 60_000)),
    checked_in_by: ME,
  })),
  start_date: START,
  end_date: END,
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
  updated_at: BALLOT_DAY_STAMP,
  email_sent: false,
  email_sent_at: null as string | null,
  email_recipients: null as string[] | null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  total_votes: 0,
  total_voters: 0,
  voter_turnout_percentage: null,
};

const listItem = (e: typeof ELECTION) => ({
  id: e.id,
  title: e.title,
  election_type: 'general',
  start_date: e.start_date,
  end_date: e.end_date,
  closed_at: null as string | null,
  status: e.status,
  positions: OFFICES,
  total_votes: 0,
  meeting_id: MEETING_ID as string | null,
  meeting_title: MEETING.title as string | null,
  meeting_date: MEETING.meeting_date as string | null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  enable_runoffs: true,
});

const PAST = {
  id: PAST_ID,
  title: `${YEAR - 1} Annual Officer Election`,
  election_type: 'general',
  start_date: iso(zoned(LAST_MEETING, 19, 0)),
  end_date: iso(zoned(LAST_MEETING, 21, 0)),
  closed_at: iso(zoned(LAST_MEETING, 20, 40)) as string | null,
  status: 'closed',
  positions: OFFICES,
  total_votes: 102,
  meeting_id: null as string | null,
  meeting_title: null as string | null,
  meeting_date: null as string | null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  enable_runoffs: false,
};

const candidate = (n: number, userId: string, name: string, position: string, onBehalf = false) => ({
  id: `cand-${n + 1}`,
  election_id: NEW_ID,
  user_id: userId,
  name,
  position,
  statement:
    n === 0
      ? 'Eight years on the board and two as vice president. I want to finish the Station 2 renovation and keep dues where they are.'
      : null,
  photo_url: null,
  nomination_date: BALLOT_DAY_STAMP,
  nominated_by: ME,
  accepted: true,
  accepted_on_behalf_by: onBehalf ? ME : null,
  accepted_on_behalf_at: onBehalf ? BALLOT_DAY_STAMP : null,
  is_write_in: false,
  display_order: n,
  created_at: BALLOT_DAY_STAMP,
  updated_at: BALLOT_DAY_STAMP,
});

const CANDIDATES = [
  candidate(0, MORALES, 'Dana Morales', 'President'),
  candidate(1, ORTEGA, 'Luis Ortega', 'President', true),
  candidate(2, NANDA, 'Priya Nandakumar', 'Vice President'),
];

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

interface OverrideRecord {
  user_id: string;
  member_name: string;
  reason: string;
  overridden_by: string;
  overridden_by_name: string;
  overridden_at: string;
}

const state = {
  election: structuredClone(ELECTION),
  caseyWaived: false,
  waiverPuts: [] as unknown[],
  overrides: [] as OverrideRecord[],
  overridePosts: [] as unknown[],
  overrideDeletes: [] as string[],
  testBallots: [] as { id: string; body: unknown }[],
  opens: [] as unknown[],
  frozen: null as string[] | null,
  sends: [] as unknown[],
  jobPolls: 0,
  logo: '',
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

// ── Eligibility, as ElectionService decides it ──

/** Why the election's voter rules refuse this member (_universal_gate), or null. */
function gateReason(m: Member): string | null {
  if (m.id === AMES) return HONORARY;
  if (m.id === LINDQVIST && !state.caseyWaived) return CASEY_WAIT;
  if (m.id === WHITAKER) return SAM_ATTENDANCE;
  return null;
}

/** _user_has_role_type for the voter types these items use. */
const typeAllows = (m: Member, types: string[]) =>
  types.includes('all') || (types.includes('regular') && (m.type === 'active' || m.type === 'life'));

const hasOverride = (m: Member) => state.overrides.some((o) => o.user_id === m.id);

/** One roster row, as get_eligibility_roster builds it. */
function rosterRow(m: Member) {
  const override = hasOverride(m);
  const gate = override ? null : gateReason(m);
  const items = ITEMS.map((item) => {
    const eligible =
      override ||
      (gate === null && typeAllows(m, item.eligible_voter_types) && (!item.require_attendance || m.present));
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
  let overall: string | null = null;
  if (count === 0 && !override) {
    if (gate) overall = gate;
    else {
      const blocked = ITEMS.filter((i) => typeAllows(m, i.eligible_voter_types) && i.require_attendance).length;
      overall = `not checked in for ${blocked}/${ITEMS.length} attendance-required item(s)`;
    }
  }
  let will = count > 0 || override;
  if (state.frozen && !override && !state.frozen.includes(m.id)) {
    will = false;
    overall = gate ?? OFF_ROLL;
  }
  return {
    user_id: m.id,
    full_name: nameOf(m),
    email: emailOf(m),
    membership_type: m.type,
    has_override: override,
    has_voted: false,
    is_attending: m.present,
    will_receive_ballot: will,
    ballot_sent: (state.election.email_recipients ?? []).includes(m.id),
    eligible_item_count: will ? count : 0,
    total_item_count: ITEMS.length,
    ineligibility_reason: overall,
    item_eligibility: items,
  };
}

function roster() {
  const rows = MEMBERS.map(rosterRow);
  const eligible = rows.filter((r) => r.will_receive_ballot).length;
  return {
    election_id: NEW_ID,
    election_title: TITLE,
    election_status: state.election.status,
    total_members: rows.length,
    total_eligible: eligible,
    total_ineligible: rows.length - eligible,
    total_voted: 0,
    total_overrides: rows.filter((r) => r.has_override).length,
    total_ballots_sent: rows.filter((r) => r.ballot_sent).length,
    email_sent_at: state.election.email_sent_at,
    roster: rows,
  };
}

/** send_ballot_emails on the frozen roll: who is sent a ballot and who is skipped, with why. */
function ballotSend() {
  const sent: string[] = [];
  const skipped: { user_id: string; name: string; reason: string }[] = [];
  for (const m of MEMBERS) {
    if (hasOverride(m) || (state.frozen ?? []).includes(m.id)) sent.push(m.id);
    else skipped.push({ user_id: m.id, name: nameOf(m), reason: gateReason(m) ?? OFF_ROLL });
  }
  return { sent, skipped };
}

// ── The profile Casey's waiver is set on ──

function votingEligibility() {
  const waived = state.caseyWaived;
  const outcome = (kind: string) => ({
    meeting_kind: kind,
    state: waived ? 'waived' : 'waiting',
    months: 12,
    eligible_from: waived ? null : dayKey(CASEY_FROM),
    reason: waived ? null : CASEY_WAIT,
  });
  return {
    user_id: LINDQVIST,
    member_type: 'probationary',
    member_type_label: 'Probationary',
    type_since: dayKey(CASEY_JOINED),
    wait_starts: dayKey(CASEY_JOINED),
    voting_wait_from: null,
    voting_wait_waived: waived,
    voting_wait_override_reason: waived ? WAIVER_REASON : null,
    outcomes: ['regular', 'annual', 'bylaws', 'special'].map(outcome),
  };
}

function caseyProfile() {
  const casey = byId(LINDQVIST);
  return {
    id: LINDQVIST,
    organization_id: ORG_ID,
    username: 'clindqvist',
    email: casey ? emailOf(casey) : '',
    first_name: 'Casey',
    middle_name: null,
    last_name: 'Lindqvist',
    preferred_name: null,
    full_name: 'Casey Lindqvist',
    display_name: 'Casey Lindqvist',
    membership_number: casey ? numberOf(casey) : '',
    phone: null,
    mobile: null,
    personal_email: null,
    photo_url: null,
    status: 'active',
    is_active: true,
    mfa_enabled: true,
    rank: 'firefighter',
    member_class: 'operational',
    membership_type: 'probationary',
    member_status: 'probationary',
    hire_date: dayKey(CASEY_JOINED),
    service_since: dayKey(CASEY_JOINED),
    station: 'Station 1',
    platoon: null,
    notification_preferences: { email_notifications: true, sms_notifications: false },
    profile_visibility: { email: true, personal_email: false, phone: false, mobile: false, address: false },
    roles: [],
    past_positions: [],
    permissions: [],
  };
}

/** GET /users/{id}/service-history for Casey: one period, from the day she joined. */
function caseyService() {
  const since = dayKey(CASEY_JOINED);
  const days = Math.round((NOW.getTime() - CASEY_JOINED.getTime()) / 86_400_000);
  return {
    user_id: LINDQVIST,
    hire_date: since,
    periods: [
      {
        id: `sp-${LINDQVIST}`,
        start_date: since,
        start_is_hire_date: true,
        end_date: null,
        separation_status: null,
        counts_toward_service: true,
        notes: null,
        days,
      },
    ],
    credited_days: days,
    credited_years: Math.round((days / 365.25) * 10) / 10,
    prior_days: 0,
    effective_service_start: since,
    is_recorded: true,
    is_estimated: false,
    default_rejoin_credit: 'continue',
  };
}

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();

  if (path === '' && method === 'GET') {
    const status = url.searchParams.get('status_filter');
    return json(
      route,
      [listItem(state.election), PAST].filter((e) => !status || e.status === status)
    );
  }
  if (path === 'settings' && method === 'GET') return json(route, SETTINGS);
  if (path === `members/${LINDQVIST}/voting-eligibility`) {
    if (method === 'GET') return json(route, votingEligibility());
    if (method === 'PUT') {
      const body = request.postDataJSON() as { voting_wait_waived?: boolean };
      state.waiverPuts.push(body);
      state.caseyWaived = body.voting_wait_waived === true;
      return json(route, votingEligibility());
    }
  }

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id !== NEW_ID) {
    if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
    state.unmocked.add(`GET /elections/${path}`);
    return route.fallback();
  }

  if (sub === '' && method === 'GET') return json(route, state.election);
  if (sub === 'candidates' && method === 'GET') return json(route, CANDIDATES);
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === 'eligibility-roster' && method === 'GET') return json(route, roster());
  if (sub === 'voter-overrides' && method === 'GET') {
    return json(route, { election_id: NEW_ID, election_title: TITLE, overrides: state.overrides });
  }
  if (sub === 'voter-overrides' && method === 'POST') {
    const body = request.postDataJSON() as { user_id: string; reason: string };
    state.overridePosts.push(body);
    const target = byId(body.user_id);
    if (!target) return refuse(route, request, `/elections/${path}`);
    const record: OverrideRecord = {
      user_id: target.id,
      member_name: nameOf(target),
      reason: body.reason,
      overridden_by: ME,
      overridden_by_name: `${SECRETARY.first} ${SECRETARY.last}`,
      overridden_at: NOW_STAMP,
    };
    state.overrides.push(record);
    return json(route, record, 201);
  }
  const removal = /^voter-overrides\/([^/]+)$/.exec(sub);
  if (removal && method === 'DELETE') {
    state.overrideDeletes.push(removal[1] ?? '');
    return refuse(route, request, `/elections/${path}`);
  }
  if (sub === 'send-test-ballot' && method === 'POST') {
    state.testBallots.push({ id, body: request.postData() });
    return json(route, { success: true, message: 'Test ballot sent to your email' });
  }
  if (sub === 'open' && method === 'POST') {
    state.opens.push(request.postData());
    // open_election: freeze the roll from the roster, clamp a future start to now.
    state.frozen = roster()
      .roster.filter((r) => r.will_receive_ballot)
      .map((r) => r.user_id);
    state.election = { ...state.election, status: 'open', start_date: NOW_STAMP, updated_at: NOW_STAMP };
    return json(route, state.election);
  }
  if (sub === 'ballot-send-jobs' && method === 'POST') {
    state.sends.push(request.postDataJSON());
    return json(route, sendJob('queued'), 202);
  }
  if (sub === 'ballot-send-jobs/job-ballots' && method === 'GET') {
    state.jobPolls += 1;
    if (state.jobPolls === 1) return json(route, sendJob('running'));
    if (!state.election.email_sent) {
      state.election = {
        ...state.election,
        email_sent: true,
        email_sent_at: NOW_STAMP,
        email_recipients: ballotSend().sent,
      };
    }
    return json(route, sendJob('completed'));
  }
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  state.unmocked.add(`GET /elections/${path}`);
  return route.fallback();
}

/** The queued ballot send, as BallotSendJobResponse reports it. */
function sendJob(status: 'queued' | 'running' | 'completed') {
  const { sent, skipped } = ballotSend();
  const reasons = skipped.map((s) => s.reason);
  return {
    id: 'job-ballots',
    election_id: NEW_ID,
    kind: 'ballots',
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
            message: `Ballot emails sent to ${sent.length} recipient(s). ${skipped.length} skipped (${reasons
              .map((r) => `1: ${r}`)
              .join('; ')}). Eligibility summary emailed to you`,
          }
        : null,
    error: null,
  };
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
  await mockPastMeetings(page, { pending: [], members: [], confirmed: [] });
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
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty as it did when this was shot.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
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
      if (path === `${LINDQVIST}/with-roles`) return json(route, caseyProfile());
      if (path === 'contact-info-enabled') {
        return json(route, { enabled: true, show_email: true, show_phone: false, show_mobile: false });
      }
      if (path === `${LINDQVIST}/leaves-of-absence`) return json(route, []);
      if (path === `${LINDQVIST}/qualifications`) return json(route, []);
      if (path === `${LINDQVIST}/service-history`) return json(route, caseyService());
      if (path === `${LINDQVIST}/supervisor`) return json(route, { member_id: LINDQVIST, current: null, history: [] });
      if (path === `${LINDQVIST}/status-change`) {
        return json(route, {
          user_id: LINDQVIST,
          status: 'active',
          status_changed_at: null,
          status_change_reason: null,
          allowed_next_statuses: ['suspended', 'probationary', 'dropped_voluntary', 'dropped_involuntary', 'deceased'],
        });
      }
      state.unmocked.add(`GET /users/${path}`);
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/qualifications',
    (route) => json(route, { built_in: [], department: [] })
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12-elections-03-voters', async ({ page }) => {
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
  // Meeting night, twenty minutes before the scheduled start. Timers still run.
  await page.clock.setFixedTime(NOW);
  await mockElections(page);
  await mockClearance(page);

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);

  await page.goto(`/elections/${NEW_ID}`);
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
  await expect(main.getByRole('button', { name: 'Open Election', exact: true })).toBeVisible();
  await settle(page);

  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const section = (name: RegExp) => sections.getByRole('link', { name });
  const toast = (text: string) => page.getByRole('status').filter({ hasText: text }).first();
  const table = main.getByRole('table', { name: 'Voter eligibility roster' });
  const rowOf = (name: string) => table.getByRole('row').filter({ hasText: name }).first();
  const rosterHeader = main.getByRole('button', { name: /^Voter Eligibility Roster/ });
  const filters = main.getByRole('group', { name: 'Filter members by status' });
  const tile = (label: string) =>
    main.locator('div.rounded-lg.p-3.text-center').filter({ has: page.getByText(label, { exact: true }) });
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await recordShots(page, '12-elections-03-voters', async (shot) => {
    // ── Who can vote ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
      await tap(page, section(/^Eligibility/));
      await page.waitForURL(`**/elections/${NEW_ID}/eligibility`);
      await rosterHeader.waitFor();
      await settle(page);
    });

    const panel = main.locator('section[aria-labelledby="election-eligibility-rules-heading"]');
    const ruleId = (row: string, field: string) => main.locator(`#election-${NEW_ID}-eligibility-${row}-${field}`);
    const group = (label: string) => panel.getByRole('group', { name: `${label} members`, exact: true });

    await shot('rules', async () => {
      await expect(panel.getByRole('heading', { name: 'Voter rules by member type' })).toBeVisible();
      await expect(panel.getByText(/^Copied from the department's defaults in Election Settings/)).toBeVisible();
      await expect(main.locator(`#election-${NEW_ID}-meeting-kind`)).toHaveValue('annual');
      await page.waitForTimeout(1500);
      await centre(page, group('Regular'));
      await expect(ruleId('regular', 'att-0-min_meetings')).toHaveValue('3');
      await expect(ruleId('regular', 'att-0-of_last_meetings')).toHaveValue('6');
      await page.waitForTimeout(1500);
      await centre(page, group('Probationary'));
      await expect(ruleId('probationary', 'wait-months')).toHaveValue('12');
      await expect(ruleId('probationary', 'wait-from')).toHaveValue('joined');
    });

    await shot('layers', async () => {
      await centre(page, group('Honorary'));
      await expect(ruleId('honorary', 'may-vote')).toHaveValue('no');
      await page.waitForTimeout(1500);
      const administrative = group('Administrative');
      await centre(page, administrative);
      await expect(administrative).toContainText('must meet both');
      await page.waitForTimeout(1500);
      await expect(panel.getByRole('button', { name: 'Save voter rules' })).toBeDisabled();
      await centre(page, panel.getByRole('button', { name: 'Save voter rules' }));
    });

    // ── The eligibility roster ──

    await shot('roster', async () => {
      await centre(page, rosterHeader);
      await expect(rosterHeader).toContainText('7 eligible / 11 total');
      await expect(tile('Will Receive Ballot')).toContainText('7');
      await expect(tile('Ineligible')).toContainText('4');
      await expect(tile('Voter Overrides')).toContainText('0');
      await expect(tile('Already Voted')).toContainText('0');
      await page.waitForTimeout(1200);
      await centre(page, main.getByText('4 members', { exact: true }));
    });

    await shot('colors', async () => {
      await centre(page, rowOf('Dana Morales'));
      await expect(rowOf('Dana Morales')).toContainText('Present');
      await expect(rowOf('Dana Morales')).toContainText('4/4');
      await expect(rowOf('Avery Brandt')).not.toContainText('Present');
      await expect(rowOf('Avery Brandt').getByRole('img', { name: 'Will not receive ballot' })).toBeVisible();
      await expect(rowOf('Jordan Ames')).toContainText(HONORARY);
      await page.waitForTimeout(1500);
      await centre(page, rowOf('Sam Whitaker'));
    });

    await shot('partial', async () => {
      const riley = rowOf('Riley Grant');
      await centre(page, riley);
      await expect(riley).toContainText('2/4');
      await tap(page, riley);
      await expect(riley).toHaveAttribute('aria-expanded', 'true');
      const detail = main.getByText('Per-Item Eligibility');
      await detail.waitFor();
      await expect(table).toContainText("Membership type 'administrative' not in required: regular, life");
      await centre(page, detail);
      await page.waitForTimeout(1200);
      await tap(page, riley);
      await expect(riley).toHaveAttribute('aria-expanded', 'false');
    });

    await shot('ineligible', async () => {
      await centre(page, filters);
      await tap(page, filters.getByRole('button', { name: 'Ineligible', exact: true }));
      await expect(table.getByRole('row').filter({ hasText: 'Dana Morales' })).toHaveCount(0);
      await expect(rowOf('Jordan Ames')).toContainText(HONORARY);
      await expect(rowOf('Casey Lindqvist')).toContainText(CASEY_WAIT);
      await expect(rowOf('Sam Whitaker')).toContainText(SAM_ATTENDANCE);
      await expect(rowOf('Avery Brandt')).toContainText('not checked in for 4/4 attendance-required item(s)');
      await centre(page, rowOf('Casey Lindqvist'));
    });

    await shot(
      'search',
      async () => {
        await tap(page, filters.getByRole('button', { name: 'All Members', exact: true }));
        const search = main.getByRole('textbox', { name: 'Search members' });
        await centre(page, search);
        await tap(page, search);
        await search.pressSequentially('Whitaker', { delay: 80 });
        await expect(main.getByText('Showing 1 of 11 members')).toBeVisible();
        const sam = rowOf('Sam Whitaker');
        await tap(page, sam);
        await expect(sam).toHaveAttribute('aria-expanded', 'true');
        const detail = main.getByText('Per-Item Eligibility');
        await detail.waitFor();
        for (const item of ITEMS) await expect(table).toContainText(item.title);
        await centre(page, detail);
      },
      async () => {
        await page.goto(`/members/${LINDQVIST}?tab=voting`);
        await main.getByRole('heading', { name: 'Voting eligibility' }).waitFor({ timeout: 15_000 });
        await settle(page);
        await centre(page, main.getByRole('heading', { name: 'Voting eligibility' }));
      }
    );

    // ── Waiting periods ──

    const card = main.locator('section[aria-labelledby="voting-eligibility-heading"]');
    await shot('profile', async () => {
      const fields = card.getByTestId('voting-eligibility-fields');
      await expect(fields).toContainText('Probationary');
      await expect(card.getByTestId('wait-outcome-annual')).toContainText(CASEY_WAIT);
      await page.waitForTimeout(1500);
      await centre(page, card.getByTestId('wait-outcome-special'));
    });

    await shot(
      'waive',
      async () => {
        const from = card.locator('#voting-wait-from');
        await centre(page, from);
        await expect(from).toHaveValue('');
        await page.waitForTimeout(900);
        await tap(page, card.getByRole('checkbox', { name: 'Waive the waiting period' }));
        const reason = card.locator('#voting-wait-reason');
        await tap(page, reason);
        await reason.pressSequentially(WAIVER_REASON, { delay: 25 });
        await tap(page, card.getByRole('button', { name: 'Save override', exact: true }));
        await expect
          .poll(() => state.waiverPuts)
          .toEqual([{ voting_wait_from: null, voting_wait_waived: true, reason: WAIVER_REASON }]);
        await expect(toast('Voting eligibility saved')).toBeVisible();
        await expect(card.getByTestId('wait-outcome-annual')).toContainText('Waiting period waived');
        await expect(card.getByRole('button', { name: 'Remove override', exact: true })).toBeVisible();
      },
      async () => {
        await page.goto(`/elections/${NEW_ID}/overrides`);
        await main.getByRole('heading', { name: 'Voter Overrides (0)' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Voter overrides ──

    const addOverride = main.getByRole('button', { name: 'Add Override', exact: true });
    await shot('override-form', async () => {
      await expect(main.getByText('No voter overrides.')).toBeVisible();
      await tap(page, main.getByRole('button', { name: '+ Add Override', exact: true }));
      const picker = main.locator('#voter-override-member');
      await picker.waitFor();
      await expect(addOverride).toBeDisabled();
      await expect(picker.locator(`option[value="${WHITAKER}"]`)).toHaveText(`Sam Whitaker (#${SAM_NUMBER})`);
      await choose(page, picker, WHITAKER);
      const reason = main.locator('#voter-override-reason');
      await tap(page, reason);
      await reason.pressSequentially('Attended', { delay: 60 });
      await expect(main.getByText('2 more characters needed')).toBeVisible();
      await expect(addOverride).toBeDisabled();
      await page.waitForTimeout(1200);
    });

    await shot('override-added', async () => {
      const reason = main.locator('#voter-override-reason');
      await reason.pressSequentially(OVERRIDE_REASON.slice('Attended'.length), { delay: 20 });
      await expect(addOverride).toBeEnabled();
      await tap(page, addOverride);
      await expect.poll(() => state.overridePosts).toEqual([{ user_id: WHITAKER, reason: OVERRIDE_REASON }]);
      await expect(toast('Voter override added')).toBeVisible();
      await main.getByRole('heading', { name: 'Voter Overrides (1)' }).waitFor();
      await expect(main.getByText(OVERRIDE_REASON)).toBeVisible();
      await expect(main.getByText(/^Overridden by Quinn Hollister on /)).toBeVisible();
    });

    await shot('remove', async () => {
      await tap(page, main.getByRole('button', { name: 'Remove override for Sam Whitaker', exact: true }));
      const confirm = main.getByRole('button', { name: 'Confirm removal of override for Sam Whitaker', exact: true });
      await confirm.waitFor();
      await page.waitForTimeout(1800);
      await tap(page, main.locator('div.card-secondary').getByRole('button', { name: 'Cancel', exact: true }));
      await expect(confirm).toHaveCount(0);
      expect(state.overrideDeletes).toEqual([]);
      await expect(main.getByRole('heading', { name: 'Voter Overrides (1)' })).toBeVisible();
    });

    await shot(
      'roster-after',
      async () => {
        await tap(page, section(/^Eligibility/));
        await page.waitForURL(`**/elections/${NEW_ID}/eligibility`);
        await rosterHeader.waitFor();
        await expect(rosterHeader).toContainText('9 eligible / 11 total');
        await centre(page, rosterHeader);
        await expect(tile('Voter Overrides')).toContainText('1');
        const sam = rowOf('Sam Whitaker');
        await expect(sam).toContainText('Override');
        await expect(sam).toContainText('4/4');
        await expect(rowOf('Casey Lindqvist')).toContainText('2/4');
        await page.waitForTimeout(1200);
        await centre(page, sam);
      },
      async () => {
        await page.goto('/elections/settings');
        await main.getByRole('heading', { name: 'Election Settings' }).first().waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Test ballot ──

    const settingsNav = page.getByRole('navigation', { name: 'Election settings sections' });
    await shot('test-ballot', async () => {
      await tap(page, settingsNav.getByRole('button', { name: /^Test Ballot/ }));
      const select = main.locator('#test-ballot-election');
      await select.waitFor();
      await expect(select.locator('option')).toHaveText(['Select a draft election…', TITLE]);
      const send = main.getByRole('button', { name: 'Send Test Ballot' });
      await expect(send).toBeDisabled();
      await choose(page, select, NEW_ID);
      await expect(send).toBeEnabled();
      await tap(page, send);
      await expect.poll(() => state.testBallots).toEqual([{ id: NEW_ID, body: null }]);
      await expect(toast('Test ballot sent to your email')).toBeVisible();
    });

    await shot(
      'test-explained',
      async () => {
        const lead = main.getByText(/^Send yourself a test ballot to preview the voting experience/);
        await centre(page, lead);
        await expect(lead).toContainText('Test votes are clearly marked and excluded from real results.');
        await page.waitForTimeout(1200);
      },
      async () => {
        await page.goto(`/elections/${NEW_ID}`);
        await main.getByRole('button', { name: 'Preview Ballot', exact: true }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Opening the election ──

    const preview = page.getByRole('dialog').filter({ hasText: 'BALLOT PREVIEW' });
    await shot('preview', async () => {
      const button = main.getByRole('button', { name: 'Preview Ballot', exact: true });
      await centre(page, button);
      await tap(page, button);
      await preview.waitFor();
      await expect(preview).toContainText('This is how voters will see the ballot');
      for (const item of ITEMS) await expect(preview.getByRole('heading', { name: item.title })).toBeVisible();
      await expect(preview.getByRole('radio', { name: 'Dana Morales' })).toBeDisabled();
      await page.waitForTimeout(1200);
      await centre(page, preview.getByRole('heading', { name: CAMERA_TITLE }));
      await page.waitForTimeout(1200);
      await tap(page, preview.getByRole('button', { name: 'Close Preview', exact: true }));
      await preview.waitFor({ state: 'detached' });
    });

    const confirm = page.getByRole('dialog', { name: 'Open election' });
    await shot('open-confirm', async () => {
      await tap(page, main.getByRole('button', { name: 'Open Election', exact: true }));
      await confirm.waitFor();
      await expect(confirm).toContainText('Open voting now? The scheduled start');
      await expect(confirm).toContainText('moves to now, the voter roll is frozen and the ballot locks.');
      await expect(confirm).toContainText('Ballot emails are not sent by this step');
      await expect(confirm.getByRole('button', { name: 'Keep as draft', exact: true })).toBeVisible();
    });

    await shot('opened', async () => {
      await tap(page, confirm.getByRole('button', { name: 'Open election', exact: true }));
      await expect.poll(() => state.opens).toEqual([null]);
      await expect(toast('Election opened — start moved from')).toBeVisible();
      await main.getByRole('button', { name: 'Close Election', exact: true }).waitFor();
      expect(state.frozen).toEqual(MEMBERS.filter((m) => ![AMES, BRANDT].includes(m.id)).map((m) => m.id));
      const notSent = main.getByText(/^Ballots have not been emailed yet\./);
      await centre(page, notSent);
    });

    // ── Sending ballots ──

    const modal = page.getByRole('dialog', { name: 'Send Ballot Emails' });
    const MESSAGE = 'Voting is open until nine tonight. Ask the secretary if your link does not work.';
    await shot('send-modal', async () => {
      await tap(page, main.getByRole('button', { name: 'Send Ballot Emails', exact: true }));
      await modal.waitFor();
      await expect(modal).toContainText('This will send ballot emails to all active members in the organization.');
      await expect(modal.locator('#ballot-email-subject')).toHaveAttribute('placeholder', `Ballot Available: ${TITLE}`);
      const message = modal.locator('#ballot-email-message');
      await tap(page, message);
      await message.pressSequentially(MESSAGE, { delay: 20 });
      await expect(modal.getByRole('checkbox', { name: /^Email me a summary of who received ballots/ })).toBeChecked();
    });

    await shot('sent', async () => {
      await tap(page, modal.getByRole('button', { name: 'Send Ballots', exact: true }));
      await expect
        .poll(() => state.sends)
        .toEqual([{ message: MESSAGE, include_ballot_link: true, send_eligibility_summary: true }]);
      await expect(toast('Ballots sent to 9 voters, 2 skipped (see banner below)')).toBeVisible({ timeout: 15_000 });
      await modal.waitFor({ state: 'detached' });
      const banner = main.getByText('2 members skipped when sending ballots');
      await banner.waitFor();
      await expect(main.getByText(HONORARY).first()).toBeVisible();
      await expect(main.getByText(OFF_ROLL).first()).toBeVisible();
      await centre(page, banner);
    });

    await shot('links', async () => {
      const stamp = main.getByText(/^Ballots sent (?!to )/);
      await stamp.waitFor();
      await centre(page, stamp);
      await expect(main.getByRole('button', { name: 'Resend Ballot Emails', exact: true })).toBeVisible();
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
