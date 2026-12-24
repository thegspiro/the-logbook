import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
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
 * Short 8GT — "Rules Every Voter Must Meet", on a phone: first as the
 * secretary holding elections.manage, then as a member who falls short.
 *
 * An election created before 2026-11-13 carries version 1 rules
 * (ElectionEligibilityRules without `version`), so its Eligibility section
 * (ElectionEligibilityRulesPanel) is headed "Rules every voter must meet" and
 * edits them in EligibilityRulesEditor. Those rules apply on top of the
 * membership tier's own voting rules (check_voter_eligibility runs the tier
 * check, then _election_rules_reason, when the election is not version 2).
 *
 * Under Meeting attendance the Requirement becomes "Attended a number of
 * recent meetings", which starts at 6 of the last 12 with Business meeting
 * ticked (ATTENDANCE_RULE_STARTERS, NEW_RULE_MEETING_TYPES). Probationary
 * members' waiting period becomes "Wait a number of months", which starts at
 * 12. The department's defaults are version 2 rules, so the election's now
 * differ from them and update_election (_settle_override_reason) asks for a
 * reason; one is typed into "Why these rules differ from the defaults" and
 * Save voter rules sends PATCH /elections/{id}. The capture asserts that is
 * the only write and carries exactly the rules and the reason.
 *
 * Then, off camera, the election is open and a regular member who attended 4
 * of the last 12 business meetings is signed in. send_ballot_emails skips a
 * member off the roll frozen at open, and the in-app ballot (GET
 * /elections/{id}/ballot, get_member_ballot -> check_voter_eligibility ->
 * attendance_check) gives every item the reason "Attended 4 of the last 12
 * meetings; 6 required to vote", which ElectionBallot shows in place of the
 * ballot.
 *
 * Every write but that PATCH fails the run, as does any GET none of this
 * capture's routes answer. Names are invented; emails are at example.com.
 */

const DEPARTMENT = 'Riverbend Fire Department';
const ORG_ID = 'org-1';
const ME = TEST_USER.id;

const SECRETARY_PERMISSIONS = [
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
const MEMBER_PERMISSIONS = ['members.view', 'meetings.view', 'elections.view', 'events.view', 'minutes.view'];

const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 15);
const STAMP = iso(zoned(zoneDay(-40), 9, 0));
const MEETING_DAY = zoneDay(14);
const OPENED = zoned(MEETING_DAY, 19, 0);
const ON_THE_NIGHT = zoned(MEETING_DAY, 19, 40);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));

const SECRETARY_RECORD = {
  ...TEST_USER,
  id: ME,
  organization_id: ORG_ID,
  username: 'qhollister',
  email: 'quinn.hollister@example.com',
  first_name: 'Quinn',
  last_name: 'Hollister',
  membership_type: 'active',
  rank: 'firefighter',
  timezone: ZONE,
  permissions: SECRETARY_PERMISSIONS,
};

const MEMBER_ID = 'member-jordan-pike';
const MEMBER_RECORD = {
  ...SECRETARY_RECORD,
  id: MEMBER_ID,
  username: 'jpike',
  email: 'jordan.pike@example.com',
  first_name: 'Jordan',
  last_name: 'Pike',
  permissions: MEMBER_PERMISSIONS,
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

// ── The department's defaults today: version 2, one row per member type ──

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
const NO_VOTE = new Set(['honorary', 'junior', 'prospective']);
const DEFAULT_RULES = {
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
    ROW_KEYS.map((key) => [key, { may_vote: !NO_VOTE.has(key), wait: null, attendance: [] as unknown[] }])
  ),
};

/** GET /elections/settings, as _settings_response shapes it. */
const SETTINGS = {
  default_voting_method: 'simple_majority',
  default_victory_condition: 'majority',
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
    rules: DEFAULT_RULES,
    default_require_attendance: true,
    default_voter_types: ['all'],
    position_voter_types: {},
  },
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

// ── An election created before 2026-11-13: version 1 rules of its own ──

const ELECTION_ID = 'el-officers-legacy';
const TITLE = `${YEAR} Officer Election`;

/** As stored: junior members never vote, and no attendance rule yet. */
const STORED_RULES = {
  attendance: { mode: 'none' },
  waiting_periods: { junior: { mode: 'never' } },
};

/** What Save voter rules must send. */
const SAVED_RULES = {
  attendance: { mode: 'count', meeting_types: ['business'], min_meetings: 6, of_last_meetings: 12 },
  waiting_periods: { junior: { mode: 'never' }, probationary: { mode: 'months', months: 12 } },
};
const REASON = 'Bylaws Article IV: six of the last twelve business meetings to vote.';

const CHIEF_ITEM = {
  id: 'item_1_chief',
  type: 'officer_election',
  title: 'Election for Chief',
  description: 'Vote for the Chief position.',
  position: 'Chief',
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
  require_attendance: false,
};
const SECRETARY_ITEM = {
  ...CHIEF_ITEM,
  id: 'item_2_secretary',
  title: 'Election for Secretary',
  description: 'Vote for the Secretary position.',
  position: 'Secretary',
};
const ITEMS = [CHIEF_ITEM, SECRETARY_ITEM];

const ELECTION = {
  id: ELECTION_ID,
  organization_id: ORG_ID,
  title: TITLE,
  description: 'Chief and Secretary, elected at the regular business meeting.',
  election_type: 'general',
  positions: [] as string[],
  ballot_items: ITEMS,
  position_eligibility: null,
  eligibility_rules: structuredClone(STORED_RULES) as Record<string, unknown>,
  eligibility_override_reason: null as string | null,
  meeting_kind: 'regular',
  meeting_date: dayKey(MEETING_DAY),
  meeting_id: null,
  meeting_title: null,
  meeting_type: null,
  event_id: null,
  attendees: [],
  start_date: iso(OPENED),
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
  closed_at: null,
  closed_by: null,
  closed_by_name: null,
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
  voter_turnout_percentage: null,
};

/** attendance_check's refusal for 4 attended of the last 12, none waived: required(6, 12) is 6. */
const SHORT_REASON = 'Attended 4 of the last 12 meetings; 6 required to vote';

const candidate = (id: string, name: string, position: string, order: number) => ({
  id,
  election_id: ELECTION_ID,
  name,
  position,
  statement: null,
  photo_url: null,
  display_order: order,
  nomination_date: STAMP,
  merged_into_candidate_id: null,
  accepted: true,
  is_write_in: false,
  created_at: STAMP,
  updated_at: STAMP,
});
const CANDIDATES = [
  candidate('cand-chief-1', 'Dana Morales', 'Chief', 0),
  candidate('cand-chief-2', 'Luis Ortega', 'Chief', 1),
  candidate('cand-sec-1', 'Priya Nandakumar', 'Secretary', 0),
];

/** GET /elections/{id}/ballot for the member: every item refused with the rule's reason. */
const memberBallot = () => ({
  election: {
    id: ELECTION_ID,
    title: TITLE,
    description: ELECTION.description,
    election_type: 'general',
    meeting_date: dayKey(MEETING_DAY),
    start_date: ELECTION.start_date,
    end_date: ELECTION.end_date,
    status: 'open',
    positions: [],
    ballot_items: ITEMS,
    allow_write_ins: false,
    voting_method: 'simple_majority',
    max_votes_per_position: 1,
    seats_per_position: 1,
  },
  candidates: CANDIDATES,
  items: ITEMS.map((item) => ({ ballot_item_id: item.id, eligible: false, reason: SHORT_REASON, voted: false })),
  proxy: null,
});

// ── State ──

const state = {
  me: SECRETARY_RECORD as Record<string, unknown>,
  election: structuredClone(ELECTION) as Record<string, unknown>,
  saves: [] as Record<string, unknown>[],
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this short' }, 404);
};

/** The draft's roster: everyone eligible until the attendance rule is saved, then Jordan is not. */
const ROSTER_NAMES: [string, string][] = [
  ['member-avery-chen', 'Avery Chen'],
  [MEMBER_ID, 'Jordan Pike'],
  ['member-maria-santos', 'Maria Santos'],
  [ME, 'Quinn Hollister'],
  ['member-tess-whitlock', 'Tess Whitlock'],
];
const roster = () => {
  const rows = ROSTER_NAMES.map(([id, name]) => {
    const refused = state.saves.length > 0 && id === MEMBER_ID;
    return {
      user_id: id,
      full_name: name,
      email: `${name.toLowerCase().replace(' ', '.')}@example.com`,
      membership_type: 'active',
      has_override: false,
      has_voted: false,
      is_attending: false,
      will_receive_ballot: !refused,
      ballot_sent: false,
      eligible_item_count: refused ? 0 : ITEMS.length,
      total_item_count: ITEMS.length,
      ...(refused ? { ineligibility_reason: SHORT_REASON } : {}),
      item_eligibility: ITEMS.map((item) => ({
        ballot_item_id: item.id,
        ballot_item_title: item.title,
        eligible: !refused,
        ...(refused ? { reason: SHORT_REASON } : {}),
      })),
    };
  });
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
};

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();
  if (path === 'settings' && method === 'GET') return json(route, SETTINGS);
  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id !== ELECTION_ID) {
    if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
    state.unmocked.add(`GET /elections/${path}${url.search}`);
    return route.fallback();
  }
  if (sub === '' && method === 'PATCH') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.saves.push(body);
    state.election = {
      ...state.election,
      eligibility_rules: body.eligibility_rules,
      eligibility_override_reason: body.eligibility_override_reason,
    };
    return json(route, state.election);
  }
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  if (sub === '') return json(route, state.election);
  if (sub === 'candidates') return json(route, CANDIDATES);
  if (sub === 'manual-ballots') return json(route, { batches: [] });
  if (sub === 'eligibility-roster') return json(route, roster());
  if (sub === 'voter-overrides') return json(route, { election_id: ELECTION_ID, election_title: TITLE, overrides: [] });
  if (sub === 'ballot') return json(route, memberBallot());
  if (sub === 'ballot/proxies') return json(route, { proxies: [], unavailable_reason: null });
  state.unmocked.add(`GET /elections/${path}`);
  return route.fallback();
}

async function mockElections(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: SECRETARY_PERMISSIONS });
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
  await page.route('**/api/v1/auth/me', (route) => json(route, state.me));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: '', navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: new Date(ON_THE_NIGHT.getTime() + 11 * 3_600_000).toISOString(),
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

test('capture 8gt-voter-rules', async ({ page }) => {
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

  // Off camera: plant the session on the app origin.
  await page.goto('/privacy');
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;
  await page.evaluate(
    (ids) => ids.forEach((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1')),
    [ME, MEMBER_ID]
  );

  await page.goto(`/elections/${ELECTION_ID}/eligibility`);
  const main = page.getByRole('main');
  const panel = main.locator('section[aria-labelledby="election-eligibility-rules-heading"]');
  const heading = panel.getByRole('heading', { name: 'Rules every voter must meet' });
  const field = (name: string) => main.locator(`#election-${ELECTION_ID}-eligibility-${name}`);
  const attendance = panel.getByRole('group', { name: 'Meeting attendance' });
  const waits = panel.getByRole('group', { name: 'Waiting period before a member may vote' });
  const reasonBox = main.locator(`#election-${ELECTION_ID}-override-reason`);
  const saveButton = panel.getByRole('button', { name: 'Save voter rules' });
  await heading.waitFor();
  await settle(page);

  await recordShots(page, '8gt-voter-rules', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: TITLE }).first()).toBeVisible();
      await page.waitForTimeout(2600);
      await centre(page, heading);
      await expect(field('wait-junior')).toHaveValue('never');
    });

    await shot('attendance', async () => {
      await centre(page, attendance);
      await expect(field('attendance-mode')).toHaveValue('none');
      await page.waitForTimeout(1200);
      await choose(page, field('attendance-mode'), 'count');
      await expect(field('min_meetings')).toHaveValue('6');
      await expect(field('of_last_meetings')).toHaveValue('12');
      await expect(attendance.getByRole('checkbox', { name: 'Business meeting' })).toBeChecked();
      await centre(page, attendance);
    });

    await shot('wait', async () => {
      const probationary = field('wait-probationary');
      await centre(page, probationary);
      await expect(probationary).toHaveValue('none');
      await page.waitForTimeout(1400);
      await choose(page, probationary, 'months');
      await expect(
        waits.getByRole('spinbutton', { name: 'Probationary members: months to wait', exact: true })
      ).toHaveValue('12');
    });

    await shot(
      'save',
      async () => {
        await centre(page, reasonBox);
        await tap(page, reasonBox);
        await reasonBox.pressSequentially(REASON, { delay: 18 });
        await centre(page, saveButton);
        await tap(page, saveButton);
        await expect(page.getByText('Voter rules saved')).toBeVisible();
        await expect.poll(() => state.saves.length).toBe(1);
      },
      // Off camera: the night of the meeting, voting open, and a member who
      // fell short signed in instead.
      async () => {
        state.election = {
          ...state.election,
          status: 'open',
          email_sent: true,
          email_sent_at: iso(OPENED),
          updated_at: iso(OPENED),
        };
        state.me = MEMBER_RECORD;
        await page.clock.setFixedTime(ON_THE_NIGHT);
        await page.goto(`/elections/${ELECTION_ID}`);
        await main.getByText(SHORT_REASON).waitFor();
        await settle(page);
      }
    );

    await shot('member', async () => {
      await page.waitForTimeout(2600);
      await expect(main.getByRole('heading', { name: TITLE }).first()).toBeVisible();
      await centre(page, main.getByText(SHORT_REASON));
    });

    await shot('reason', async () => {
      const note = main.getByText(SHORT_REASON);
      await expect(note).toHaveText(SHORT_REASON);
      await centre(page, note);
      await page.waitForTimeout(1500);
    });
  });

  // The one write: the election's own rules and the reason they differ.
  expect(state.saves).toEqual([{ eligibility_rules: SAVED_RULES, eligibility_override_reason: REASON }]);
  await expect(page.locator('body')).not.toContainText(devOrigin);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
