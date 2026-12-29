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
 * Elections Deep Dive, Chapter 16 — "Automation, Ties, Write-Ins and
 * Certification", on a landscape tablet. The last video of the series.
 *
 * The morning after 12-elections-10-paper: Riverbend Fire Department's annual
 * meeting is over, and nobody closed next year's officer election, so the
 * election_lifecycle task closed it at its first run after the 9 PM end. A
 * second election, invented for this chapter, picks Social Committee Chair in
 * the app over three days: it was created to open itself and to remind
 * non-voters two hours before its noon close, takes write-ins, is decided by
 * most votes, and leaves a tie to the chair. Quinn Hollister, the secretary,
 * holds the Secretary position's grants, which include elections.manage, all
 * that clone, merge, the certified download and the reminder routes ask for.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - election_lifecycle runs every fifteen minutes (its SCHEDULE entry and
 *   TASK_INTERVALS_SECONDS, 900). process_election_lifecycle: a DRAFT
 *   flagged auto_open, with the department's auto_open_enabled on, opens
 *   once start <= now < end, through
 *   open_election (an error is logged and retried next run, never audited),
 *   is audited election_auto_opened, and queues the ballot send as the
 *   creator (ballots_auto_sent, or ballots_auto_send_failed with an email to
 *   every elections.manage holder). An OPEN election past its end closes
 *   (election_auto_closed) with no flag; closed_by stays empty, which the
 *   Overview shows as "closed automatically at the scheduled end".
 * - The automatic reminder: reminders_enabled, reminder_hours_before_close
 *   set, reminder_sent_at empty, now >= end - hours. remind_non_voters
 *   stamps reminder_sent_at only when something was delivered (or everyone
 *   left was skipped), so a manual reminder also stops the automatic one,
 *   and an all-failed send is retried. ensure_reminder_allowed refuses any
 *   reminder within 60 minutes of the stamp, and refuses all of them,
 *   manual included, with reminders switched off.
 * - Auto-open, the reminder window and the tie policy are set only on the
 *   Create Election form. The update route accepts them, but no screen sends
 *   them, and the election page shows none of them.
 * - Every write-in vote creates its own write-in candidate, identical
 *   spellings included. merge_write_in_candidates takes write-ins only, in
 *   the target's contest, sets merged_into_candidate_id and never touches a
 *   vote; after close it stamps a results revision. The only way back is
 *   deleting the target, which needs a draft with no votes.
 * - tie_policy: co_winners declares every tied candidate a winner; runoff,
 *   revote and chair_decides declare none. A runoff is drafted only by
 *   close_election, so a tie made by a later merge drafts nothing.
 * - clone_election copies the setup (positions, ballot items, eligibility,
 *   method, quorum, write-ins, seats, runoffs, tie policy, auto_open and
 *   the reminder window) and never votes, tokens, attendees, overrides,
 *   proxies, the meeting or event link, or results_visible_immediately; the
 *   salt is new; candidates only when asked, accepted and unmerged ones.
 *   The modal sends no nomination deadline. Audited election_cloned.
 * - Certified results (GET /certified-results, elections.manage, closed only)
 *   are built by certified_results_pdf.py and audited
 *   certified_results_downloaded with the report number; the integrity check
 *   inside is audited vote_integrity_check. This capture serves a stand-in
 *   PDF and never shows it; its contents are summarised on a card.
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

// ── The days, as 12-elections-10-paper set them ──

const LAST_MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(LAST_MEETING_DAY).slice(0, 4));
const MEETING_DAY = zoneDay(30 + 364);
const NEXT_YEAR = YEAR + 1;
const DRAFTED = iso(zoned(zoneDay(30 + 364 - 30), 10, 0));
const CLOSED_NOMINATIONS = iso(zoned(zoneDay(30 + 364 - 28), 19, 40));

/** The officer election: opened by hand at seven, due to end at nine, closed by the 9:07 run. */
const OFFICER_OPENED = zoned(MEETING_DAY, 19, 0);
const OFFICER_SENT = zoned(MEETING_DAY, 19, 1);
const OFFICER_END = zoned(MEETING_DAY, 21, 0);
const OFFICER_CLOSED = zoned(MEETING_DAY, 21, 7);

/** The morning after. */
const DAY_AFTER = zoneDay(30 + 365);
const after = (hour: number, minute: number) => zoned(DAY_AFTER, hour, minute);

/** The social committee election: opened itself three days earlier, closes at noon. */
const SOCIAL_DRAFTED = iso(zoned(zoneDay(30 + 365 - 10), 14, 0));
const SOCIAL_OPENED = zoned(zoneDay(30 + 365 - 3), 8, 0);
const SOCIAL_SENT = zoned(zoneDay(30 + 365 - 3), 8, 1);
const SOCIAL_END = after(12, 0);
const REMIND_HOURS = 2;
const SOCIAL_REMINDED = after(10, 4);
const SOCIAL_CLOSED = after(12, 7);

/** The browser's clock as each part of the morning is filmed. */
const NINE = after(9, 0);
const HALF_TEN = after(10, 30);
const HALF_TWELVE = after(12, 30);

/** Next year's meeting, which the clone is dated for. */
const NEXT_MEETING_DAY = zoneDay(30 + 364 + 364);
const CLONE_OPENS = zoned(NEXT_MEETING_DAY, 19, 0);
const CLONE_CLOSES = zoned(NEXT_MEETING_DAY, 21, 0);
const localInput = (day: Date, hour: number) => `${dayKey(day)}T${String(hour).padStart(2, '0')}:00`;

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
}

const pct = (n: number, of: number) => Math.round((n / of) * 10000) / 100;
/** share_percentage: a candidate's share is cut, not rounded, to two decimals. */
const share = (n: number, of: number) => Math.floor((n * 10000) / of) / 100;

const contest = (position: string, itemId: string, rows: CandidateRow[]) => ({
  position,
  label: null,
  ballot_item_id: itemId,
  vote_type: 'candidate_selection',
  total_votes: rows.reduce((sum, r) => sum + r.vote_count, 0),
  candidates: rows,
  is_tie: rows.some((r) => r.is_tied),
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
    quorum_detail: `Quorum requires 51% turnout. Actual: ${turnout}% (${voters}/${ELIGIBLE}).`,
    tie_policy: tiePolicy,
    voter_rule_exceptions: [],
  };
};

// ── The officer election, on the slate 12-elections-09-nominations closed ──

const OFFICER_ID = '7a2e4c6b-9d1f-4e3a-8b5c-1d3f5a7b9c21';
const OFFICER_TITLE = `${NEXT_YEAR} Annual Officer Election`;
const OFFICES = ['President', 'Vice President', 'Treasurer'];
const OFFICER_ITEMS = OFFICES.map((office, i) => ({
  id: `item_${i + 1}_${office.toLowerCase().replace(/ /g, '_')}`,
  type: 'officer_election',
  title: `Election for ${office}`,
  description: `Vote for the ${office} position.`,
  position: office,
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
  require_attendance: true,
}));
const itemFor = (office: string) => OFFICER_ITEMS.find((i) => i.position === office)?.id ?? '';

const DANA_ROW = 'c1a2b3d4-e5f6-4a7b-8c9d-0e1f2a3b4c51';
const PRIYA_ROW = 'c2b3c4d5-f6a7-4b8c-9d0e-1f2a3b4c5d52';
const SAM_ROW = 'c5e6f7a8-c9d0-4e1f-8a3b-4c5d6e7f8a55';
const DREW_ROW = 'c6f7a8b9-d0e1-4f2a-9b4c-5d6e7f8a9b56';

/** Five voted in the app and four on paper: nine of ten. */
const OFFICER_VOTERS = 9;
const row = (id: string, name: string, position: string, votes: number, total: number, winner: boolean) => ({
  candidate_id: id,
  candidate_name: name,
  position,
  vote_count: votes,
  percentage: share(votes, total),
  is_winner: winner,
  is_tied: false,
});
const OFFICER_RESULTS = results(
  OFFICER_ID,
  OFFICER_TITLE,
  [
    contest('President', itemFor('President'), [row(DANA_ROW, 'Dana Morales', 'President', 9, 9, true)]),
    contest('Vice President', itemFor('Vice President'), [
      row(PRIYA_ROW, 'Priya Nandakumar', 'Vice President', 6, 9, true),
      row(DREW_ROW, 'Drew Vance', 'Vice President', 3, 9, false),
    ]),
    contest('Treasurer', itemFor('Treasurer'), [row(SAM_ROW, 'Sam Whitaker', 'Treasurer', 8, 8, true)]),
  ],
  OFFICER_VOTERS,
  'co_winners'
);
const OFFICER_VOTES = OFFICER_RESULTS.total_votes;

/** The four nominees behind those rows, as GET /candidates returns them. */
const OFFICER_NOMINEES: [string, string, string, string][] = [
  [DANA_ROW, MORALES, 'Dana Morales', 'President'],
  [PRIYA_ROW, NANDA, 'Priya Nandakumar', 'Vice President'],
  [DREW_ROW, VANCE, 'Drew Vance', 'Vice President'],
  [SAM_ROW, WHITAKER, 'Sam Whitaker', 'Treasurer'],
];
const officerCandidates = () =>
  OFFICER_NOMINEES.map(([id, user, name, position], order) => ({
    id,
    election_id: OFFICER_ID,
    user_id: user,
    name,
    position,
    statement: null,
    photo_url: null,
    display_order: order,
    nomination_date: iso(OFFICER_OPENED),
    nominated_by: null,
    merged_into_candidate_id: null,
    accepted: true,
    accepted_on_behalf_by: null,
    accepted_on_behalf_at: null,
    is_write_in: false,
    created_at: iso(OFFICER_OPENED),
    updated_at: iso(OFFICER_OPENED),
  }));

/** The paper batches 12-elections-10-paper left: Quinn's confirmed, Luis's voided. */
const QUINN_BATCH = 'b1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e61';
const LUIS_BATCH = 'b2e3f4a5-b6c7-4d8e-9f0a-1b2c3d4e5f62';
const PAPER_TOTALS = [
  [DANA_ROW, 'Dana Morales', 'President', 4],
  [SAM_ROW, 'Sam Whitaker', 'Treasurer', 3],
  [PRIYA_ROW, 'Priya Nandakumar', 'Vice President', 3],
  [DREW_ROW, 'Drew Vance', 'Vice President', 1],
] as const;
const paperBatch = (
  id: string,
  by: string,
  at: Date,
  notes: string,
  status: 'confirmed' | 'voided',
  attesters: [string, Date][],
  voided: [string, Date, string] | null
) => ({
  batch_id: id,
  status,
  recorded_by: by,
  recorded_by_name: nameOf(by),
  recorded_at: iso(at),
  notes,
  ballots_cast: 4,
  over_count_override: false,
  required_attestations: SETTINGS.paper_ballot_attestations_required,
  voided_by: voided ? voided[0] : null,
  voided_by_name: voided ? nameOf(voided[0]) : null,
  voided_at: voided ? iso(voided[1]) : null,
  void_reason: voided ? voided[2] : null,
  attestations: attesters.map(([user, when]) => ({ user_id: user, name: nameOf(user), attested_at: iso(when) })),
  totals: PAPER_TOTALS.map(([candidateId, name, position, count]) => ({
    candidate_id: candidateId,
    candidate_name: name,
    position,
    count,
  })),
  total_ballots: PAPER_TOTALS.reduce((sum, t) => sum + t[3], 0),
});
const OFFICER_BATCHES = {
  batches: [
    paperBatch(
      LUIS_BATCH,
      ORTEGA,
      zoned(MEETING_DAY, 19, 47),
      'Back table paper ballots.',
      'voided',
      [],
      [ME, zoned(MEETING_DAY, 19, 49), "Same four sheets entered twice. Quinn's batch is the one to keep."]
    ),
    paperBatch(
      QUINN_BATCH,
      ME,
      zoned(MEETING_DAY, 19, 45),
      'Paper ballots from the back table, counted with Morgan Tate watching.',
      'confirmed',
      [
        [ORTEGA, zoned(MEETING_DAY, 19, 52)],
        [BRANDT, zoned(MEETING_DAY, 19, 54)],
      ],
      null
    ),
  ],
};

const ELECTION_BASE = {
  organization_id: ORG_ID,
  election_type: 'general',
  position_eligibility: null,
  eligibility_rules: structuredClone(SETTINGS.annual_eligibility.rules),
  eligibility_override_reason: null,
  event_id: null,
  meeting_id: null,
  attendees: [],
  anonymous_voting: true,
  max_votes_per_position: 1,
  seats_per_position: 1,
  results_visible_immediately: false,
  eligible_voters: null,
  victory_threshold: null,
  victory_percentage: null,
  quorum_type: 'percentage',
  quorum_value: 51,
  nomination_deadline: null,
  ballots_must_be_resent: false,
  ballots_resend_reason: null,
  nominations_announcement: null,
  created_by: ME,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
};

/** ElectionResponse for the officer election, closed by the 9:07 run (closed_by empty). */
const officer = () => ({
  ...ELECTION_BASE,
  id: OFFICER_ID,
  title: OFFICER_TITLE,
  description: 'President, vice president and treasurer, elected at the annual meeting.',
  positions: OFFICES,
  ballot_items: OFFICER_ITEMS,
  meeting_kind: 'annual',
  meeting_date: dayKey(MEETING_DAY),
  start_date: iso(OFFICER_OPENED),
  end_date: iso(OFFICER_END),
  status: 'closed',
  allow_write_ins: false,
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  enable_runoffs: true,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  auto_open: false,
  reminder_hours_before_close: null,
  reminder_sent_at: null,
  nominations_closed_at: CLOSED_NOMINATIONS,
  tie_policy: 'co_winners',
  results_revisions: null,
  created_at: DRAFTED,
  updated_at: iso(OFFICER_CLOSED),
  closed_at: iso(OFFICER_CLOSED),
  closed_by: null,
  closed_by_name: null,
  email_sent: true,
  email_sent_at: iso(OFFICER_SENT),
  email_recipients: MEMBERS.filter((m) => m.id !== AMES).map((m) => m.id),
  total_votes: OFFICER_VOTES,
  total_voters: OFFICER_VOTERS,
  voter_turnout_percentage: pct(OFFICER_VOTERS, ELIGIBLE),
});

// ── The social committee election ──

const SOCIAL_ID = 'e3b1c5d7-2f4a-4c6e-8a1b-3d5f7a9c1e31';
const SOCIAL_TITLE = 'Social Committee Chair Election';
const SOCIAL_OFFICE = 'Social Committee Chair';
const SOCIAL_ITEM = {
  id: 'item_1_social_committee_chair',
  type: 'officer_election',
  title: `Election for ${SOCIAL_OFFICE}`,
  description: `Vote for the ${SOCIAL_OFFICE} position.`,
  position: SOCIAL_OFFICE,
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
  require_attendance: false,
};

const RILEY_ROW = 'd1e2f3a4-b5c6-4d7e-8f9a-0b1c2d3e4f71';
/** Four write-ins for Morgan Tate: every write-in vote makes its own candidate. */
const MORGAN_FIRST = 'd2f3a4b5-c6d7-4e8f-9a0b-1c2d3e4f5a72';
const MORGAN_SECOND = 'd3a4b5c6-d7e8-4f9a-8b1c-2d3e4f5a6b73';
const M_TATE = 'd4b5c6d7-e8f9-4a0b-9c2d-3e4f5a6b7c74';
const MORGAN_TAIT = 'd5c6d7e8-f9a0-4b1c-8d3e-4f5a6b7c8d75';
const WRITE_INS: [string, string][] = [
  [MORGAN_FIRST, 'Morgan Tate'],
  [MORGAN_SECOND, 'Morgan Tate'],
  [M_TATE, 'M. Tate'],
  [MORGAN_TAIT, 'Morgan Tait'],
];
const VARIANTS = [MORGAN_SECOND, M_TATE, MORGAN_TAIT];
const RILEY_VOTES = 4;
const SOCIAL_VOTERS = RILEY_VOTES + WRITE_INS.length;
/** Members with no ballot in the app at half past ten; one more voted before noon. */
const NON_VOTERS = [GRANT, ME, WHITAKER];
const RILEY_STATEMENT = 'Two years on the committee. I would keep the summer picnic and bring back the awards dinner.';

const socialCandidate = (id: string, name: string, writeIn: boolean, order: number) => ({
  id,
  election_id: SOCIAL_ID,
  user_id: writeIn ? null : GRANT,
  name,
  position: SOCIAL_OFFICE,
  statement: writeIn ? null : RILEY_STATEMENT,
  photo_url: null,
  display_order: order,
  nomination_date: SOCIAL_DRAFTED,
  nominated_by: writeIn ? null : TATE,
  merged_into_candidate_id: writeIn && state.merged && VARIANTS.includes(id) ? MORGAN_FIRST : null,
  accepted: true,
  accepted_on_behalf_by: null,
  accepted_on_behalf_at: null,
  is_write_in: writeIn,
  created_at: writeIn ? iso(SOCIAL_SENT) : SOCIAL_DRAFTED,
  updated_at: writeIn ? iso(SOCIAL_SENT) : SOCIAL_DRAFTED,
});
const socialCandidates = () => [
  socialCandidate(RILEY_ROW, 'Riley Grant', false, 0),
  ...WRITE_INS.map(([id, name]) => socialCandidate(id, name, true, 999)),
];

/** Before the merge: most votes wins, so Riley's four beat four single write-ins. After it: four each. */
const socialResults = () => {
  const total = SOCIAL_VOTERS;
  const rows: CandidateRow[] = state.merged
    ? [
        { ...row(RILEY_ROW, 'Riley Grant', SOCIAL_OFFICE, RILEY_VOTES, total, false), is_tied: true },
        { ...row(MORGAN_FIRST, 'Morgan Tate', SOCIAL_OFFICE, WRITE_INS.length, total, false), is_tied: true },
      ]
    : [
        row(RILEY_ROW, 'Riley Grant', SOCIAL_OFFICE, RILEY_VOTES, total, true),
        ...WRITE_INS.map(([id, name]) => row(id, name, SOCIAL_OFFICE, 1, total, false)),
      ];
  return results(
    SOCIAL_ID,
    SOCIAL_TITLE,
    [contest(SOCIAL_OFFICE, SOCIAL_ITEM.id, rows)],
    SOCIAL_VOTERS,
    'chair_decides'
  );
};
const MERGE_DETAIL = 'Morgan Tate, M. Tate, Morgan Tait merged into Morgan Tate';

/** ElectionResponse for the social committee election. */
const social = () => {
  const closed = state.social === 'closed';
  return {
    ...ELECTION_BASE,
    id: SOCIAL_ID,
    title: SOCIAL_TITLE,
    description: 'The social committee chair, chosen in the app, with no meeting.',
    positions: [SOCIAL_OFFICE],
    ballot_items: [SOCIAL_ITEM],
    meeting_kind: 'regular',
    meeting_date: null,
    start_date: iso(SOCIAL_OPENED),
    end_date: iso(SOCIAL_END),
    status: state.social,
    allow_write_ins: true,
    voting_method: 'simple_majority',
    victory_condition: 'most_votes',
    enable_runoffs: false,
    runoff_type: 'top_two',
    max_runoff_rounds: 3,
    auto_open: true,
    reminder_hours_before_close: REMIND_HOURS,
    reminder_sent_at: iso(SOCIAL_REMINDED),
    nominations_closed_at: null,
    tie_policy: 'chair_decides',
    results_revisions: state.mergedAt
      ? [
          {
            at: iso(state.mergedAt),
            by: ME,
            by_name: SECRETARY_NAME,
            action: 'write_ins_merged',
            detail: MERGE_DETAIL,
          },
        ]
      : null,
    created_at: SOCIAL_DRAFTED,
    updated_at: iso(closed ? SOCIAL_CLOSED : SOCIAL_REMINDED),
    closed_at: closed ? iso(SOCIAL_CLOSED) : null,
    closed_by: null,
    closed_by_name: null,
    email_sent: true,
    email_sent_at: iso(SOCIAL_SENT),
    email_recipients: MEMBERS.filter((m) => m.id !== AMES).map((m) => m.id),
    total_votes: closed ? SOCIAL_VOTERS : SOCIAL_VOTERS - 1,
    total_voters: closed ? SOCIAL_VOTERS : SOCIAL_VOTERS - 1,
    voter_turnout_percentage: pct(closed ? SOCIAL_VOTERS : SOCIAL_VOTERS - 1, ELIGIBLE),
  };
};

// ── The clone ──

const CLONE_ID = 'f4c2d6e8-3a5b-4d7f-9b2c-4e6a8c0d2f41';
const CLONE_TITLE = `${NEXT_YEAR + 1} Annual Officer Election`;

/** What clone_election stores: the officer election's setup, new dates, a draft, nothing stateful. */
const cloneOf = () => {
  const source = officer();
  return {
    ...source,
    id: CLONE_ID,
    title: CLONE_TITLE,
    status: 'draft',
    meeting_id: null,
    meeting_date: null,
    start_date: iso(CLONE_OPENS),
    end_date: iso(CLONE_CLOSES),
    results_visible_immediately: false,
    nominations_closed_at: null,
    reminder_sent_at: null,
    results_revisions: null,
    created_at: iso(state.now),
    updated_at: iso(state.now),
    closed_at: null,
    closed_by: null,
    closed_by_name: null,
    email_sent: false,
    email_sent_at: null,
    email_recipients: [],
    total_votes: 0,
    total_voters: 0,
    voter_turnout_percentage: 0,
  };
};

/** A stand-in for the server's PDF, never displayed. */
const STAND_IN_PDF = Buffer.from(
  '%PDF-1.4\n% Invented stand-in for a video capture\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
);
const CERTIFIED_FILE = `certified_results_${OFFICER_TITLE.replace(/[^A-Za-z0-9_-]+/g, '_')}.pdf`;

// ── State ──

const state = {
  now: NINE,
  social: 'open' as 'open' | 'closed',
  merged: false,
  mergedAt: null as Date | null,
  cloned: false,
  previews: [] as unknown[],
  nonVoterReads: 0,
  merges: [] as unknown[],
  clones: [] as unknown[],
  certifiedReads: 0,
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
const listItems = () => [...(state.cloned ? [listItem(cloneOf())] : []), listItem(social()), listItem(officer())];

// ── Routes ──

function officerRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (method === 'GET') {
    if (sub === '') return json(route, officer());
    if (sub === 'candidates') return json(route, officerCandidates());
    if (sub === 'results') return json(route, OFFICER_RESULTS);
    if (sub === 'manual-ballots') return json(route, OFFICER_BATCHES);
    if (sub === 'certified-results') {
      state.certifiedReads += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'Content-Disposition': `attachment; filename="${CERTIFIED_FILE}"` },
        body: STAND_IN_PDF,
      });
    }
    return null;
  }
  if (method === 'POST' && sub === 'clone') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.clones.push(body);
    if (state.cloned) return refuse(route, request, `/elections/${OFFICER_ID}/clone`);
    state.cloned = true;
    return json(route, cloneOf());
  }
  return null;
}

function socialRoute(route: Route, request: Request, sub: string) {
  const method = request.method();
  if (method === 'GET') {
    if (sub === '') return json(route, social());
    if (sub === 'candidates') return json(route, socialCandidates());
    if (sub === 'manual-ballots') return json(route, { batches: [] });
    if (sub === 'non-voters') {
      state.nonVoterReads += 1;
      if (state.social !== 'open') return null;
      const people = NON_VOTERS.map((id) => {
        const m = MEMBERS.find((x) => x.id === id);
        return { id, full_name: nameOf(id), email: m ? emailOf(m) : '' };
      });
      return json(route, { non_voters: people, count: people.length });
    }
    if (sub === 'results') {
      if (state.social !== 'closed') return json(route, { detail: 'Results not available yet' }, 403);
      return json(route, socialResults());
    }
    return null;
  }
  if (method === 'POST' && sub === 'write-ins/merge') {
    const body = request.postDataJSON() as { source_candidate_ids: string[]; target_candidate_id: string };
    state.merges.push(body);
    if (state.merged) return json(route, { detail: 'Morgan Tate has already been merged' }, 400);
    state.merged = true;
    state.mergedAt = state.now;
    return json(route, {
      merged: body.source_candidate_ids.length,
      message: `Merged ${body.source_candidate_ids.length} write-in variant(s)`,
    });
  }
  return null;
}

function cloneRoute(route: Route, request: Request, sub: string) {
  if (!state.cloned || request.method() !== 'GET') return null;
  if (sub === '') return json(route, cloneOf());
  if (sub === 'candidates') return json(route, []);
  if (sub === 'manual-ballots') return json(route, { batches: [] });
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
    id === OFFICER_ID
      ? officerRoute(route, request, sub)
      : id === SOCIAL_ID
        ? socialRoute(route, request, sub)
        : id === CLONE_ID
          ? cloneRoute(route, request, sub)
          : null;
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

// ── The card that summarises the certified PDF ──

const esc = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** What certified_results_pdf.py lays out, section by section, in plain words. */
const CONTENTS: [string, string][] = [
  ['Letterhead', 'The department’s name, address, phone and FDID; a report number on every page'],
  ['Closing', 'When the election closed, by whom or automatically, and any revision since'],
  ['Turnout', 'Eligible voters, votes cast, turnout, electronic and paper votes, quorum'],
  ['Results', 'Each office: votes, percent, Winner or Tied, and the tie rule for a tie'],
  ['Paper', 'Each batch: its status, ballots and votes, who recorded it and who attested it'],
  ['Integrity', 'The signature and chain check, run as the file is built'],
  ['Signatures', 'President, Chief, Secretary, and the date'],
];
const CONTENTS_TITLE = 'What the download holds';

function contentsHtml(): string {
  const rows = CONTENTS.map(
    ([label, text]) => `<li><span class="label">${esc(label)}</span><span class="text">${esc(text)}</span></li>`
  ).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(CONTENTS_TITLE)}</title>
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
    width: 100%; max-width: 1100px;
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
  h1 { font-size: 40px; font-weight: 700; line-height: 1.15; margin-bottom: 24px; }
  ul { list-style: none; display: grid; gap: 12px; }
  li { display: flex; gap: 18px; align-items: baseline; font-size: 22px; line-height: 1.4; color: var(--text-2); }
  .label { flex: 0 0 170px; font-weight: 700; color: var(--text); }
  .text { flex: 1; }
  .note { margin-top: 22px; font-size: 18px; color: var(--muted); }
</style>
</head>
<body>
  <main class="card">
    <p class="kicker">Certified Results (PDF)</p>
    <h1>${esc(CONTENTS_TITLE)}</h1>
    <ul>${rows}</ul>
    <p class="note">${esc('A summary of the file’s sections. Officers who manage elections can download it once the election has closed; each download is logged.')}</p>
  </main>
</body>
</html>`;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12-elections-11-automation', async ({ page }) => {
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
  await listed(SOCIAL_TITLE, 'Open').waitFor({ timeout: 15_000 });
  await settle(page);

  const areaNav = main.getByRole('navigation', { name: 'Elections pages' });
  const settingsSections = main.getByRole('navigation', { name: 'Election settings sections' });
  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const section = (name: string) => sections.getByRole('link', { name: new RegExp(`^${name}`) });
  const toast = (text: string) => page.getByRole('status').filter({ hasText: text }).first();
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const heading = (title: string) => main.getByRole('heading', { name: title, level: 1 });
  const create = page.getByRole('dialog', { name: 'Create New Election' });
  const field = (id: string) => create.locator(`#${id}`);
  const remind = page.getByRole('dialog', { name: 'Remind Non-Voters' });
  const merge = page.getByRole('dialog', { name: 'Merge Write-In Variants' });
  const clone = page.getByRole('dialog', { name: 'Clone Election' });
  const contestCard = (name: string) =>
    main.locator('div.rounded-lg.p-6').filter({ has: page.getByRole('heading', { name, exact: true, level: 4 }) });
  const resultRow = (label: string) => main.getByLabel(label, { exact: true });

  /** Move the browser's clock on and reload the page, off camera. */
  const later = async (now: Date, path: string, title: string) => {
    state.now = now;
    await page.clock.setFixedTime(now);
    await page.goto(path);
    await heading(title).waitFor({ timeout: 15_000 });
    await settle(page);
  };

  await recordShots(page, '12-elections-11-automation', async (shot) => {
    // ── Closing on schedule ──

    await shot('intro', async () => {
      await expect(listed(OFFICER_TITLE, 'Closed')).toBeVisible();
      await expect(listed(SOCIAL_TITLE, 'Open')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, listed(OFFICER_TITLE, 'Closed'));
    });

    const stamp = main.getByText(/— closed automatically at the scheduled end$/);
    await shot('auto-closed', async () => {
      await tap(page, listed(OFFICER_TITLE, 'Closed'));
      await page.waitForURL(`**/elections/${OFFICER_ID}`);
      await heading(OFFICER_TITLE).waitFor();
      await stamp.waitFor();
      await expect(stamp).toHaveText(/^Closed .*9:07 PM — closed automatically at the scheduled end$/);
      await expect(main.getByText('Scheduled End', { exact: true })).toBeVisible();
      await centre(page, stamp);
    });

    await shot(
      'sweep',
      async () => {
        await page.waitForTimeout(1500);
        await centre(page, heading(OFFICER_TITLE));
      },
      async () => {
        await page.goto('/elections');
        await listed(SOCIAL_TITLE, 'Open').waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Opening and reminding on their own ──

    await shot('features', async () => {
      await tap(page, areaNav.getByRole('link', { name: 'Settings', exact: true }));
      await page.waitForURL('**/elections/settings');
      const features = settingsSections.getByRole('button', { name: 'Features', exact: true });
      await features.waitFor();
      await tap(page, features);
      await expect(
        main.getByText(
          'Optional election workflows for your department. All features are on by default. Automatic closing at the end date is always on — it finalizes results and runs the anonymity purge.'
        )
      ).toBeVisible();
      const opening = main.getByRole('switch', { name: 'Scheduled opening' });
      const reminders = main.getByRole('switch', { name: 'Non-voter reminders' });
      await expect(opening).toBeChecked();
      await expect(reminders).toBeChecked();
      await expect(main.getByText('Manual and automatic reminder emails with fresh ballot links.')).toBeVisible();
      await centre(page, opening);
    });

    await shot('form', async () => {
      await tap(page, areaNav.getByRole('link', { name: 'All Elections', exact: true }));
      await page.waitForURL('**/elections');
      await tap(page, button('Create Election'));
      await create.getByRole('heading', { name: 'Create New Election' }).waitFor();
      // The kind's electorate count arrives after its debounce.
      await expect.poll(() => state.previews[state.previews.length - 1]).toEqual({ meeting_kind: 'regular' });
      const autoOpen = field('election-auto-open');
      await centre(page, autoOpen);
      await expect(autoOpen).not.toBeChecked();
      await expect(create.locator('#election-auto-open-help')).toHaveText(
        'Voting opens at the start time without anyone selecting Open Election, and the ballots are emailed when it opens.'
      );
      await page.waitForTimeout(1200);
      await tap(page, autoOpen);
      await expect(autoOpen).toBeChecked();
    });

    await shot('auto-open', async () => {
      await page.waitForTimeout(1000);
      await centre(page, create.locator('#election-auto-open-help'));
    });

    await shot(
      'reminder',
      async () => {
        const window = field('election-reminder-hours');
        await centre(page, window);
        await expect(window).toHaveValue('');
        await expect(window.locator('option')).toHaveText([
          'No automatic reminder',
          '2 hours before close',
          '6 hours before close',
          '1 day before close',
          '2 days before close',
          '3 days before close',
        ]);
        await expect(
          create.getByText("Members who haven't voted get one reminder email with a fresh ballot link.")
        ).toBeVisible();
        await page.waitForTimeout(1200);
        await choose(page, window, String(REMIND_HOURS));
        await expect(window).toHaveValue(String(REMIND_HOURS));
        const ties = field('election-tie-policy');
        await expect(ties).toHaveValue('co_winners');
        await page.waitForTimeout(1500);
        await centre(page, ties);
      },
      async () => {
        // Nothing is created: Cancel, and discard what was set.
        await tap(page, create.getByRole('button', { name: 'Cancel', exact: true }));
        const discard = page.getByRole('dialog', { name: 'Discard your changes?' });
        await tap(page, discard.getByRole('button', { name: 'Discard changes', exact: true }));
        await create.waitFor({ state: 'detached' });
        await later(HALF_TEN, `/elections/${SOCIAL_ID}`, SOCIAL_TITLE);
      }
    );

    // ── Reminders that send once ──

    const remindButton = button('Remind Non-Voters');
    await shot('b-open', async () => {
      const sent = main.getByText(/^Ballots sent /);
      const reminded = main.getByText(/^Reminder sent /);
      await expect(sent).toHaveText(/8:01 AM$/);
      await expect(reminded).toHaveText(/10:04 AM$/);
      await centre(page, remindButton);
    });

    await shot('remind', async () => {
      await tap(page, remindButton);
      await remind.waitFor();
      expect(state.nonVoterReads).toBe(1);
      await expect(remind).toContainText(`${NON_VOTERS.length} eligible voters have no electronic ballot on file.`);
      await expect(remind.getByTestId('reminder-cooldown')).toHaveText(
        /^Last reminder sent .*10:04 AM\. Reminders can be sent at most once every 60 minutes\. The next one can be sent in about 34 minutes\.$/
      );
      await expect(
        remind.getByRole('button', { name: `Send Reminders (${NON_VOTERS.length})`, exact: true })
      ).toBeDisabled();
    });

    await shot(
      'once',
      async () => {
        await page.waitForTimeout(1500);
        await centre(page, remind.getByTestId('reminder-cooldown'));
      },
      async () => {
        await tap(page, remind.getByRole('button', { name: 'Cancel', exact: true }));
        await remind.waitFor({ state: 'detached' });
        state.social = 'closed';
        await later(HALF_TWELVE, `/elections/${SOCIAL_ID}/results`, SOCIAL_TITLE);
      }
    );

    // ── Write-ins and ties ──

    const socialContest = contestCard(SOCIAL_OFFICE);
    await shot('b-closed', async () => {
      const riley = resultRow(`Riley Grant: ${RILEY_VOTES} votes, 50%, winner`);
      await riley.waitFor();
      await expect(riley).toContainText('Winner');
      await centre(page, socialContest);
    });

    await shot('split', async () => {
      await expect(socialContest.getByLabel('Morgan Tate: 1 vote, 12.5%', { exact: true })).toHaveCount(2);
      await expect(socialContest.getByLabel('M. Tate: 1 vote, 12.5%', { exact: true })).toBeVisible();
      await expect(socialContest.getByLabel('Morgan Tait: 1 vote, 12.5%', { exact: true })).toBeVisible();
      await expect(socialContest.getByRole('alert')).toHaveCount(0);
      await centre(page, socialContest.getByLabel('Morgan Tait: 1 vote, 12.5%', { exact: true }));
    });

    await shot('merge-open', async () => {
      await tap(page, section('Overview'));
      await page.waitForURL(`**/elections/${SOCIAL_ID}`);
      await expect(main.getByText(/— closed automatically at the scheduled end$/)).toBeVisible();
      // The Results & Publishing panel fills in after the Overview, and the
      // Lifecycle buttons move as it does; a press measured before then lands
      // on Delete Election instead.
      await expect(main.getByText('8 votes cast · 80.0% turnout', { exact: true })).toBeVisible();
      await settle(page);
      await tap(page, button('Merge Write-Ins'));
      await merge.waitFor();
      await expect(merge).toContainText(
        'Select the misspelled write-in entries, then the candidate they should count for. Vote records are never modified — results simply count the variants under the chosen candidate. The merge is audited.'
      );
      await expect(merge.getByRole('checkbox')).toHaveCount(WRITE_INS.length);
      await expect(merge.getByRole('checkbox', { name: /Riley Grant/ })).toHaveCount(0);
    });

    const variant = (n: number) => merge.getByRole('checkbox').nth(n);
    const target = merge.locator('#merge-target');
    await shot('merge-pick', async () => {
      for (const n of [1, 2, 3]) {
        await tap(page, variant(n));
        await expect(variant(n)).toBeChecked();
      }
      await expect(variant(0)).not.toBeChecked();
      await expect(target.locator('option')).toHaveText([
        'Select a candidate…',
        `Riley Grant (${SOCIAL_OFFICE})`,
        `Morgan Tate (${SOCIAL_OFFICE})`,
      ]);
      await page.waitForTimeout(800);
      await choose(page, target, MORGAN_FIRST);
      await expect(merge.getByRole('button', { name: 'Merge 3 Variants', exact: true })).toBeEnabled();
    });

    await shot('merged', async () => {
      expect(state.merges).toEqual([]);
      await tap(page, merge.getByRole('button', { name: 'Merge 3 Variants', exact: true }));
      await expect
        .poll(() => state.merges)
        .toEqual([{ source_candidate_ids: VARIANTS, target_candidate_id: MORGAN_FIRST }]);
      await expect(toast('Merged 3 write-in variant(s)')).toBeVisible();
      await merge.waitFor({ state: 'detached' });
    });

    const revised = main
      .getByRole('status')
      .filter({ hasText: 'These results were revised after the election closed' });
    const tieAlert = socialContest.getByRole('alert');
    await shot('tie', async () => {
      await tap(page, section('Results'));
      await page.waitForURL(`**/elections/${SOCIAL_ID}/results`);
      await revised.waitFor();
      await expect(revised).toContainText(
        new RegExp(
          `Revised .*12:30 PM by ${SECRETARY_NAME}: write-in candidates were merged \\(${MERGE_DETAIL.replace(/\./g, '\\.')}\\)`
        )
      );
      await expect(
        socialContest.getByLabel(`Morgan Tate: ${WRITE_INS.length} votes, 50%`, { exact: true })
      ).toBeVisible();
      await expect(socialContest.getByLabel(`Riley Grant: ${RILEY_VOTES} votes, 50%`, { exact: true })).toBeVisible();
      await centre(page, revised);
    });

    await shot(
      'tie-rule',
      async () => {
        await expect(tieAlert).toHaveText(
          `Unresolved tie for ${SOCIAL_OFFICE} — no winner is declared. Resolution: the chair decides per the bylaws.`
        );
        await expect(socialContest.getByText('Tied', { exact: true })).toHaveCount(2);
        await expect(socialContest.getByText('Winner', { exact: true })).toHaveCount(0);
        await centre(page, tieAlert);
      },
      async () => {
        await page.goto(`/elections/${OFFICER_ID}`);
        await heading(OFFICER_TITLE).waitFor({ timeout: 15_000 });
        await stamp.waitFor();
        await settle(page);
      }
    );

    // ── The certified results ──

    const certified = button('Certified Results (PDF)');
    await shot('certified', async () => {
      await centre(page, certified);
      const [download] = await Promise.all([page.waitForEvent('download'), tap(page, certified)]);
      expect(download.suggestedFilename()).toBe(CERTIFIED_FILE);
      await expect.poll(() => state.certifiedReads).toBe(1);
    });

    await shot(
      'contents',
      async () => {
        await page.setContent(contentsHtml());
        await page.evaluate(() => document.fonts.ready);
        await expect(page.getByRole('heading', { name: CONTENTS_TITLE, level: 1, exact: true })).toBeVisible();
        // A card taller than the screen would hide its last rows.
        const overflow = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
        expect(overflow).toBe(false);
      },
      async () => {
        await page.goto(`/elections/${OFFICER_ID}`);
        await heading(OFFICER_TITLE).waitFor({ timeout: 15_000 });
        await stamp.waitFor();
        await settle(page);
      }
    );

    // ── Cloning for next year ──

    const cloneTitle = clone.locator('#clone-title');
    const cloneStart = clone.locator('#clone-start');
    const cloneEnd = clone.locator('#clone-end');
    const copyCandidates = clone.getByRole('checkbox', { name: 'Also copy the accepted candidates' });
    const createDraft = clone.getByRole('button', { name: 'Create Draft', exact: true });
    await shot('clone-open', async () => {
      const open = button('Clone Election');
      await centre(page, open);
      await tap(page, open);
      await clone.waitFor();
      await expect(cloneTitle).toHaveValue(`${OFFICER_TITLE} (Copy)`);
      await expect(clone).toContainText(
        'Creates a new draft with the same positions, voting method, quorum, eligibility rules, and reminder settings. Votes and attendance are never copied.'
      );
      await expect(createDraft).toBeDisabled();
    });

    await shot('clone-fill', async () => {
      await tap(page, cloneTitle);
      await cloneTitle.press('Control+A');
      await cloneTitle.pressSequentially(CLONE_TITLE, { delay: 40 });
      await tap(page, cloneStart);
      await cloneStart.fill(localInput(NEXT_MEETING_DAY, 19));
      await tap(page, cloneEnd);
      await cloneEnd.fill(localInput(NEXT_MEETING_DAY, 21));
      await expect(copyCandidates).not.toBeChecked();
      await expect(createDraft).toBeEnabled();
      await centre(page, copyCandidates);
    });

    await shot('clone-copied', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('clone-not', async () => {
      await page.waitForTimeout(1500);
      expect(state.clones).toEqual([]);
    });

    await shot('clone-done', async () => {
      await tap(page, createDraft);
      await expect
        .poll(() => state.clones)
        .toEqual([
          { title: CLONE_TITLE, start_date: iso(CLONE_OPENS), end_date: iso(CLONE_CLOSES), include_candidates: false },
        ]);
      await expect(toast('Draft election created')).toBeVisible();
      await page.waitForURL(`**/elections/${CLONE_ID}/ballot`);
      await heading(CLONE_TITLE).waitFor();
      for (const item of OFFICER_ITEMS) await expect(main.getByText(item.title).first()).toBeVisible();
      await noDevOrigin();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  // One merge, one clone, one certified download, and no other write.
  expect(state.merged).toBe(true);
  expect(state.cloned).toBe(true);
  expect(state.certifiedReads).toBe(1);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
