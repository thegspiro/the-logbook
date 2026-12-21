import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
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
 * Fire Chief & Department Leadership, Chapter 5 — "Running Elections", on a
 * landscape tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (the same 114 names as 04-chief-01-dashboard). elections.view and
 * elections.manage, the only two election permissions there are, are among
 * them, so nothing is added. The Elections module ships switched off, so the
 * mocked module list turns it on, as 04-chief-01 does.
 *
 * The secretary's chapter already films Election Settings, the test ballot,
 * the eligibility roster's reasons, a voter override, the pre-meeting package
 * and Send Me a Copy. This one follows one election from the chief's side:
 *
 * - Create Election for the annual meeting: the kind of vote, the copied rules
 *   and the electorate preview (asserted: the preview asks for the annual
 *   kind), the voting window, three offices picked from positions and ranks,
 *   Majority Required with runoffs, then the save (asserted: the whole body).
 * - A candidate added on the Candidates tab (asserted: the body), the
 *   Overview's Open Nominations (not pressed) and the Eligibility tab's rules,
 *   read and not saved.
 * - Meeting night, with the page clock moved forward off camera: Open
 *   Election (asserted: an empty POST), Live Turnout, Close Election
 *   (asserted: an empty POST), the results, Results & Publishing, and Roll
 *   Back refused because the anonymity salt is gone.
 *
 * No elections schema uses an alias generator, so every body is snake_case.
 * Names are invented, emails are at example.com and phone numbers do not
 * appear.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const TODAY = zoneDay(0);
const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-200), 10, 0));
const MORNING = zoned(TODAY, 10, 0);

// The annual meeting, two weeks out; voting runs 7:30 to 9:30 that evening.
const MEETING = zoneDay(14);
const YEAR = Number(dayKey(MEETING).slice(0, 4));
const VOTING_OPENS = zoned(MEETING, 19, 30);
const VOTING_CLOSES = zoned(MEETING, 21, 30);
// Meeting night, as the clock reads when the chief opens voting and closes it.
const OPENED = zoned(MEETING, 19, 32);
const TALLIED = zoned(MEETING, 20, 38);
const LAST_MEETING = zoneDay(14 - 364);

/** The Chief position's grants (DEFAULT_POSITIONS["fire_chief"] in backend/app/core/permissions.py). */
const CHIEF_PERMISSIONS = [
  'users.view',
  'users.view_contact',
  'members.view',
  'positions.view',
  'organization.view',
  'settings.view',
  'legal.propose',
  'training.view',
  'training.view_all',
  'compliance.view',
  'scheduling.view',
  'inventory.check_view',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'fundraising.view',
  'audit.view',
  'events.view',
  'apparatus_events.signup',
  'locations.view',
  'forms.view',
  'minutes.view',
  'documents.view',
  'apparatus.view',
  'analytics.view',
  'notifications.view',
  'reports.view',
  'prospective_members.view',
  'prospective_members.view_all',
  'users.create',
  'users.edit',
  'users.delete',
  'users.update_positions',
  'members.manage',
  'members.manage_id_cards',
  'members.check_in',
  'prospective_members.manage',
  'members.assign_positions',
  'members.create',
  'positions.create',
  'positions.edit',
  'positions.update',
  'positions.delete',
  'positions.manage_permissions',
  'organization.edit',
  'organization.update_settings',
  'settings.edit',
  'settings.manage',
  'legal.publish',
  'orgchart.manage',
  'security.manage',
  'settings.manage_contact_visibility',
  'training.manage',
  'training.configure',
  'training.view_analytics',
  'compliance.manage',
  'scheduling.manage',
  'scheduling.assign',
  'scheduling.swap',
  'scheduling.report',
  'inventory.check_manage',
  'inventory.manage',
  'inventory.view_medical',
  'inventory.manage_medical',
  'storefront.manage',
  'meetings.manage',
  'elections.manage',
  'fundraising.manage',
  'audit.export',
  'audit.manage',
  'events.create',
  'events.edit',
  'events.delete',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'crr.view_contact',
  'youth_firesetter.manage',
  'events.reopen_attendance',
  'locations.create',
  'locations.edit',
  'locations.delete',
  'locations.manage',
  'forms.manage',
  'minutes.manage',
  'documents.manage',
  'apparatus.create',
  'apparatus.edit',
  'apparatus.delete',
  'apparatus.maintenance',
  'apparatus.manage',
  'apparatus.approve_driver_exception',
  'facilities.create',
  'facilities.edit',
  'facilities.delete',
  'facilities.maintenance',
  'facilities.manage',
  'facilities.view_sensitive',
  'integrations.manage',
  'notifications.manage',
  'suggestions.manage',
  'links.view',
  'links.manage',
  'evaluations.configure',
  'evaluations.manage',
  'evaluations.conduct',
  'evaluations.view_all',
  'evaluations.delete',
  'admin.access',
  'apparatus.manage_nfc_tags',
  'locations.manage_nfc_tags',
];

/** The chief, as GET /auth/me reports them. */
const CHIEF = {
  ...TEST_USER,
  username: 'abrooks',
  email: 'avery.brooks@example.com',
  first_name: 'Avery',
  last_name: 'Brooks',
  rank: 'fire_chief',
  membership_type: 'active',
  permissions: CHIEF_PERMISSIONS,
};

// ── Modules ──────────────────────────────────────────────────────────────────

/** ModuleSettings' defaults with Elections and Grants on, as in 04-chief-01. */
const MODULE_SETTINGS = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: true,
  forms: true,
  integrations: true,
  facilities: true,
  prospective_members: true,
  public_info: true,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: true,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};
const MODULES = {
  enabled_modules: [
    'members',
    'events',
    'documents',
    'roles',
    'settings',
    ...Object.entries(MODULE_SETTINGS)
      .filter(([, on]) => on)
      .map(([key]) => key),
  ],
  module_settings: MODULE_SETTINGS,
  configured: true,
};

// ── People ──────────────────────────────────────────────────────────────────

function member(n: number, id: string, first: string, last: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    organization_id: ORG,
    username: `${first[0] ?? ''}${last}`.toLowerCase(),
    email: `${first}.${last}@example.com`.toLowerCase(),
    first_name: first,
    last_name: last,
    full_name: `${first} ${last}`,
    membership_number: `OFD-${String(120 + n).padStart(4, '0')}`,
    status: 'active',
    membership_type: 'active',
    rank: 'firefighter',
    ...extra,
  };
}

const WHITFIELD = 'u-whitfield';
const HARLAN = 'u-harlan';
const QUINN = 'u-quinn';
const VANCE = 'u-vance';
const USERS = [
  member(0, ME, 'Avery', 'Brooks', { rank: 'fire_chief' }),
  member(1, 'u-ellison', 'Jamie', 'Ellison', { rank: 'deputy_chief' }),
  member(2, WHITFIELD, 'Dana', 'Whitfield', { rank: 'captain' }),
  member(3, 'u-reyes', 'Marco', 'Reyes', { rank: 'lieutenant' }),
  member(4, 'u-holt', 'Grace', 'Holt'),
  member(5, 'u-okafor', 'Sam', 'Okafor'),
  member(6, 'u-patel', 'Chris', 'Patel'),
  member(7, 'u-park', 'Riley', 'Park'),
  member(8, 'u-morgan', 'Casey', 'Morgan', { rank: 'captain' }),
  member(9, 'u-sato', 'Taylor', 'Sato'),
  member(10, 'u-moreno', 'Pat', 'Moreno'),
  member(11, HARLAN, 'Lee', 'Harlan'),
  member(12, QUINN, 'Jordan', 'Quinn', {
    status: 'probationary',
    membership_type: 'probationary',
    rank: 'probationary_firefighter',
  }),
  member(13, VANCE, 'Drew', 'Vance', { membership_type: 'honorary' }),
];
const userId = (name: string) => USERS.find((u) => u.full_name === name)?.id ?? '';

const RANKS = [
  ['fire_chief', 'Fire Chief'],
  ['deputy_chief', 'Deputy Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['firefighter', 'Firefighter'],
].map(([rank_code, display_name], i) => ({
  id: `rank-${i}`,
  organization_id: ORG,
  rank_code,
  display_name,
  description: null,
  sort_order: i,
  is_active: true,
}));

/** Positions as GET /roles lists them; `member` is the baseline every member holds. */
const ROLES = [
  ['role-president', 'President', 'president'],
  ['role-vice-president', 'Vice President', 'vice_president'],
  ['role-secretary', 'Secretary', 'secretary'],
  ['role-treasurer', 'Treasurer', 'treasurer'],
  ['role-fire-chief', 'Fire Chief', 'fire_chief'],
  ['role-member', 'Member', 'member'],
].map(([id, name, slug], i) => ({
  id,
  organization_id: ORG,
  name,
  slug,
  description: null,
  permissions: [],
  is_system: true,
  priority: 90 - i * 10,
  created_at: STAMP,
  updated_at: STAMP,
}));

// ── Election settings ────────────────────────────────────────────────────────

const ATTEND_3_OF_6 = { mode: 'count', min_meetings: 3, of_last_meetings: 6, meeting_types: null };

/** Version 2 rules, a row per member type, as get_election_settings returns them. */
const RULES = {
  version: 2,
  attendance: { mode: 'none' },
  types: {
    regular: { may_vote: true, wait: null, attendance: [ATTEND_3_OF_6] },
    life: { may_vote: true, wait: null, attendance: [] },
    probationary: { may_vote: true, wait: { months: 12, counted_from: 'joined' }, attendance: [ATTEND_3_OF_6] },
    retired: { may_vote: true, wait: null, attendance: [] },
    honorary: { may_vote: false, wait: null, attendance: [] },
    junior: { may_vote: false, wait: null, attendance: [] },
    prospective: { may_vote: false, wait: null, attendance: [] },
    administrative: { may_vote: true, wait: null, attendance: [] },
    social: { may_vote: false, wait: null, attendance: [] },
  },
};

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
].map(([key, label, decidedBy]) => ({ key, label, decided_by: decidedBy, counts_as: null }));

// No annual-meeting set of its own, so an annual election copies the regular rules.
const SETTINGS = {
  default_voting_method: 'simple_majority',
  default_victory_condition: 'most_votes',
  default_victory_percentage: null,
  default_anonymous_voting: true,
  default_allow_write_ins: false,
  default_quorum_type: 'none',
  default_quorum_value: null,
  proxy_voting_enabled: false,
  max_proxies_per_person: 1,
  nominations_enabled: true,
  paper_ballots_enabled: true,
  reminders_enabled: true,
  auto_open_enabled: true,
  paper_ballot_attestations_required: 2,
  eligibility: {
    rules: RULES,
    default_require_attendance: false,
    default_voter_types: ['all'],
    position_voter_types: {},
  },
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: VOTER_ROWS,
  tier_voting_rules: [],
  security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
};

/** Who the rules admit: everyone but the three the roster below refuses. */
const PREVIEW = { eligible: USERS.length - 3, total: USERS.length };

// ── Elections ────────────────────────────────────────────────────────────────

const PAST = 'el-officers-past';
const NEW = 'el-officers-new';
const TITLE = `${YEAR} Officer Election`;
const DESCRIPTION = 'Captain, lieutenant and treasurer, elected at the annual meeting.';
const OFFICES = ['Captain', 'Lieutenant', 'Treasurer'];

function election(id: string, extra: Record<string, unknown>) {
  return {
    id,
    organization_id: ORG,
    title: '',
    description: null as string | null,
    election_type: 'general',
    positions: OFFICES,
    ballot_items: [],
    position_eligibility: null,
    eligibility_rules: RULES,
    eligibility_override_reason: null,
    meeting_kind: 'annual',
    meeting_date: null,
    meeting_id: null,
    meeting_title: null,
    meeting_type: null,
    event_id: null,
    attendees: null,
    start_date: '',
    end_date: '',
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
    quorum_type: 'none',
    quorum_value: null,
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
    closed_at: null as string | null,
    closed_by: null as string | null,
    closed_by_name: null as string | null,
    results_revisions: null,
    created_at: STAMP,
    updated_at: STAMP,
    email_sent: false,
    email_sent_at: null as string | null,
    email_recipients: null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    total_votes: 0,
    total_voters: 0,
    voter_turnout_percentage: null as number | null,
    ...extra,
  };
}
type Election = ReturnType<typeof election>;

// Last year's, closed by the secretary at the end of the meeting.
const ELECTIONS: Election[] = [
  election(PAST, {
    title: `${YEAR - 1} Officer Election`,
    description: 'Captain, lieutenant and treasurer, elected at the annual meeting.',
    start_date: iso(zoned(LAST_MEETING, 19, 30)),
    end_date: iso(zoned(LAST_MEETING, 21, 30)),
    status: 'closed',
    closed_at: iso(zoned(LAST_MEETING, 20, 45)),
    closed_by: 'u-morgan',
    closed_by_name: 'Casey Morgan',
    email_sent: true,
    email_sent_at: iso(zoned(LAST_MEETING, 19, 34)),
    created_at: iso(zoned(zoneDay(-380), 9, 0)),
    updated_at: iso(zoned(LAST_MEETING, 20, 45)),
    total_votes: 36,
    total_voters: 12,
    voter_turnout_percentage: 92.3,
  }),
];
const byId = (id: string) => ELECTIONS.find((e) => e.id === id);

const listItem = (e: Election) => ({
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
  meeting_date: null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  enable_runoffs: e.enable_runoffs,
});

// ── Candidates ───────────────────────────────────────────────────────────────

const STATEMENT =
  'Twelve years on Engine 1 and three as lieutenant. I want to finish the driver training program we started this spring.';

function candidate(n: number, name: string, position: string, statement: string | null = null) {
  return {
    id: `cand-${NEW}-${n}`,
    election_id: NEW,
    user_id: userId(name),
    name,
    position,
    statement,
    photo_url: null,
    nomination_date: STAMP,
    nominated_by: ME,
    accepted: true,
    is_write_in: false,
    display_order: n,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

/** The slate by meeting night: the captain race the chief started, and two more. */
const SLATE = [
  candidate(0, 'Dana Whitfield', 'Captain', STATEMENT),
  candidate(1, 'Marco Reyes', 'Captain'),
  candidate(2, 'Grace Holt', 'Lieutenant'),
  candidate(3, 'Sam Okafor', 'Lieutenant'),
  candidate(4, 'Chris Patel', 'Treasurer'),
];
const CANDIDATES: Record<string, unknown[]> = { [PAST]: [], [NEW]: [] };

// ── Eligibility roster ───────────────────────────────────────────────────────

const REFUSED: Record<string, string> = {
  [HARLAN]: 'Attended 1 of the last 6 meetings; 3 required to vote',
  [QUINN]: 'Attended 2 of the last 6 meetings; 3 required to vote',
  [VANCE]: 'Honorary members may not vote',
};

// A positions-only election has no ballot items, so every row's item counts
// are zero and eligibility is decided for the election as a whole.
const roster = (e: Election) => {
  const rows = USERS.map((u) => ({
    user_id: u.id,
    full_name: u.full_name,
    email: u.email,
    membership_type: u.membership_type,
    has_override: false,
    has_voted: false,
    is_attending: false,
    will_receive_ballot: !REFUSED[u.id],
    ballot_sent: false,
    eligible_item_count: 0,
    total_item_count: 0,
    ineligibility_reason: REFUSED[u.id] ?? null,
    item_eligibility: [],
  }));
  const eligible = rows.filter((r) => r.will_receive_ballot).length;
  return {
    election_id: e.id,
    election_title: e.title,
    election_status: e.status,
    total_members: rows.length,
    total_eligible: eligible,
    total_ineligible: rows.length - eligible,
    total_voted: 0,
    total_overrides: 0,
    total_ballots_sent: 0,
    email_sent_at: null,
    roster: rows,
  };
};

// ── Meeting night ────────────────────────────────────────────────────────────

// Ten of the eleven eligible members voted, one vote in each of three races:
// total_votes counts vote rows, as the backend's results do.
const VOTERS = 10;
const TURNOUT = Math.round((VOTERS / PREVIEW.eligible) * 1000) / 10;

const STATS = {
  election_id: NEW,
  total_candidates: SLATE.length,
  total_votes_cast: VOTERS * OFFICES.length,
  total_eligible_voters: PREVIEW.eligible,
  total_voters: VOTERS,
  voter_turnout_percentage: TURNOUT,
  votes_by_position: Object.fromEntries(OFFICES.map((o) => [o, VOTERS])),
};

const TALLY: [string, number][] = [
  ['Dana Whitfield', 7],
  ['Marco Reyes', 3],
  ['Grace Holt', 6],
  ['Sam Okafor', 4],
  ['Chris Patel', 10],
];
const votesFor = (name: string) => TALLY.find(([n]) => n === name)?.[1] ?? 0;

const RESULTS = {
  election_id: NEW,
  election_title: TITLE,
  status: 'closed',
  total_votes: VOTERS * OFFICES.length,
  total_eligible_voters: PREVIEW.eligible,
  voter_turnout_percentage: TURNOUT,
  results_by_position: OFFICES.map((office) => {
    const running = SLATE.filter((c) => c.position === office);
    const top = Math.max(...running.map((c) => votesFor(c.name)));
    return {
      position: office,
      total_votes: VOTERS,
      is_tie: false,
      candidates: running
        .map((c) => ({
          candidate_id: c.id,
          candidate_name: c.name,
          position: office,
          vote_count: votesFor(c.name),
          percentage: Math.round((votesFor(c.name) / VOTERS) * 1000) / 10,
          // Majority rule: more than half the race's votes.
          is_winner: votesFor(c.name) === top && votesFor(c.name) * 2 > VOTERS,
        }))
        .sort((a, b) => b.vote_count - a.vote_count),
    };
  }),
  overall_results: [],
  quorum_met: null,
  quorum_detail: null,
  tie_policy: 'co_winners',
  voter_rule_exceptions: [],
};

const state = {
  previews: [] as unknown[],
  creates: [] as unknown[],
  candidates: [] as unknown[],
  opens: [] as (string | null)[],
  closes: [] as (string | null)[],
  unexpected: [] as string[],
};

async function elections(route: Route) {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = req.method();

  if (path === '' && method === 'POST') {
    const body = req.postDataJSON() as Record<string, unknown>;
    state.creates.push(body);
    const created = election(NEW, {
      title: body.title,
      description: body.description ?? null,
      election_type: body.election_type,
      positions: body.positions,
      start_date: body.start_date,
      end_date: body.end_date,
      meeting_kind: body.meeting_kind,
      voting_method: body.voting_method,
      victory_condition: body.victory_condition,
      enable_runoffs: body.enable_runoffs,
      runoff_type: body.runoff_type,
      max_runoff_rounds: body.max_runoff_rounds,
      anonymous_voting: body.anonymous_voting,
      allow_write_ins: body.allow_write_ins,
      created_at: iso(MORNING),
      updated_at: iso(MORNING),
    });
    ELECTIONS.unshift(created);
    return json(route, created, 201);
  }
  if (path === '' && method === 'GET') {
    const status = url.searchParams.get('status_filter');
    return json(route, ELECTIONS.filter((e) => !status || e.status === status).map(listItem));
  }
  if (path === 'settings' && method === 'GET') return json(route, SETTINGS);
  if (path === 'eligibility-preview' && method === 'POST') {
    state.previews.push(req.postDataJSON());
    return json(route, PREVIEW);
  }

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  const target = byId(id);
  if (!target) return json(route, { detail: 'Election not found' }, 404);

  if (sub === '' && method === 'GET') return json(route, target);
  if (sub === 'candidates' && method === 'POST') {
    const body = req.postDataJSON() as { name: string; position: string; statement?: string };
    state.candidates.push(body);
    const created = candidate(
      SLATE.findIndex((c) => c.name === body.name),
      body.name,
      body.position,
      body.statement
    );
    CANDIDATES[id]?.push(created);
    return json(route, created, 201);
  }
  if (sub === 'candidates' && method === 'GET') return json(route, CANDIDATES[id] ?? []);
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === 'eligibility-roster' && method === 'GET') return json(route, roster(target));
  if (sub === 'stats' && method === 'GET') return json(route, STATS);
  if (sub === 'open' && method === 'POST') {
    state.opens.push(req.postData());
    Object.assign(target, { status: 'open', updated_at: iso(OPENED) });
    return json(route, target);
  }
  if (sub === 'close' && method === 'POST') {
    state.closes.push(req.postData());
    Object.assign(target, {
      status: 'closed',
      closed_at: iso(TALLIED),
      closed_by: ME,
      closed_by_name: 'Avery Brooks',
      updated_at: iso(TALLIED),
    });
    return json(route, target);
  }
  if (sub === 'results' && method === 'GET' && target.status === 'closed') return json(route, RESULTS);
  state.unexpected.push(`${method} ${url.pathname}`);
  return json(route, { detail: 'Not expected in this capture' }, 400);
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, CHIEF));

  // ── The sidebar's own reads, so the menu is the same on every run ──
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/users/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/users\//, '');
      if (path === 'leave-requests/summary') {
        return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
      }
      if (path === 'me/crew') return json(route, { members: [] });
      return route.fallback();
    }
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  await page.route('**/api/v1/notifications/my?**', (route) => json(route, { logs: [], total: 0, skip: 0, limit: 10 }));
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, RANKS));
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, { shift_reports_enabled: true }));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/prospective-members/my-applicants**', (route) => json(route, []));
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, []));

  // ── The create dialog's pickers: linked meeting, offices ──
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => json(route, { meetings: [], total: 0, skip: 0, limit: 100 })
  );
  // Also the election page's meeting-link lookup.
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, ROLES)
  );

  // ── Elections ──
  await page.route(
    (url) => url.pathname === '/api/v1/elections' || url.pathname.startsWith('/api/v1/elections/'),
    elections
  );
}

async function type(page: Page, box: Locator, text: string) {
  await tap(page, box);
  await box.pressSequentially(text, { delay: 30 });
}

type Marker = { __videoTap: (x: number, y: number) => void; __videoRelease: () => void };

/**
 * A press on an option of the create dialog's office list. tap() blurs a
 * focused text box before it presses, and this list closes on the box's blur,
 * so the option would be gone before the press. The option commits on
 * mousedown and keeps the box focused, so a plain press here, with the same
 * marker tap() draws, picks it.
 */
async function pickOption(page: Page, option: Locator) {
  await expect(option).toBeVisible();
  const box = await option.boundingBox();
  if (!box) throw new Error('option has no bounding box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.evaluate(([px, py]) => (window as unknown as Marker).__videoTap(px ?? 0, py ?? 0), [x, y]);
  await page.waitForTimeout(380);
  await page.mouse.click(x, y);
  await page.evaluate(() => (window as unknown as Marker).__videoRelease());
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-05-elections', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // Mid-morning on the render day, two weeks before the annual meeting.
  await page.clock.setFixedTime(MORNING);
  // Exactly the Chief position: it already holds both election permissions.
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  // A chief of some years has long since waved off the new-member orientation card.
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto('/elections');

  const main = page.getByRole('main');
  const electionNav = page.getByRole('navigation', { name: 'Election sections' });
  const dialog = page.getByRole('dialog', { name: 'Create New Election' });
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };
  const toast = (text: string) => toasts.filter({ hasText: text });
  const listed = (title: string) => main.getByRole('link', { name: new RegExp(`^${title}`) });
  const section = (link: string | RegExp) =>
    electionNav.getByRole('link', typeof link === 'string' ? { name: link, exact: true } : { name: link });
  /** Off camera: move the page's clock, then load the election's Overview fresh. */
  const reloadAt = async (when: Date, ready: string) => {
    await page.clock.setFixedTime(when);
    await page.goto(`/elections/${NEW}`);
    await main.getByRole('button', { name: ready, exact: true }).waitFor({ timeout: 15_000 });
    await settle(page);
  };

  await main.getByRole('heading', { name: 'Elections', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
  await listed(`${YEAR - 1} Officer Election`).waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '04-chief-05-elections', async (shot) => {
    // ── Setting up an election ──
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      const past = listed(`${YEAR - 1} Officer Election`);
      await expect(past).toContainText('Closed');
      await expect(past).toContainText('36 votes');
      await expect(main.getByText('Completed', { exact: true })).toBeVisible();
      await centre(page, past);
      await page.waitForTimeout(1500);
    });

    await shot('create', async () => {
      await tap(page, main.getByRole('button', { name: 'Create Election' }));
      await dialog.getByRole('heading', { name: 'Create New Election' }).waitFor();
      await type(page, dialog.locator('#election-title'), TITLE);
      await type(page, dialog.locator('#election-description'), DESCRIPTION);
      await choose(page, dialog.locator('#election-meeting-kind'), 'annual');
      const rules = dialog.locator('section[aria-labelledby="create-voter-rules-heading"]');
      await centre(page, rules);
      await expect(rules.getByText('Voter rules for annual meetings', { exact: true })).toBeVisible();
      await expect(rules.getByText('Honorary members may not vote', { exact: true })).toBeVisible();
      // The count is debounced, and the regular kind's may answer first.
      await expect.poll(() => state.previews.at(-1)).toEqual({ meeting_kind: 'annual' });
      await expect(
        rules.getByText(`${PREVIEW.eligible} of ${PREVIEW.total} active members would receive a ballot today.`, {
          exact: false,
        })
      ).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('window', async () => {
      const startDate = dialog.locator('#election-start-date');
      await centre(page, startDate);
      await tap(page, startDate);
      await startDate.fill(dayKey(MEETING));
      await choose(page, dialog.getByRole('combobox', { name: 'Start time hour' }), '7');
      await choose(page, dialog.getByRole('combobox', { name: 'Start time AM/PM' }), 'PM');
      await choose(page, dialog.getByRole('combobox', { name: 'Start time minute' }), '30');
      await tap(page, dialog.getByRole('button', { name: '2 Hours', exact: true }));
      await expect(dialog.locator('#election-end-date')).toHaveValue(dayKey(MEETING));
      await expect(dialog.getByRole('combobox', { name: 'End time hour' })).toHaveValue('9');
      await expect(dialog.getByRole('combobox', { name: 'End time minute' })).toHaveValue('30');
      await expect(dialog.getByRole('combobox', { name: 'End time AM/PM' })).toHaveValue('PM');

      const office = dialog.getByRole('combobox', { name: 'Position name' });
      const offered = dialog.getByRole('listbox', { name: 'Available positions' });
      await centre(page, office);
      for (const [typed, name] of [
        ['Cap', 'Captain'],
        ['Lie', 'Lieutenant'],
        ['Tre', 'Treasurer'],
      ] as const) {
        // Typing reopens the list: a pick closes it and leaves the box focused.
        await type(page, office, typed);
        const option = offered.getByRole('option', { name: new RegExp(`^${name}`) });
        await expect(option).toHaveCount(1);
        await pickOption(page, option);
        await dialog.getByRole('button', { name: `Remove position ${name}`, exact: true }).waitFor();
      }
      await expect(office).toHaveValue('');
    });

    await shot('winner', async () => {
      const rule = dialog.locator('#election-voting-method');
      await choose(page, rule, 'simple_majority|majority');
      await expect(
        dialog.getByText('Each voter picks one candidate. Winner must receive more than 50% of the votes.')
      ).toBeVisible();
      const runoffs = dialog.locator('#election-enable-runoffs');
      await centre(page, runoffs);
      await tap(page, runoffs);
      await expect(runoffs).toBeChecked();
      await expect(dialog.locator('#election-runoff-type')).toHaveValue('top_two');
      await page.waitForTimeout(900);
      const anonymous = dialog.locator('#election-anonymous');
      await centre(page, anonymous);
      await expect(anonymous).toBeChecked();
      await expect(dialog.locator('#election-anonymous-help')).toContainText('The app still records who has voted');
    });

    await shot('created', async () => {
      const save = dialog.getByRole('button', { name: 'Create Election', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.creates.length).toBe(1);
      expect(state.creates[0]).toEqual({
        title: TITLE,
        description: DESCRIPTION,
        election_type: 'general',
        positions: OFFICES,
        start_date: iso(VOTING_OPENS),
        end_date: iso(VOTING_CLOSES),
        max_votes_per_position: 1,
        seats_per_position: 1,
        results_visible_immediately: false,
        enable_runoffs: true,
        runoff_type: 'top_two',
        max_runoff_rounds: 3,
        auto_open: false,
        tie_policy: 'co_winners',
        rcv_last_place_tie: 'earlier_rounds',
        meeting_kind: 'annual',
        voting_method: 'simple_majority',
        victory_condition: 'majority',
        anonymous_voting: true,
        allow_write_ins: false,
        quorum_type: 'none',
      });
      await dialog.waitFor({ state: 'detached' });
      const created = listed(TITLE);
      await created.waitFor();
      await expect(created).toContainText('Draft');
      await expect(main.getByText('1 draft to finalize', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
    });

    // ── Candidates and nominations ──
    await shot('candidates', async () => {
      await tap(page, listed(TITLE));
      await main.getByRole('heading', { name: TITLE }).first().waitFor();
      await tap(page, section(/^Candidates/));
      await main.getByRole('heading', { name: 'Candidates (0)' }).waitFor();
      await tap(page, main.getByRole('button', { name: '+ Add Candidate' }));
      await choose(page, main.locator('#candidate-position'), 'Captain');
      await type(page, main.locator('#candidate-member-search'), 'Whit');
      await tap(page, main.getByRole('button', { name: /^Dana Whitfield/ }));
      await expect(main.getByText('Selected: Dana Whitfield')).toBeVisible();
      await type(page, main.locator('#candidate-statement'), STATEMENT);
      await tap(page, main.getByRole('button', { name: 'Add Candidate', exact: true }));
      await expect.poll(() => state.candidates.length).toBe(1);
      expect(state.candidates[0]).toEqual({
        election_id: NEW,
        name: 'Dana Whitfield',
        position: 'Captain',
        statement: STATEMENT,
        user_id: WHITFIELD,
        is_write_in: false,
        display_order: 0,
      });
      await toast('Candidate added').waitFor();
      await main.getByRole('heading', { name: 'Candidates (1)' }).waitFor();
      await expect(main.getByRole('button', { name: 'Accepted Dana Whitfield', exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('nominations', async () => {
      await toastsGone();
      await tap(page, section('Overview'));
      const nominate = main.getByRole('button', { name: 'Open Nominations', exact: true });
      await nominate.waitFor();
      await centre(page, nominate);
      await expect(main.getByText(/^Next: add at least one candidate on the Candidates tab/)).toBeVisible();
      await page.waitForTimeout(2500);
    });

    // ── Who may vote ──
    const ruleId = (row: string, field: string) => main.locator(`#election-${NEW}-eligibility-${row}-${field}`);
    await shot(
      'eligibility',
      async () => {
        await tap(page, section('Eligibility'));
        const panel = main.locator('section[aria-labelledby="election-eligibility-rules-heading"]');
        await panel.getByRole('heading', { name: 'Voter rules by member type' }).waitFor();
        await expect(panel.getByText(/^Copied from the department's defaults in Election Settings/)).toBeVisible();
        const regular = panel.getByRole('group', { name: 'Regular members', exact: true });
        await centre(page, regular);
        await expect(ruleId('regular', 'att-0-min_meetings')).toHaveValue('3');
        await expect(ruleId('regular', 'att-0-of_last_meetings')).toHaveValue('6');
        await page.waitForTimeout(1200);
        await centre(page, panel.getByRole('group', { name: 'Honorary members', exact: true }));
        await expect(ruleId('honorary', 'may-vote')).toHaveValue('no');
        await page.waitForTimeout(1200);
        const administrative = panel.getByRole('group', { name: 'Administrative members', exact: true });
        await centre(page, administrative);
        await expect(administrative).toContainText('must meet both');
        await page.waitForTimeout(1200);
        await expect(panel.getByRole('button', { name: 'Save voter rules' })).toBeDisabled();
        const rosterHeader = main.getByRole('button', { name: /^Voter Eligibility Roster/ });
        await centre(page, rosterHeader);
        await expect(rosterHeader).toContainText(`${PREVIEW.eligible} eligible / ${PREVIEW.total} total`);
      },
      async () => {
        // By meeting night the slate is full: the captain race and two more.
        CANDIDATES[NEW] = [...SLATE];
        await reloadAt(OPENED, 'Open Election');
      }
    );

    // ── Meeting night ──
    await shot(
      'open',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Open Election', exact: true }));
        const confirm = page.getByRole('dialog', { name: 'Open election' });
        await confirm.waitFor();
        await expect(confirm).toContainText('The voter roll is frozen and the ballot locks.');
        await expect(confirm).toContainText('Ballot emails are not sent by this step');
        await page.waitForTimeout(1800);
        await tap(page, confirm.getByRole('button', { name: 'Open election', exact: true }));
        await expect.poll(() => state.opens.length).toBe(1);
        expect(state.opens[0]).toBeNull();
        await toast('Election opened').waitFor();
        await main.getByRole('button', { name: 'Close Election', exact: true }).waitFor();
        const notSent = main.getByText(/^Ballots have not been emailed yet\./);
        await centre(page, notSent);
        await expect(main.getByRole('button', { name: 'Send Ballot Emails', exact: true })).toBeVisible();
      },
      async () => {
        // The secretary sent the ballots, and ten members have voted.
        const target = byId(NEW);
        if (target) {
          Object.assign(target, {
            email_sent: true,
            email_sent_at: iso(zoned(MEETING, 19, 34)),
            total_votes: VOTERS * OFFICES.length,
            total_voters: VOTERS,
            voter_turnout_percentage: TURNOUT,
          });
        }
        await reloadAt(TALLIED, 'Live Turnout');
      }
    );

    await shot('turnout', async () => {
      await tap(page, main.getByRole('button', { name: 'Live Turnout', exact: true }));
      // The panel is a live region; toasts are too, but they sit outside main.
      const live = main.getByRole('status').filter({ has: page.getByRole('heading', { name: 'Live Turnout' }) });
      await live.waitFor();
      await centre(page, live);
      await expect(live).toContainText(`${VOTERS}Ballots received`);
      await expect(live).toContainText(`${PREVIEW.eligible}Eligible voters`);
      await expect(live).toContainText(`${Math.round(TURNOUT)}%Turnout`);
      await expect(live).toContainText('Candidate tallies stay sealed until the election closes.');
      await page.waitForTimeout(1500);
    });

    await shot('close', async () => {
      await toastsGone();
      await tap(page, main.getByRole('button', { name: 'Close Election', exact: true }));
      const confirm = page.getByRole('dialog', { name: 'Close election' });
      await confirm.waitFor();
      await expect(confirm).toContainText('Because ballots are anonymous, closing is final');
      await page.waitForTimeout(1800);
      await tap(page, confirm.getByRole('button', { name: 'Close election', exact: true }));
      await expect.poll(() => state.closes.length).toBe(1);
      expect(state.closes[0]).toBeNull();
      await toast('Election closed').waitFor();
      await page.waitForURL(`**/elections/${NEW}/results`);
    });

    // ── Results ──
    await shot('results', async () => {
      await main.getByRole('heading', { name: 'Election Summary' }).waitFor();
      await expect(main.getByLabel(`Total votes: ${VOTERS * OFFICES.length}`, { exact: true })).toBeVisible();
      await expect(main.getByLabel(`Voter turnout: ${TURNOUT}%`, { exact: true })).toBeVisible();
      await expect(main.getByText('Majority (>50% of votes)', { exact: true }).first()).toBeVisible();
      await expect(main.getByText('No quorum requirement', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      const captain = main.getByLabel('Dana Whitfield: 7 votes, 70%, winner', { exact: true });
      await centre(page, captain);
      await page.waitForTimeout(1200);
      const lieutenant = main.getByLabel('Grace Holt: 6 votes, 60%, winner', { exact: true });
      await centre(page, lieutenant);
      await expect(main.getByLabel('Chris Patel: 10 votes, 100%, winner', { exact: true })).toBeAttached();
      await page.waitForTimeout(900);
      await centre(page, main.getByLabel('Chris Patel: 10 votes, 100%, winner', { exact: true }));
    });

    await shot('certified', async () => {
      await toastsGone();
      await tap(page, section('Overview'));
      const publishing = main.getByRole('heading', { name: 'Results & Publishing' });
      await publishing.waitFor();
      await centre(page, publishing);
      await expect(main.getByText('Results are visible to members', { exact: true })).toBeVisible();
      await expect(
        main.getByText('Closing the election released them, early or at the scheduled end alike.')
      ).toBeVisible();
      await expect(main.getByRole('button', { name: 'Send Me a Copy' })).toBeVisible();
      await page.waitForTimeout(1800);
      await centre(page, main.getByRole('button', { name: 'Certified Results (PDF)', exact: true }));
      await expect(main.getByText(`${VOTERS} voted · ${TURNOUT}%`)).toBeVisible();
    });

    await shot(
      'boundaries',
      async () => {
        const rollBack = main.getByRole('button', { name: 'Roll Back', exact: true });
        await centre(page, rollBack);
        await expect(rollBack).toBeDisabled();
        await expect(main.locator('#rollback-blocked-reason')).toContainText(
          'its anonymity salt was destroyed when it closed'
        );
        await page.waitForTimeout(1800);
        const integrity = section('Integrity & Audit');
        await centre(page, integrity);
        await expect(integrity).toBeVisible();
      },
      async () => {
        await page.goto('/elections');
        await listed(TITLE).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot('outro', async () => {
      const done = listed(TITLE);
      await expect(done).toContainText('Closed');
      await expect(done).toContainText(`${VOTERS * OFFICES.length} votes`);
      await expect(listed(`${YEAR - 1} Officer Election`)).toContainText('Closed');
      await page.waitForTimeout(1500);
      await centre(page, done);
      // Nothing the chapter did reached an endpoint this capture does not answer.
      expect(state.unexpected).toEqual([]);
    });
  });
});
