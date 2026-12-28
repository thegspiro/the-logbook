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
 * Short 8GH — "The Department's Default Voter Rules", on a phone, as the
 * secretary holding elections.manage.
 *
 * Election Settings (`/elections/settings`, ElectionsSettingsPage) opens on
 * Proxy Voting; Voter Eligibility is tapped in the section strip. Its head
 * says the rules are copied onto each election when it is created and can be
 * changed there until voting opens, and that changing them here does not
 * change an election that already exists (create_election copies
 * `_defaults_for_kind` in endpoints/elections.py; update_election refuses the
 * rules once voting opens; update_election_settings writes only
 * organizations.settings).
 *
 * In the regular set's TypeRulesEditor the Probationary row's Waiting period
 * becomes Wait a number of months (starting at 12, counted from joining) and
 * the months are typed as 6. There is no Save button: the editor's changes
 * go through useSettingsAutosave's debounced write, PATCH
 * /elections/settings with the whole settings object, and the header's pill
 * reads "All changes saved". The capture asserts every PATCH carries the
 * settings as loaded with only the probationary row changed, and that the
 * last one carries the 6-month wait.
 *
 * Annual meeting is then tapped: with no rules of its own it "uses the
 * regular business meeting rules". Last, a draft election created before the
 * change is opened at its Eligibility section, where its own copy still gives
 * probationary members No waiting period.
 *
 * Every write but the settings PATCH fails the run, as does any GET none of
 * this capture's routes answer. Names are invented; emails are at example.com.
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
const NOW = zoned(TODAY, 10, 15);
const STAMP = iso(zoned(zoneDay(-12), 9, 0));
const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));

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

// ── The department's defaults ──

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

interface TypeRule {
  may_vote: boolean;
  wait: { months: number; counted_from: string } | null;
  attendance: Record<string, unknown>[];
}

/** Members of every type may vote but honorary, junior and prospective ones; no waits, no attendance. */
const NO_VOTE = new Set(['honorary', 'junior', 'prospective']);
const RULES = {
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
    ROW_KEYS.map((key): [string, TypeRule] => [key, { may_vote: !NO_VOTE.has(key), wait: null, attendance: [] }])
  ),
};

const ELIGIBILITY = {
  rules: RULES,
  default_require_attendance: true,
  default_voter_types: ['all'],
  position_voter_types: {},
};

/** The regular set with probationary members waiting `months` from joining. */
const withWait = (months: number) => ({
  ...ELIGIBILITY,
  rules: {
    ...RULES,
    types: {
      ...RULES.types,
      probationary: { may_vote: true, wait: { months, counted_from: 'joined' }, attendance: [] },
    },
  },
});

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
  eligibility: ELIGIBILITY,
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

// ── An election created before the change: its own copy of the old rules ──

const ELECTION_ID = 'el-officers-2027';
const TITLE = `${YEAR} Officer Election`;

const ELECTION = {
  id: ELECTION_ID,
  organization_id: ORG_ID,
  title: TITLE,
  description: 'Chief, Assistant Chief and Secretary, elected at the regular business meeting.',
  election_type: 'general',
  positions: [] as string[],
  ballot_items: [] as unknown[],
  position_eligibility: null,
  eligibility_rules: structuredClone(RULES),
  eligibility_override_reason: null,
  meeting_kind: 'regular',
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
  email_sent_at: null,
  email_recipients: null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  total_votes: 0,
  total_voters: 0,
  voter_turnout_percentage: null,
};

/** The draft list Election Settings reads for its Test Ballot picker. */
const LIST_ITEM = {
  id: ELECTION_ID,
  title: TITLE,
  election_type: 'general',
  status: 'draft',
  start_date: ELECTION.start_date,
  end_date: ELECTION.end_date,
  anonymous_voting: true,
  total_votes: 0,
  positions: [],
  meeting_kind: 'regular',
};

// ── State ──

const state = {
  settings: structuredClone(SETTINGS) as Record<string, unknown>,
  saves: [] as Record<string, unknown>[],
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this short' }, 404);
};

const EMPTY_ROSTER = {
  election_id: ELECTION_ID,
  election_title: TITLE,
  election_status: 'draft',
  total_members: 0,
  total_eligible: 0,
  total_ineligible: 0,
  total_voted: 0,
  total_overrides: 0,
  total_ballots_sent: 0,
  email_sent_at: null,
  roster: [],
};

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();
  if (path === 'settings' && method === 'GET') return json(route, state.settings);
  if (path === 'settings' && method === 'PATCH') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.saves.push(body);
    state.settings = structuredClone(body);
    return json(route, state.settings);
  }
  if (path === '' && method === 'GET' && url.searchParams.get('status_filter') === 'draft') {
    return json(route, [LIST_ITEM]);
  }
  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id !== ELECTION_ID) {
    if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
    state.unmocked.add(`GET /elections/${path}${url.search}`);
    return route.fallback();
  }
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  if (sub === '') return json(route, ELECTION);
  if (sub === 'candidates') return json(route, []);
  if (sub === 'manual-ballots') return json(route, { batches: [] });
  if (sub === 'eligibility-roster') return json(route, EMPTY_ROSTER);
  if (sub === 'voter-overrides') return json(route, { election_id: ELECTION_ID, election_title: TITLE, overrides: [] });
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

test('capture 8gh-default-voter-rules', async ({ page }) => {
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

  await page.goto('/elections/settings');
  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'Election settings sections' });
  const head = main.getByText(/^The department's default rules for who may vote\./);
  const field = (row: string, name: string) => main.locator(`#regular-eligibility-rules-${row}-${name}`);
  const group = (label: string) => main.getByRole('group', { name: `${label} members`, exact: true });
  const kinds = main.getByRole('group', { name: 'Which meetings these rules are for' });
  const pill = page.getByRole('status').filter({ hasText: 'All changes saved' });
  const panel = main.locator('section[aria-labelledby="election-eligibility-rules-heading"]');

  await main.getByRole('heading', { name: 'Proxy Voting' }).first().waitFor();
  await settle(page);

  await recordShots(page, '8gh-default-voter-rules', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2600);
      await tap(page, sections.getByRole('button', { name: 'Voter Eligibility' }));
      await expect(head).toBeVisible();
      await expect(page).toHaveURL(/\/elections\/settings\?tab=eligibility$/);
    });

    await shot('copies', async () => {
      await expect(head).toHaveText(
        "The department's default rules for who may vote. They are copied onto each election when it is created, where they can still be changed until voting opens. Changing them here does not change an election that already exists."
      );
      await centre(page, head);
      await page.waitForTimeout(3000);
      await centre(page, kinds);
    });

    await shot('change', async () => {
      const probationary = group('Probationary');
      await centre(page, probationary);
      await expect(field('probationary', 'wait')).toHaveValue('none');
      await page.waitForTimeout(900);
      await choose(page, field('probationary', 'wait'), 'months');
      await expect(field('probationary', 'wait-months')).toHaveValue('12');
      await expect(field('probationary', 'wait-from').locator('option:checked')).toHaveText('Joining the department');
      await page.waitForTimeout(900);
      const months = field('probationary', 'wait-months');
      await tap(page, months);
      await months.press('ControlOrMeta+a');
      await months.pressSequentially('6', { delay: 60 });
      await expect(months).toHaveValue('6');
      await centre(page, probationary);
    });

    await shot('saved', async () => {
      await expect.poll(() => JSON.stringify(state.saves.at(-1)?.eligibility)).toBe(JSON.stringify(withWait(6)));
      await pill.waitFor();
      // The pill joining the header shifts the page; bring the changed row back first.
      await centre(page, group('Probationary'));
      await expect(field('probationary', 'wait-months')).toHaveValue('6');
      await page.waitForTimeout(1600);
      await centre(page, pill);
    });

    await shot(
      'kinds',
      async () => {
        await centre(page, kinds);
        await page.waitForTimeout(600);
        await tap(page, kinds.getByRole('button', { name: 'Annual meeting' }));
        await expect(kinds.getByRole('button', { name: 'Annual meeting' })).toHaveAttribute('aria-pressed', 'true');
        const uses = main.getByText('The annual meeting uses the regular business meeting rules.');
        await expect(uses).toBeVisible();
        await expect(main.getByRole('switch', { name: 'Use different rules at the annual meeting' })).toHaveAttribute(
          'aria-checked',
          'false'
        );
        await centre(page, uses);
      },
      // Off camera, so the reload's blank boot screen is never seen.
      async () => {
        await page.goto(`/elections/${ELECTION_ID}/eligibility`);
        await panel.getByRole('heading', { name: 'Voter rules by member type' }).waitFor();
        await settle(page);
      }
    );

    await shot('existing', async () => {
      await page.waitForTimeout(1400);
      await expect(main.getByRole('heading', { name: TITLE }).first()).toBeVisible();
      await expect(main.locator(`#election-${ELECTION_ID}-meeting-kind`)).toHaveValue('regular');
      const own = panel.getByText(/^Copied from the department's defaults in Election Settings when this election/);
      await centre(page, own);
      await page.waitForTimeout(1800);
      const probationary = panel.getByRole('group', { name: 'Probationary members', exact: true });
      await centre(page, probationary);
      await expect(main.locator(`#election-${ELECTION_ID}-eligibility-probationary-wait`)).toHaveValue('none');
    });
  });

  // Every write was a settings PATCH carrying the settings as loaded, with
  // only the probationary row of the regular set changed.
  expect(state.saves.length).toBeGreaterThanOrEqual(1);
  for (const body of state.saves) {
    const { eligibility, ...rest } = body;
    const { eligibility: _loaded, ...loaded } = SETTINGS;
    expect(rest).toEqual(loaded);
    expect([withWait(12), withWait(6)]).toContainEqual(eligibility);
  }
  expect(state.saves.at(-1)?.eligibility).toEqual(withWait(6));
  await expect(page.locator('body')).not.toContainText(devOrigin);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
