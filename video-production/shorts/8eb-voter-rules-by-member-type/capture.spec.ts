import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { mockPastMeetings } from '../../lib/pastMeetings';
import {
  SCALE,
  SCREEN,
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EB — "Who May Vote, by Member Type", on a phone.
 *
 * A draft special-meeting election on a dues increase, as the secretary,
 * opened at its Eligibility section. The election's voter rules were copied
 * from Election Settings, where every member type may vote with no other
 * rule. In TypeRulesEditor the Regular row is given an attendance rule (Add
 * attendance rule starts at 6 of the last 12 meetings), Probationary a
 * 12-month wait (Counted from starts at Joining the department) and Honorary
 * May vote set to No, which takes the row's other settings away. The
 * Administrative row's note says its rules apply on top of the status row
 * (member_row_keys in backend/app/services/voter_rules.py). The reason is
 * typed and Save voter rules is asserted to PATCH /elections/{id} with
 * exactly those three rows changed and the reason; the server requires the
 * reason because the rules now differ from the kind's defaults
 * (_settle_override_reason in endpoints/elections.py).
 *
 * The roster below is fetched again after the save (ElectionDetailPage bumps
 * its key) and, filtered to Ineligible, carries the reasons voter_rules.py
 * writes: "Honorary members may not vote", the probationary wait with its
 * date, and the attendance shortfall.
 *
 * Every write but the save fails the run, as does any GET none of this
 * capture's routes answer. Names are invented; emails are at example.com.
 */

const DEPARTMENT = 'Riverbend Fire Department';
const ORG_ID = 'org-1';
const ME = TEST_USER.id;

const PERMISSIONS = [
  'members.view',
  'users.view',
  'meetings.view',
  'meetings.manage',
  'elections.view',
  'elections.manage',
  'events.view',
  'settings.view',
  'minutes.view',
];

const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
/** The browser's clock: mid-morning, three weeks before the meeting. */
const NOW = zoned(TODAY, 10, 15);
const STAMP = iso(zoned(zoneDay(-40), 9, 0));
const MEETING_DAY = zoneDay(21);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
const daysBefore = (n: number) => {
  const day = new Date(TODAY);
  day.setUTCDate(day.getUTCDate() - n);
  return day;
};
/** "Mar 2, 2027", as voter_rules.row_wait_reason writes a date. */
const shortDate = (day: Date) =>
  day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const SECRETARY = { first: 'Quinn', last: 'Hollister', email: 'quinn.hollister@example.com' };

const ME_RECORD = {
  ...TEST_USER,
  id: ME,
  organization_id: ORG_ID,
  username: 'qhollister',
  email: SECRETARY.email,
  first_name: SECRETARY.first,
  last_name: SECRETARY.last,
  membership_type: 'active',
  rank: 'firefighter',
  timezone: ZONE,
  permissions: PERMISSIONS,
};

const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: false,
  scheduling: true,
  apparatus: false,
  minutes: true,
  reports: false,
  notifications: false,
  forms: false,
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

// ── The voter rules: every type may vote, nothing else, as in Election Settings ──

/** voter_rows for a department with no tiers of its own, in its display order. */
const ROW_KEYS = [
  'regular',
  'life',
  'probationary',
  'retired',
  'honorary',
  'junior',
  'prospective',
  'administrative',
  'social',
];

interface TypeRule {
  may_vote: boolean;
  wait: { months: number; counted_from: string } | null;
  attendance: Record<string, unknown>[];
}

const OPEN_RULES = {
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
  types: Object.fromEntries(
    ROW_KEYS.map((key): [string, TypeRule] => [key, { may_vote: true, wait: null, attendance: [] }])
  ),
};

/** What Save voter rules must send: three rows changed, the rest as they were. */
const SAVED_TYPES: Record<string, TypeRule> = {
  ...OPEN_RULES.types,
  regular: {
    may_vote: true,
    wait: null,
    // A new attendance rule starts on business meetings (#5473).
    attendance: [{ mode: 'count', meeting_types: ['business'], min_meetings: 6, of_last_meetings: 12 }],
  },
  probationary: { may_vote: true, wait: { months: 12, counted_from: 'joined' }, attendance: [] },
  honorary: { may_vote: false, wait: null, attendance: [] },
};

const REASON = 'Bylaws Article 6 sets these rules for a dues vote.';

/** voter_rows labels, as voter_rules.voter_rows names them. */
const ROW_LABELS: Record<string, string> = {
  regular: 'Regular',
  life: 'Life',
  probationary: 'Probationary',
  retired: 'Retired',
  honorary: 'Honorary',
  junior: 'Junior',
  prospective: 'Prospective',
  administrative: 'Administrative',
  social: 'Social',
};

/** Election Settings: the same open rules for every kind of vote. */
const SETTINGS = (() => {
  const eligibility = {
    rules: structuredClone(OPEN_RULES),
    default_require_attendance: false,
    default_voter_types: ['all'],
    position_voter_types: {},
  };
  return {
    default_voting_method: 'simple_majority',
    default_victory_condition: 'majority',
    default_victory_percentage: null,
    default_anonymous_voting: true,
    default_allow_write_ins: false,
    default_quorum_type: 'percentage',
    default_quorum_value: 51,
    proxy_voting_enabled: false,
    max_proxies_per_person: 1,
    nominations_enabled: false,
    paper_ballots_enabled: false,
    reminders_enabled: true,
    auto_open_enabled: false,
    paper_ballot_attestations_required: 2,
    eligibility,
    annual_eligibility: null,
    bylaws_eligibility: null,
    special_eligibility: null,
    voter_rows: ROW_KEYS.map((key) => ({
      key,
      label: ROW_LABELS[key] ?? key,
      decided_by: key === 'administrative' || key === 'social' ? 'class' : 'status',
      counts_as: null,
    })),
    tier_voting_rules: [],
    security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
  };
})();

// ── The members ──

interface Member {
  id: string;
  first: string;
  last: string;
  /** membership_type, as the roster prints it. */
  type: 'active' | 'life' | 'honorary' | 'administrative' | 'probationary';
}

const AMES = '0b6f3a52-1c4e-4d7a-9e21-5a8c7d3e1f01';
const GRANT = '2d8b5c74-3e6a-4f9c-9a43-7cae9f5a3b03';
const LINDQVIST = '3e9c6d85-4f7b-4a1d-8b54-8dbfa06b4c04';
const MORALES = '4fad7e96-5a8c-4b2e-9c65-9ec0b17c5d05';
const ORTEGA = '6bcf9ab8-7cae-4d4a-9e87-b0e2d39e7f07';
const TATE = '7cd0abc9-8dbf-4e5b-8f98-c1f3e4af8a08';
const WHITAKER = '9ef2cdeb-afd1-4a7d-8bba-e31506c1ac10';

/** Every active member, ordered as the roster orders them: by last name. */
const MEMBERS: Member[] = [
  { id: AMES, first: 'Jordan', last: 'Ames', type: 'honorary' },
  { id: GRANT, first: 'Riley', last: 'Grant', type: 'administrative' },
  { id: ME, first: SECRETARY.first, last: SECRETARY.last, type: 'active' },
  { id: LINDQVIST, first: 'Casey', last: 'Lindqvist', type: 'probationary' },
  { id: MORALES, first: 'Dana', last: 'Morales', type: 'active' },
  { id: ORTEGA, first: 'Luis', last: 'Ortega', type: 'active' },
  { id: TATE, first: 'Morgan', last: 'Tate', type: 'life' },
  { id: WHITAKER, first: 'Sam', last: 'Whitaker', type: 'active' },
];

const nameOf = (m: Member) => `${m.first} ${m.last}`;
const emailOf = (m: Member) => `${m.first}.${m.last}@example.com`.toLowerCase();

// Casey joined eight months ago; probationary members will wait twelve from joining.
const CASEY_JOINED = daysBefore(243);
const CASEY_FROM = (() => {
  const day = new Date(CASEY_JOINED);
  day.setUTCMonth(day.getUTCMonth() + 12);
  return day;
})();
const CASEY_WAIT = `Probationary members may vote 12 months after joining the department; eligible from ${shortDate(CASEY_FROM)}`;
const SAM_ATTENDANCE = 'Attended 4 of the last 12 meetings; 6 required to vote';
const HONORARY = 'Honorary members may not vote';

// ── The election ──

const ELECTION_ID = 'el-dues-2027';
const TITLE = `${YEAR} Dues Increase`;
const ITEM = {
  id: 'item_1_dues',
  type: 'general_vote',
  title: 'Raise annual dues to $60',
  description: 'From $45, starting with the next billing year.',
  eligible_voter_types: ['all'],
  vote_type: 'approval',
  require_attendance: false,
  victory_condition: null,
  victory_percentage: null,
};

const ELECTION = {
  id: ELECTION_ID,
  organization_id: ORG_ID,
  title: TITLE,
  description: 'The dues increase the board proposed, put to the members at a special meeting.',
  election_type: 'general',
  positions: [] as string[],
  ballot_items: [ITEM],
  position_eligibility: null,
  eligibility_rules: structuredClone(OPEN_RULES) as typeof OPEN_RULES,
  eligibility_override_reason: null as string | null,
  meeting_kind: 'special',
  meeting_date: dayKey(MEETING_DAY),
  meeting_id: null,
  meeting_title: null,
  meeting_type: null,
  event_id: null,
  attendees: [],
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
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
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

// ── State ──

const state = {
  election: structuredClone(ELECTION),
  saves: [] as Record<string, unknown>[],
  rosterReads: 0,
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this short' }, 404);
};

/** Why the election's stored voter rules turn this member away (type_rules_reason), or null. */
function rulesReason(m: Member): string | null {
  const types = state.election.eligibility_rules.types;
  if (m.type === 'honorary' && types.honorary?.may_vote === false) return HONORARY;
  if (m.id === LINDQVIST && types.probationary?.wait) return CASEY_WAIT;
  if (m.id === WHITAKER && (types.regular?.attendance.length ?? 0) > 0) return SAM_ATTENDANCE;
  return null;
}

/** One roster row, as get_eligibility_roster builds it for an item open to all members. */
function rosterRow(m: Member) {
  const reason = rulesReason(m);
  const eligible = reason === null;
  return {
    user_id: m.id,
    full_name: nameOf(m),
    email: emailOf(m),
    membership_type: m.type,
    has_override: false,
    has_voted: false,
    is_attending: false,
    will_receive_ballot: eligible,
    ballot_sent: false,
    eligible_item_count: eligible ? 1 : 0,
    total_item_count: 1,
    ineligibility_reason: reason,
    item_eligibility: [{ ballot_item_id: ITEM.id, ballot_item_title: ITEM.title, eligible, reason }],
  };
}

function roster() {
  const rows = MEMBERS.map(rosterRow);
  const eligible = rows.filter((r) => r.will_receive_ballot).length;
  return {
    election_id: ELECTION_ID,
    election_title: TITLE,
    election_status: state.election.status,
    total_members: rows.length,
    total_eligible: eligible,
    total_ineligible: rows.length - eligible,
    total_voted: 0,
    total_overrides: 0,
    total_ballots_sent: 0,
    email_sent_at: null,
    roster: rows,
  };
}

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();
  if (path === 'settings' && method === 'GET') return json(route, SETTINGS);
  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id !== ELECTION_ID) {
    if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
    state.unmocked.add(`GET /elections/${path}`);
    return route.fallback();
  }
  if (sub === '' && method === 'GET') return json(route, state.election);
  if (sub === '' && method === 'PATCH') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.saves.push(body);
    state.election = {
      ...state.election,
      eligibility_rules: body.eligibility_rules as typeof OPEN_RULES,
      eligibility_override_reason: (body.eligibility_override_reason as string | null) ?? null,
      updated_at: iso(NOW),
    };
    return json(route, state.election);
  }
  if (sub === 'candidates' && method === 'GET') return json(route, []);
  if (sub === 'manual-ballots' && method === 'GET') return json(route, { batches: [] });
  if (sub === 'eligibility-roster' && method === 'GET') {
    state.rosterReads += 1;
    return json(route, roster());
  }
  if (sub === 'voter-overrides' && method === 'GET') {
    return json(route, { election_id: ELECTION_ID, election_title: TITLE, overrides: [] });
  }
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  state.unmocked.add(`GET /elections/${path}`);
  return route.fallback();
}

async function mockElections(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: PERMISSIONS });
  // Every request that reaches here was answered by no route of this short's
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
    json(route, { name: DEPARTMENT, logo: '', navigation_layout: 'left' })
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
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, [])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8eb-voter-rules-by-member-type', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await mockElections(page);
  await mockPastMeetings(page, { pending: [], members: [], confirmed: [] });

  // Off camera: plant the session on the app origin.
  await page.goto('/privacy');
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);

  await page.goto(`/elections/${ELECTION_ID}/eligibility`);
  const main = page.getByRole('main');
  const panel = main.locator('section[aria-labelledby="election-eligibility-rules-heading"]');
  const heading = panel.getByRole('heading', { name: 'Voter rules by member type' });
  const field = (row: string, name: string) => main.locator(`#election-${ELECTION_ID}-eligibility-${row}-${name}`);
  const group = (label: string) => panel.getByRole('group', { name: `${label} members`, exact: true });
  const table = main.getByRole('table', { name: 'Voter eligibility roster' });
  const rowOf = (name: string) => table.getByRole('row').filter({ hasText: name }).first();
  const rosterHeader = main.getByRole('button', { name: /^Voter Eligibility Roster/ });
  const filters = main.getByRole('group', { name: 'Filter members by status' });
  const save = panel.getByRole('button', { name: 'Save voter rules' });

  await heading.waitFor();
  await expect(rosterHeader).toContainText('8 eligible / 8 total');
  await expect(main.locator(`#election-${ELECTION_ID}-meeting-kind`)).toHaveValue('special');
  await expect(save).toBeDisabled();
  await settle(page);

  let readsBeforeSave = 0;
  await recordShots(page, '8eb-voter-rules-by-member-type', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, heading);
      await expect(panel.getByText(/^Copied from the department's defaults in Election Settings/)).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, group('Regular'));
    });

    await shot('regular', async () => {
      const regular = group('Regular');
      await expect(field('regular', 'may-vote')).toHaveValue('yes');
      await expect(field('regular', 'wait')).toHaveValue('none');
      await expect(regular).toContainText('Not required.');
      await page.waitForTimeout(2000);
      await tap(page, regular.getByRole('button', { name: 'Add attendance rule' }));
      await expect(field('regular', 'att-0-mode')).toHaveValue('count');
      await expect(field('regular', 'att-0-min_meetings')).toHaveValue('6');
      await expect(field('regular', 'att-0-of_last_meetings')).toHaveValue('12');
      await centre(page, field('regular', 'att-0-min_meetings'));
    });

    await shot('probationary', async () => {
      await centre(page, group('Probationary'));
      await page.waitForTimeout(600);
      await choose(page, field('probationary', 'wait'), 'months');
      await expect(field('probationary', 'wait-months')).toHaveValue('12');
      await expect(field('probationary', 'wait-from')).toHaveValue('joined');
      await expect(field('probationary', 'wait-from').locator('option:checked')).toHaveText('Joining the department');
      await centre(page, field('probationary', 'wait-from'));
    });

    await shot('honorary', async () => {
      const honorary = group('Honorary');
      await centre(page, honorary);
      await page.waitForTimeout(600);
      await choose(page, field('honorary', 'may-vote'), 'no');
      await expect(field('honorary', 'wait')).toHaveCount(0);
      await expect(honorary.getByRole('button', { name: 'Add attendance rule' })).toHaveCount(0);
      await centre(page, honorary);
    });

    await shot('classes', async () => {
      const administrative = group('Administrative');
      await centre(page, administrative);
      await expect(administrative).toContainText(
        "Applies on top of the row for the member's status: administrative members must meet both."
      );
      await page.waitForTimeout(1500);
      await expect(group('Social')).toContainText('social members must meet both');
    });

    await shot('save', async () => {
      const reason = main.locator(`#election-${ELECTION_ID}-override-reason`);
      await centre(page, reason);
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 30 });
      await centre(page, save);
      readsBeforeSave = state.rosterReads;
      await tap(page, save);
      await expect.poll(() => state.saves.length).toBe(1);
      expect(state.saves[0]).toEqual({
        eligibility_rules: { ...OPEN_RULES, types: SAVED_TYPES },
        eligibility_override_reason: REASON,
      });
      await page.getByRole('status').filter({ hasText: 'Voter rules saved' }).first().waitFor();
      await expect(save).toBeDisabled();
    });

    await shot('roster', async () => {
      // The panel's onUpdate remounts the roster, which reads it again.
      await expect.poll(() => state.rosterReads).toBeGreaterThan(readsBeforeSave);
      await expect(rosterHeader).toContainText('5 eligible / 8 total');
      await centre(page, rosterHeader);
      await page.waitForTimeout(1200);
      await centre(page, filters);
      await tap(page, filters.getByRole('button', { name: 'Ineligible', exact: true }));
      await expect(table.getByRole('row').filter({ hasText: 'Dana Morales' })).toHaveCount(0);
      await expect(rowOf('Jordan Ames')).toContainText(HONORARY);
      await expect(rowOf('Casey Lindqvist')).toContainText(CASEY_WAIT);
      await expect(rowOf('Sam Whitaker')).toContainText(SAM_ATTENDANCE);
      await centre(page, rowOf('Jordan Ames'));
      await page.waitForTimeout(1800);
      await centre(page, rowOf('Sam Whitaker'));
    });
  });

  await expect(page.locator('body')).not.toContainText(devOrigin);
  expect(state.saves).toHaveLength(1);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
