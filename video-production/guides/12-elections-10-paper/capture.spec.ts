import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { mockPastMeetings } from '../../lib/pastMeetings';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Elections Deep Dive, Chapter 15 — "Paper Ballots, Attestation and the
 * Printable Ballot", on a landscape tablet.
 *
 * Four weeks after 12-elections-09-nominations: Riverbend Fire Department's
 * annual meeting, with next year's officer election open on the slate that
 * guide closed (Dana Morales for President, Priya Nandakumar and Drew Vance
 * for Vice President, Sam Whitaker for Treasurer; Casey Lindqvist never
 * accepted). Five members have voted in the app, and four more vote on
 * paper. Quinn Hollister, the secretary, holds the Secretary position's
 * grants. Luis Ortega (Chief) and Avery Brandt (Deputy Chief) sign in with
 * the Member position's grants plus elections.manage, which their ranks'
 * defaults include and which is all the attest route asks for.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - The button is Print Blank Ballots (GET /printable-ballot, elections.manage),
 *   offered while the election is neither closed nor cancelled and has a
 *   position or ballot item; each download is audited
 *   (printable_ballot_downloaded). The PDF is server-built
 *   (app/utils/election_ballot_pdf.py): department name, logo and identity,
 *   "Official Ballot", the title and the meeting (or opening) date, general
 *   instructions, then each position in order with its accepted candidates,
 *   a mark box each, a per-method instruction ("Mark ONE box per position."),
 *   two write-in lines when write-ins are allowed, Approve/Deny for approval
 *   items, and "Page X of Y". This capture serves a stand-in PDF and never
 *   shows it.
 * - Record Paper Ballots takes a count per accepted candidate (ranked-choice
 *   contests ballot by ballot), an optional physical-ballot count and notes.
 *   Its total sums every mark across offices, so four sheets over three
 *   offices read as eleven "ballots" (the button, the toast and the batch
 *   card all say ballots).
 * - The plausibility guard (record_manual_ballots): a candidate tally above
 *   the physical count is refused; the physical count may not exceed the
 *   eligible roll; a position's counted votes plus this batch may not exceed
 *   eligible voters times the votes each may cast. Only the last two name
 *   "over-count override", the phrase the form looks for before it shows the
 *   override box. Pending batches are left out of that cap, so a stack
 *   entered twice passes it.
 * - Attestation: elections.manage; open elections only; never the recorder;
 *   each officer once. The required number (0–3, default 2) is Election
 *   Settings' and is snapshotted on the batch. Statuses: pending, confirmed,
 *   voided. Pending votes count nowhere (results, stats, turnout).
 * - Void: any holder of elections.manage, any status but voided, reason of 3 to 500
 *   characters; votes are soft-deleted with the reason, audited as a
 *   warning, and after close stamped as a results revision.
 * - Paper and electronic totals are split only in the certified results PDF
 *   ("Electronic / paper votes"); /stats returns them but no screen shows them.
 * - At close, a still-pending batch is excluded and audited
 *   (election_manual_ballots_unattested_at_close, warning).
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

/** The Member position's grants: every member holds these. */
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

/** What the two chiefs need here: the Member grants and elections.manage. */
const OFFICER_PERMISSIONS = [...MEMBER_PERMISSIONS, 'elections.manage'];

const iso = (d: Date) => d.toISOString();

// ── The meeting, a year after 12-elections-08-auditing ──

const LAST_MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(LAST_MEETING_DAY).slice(0, 4));
const MEETING_DAY = zoneDay(30 + 364);
const NEXT_YEAR = YEAR + 1;
const at = (hour: number, minute: number) => zoned(MEETING_DAY, hour, minute);
const OPENED = at(19, 0);
const END = at(21, 0);
const SENT = at(19, 1);
const DRAFTED = iso(zoned(zoneDay(30 + 364 - 30), 10, 0));
const CLOSED_NOMINATIONS = iso(zoned(zoneDay(30 + 364 - 28), 19, 40));

/** The browser's clock as each part of the evening is filmed. */
const QUINN_RECORDS = at(19, 45);
const LUIS_RECORDED = at(19, 47);
const QUINN_VOIDS = at(19, 49);
const LUIS_ATTESTS = at(19, 52);
const AVERY_ATTESTS = at(19, 54);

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
const REQUIRED = SETTINGS.paper_ballot_attestations_required;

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

const nameOf = (id: string) => {
  const m = MEMBERS.find((x) => x.id === id);
  if (!m) throw new Error(`no member ${id}`);
  return `${m.first} ${m.last}`;
};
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

/** Opening froze the roll without Jordan, an honorary member who may not vote. */
const ELIGIBLE = MEMBERS.filter((m) => m.id !== AMES).length;
/** Members who voted in the app before the paper count. */
const APP_VOTERS = 5;

type Who = 'quinn' | 'luis' | 'avery';

const officerRecord = (id: string, rank: string) => {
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
    membership_type: m.type,
    rank,
    timezone: ZONE,
    roles: [],
    positions: [],
    permissions: OFFICER_PERMISSIONS,
  };
};

const RECORDS: Record<Who, object> = {
  quinn: {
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
  },
  luis: officerRecord(ORTEGA, 'fire_chief'),
  avery: officerRecord(BRANDT, 'deputy_chief'),
};
const USER_OF: Record<Who, string> = { quinn: ME, luis: ORTEGA, avery: BRANDT };

// ── The election, on the slate 12-elections-09-nominations closed ──

const ELECTION_ID = '7a2e4c6b-9d1f-4e3a-8b5c-1d3f5a7b9c21';
const TITLE = `${NEXT_YEAR} Annual Officer Election`;
const OFFICES = ['President', 'Vice President', 'Treasurer'];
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

const DANA_ROW = 'c1a2b3d4-e5f6-4a7b-8c9d-0e1f2a3b4c51';
const PRIYA_ROW = 'c2b3c4d5-f6a7-4b8c-9d0e-1f2a3b4c5d52';
const CASEY_ROW = 'c4d5e6f7-b8c9-4d0e-9f2a-3b4c5d6e7f54';
const SAM_ROW = 'c5e6f7a8-c9d0-4e1f-8a3b-4c5d6e7f8a55';
const DREW_ROW = 'c6f7a8b9-d0e1-4f2a-9b4c-5d6e7f8a9b56';

const DANA_STATEMENT =
  'Eight years on the board and two as vice president. I want to finish the Station 2 renovation and keep dues where they are.';

const candidate = (
  id: string,
  userId: string,
  position: string,
  order: number,
  nominatedBy: string,
  accepted: boolean,
  statement: string | null = null
) => ({
  id,
  election_id: ELECTION_ID,
  user_id: userId,
  name: nameOf(userId),
  position,
  statement,
  photo_url: null,
  display_order: order,
  nomination_date: DRAFTED,
  nominated_by: nominatedBy,
  merged_into_candidate_id: null,
  accepted,
  accepted_on_behalf_by: id === PRIYA_ROW ? ME : null,
  accepted_on_behalf_at: id === PRIYA_ROW ? CLOSED_NOMINATIONS : null,
  is_write_in: false,
  created_at: DRAFTED,
  updated_at: CLOSED_NOMINATIONS,
});

/** CandidateResponse rows, ordered as list_candidates orders them: by office, then display order. */
const CANDIDATES = [
  candidate(DANA_ROW, MORALES, 'President', 0, MORALES, true, DANA_STATEMENT),
  candidate(CASEY_ROW, LINDQVIST, 'Treasurer', 3, TATE, false),
  candidate(SAM_ROW, WHITAKER, 'Treasurer', 4, VANCE, true),
  candidate(PRIYA_ROW, NANDA, 'Vice President', 1, ORTEGA, true),
  candidate(DREW_ROW, VANCE, 'Vice President', 5, VANCE, true),
];
const candidateOf = (id: string) => {
  const c = CANDIDATES.find((x) => x.id === id);
  if (!c) throw new Error(`no candidate ${id}`);
  return c;
};

/** The four paper ballots: Dana on all four, Priya three and Drew one, Sam on three. */
const PAPER = [
  { candidate_id: DANA_ROW, count: 4 },
  { candidate_id: SAM_ROW, count: 3 },
  { candidate_id: PRIYA_ROW, count: 3 },
  { candidate_id: DREW_ROW, count: 1 },
];
const SHEETS = 4;
const MARKS = PAPER.reduce((sum, e) => sum + e.count, 0);
const QUINN_NOTE = 'Paper ballots from the back table, counted with Morgan Tate watching.';
const LUIS_NOTE = 'Back table paper ballots.';
const VOID_REASON = "Same four sheets entered twice. Quinn's batch is the one to keep.";

const QUINN_BATCH = 'b1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e61';
const LUIS_BATCH = 'b2e3f4a5-b6c7-4d8e-9f0a-1b2c3d4e5f62';

/** A stand-in for the server's PDF, never displayed. */
const STAND_IN_PDF = Buffer.from(
  '%PDF-1.4\n% Invented stand-in for a video capture\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
);

// ── State ──

interface Batch {
  id: string;
  status: 'pending' | 'confirmed' | 'voided';
  recordedBy: string;
  recordedAt: Date;
  notes: string;
  ballotsCast: number | null;
  overCount: boolean;
  required: number;
  entries: { candidate_id: string; count: number }[];
  attestations: { user_id: string; at: Date }[];
  voidedBy: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
}

const state = {
  who: 'quinn' as Who,
  now: QUINN_RECORDS,
  batches: [] as Batch[],
  records: [] as unknown[],
  attests: [] as { who: Who; batch: string; body: string | null }[],
  voids: [] as { who: Who; batch: string; body: unknown }[],
  prints: 0,
  statsReads: 0,
  logo: '',
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

/** Paper votes that results and turnout count: confirmed batches only. */
const counted = () => state.batches.filter((b) => b.status === 'confirmed');
const paperFor = (position: string) =>
  counted().reduce(
    (sum, b) =>
      sum + b.entries.filter((e) => candidateOf(e.candidate_id).position === position).reduce((s, e) => s + e.count, 0),
    0
  );
const votesByPosition = () => Object.fromEntries(OFFICES.map((o) => [o, APP_VOTERS + paperFor(o)]));
const votesCast = () => Object.values(votesByPosition()).reduce((a, b) => a + b, 0);
/** _count_ballots_cast: app voters, plus each confirmed batch's attested sheets. */
const voters = () => APP_VOTERS + counted().reduce((sum, b) => sum + (b.ballotsCast ?? 0), 0);
const turnout = () => Math.round((voters() / ELIGIBLE) * 10000) / 100;

/** ElectionResponse, as an officer who manages elections reads it. */
const election = () => ({
  id: ELECTION_ID,
  organization_id: ORG_ID,
  title: TITLE,
  description: 'President, vice president and treasurer, elected at the annual meeting.',
  election_type: 'general',
  positions: OFFICES,
  ballot_items: ITEMS,
  position_eligibility: null,
  eligibility_rules: structuredClone(SETTINGS.annual_eligibility.rules),
  eligibility_override_reason: null,
  event_id: null,
  meeting_id: null,
  meeting_kind: 'annual',
  meeting_date: dayKey(MEETING_DAY),
  attendees: [],
  start_date: iso(OPENED),
  end_date: iso(END),
  status: 'open',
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
  nominations_closed_at: CLOSED_NOMINATIONS,
  ballots_must_be_resent: false,
  ballots_resend_reason: null,
  nominations_announcement: null,
  tie_policy: 'co_winners',
  created_by: ME,
  results_revisions: null,
  created_at: DRAFTED,
  updated_at: iso(OPENED),
  closed_at: null,
  closed_by: null,
  closed_by_name: null,
  email_sent: true,
  email_sent_at: iso(SENT),
  email_recipients: MEMBERS.filter((m) => m.id !== AMES).map((m) => m.id),
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  total_votes: votesCast(),
  total_voters: voters(),
  voter_turnout_percentage: turnout(),
});

const listItems = () => [
  {
    id: ELECTION_ID,
    title: TITLE,
    election_type: 'general',
    start_date: iso(OPENED),
    end_date: iso(END),
    closed_at: null,
    status: 'open',
    positions: OFFICES,
    total_votes: votesCast(),
    meeting_id: null,
    meeting_title: null,
    meeting_date: dayKey(MEETING_DAY),
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: true,
  },
];

/** ElectionStats: participation only, no candidate counts. */
const stats = () => ({
  election_id: ELECTION_ID,
  total_candidates: CANDIDATES.length,
  total_votes_cast: votesCast(),
  total_eligible_voters: ELIGIBLE,
  total_voters: voters(),
  voter_turnout_percentage: turnout(),
  votes_by_position: votesByPosition(),
  manual_votes: counted().reduce((sum, b) => sum + b.entries.reduce((s, e) => s + e.count, 0), 0),
  electronic_votes: APP_VOTERS * OFFICES.length,
  voting_timeline: null,
});

/** ManualBallotBatchListResponse, newest first. */
const batchList = () => ({
  batches: [...state.batches]
    .sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime())
    .map((b) => ({
      batch_id: b.id,
      status: b.status,
      recorded_by: b.recordedBy,
      recorded_by_name: nameOf(b.recordedBy),
      recorded_at: iso(b.recordedAt),
      notes: b.notes,
      ballots_cast: b.ballotsCast,
      over_count_override: b.overCount,
      required_attestations: b.required,
      voided_by: b.voidedBy,
      voided_by_name: b.voidedBy ? nameOf(b.voidedBy) : null,
      voided_at: b.voidedAt ? iso(b.voidedAt) : null,
      void_reason: b.voidReason,
      attestations: b.attestations.map((a) => ({
        user_id: a.user_id,
        name: nameOf(a.user_id),
        attested_at: iso(a.at),
      })),
      totals: b.entries.map((e) => {
        const c = candidateOf(e.candidate_id);
        return { candidate_id: c.id, candidate_name: c.name, position: c.position, count: e.count };
      }),
      total_ballots: b.entries.reduce((s, e) => s + e.count, 0),
    })),
});

const newBatch = (
  id: string,
  recordedBy: string,
  recordedAt: Date,
  notes: string,
  ballotsCast: number | null,
  overCount: boolean,
  entries: { candidate_id: string; count: number }[]
): Batch => ({
  id,
  status: REQUIRED > 0 ? 'pending' : 'confirmed',
  recordedBy,
  recordedAt,
  notes,
  ballotsCast,
  overCount,
  required: REQUIRED,
  entries,
  attestations: [],
  voidedBy: null,
  voidedAt: null,
  voidReason: null,
});

// ── Routes ──

interface RecordBody {
  entries: { candidate_id: string; count: number }[];
  notes?: string;
  allow_over_count?: boolean;
  ballots_cast?: number;
}

/** record_manual_ballots' guards, in the server's order, for single-choice offices. */
function recordPaper(route: Route, request: Request) {
  // The key only stops one batch being recorded twice; the guide compares the counts.
  const { client_batch_key: batchKey, ...body } = request.postDataJSON() as RecordBody & { client_batch_key: string };
  expect(batchKey).not.toBe('');
  state.records.push(body);
  const largest = Math.max(...body.entries.map((e) => e.count));
  if (body.ballots_cast !== undefined && body.ballots_cast < largest) {
    return json(
      route,
      {
        detail: `A candidate in this batch received ${largest} votes, which cannot come from ${body.ballots_cast} physical ballot(s). Double-check the ballot count.`,
      },
      400
    );
  }
  if (!body.allow_over_count) {
    if (body.ballots_cast !== undefined && body.ballots_cast > ELIGIBLE) {
      return json(
        route,
        {
          detail: `This batch attests ${body.ballots_cast} physical ballot(s), but only ${ELIGIBLE} member(s) are eligible. Double-check the ballot count, or re-submit with the over-count override if the tally is correct.`,
        },
        400
      );
    }
    const byPosition = new Map<string, number>();
    for (const e of body.entries) {
      const position = candidateOf(e.candidate_id).position;
      byPosition.set(position, (byPosition.get(position) ?? 0) + e.count);
    }
    for (const [position, added] of byPosition) {
      const projected = APP_VOTERS + paperFor(position) + added;
      if (projected > ELIGIBLE) {
        return json(
          route,
          {
            detail: `This batch would put ${position} at ${projected} ballots, but only ${ELIGIBLE} member(s) are eligible (cap ${ELIGIBLE}). Double-check the counts, or re-submit with the over-count override if the tally is correct.`,
          },
          400
        );
      }
    }
  }
  if (state.batches.some((b) => b.id === QUINN_BATCH)) {
    return refuse(route, request, `/elections/${ELECTION_ID}/manual-ballots`);
  }
  const recorded = body.entries.reduce((s, e) => s + e.count, 0);
  state.batches.push(
    newBatch(
      QUINN_BATCH,
      USER_OF[state.who],
      state.now,
      body.notes ?? '',
      body.ballots_cast ?? null,
      Boolean(body.allow_over_count),
      body.entries
    )
  );
  return json(route, {
    recorded,
    batch_id: QUINN_BATCH,
    status: 'pending',
    attestations_required: REQUIRED,
    message: `Recorded ${recorded} paper vote(s) — awaiting ${REQUIRED} officer attestation(s) before they count in results`,
  });
}

/** attest_manual_ballot_batch. */
function attest(route: Route, request: Request, batchId: string) {
  const who = USER_OF[state.who];
  state.attests.push({ who: state.who, batch: batchId, body: request.postData() });
  const batch = state.batches.find((b) => b.id === batchId);
  if (!batch) return json(route, { detail: 'Paper-ballot batch not found' }, 404);
  if (batch.status === 'voided')
    return json(route, { detail: 'This batch has been voided and cannot be attested' }, 400);
  if (batch.status === 'confirmed') return json(route, { detail: 'This batch is already fully attested' }, 400);
  if (batch.recordedBy === who) {
    return json(
      route,
      { detail: 'The recording officer cannot attest their own batch — a different officer must confirm the count' },
      400
    );
  }
  if (batch.attestations.some((a) => a.user_id === who)) {
    return json(route, { detail: 'You have already attested this batch' }, 400);
  }
  batch.attestations.push({ user_id: who, at: state.now });
  const confirmed = batch.attestations.length >= batch.required;
  if (confirmed) batch.status = 'confirmed';
  return json(route, {
    attestations: batch.attestations.length,
    required: batch.required,
    status: batch.status,
    message: confirmed
      ? 'Batch fully attested — its ballots now count in results'
      : `Attestation recorded — ${batch.required - batch.attestations.length} more needed`,
  });
}

/** void_manual_ballot_batch. */
function voidBatch(route: Route, request: Request, batchId: string) {
  const body = request.postDataJSON() as { reason: string };
  state.voids.push({ who: state.who, batch: batchId, body });
  const batch = state.batches.find((b) => b.id === batchId);
  if (!batch) return json(route, { detail: 'No active paper ballots found for this batch' }, 404);
  if (batch.status === 'voided') return json(route, { detail: 'This batch has already been voided' }, 400);
  batch.status = 'voided';
  batch.voidedBy = USER_OF[state.who];
  batch.voidedAt = state.now;
  batch.voidReason = body.reason;
  const voided = batch.entries.reduce((s, e) => s + e.count, 0);
  return json(route, { voided, message: `Voided ${voided} paper vote(s) from batch` });
}

function electionRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (method === 'GET') {
    if (sub === '') return json(route, election());
    if (sub === 'candidates') return json(route, CANDIDATES);
    if (sub === 'manual-ballots') return json(route, batchList());
    if (sub === 'stats') {
      state.statsReads += 1;
      return json(route, stats());
    }
    if (sub === 'printable-ballot') {
      state.prints += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'Content-Disposition': `attachment; filename="ballot_${TITLE.replace(/ /g, '_')}.pdf"` },
        body: STAND_IN_PDF,
      });
    }
    return null;
  }
  if (method === 'POST' && sub === 'manual-ballots') return recordPaper(route, request);
  const write = /^manual-ballots\/([^/]+)\/(attest|void)$/.exec(sub);
  if (method === 'POST' && write) {
    const batchId = write[1] ?? '';
    return write[2] === 'attest' ? attest(route, request, batchId) : voidBatch(route, request, batchId);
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

test('capture 12-elections-10-paper', async ({ page }) => {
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
  await page.evaluate((ids) => {
    for (const who of ids) localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${who}`, '1');
  }, Object.values(USER_OF));
  const devOrigin = new URL(page.url()).origin;
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await page.goto('/elections');
  const main = page.getByRole('main');
  const listed = main.getByRole('link', { name: new RegExp(`^${TITLE}\\s*Open`) });
  await main.getByRole('heading', { name: 'Elections', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
  await listed.waitFor({ timeout: 15_000 });
  await settle(page);

  const areaNav = main.getByRole('navigation', { name: 'Elections pages' });
  const settingsSections = main.getByRole('navigation', { name: 'Election settings sections' });
  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const section = (name: string) => sections.getByRole('link', { name: new RegExp(`^${name}`) });
  const toast = (text: string) => page.getByRole('status').filter({ hasText: text }).first();
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const lifecycle = main.getByRole('heading', { name: 'Lifecycle' });

  const record = page.getByRole('dialog', { name: 'Record Paper Ballots' });
  const countFor = (id: string) => record.locator(`#paper-count-${id}`);
  const sheets = record.locator('#paper-ballots-cast');
  const notes = record.locator('#paper-notes');
  const override = record.getByRole('checkbox', {
    name: 'The tally is correct — override the eligible-voter count check',
  });

  const panel = main.locator('div.card').filter({ has: page.getByRole('heading', { name: 'Paper-Ballot Batches' }) });
  const batchBy = (name: string) => panel.getByRole('listitem').filter({ hasText: `Recorded by ${name}` });
  const quinnBatch = batchBy('Quinn Hollister');
  const luisBatch = batchBy('Luis Ortega');
  const attestIn = (batch: typeof quinnBatch) => batch.getByRole('button', { name: 'Attest Count', exact: true });
  const voidIn = (batch: typeof quinnBatch) => batch.getByRole('button', { name: 'Void Batch', exact: true });

  const turnoutPanel = main
    .getByRole('status')
    .filter({ has: page.getByRole('heading', { name: 'Live Turnout', exact: true }) });
  /** One figure of the Live Turnout panel, by its caption. */
  const figure = (caption: string) =>
    turnoutPanel.locator('div.text-center > div').filter({ has: page.getByText(caption, { exact: true }) });

  /** Sign in as someone else on their own device: off camera, with a fresh page load. */
  const signInAs = async (who: Who, now: Date) => {
    state.who = who;
    state.now = now;
    await page.clock.setFixedTime(now);
    await page.goto(`/elections/${ELECTION_ID}`);
    await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
    await panel.waitFor({ timeout: 15_000 });
    await settle(page);
  };

  await recordShots(page, '12-elections-10-paper', async (shot) => {
    // ── Setting up for paper ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
      await centre(page, listed);
    });

    await shot('settings', async () => {
      await tap(page, areaNav.getByRole('link', { name: 'Settings', exact: true }));
      await page.waitForURL('**/elections/settings');
      const features = settingsSections.getByRole('button', { name: 'Features', exact: true });
      await features.waitFor();
      await tap(page, features);
      await main.getByText('Officers record in-room paper tallies into the results.').waitFor();
      const toggle = main.getByRole('switch', { name: 'Paper-ballot entry' });
      await expect(toggle).toBeChecked();
      await centre(page, toggle);
    });

    await shot(
      'attest-setting',
      async () => {
        const required = main.getByLabel(
          'Officers who must confirm each paper batch before it counts (besides the recorder):'
        );
        await expect(required).toHaveValue('2');
        await expect(required.locator('option')).toHaveText([
          'None — counts immediately',
          '1 attestation',
          '2 attestations (recommended)',
          '3 attestations',
        ]);
        await centre(page, required);
        // Shown, not changed.
        expect(state.unexpected).toEqual([]);
      },
      async () => {
        await page.goto(`/elections/${ELECTION_ID}`);
        await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await lifecycle.waitFor();
        await settle(page);
      }
    );

    // ── The printable ballot ──

    await shot('print', async () => {
      const print = button('Print Blank Ballots');
      await centre(page, print);
      const download = page.waitForEvent('download');
      await tap(page, print);
      expect((await download).suggestedFilename()).toBe(`ballot_${TITLE.replace(/ /g, '_')}.pdf`);
      await expect.poll(() => state.prints).toBe(1);
    });

    await shot('pdf', async () => {
      await page.waitForTimeout(1500);
      await centre(page, lifecycle);
    });

    await shot('unaccepted', async () => {
      await tap(page, section('Candidates'));
      await page.waitForURL(`**/elections/${ELECTION_ID}/candidates`);
      const casey = main
        .locator('div.rounded-lg.border.p-4')
        .filter({ has: page.getByText('Casey Lindqvist', { exact: true }) });
      await casey.waitFor();
      await expect(casey).toContainText('Not accepted before nominations closed');
      await centre(page, casey);
    });

    // ── Recording the tally ──

    await shot('open', async () => {
      await tap(page, section('Overview'));
      await page.waitForURL(`**/elections/${ELECTION_ID}`);
      await lifecycle.waitFor();
      await tap(page, button('Record Paper Ballots'));
      await record.waitFor();
      await expect(record).toContainText(
        'Each ballot is recorded as an individual vote attributed to you and covered by integrity verification. The batch will not count in results until 2 other officers attest the tally.'
      );
    });

    await shot('fields', async () => {
      // A count for each accepted candidate, and none for Casey.
      await expect(record.locator('input[id^="paper-count-"]')).toHaveCount(4);
      await expect(countFor(CASEY_ROW)).toHaveCount(0);
      await expect(record.getByText('Dana Morales (President)')).toBeVisible();
      await expect(record.getByRole('button', { name: 'Record 0 Votes', exact: true })).toBeDisabled();
      await centre(page, sheets);
      await page.waitForTimeout(2500);
      await tap(page, notes);
      await notes.pressSequentially(QUINN_NOTE, { delay: 20 });
    });

    await shot('typo', async () => {
      for (const entry of PAPER) {
        await tap(page, countFor(entry.candidate_id));
        await countFor(entry.candidate_id).pressSequentially(
          entry.candidate_id === DANA_ROW ? '40' : String(entry.count),
          { delay: 120 }
        );
      }
      await expect(record.getByText('Total: 47 votes')).toBeVisible();
    });

    await shot('guard', async () => {
      await tap(page, record.getByRole('button', { name: 'Record 47 Votes', exact: true }));
      await expect
        .poll(() => state.records)
        .toEqual([
          {
            entries: PAPER.map((e) => (e.candidate_id === DANA_ROW ? { ...e, count: 40 } : e)),
            notes: QUINN_NOTE,
          },
        ]);
      await expect(record.getByRole('alert')).toHaveText(
        `This batch would put President at ${APP_VOTERS + 40} ballots, but only ${ELIGIBLE} member(s) are eligible (cap ${ELIGIBLE}). Double-check the counts, or re-submit with the over-count override if the tally is correct.`
      );
      await centre(page, record.getByRole('alert'));
    });

    await shot('override', async () => {
      await centre(page, override);
      await expect(override).not.toBeChecked();
      await page.waitForTimeout(3000);
      await tap(page, countFor(DANA_ROW));
      // Select the mistyped count so the corrected one replaces it.
      await countFor(DANA_ROW).press('Control+A');
      await countFor(DANA_ROW).pressSequentially('4', { delay: 120 });
      await tap(page, sheets);
      await sheets.pressSequentially(String(SHEETS), { delay: 120 });
      await expect(record.getByText(`Total: ${MARKS} votes`)).toBeVisible();
    });

    await shot('recorded', async () => {
      await tap(page, record.getByRole('button', { name: `Record ${MARKS} Votes`, exact: true }));
      await expect.poll(() => state.records.length).toBe(2);
      expect(state.records[1]).toEqual({ entries: PAPER, notes: QUINN_NOTE, ballots_cast: SHEETS });
      await expect(
        toast(
          `Recorded ${MARKS} paper vote(s) — awaiting ${REQUIRED} officer attestation(s) before they count in results`
        )
      ).toBeVisible();
      await expect(record).toHaveCount(0);
      await quinnBatch.waitFor();
      await expect(quinnBatch).toContainText(`Pending 0/${REQUIRED}`);
      await expect(quinnBatch).toContainText(`${SHEETS} ballots · ${MARKS} votes`);
      await expect(quinnBatch).toContainText('Dana Morales (President): 4');
      await expect(quinnBatch).toContainText(QUINN_NOTE);
      await expect(quinnBatch).not.toContainText('Over-count override');
      await centre(page, quinnBatch);
    });

    await shot('stored', async () => {
      // The recorder may void her own batch, never attest it.
      await expect(attestIn(quinnBatch)).toHaveCount(0);
      await expect(voidIn(quinnBatch)).toBeVisible();
      await expect(panel).toContainText('The recording officer cannot attest their own batch.');
      await centre(page, panel);
    });

    await shot(
      'turnout',
      async () => {
        const before = state.statsReads;
        await centre(page, button('Live Turnout'));
        await tap(page, button('Live Turnout'));
        await expect(button('Hide Live Turnout')).toBeVisible();
        await turnoutPanel.waitFor();
        await expect.poll(() => state.statsReads).toBeGreaterThan(before);
        await expect(figure('Ballots received')).toContainText(String(APP_VOTERS));
        await expect(figure('Eligible voters')).toContainText(String(ELIGIBLE));
        await expect(figure('Turnout')).toContainText('50%');
        await expect(turnoutPanel).toContainText('Quorum progress (target 51%)');
        await expect(turnoutPanel).toContainText('Candidate tallies stay sealed until the election closes.');
        await centre(page, turnoutPanel);
      },
      async () => {
        // Two minutes later, from the chief's tablet: the same stack, again.
        state.batches.push(newBatch(LUIS_BATCH, ORTEGA, LUIS_RECORDED, LUIS_NOTE, SHEETS, false, PAPER));
        await signInAs('quinn', QUINN_VOIDS);
      }
    );

    // ── Voiding a batch ──

    await shot('duplicate', async () => {
      await expect(panel.getByRole('listitem')).toHaveCount(2);
      await expect(panel.getByRole('listitem').first()).toContainText('Recorded by Luis Ortega');
      await expect(luisBatch).toContainText(`Pending 0/${REQUIRED}`);
      await expect(luisBatch).toContainText(`${SHEETS} ballots · ${MARKS} votes`);
      await centre(page, luisBatch);
    });

    const ask = page.getByRole('dialog', { name: 'Void paper-ballot batch' });
    await shot('void-ask', async () => {
      await tap(page, voidIn(luisBatch));
      await ask.waitFor();
      await expect(ask).toContainText(
        "The batch stops counting toward the result. The record and this reason stay in the election's audit log."
      );
      await expect(ask).toContainText('At least 3 characters. Recorded in the audit log.');
      await expect(ask.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      const reason = ask.getByLabel('Reason for voiding');
      await tap(page, reason);
      await reason.pressSequentially(VOID_REASON, { delay: 20 });
      expect(state.voids).toEqual([]);
    });

    await shot(
      'voided',
      async () => {
        await tap(page, ask.getByRole('button', { name: 'Void batch', exact: true }));
        await expect
          .poll(() => state.voids)
          .toEqual([{ who: 'quinn', batch: LUIS_BATCH, body: { reason: VOID_REASON } }]);
        await expect(toast(`Voided ${MARKS} paper vote(s) from batch`)).toBeVisible();
        await expect(ask).toHaveCount(0);
        await expect(luisBatch).toContainText('Voided');
        await expect(luisBatch).toContainText(`Voided by Quinn Hollister`);
        await expect(luisBatch).toContainText(VOID_REASON);
        await expect(voidIn(luisBatch)).toHaveCount(0);
        await centre(page, luisBatch);
      },
      async () => {
        await signInAs('luis', LUIS_ATTESTS);
      }
    );

    // ── Attesting the count ──

    await shot('officer', async () => {
      await expect(attestIn(quinnBatch)).toBeVisible();
      await expect(voidIn(quinnBatch)).toBeVisible();
      // Luis's own batch is voided: nothing left to press on it.
      await expect(luisBatch.getByRole('button')).toHaveCount(0);
      await centre(page, quinnBatch);
    });

    await shot(
      'attest-one',
      async () => {
        await tap(page, attestIn(quinnBatch));
        await expect.poll(() => state.attests).toEqual([{ who: 'luis', batch: QUINN_BATCH, body: null }]);
        await expect(toast('Attestation recorded — 1 more needed')).toBeVisible();
        await expect(quinnBatch).toContainText(`Pending 1/${REQUIRED}`);
        await expect(quinnBatch).toContainText('Attested by Luis Ortega');
        await expect(attestIn(quinnBatch)).toHaveCount(0);
      },
      async () => {
        await signInAs('avery', AVERY_ATTESTS);
      }
    );

    await shot('attest-two', async () => {
      await centre(page, quinnBatch);
      await tap(page, attestIn(quinnBatch));
      await expect.poll(() => state.attests.length).toBe(2);
      expect(state.attests[1]).toEqual({ who: 'avery', batch: QUINN_BATCH, body: null });
      await expect(toast('Batch fully attested — its ballots now count in results')).toBeVisible();
      await expect(quinnBatch).toContainText('Confirmed');
      await expect(quinnBatch).toContainText('Attested by Luis Ortega');
      await expect(quinnBatch).toContainText('Avery Brandt');
      await expect(attestIn(quinnBatch)).toHaveCount(0);
    });

    // ── Turnout and totals ──

    await shot('counted', async () => {
      const header = main.getByText(`${APP_VOTERS + SHEETS} voted · ${turnout()}%`);
      await expect(header).toBeVisible();
      await centre(page, header);
      await page.waitForTimeout(1500);
      const before = state.statsReads;
      await centre(page, button('Live Turnout'));
      await tap(page, button('Live Turnout'));
      await expect(button('Hide Live Turnout')).toBeVisible();
      await turnoutPanel.waitFor();
      await expect.poll(() => state.statsReads).toBeGreaterThan(before);
      await expect(figure('Ballots received')).toContainText(String(APP_VOTERS + SHEETS));
      await expect(figure('Turnout')).toContainText('90%');
      await expect(turnoutPanel).toContainText('Quorum met (target 51%)');
      await expect(turnoutPanel).toContainText('MET');
      await centre(page, turnoutPanel);
    });

    await shot('split', async () => {
      await centre(page, panel);
    });

    await shot('at-close', async () => {
      await centre(page, quinnBatch);
      await noDevOrigin();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  // One batch counts, one is voided, and no other write was made.
  expect(state.batches.map((b) => `${b.id}: ${b.status}`)).toEqual([
    `${QUINN_BATCH}: confirmed`,
    `${LUIS_BATCH}: voided`,
  ]);
  expect(state.prints).toBe(1);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
