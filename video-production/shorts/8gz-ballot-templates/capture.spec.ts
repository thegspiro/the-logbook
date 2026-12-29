import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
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
 * Short 8GZ — "Saved Ballot Templates", on a phone, as a secretary holding
 * elections.manage.
 *
 * This year's officer election is still a draft, with four officer races
 * built from the built-in Officer Election template. On its Ballot page
 * (BallotBuilder) the secretary taps Save as Template, which BallotBuilder
 * offers only while the ballot has an item and the election is not open,
 * closed or cancelled, types "Annual officer election" into Template name and
 * taps Save Template. The capture asserts that is one POST
 * /elections/templates/saved-ballots carrying exactly the name, the ballot
 * items, the voting method and the write-in setting: SavedBallotTemplateCreate
 * and its items are extra="forbid", so nothing else (candidates, voters,
 * votes, ballot links, attendance) could be stored even if it were sent.
 *
 * Then, off camera, next year's draft is opened with an empty ballot. Use
 * Template lists the department's template under Your saved ballots, above
 * the built-in ones, as "4 items · replaces current ballot"; selecting it
 * arms Replace / Cancel, and Replace sends PATCH /elections/{id} with the
 * template's items under fresh ids plus its voting method and write-in
 * setting (handleApplySavedTemplate). The capture asserts that body. Next
 * year's election has no candidates; the template carried none.
 *
 * Every write but those two fails the run, as does any GET none of this
 * capture's routes answer. Names are invented; emails are at example.com.
 */

const DEPARTMENT = 'Riverbend Fire Department';
const ORG_ID = 'org-1';
const ME = TEST_USER.id;
const TEMPLATE_NAME = 'Annual officer election';
const TEMPLATE_ID = 'saved-tpl-0001';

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

/** ElectionService.get_ballot_templates, as the backend returns it. */
const BUILT_IN = [
  {
    id: 'probationary_to_regular',
    name: 'Probationary to Regular Member',
    description: 'Vote to confirm the transition of a probationary member to regular membership.',
    type: 'membership_approval',
    vote_type: 'approval',
    eligible_voter_types: ['regular', 'life'],
    require_attendance: true,
    title_template: 'Approve {name} for Regular Membership',
    description_template: 'Vote to approve the transition of {name} from probationary to regular member status.',
  },
  {
    id: 'admin_member_acceptance',
    name: 'Accept Administrative Member',
    description: 'Vote to accept a new administrative (non-operational) member into the roster.',
    type: 'membership_approval',
    vote_type: 'approval',
    eligible_voter_types: ['all'],
    require_attendance: true,
    title_template: 'Accept {name} as Administrative Member',
    description_template: 'Vote to accept {name} into the organization as an administrative member.',
  },
  {
    id: 'officer_election',
    name: 'Officer Election',
    description: 'Elect an officer for a specific position. Only operational members vote for operational officers.',
    type: 'officer_election',
    vote_type: 'candidate_selection',
    eligible_voter_types: ['operational'],
    require_attendance: true,
    title_template: 'Election for {name}',
    description_template: 'Vote for the {name} position.',
  },
  {
    id: 'board_election',
    name: 'Board/Administrative Election',
    description: 'Elect a board or administrative position. All members may vote.',
    type: 'officer_election',
    vote_type: 'candidate_selection',
    eligible_voter_types: ['all'],
    require_attendance: true,
    title_template: 'Election for {name}',
    description_template: 'Vote for the {name} position.',
  },
  {
    id: 'general_resolution',
    name: 'General Resolution',
    description: 'A general yes/no vote on any topic. All present members can vote.',
    type: 'general_vote',
    vote_type: 'approval',
    eligible_voter_types: ['all'],
    require_attendance: true,
    title_template: '{name}',
    description_template: null,
  },
];

/** A race built from the Officer Election template. */
const race = (id: string, position: string) => ({
  id,
  type: 'officer_election',
  title: `Election for ${position}`,
  description: `Vote for the ${position} position.`,
  position,
  eligible_voter_types: ['operational'],
  vote_type: 'candidate_selection',
  require_attendance: true,
});
const ITEMS = [
  race('item_1_chief', 'Chief'),
  race('item_2_assistant_chief', 'Assistant Chief'),
  race('item_3_secretary', 'Secretary'),
  race('item_4_treasurer', 'Treasurer'),
];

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
    rules: null,
    default_require_attendance: true,
    default_voter_types: ['all'],
    position_voter_types: {},
  },
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: [],
  tier_voting_rules: [],
  security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gz-ballot-templates', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);

  // The capture day, read as the test runs.
  const iso = (d: Date) => d.toISOString();
  const today = zoneDay(0);
  const now = zoned(today, 10, 15);
  const stamp = iso(zoned(zoneDay(-20), 9, 0));
  const meetingDay = zoneDay(7);
  const nextMeetingDay = zoneDay(7 + 364);
  const year = Number(dayKey(meetingDay).slice(0, 4));

  const me = {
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
    permissions: PERMISSIONS,
  };

  const election = (id: string, title: string, day: Date, items: unknown[], allowWriteIns: boolean) => ({
    id,
    organization_id: ORG_ID,
    title,
    description: 'Officers for the coming year, elected at the annual meeting.',
    election_type: 'general',
    positions: [] as string[],
    ballot_items: items,
    position_eligibility: null,
    eligibility_rules: null,
    eligibility_override_reason: null,
    meeting_kind: 'annual',
    meeting_date: dayKey(day),
    meeting_id: null,
    meeting_title: null,
    meeting_type: null,
    event_id: null,
    attendees: [],
    start_date: iso(zoned(day, 19, 0)),
    end_date: iso(zoned(day, 21, 0)),
    anonymous_voting: true,
    allow_write_ins: allowWriteIns,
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
    created_at: stamp,
    updated_at: stamp,
    email_sent: false,
    email_sent_at: null,
    email_recipients: null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    total_votes: 0,
    total_voters: 0,
    voter_turnout_percentage: null,
  });

  const THIS_ID = 'el-officers-this-year';
  const NEXT_ID = 'el-officers-next-year';
  const elections: Record<string, Record<string, unknown>> = {
    [THIS_ID]: election(THIS_ID, `${year} Officer Election`, meetingDay, ITEMS, true),
    [NEXT_ID]: election(NEXT_ID, `${year + 1} Officer Election`, nextMeetingDay, [], false),
  };

  const candidate = (id: string, name: string, position: string, order: number) => ({
    id,
    election_id: THIS_ID,
    name,
    position,
    statement: null,
    photo_url: null,
    display_order: order,
    nomination_date: stamp,
    merged_into_candidate_id: null,
    accepted: true,
    is_write_in: false,
    created_at: stamp,
    updated_at: stamp,
  });
  /** This year's nominees. Next year's election has none. */
  const candidates: Record<string, unknown[]> = {
    [THIS_ID]: [
      candidate('cand-1', 'Dana Morales', 'Chief', 0),
      candidate('cand-2', 'Luis Ortega', 'Assistant Chief', 0),
      candidate('cand-3', 'Priya Nandakumar', 'Secretary', 0),
      candidate('cand-4', 'Tess Whitlock', 'Treasurer', 0),
    ],
    [NEXT_ID]: [],
  };

  const state = {
    templates: [] as Record<string, unknown>[],
    saves: [] as Record<string, unknown>[],
    applies: [] as Record<string, unknown>[],
    unexpected: [] as string[],
    unmocked: new Set<string>(),
  };

  const refuse = (route: Route, request: Request, path: string) => {
    state.unexpected.push(`${request.method()} ${path}`);
    return json(route, { detail: 'Not in this short' }, 404);
  };

  const roster = (id: string) => ({
    election_id: id,
    election_title: elections[id]?.title,
    election_status: 'draft',
    total_members: 0,
    total_eligible: 0,
    total_ineligible: 0,
    total_voted: 0,
    total_overrides: 0,
    total_ballots_sent: 0,
    email_sent_at: null,
    roster: [],
  });

  function electionsRoute(route: Route, request: Request) {
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
    const method = request.method();
    if (path === 'settings' && method === 'GET') return json(route, SETTINGS);
    if (path === 'templates/ballot-items' && method === 'GET') return json(route, { templates: BUILT_IN });
    if (path === 'templates/saved-ballots') {
      if (method === 'GET') return json(route, state.templates);
      if (method === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.saves.push(body);
        const saved = {
          id: TEMPLATE_ID,
          name: body.name,
          description: null,
          ballot_items: body.ballot_items,
          voting_method: body.voting_method,
          allow_write_ins: body.allow_write_ins,
          created_by: ME,
          created_at: iso(now),
          updated_at: iso(now),
        };
        state.templates = [saved];
        return json(route, saved, 201);
      }
    }
    const [id = '', ...rest] = path.split('/');
    const sub = rest.join('/');
    const record = elections[id];
    if (!record) {
      if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
      state.unmocked.add(`GET /elections/${path}${url.search}`);
      return route.fallback();
    }
    if (sub === '' && method === 'PATCH' && id === NEXT_ID) {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.applies.push(body);
      Object.assign(record, body, { updated_at: iso(now) });
      return json(route, record);
    }
    if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
    if (sub === '') return json(route, record);
    if (sub === 'candidates') return json(route, candidates[id] ?? []);
    if (sub === 'manual-ballots') return json(route, { batches: [] });
    if (sub === 'eligibility-roster') return json(route, roster(id));
    if (sub === 'voter-overrides') return json(route, { election_id: id, election_title: record.title, overrides: [] });
    state.unmocked.add(`GET /elections/${path}`);
    return route.fallback();
  }

  async function mock(p: Page) {
    await mockApi(p, { empty: true, permissions: PERMISSIONS });
    // Anything that reaches here was answered by no route of this short's.
    await p.route('**/api/v1/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
      if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
      else state.unexpected.push(`${request.method()} ${path}`);
      return route.fallback();
    });
    // Registered later, so these win where they overlap.
    await p.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
    await p.route(
      (url) => url.pathname === '/api/v1/elections' || url.pathname.startsWith('/api/v1/elections/'),
      (route) => electionsRoute(route, route.request())
    );
    await p.route('**/api/v1/auth/me', (route) => json(route, me));
    await p.route('**/api/v1/auth/branding', (route) =>
      json(route, { name: DEPARTMENT, logo: '', navigation_layout: 'left' })
    );
    await p.route('**/api/v1/auth/session-settings', (route) =>
      json(route, {
        session_timeout_minutes: 15,
        password_max_age_days: 90,
        session_ends_at: new Date(now.getTime() + 11 * 3_600_000).toISOString(),
        is_kiosk: false,
        kiosk_available: true,
      })
    );
    await p.route('**/api/v1/onboarding/status', (route) =>
      json(route, {
        needs_onboarding: false,
        is_completed: true,
        current_step: 12,
        total_steps: 12,
        steps_completed: {},
        organization_name: DEPARTMENT,
      })
    );
    await p.route('**/api/v1/organization/modules', (route) => {
      if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/modules');
      return json(route, { enabled_modules: enabledModules(), module_settings: MODULE_SETTINGS, configured: true });
    });
    await p.route('**/api/v1/organization/setup-checklist', (route) =>
      json(route, { items: [], completed_count: 0, total_count: 0, enabled_modules: enabledModules() })
    );
    await p.route(
      (url) => url.pathname === '/api/v1/system-notices',
      (route) => json(route, [])
    );
    await p.route('**/api/v1/integrations/connected', (route) => json(route, []));
    await p.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
    await p.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
      json(route, { decides: false, pending: 0 })
    );
    await p.route('**/api/v1/training/waivers/requests/attention', (route) =>
      json(route, { decides: false, pending: 0 })
    );
    await p.route('**/api/v1/training/module-config/config', (route) =>
      json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
    );
    await p.route('**/api/v1/messages/inbox**', (route) => {
      const path = new URL(route.request().url()).pathname;
      return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
    });
    await p.route(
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
    await p.route(
      (url) => url.pathname === '/api/v1/meetings',
      (route) => json(route, { meetings: [], total: 0, skip: 0, limit: 100 })
    );
    await p.route(
      (url) => url.pathname === '/api/v1/events',
      (route) => json(route, [])
    );
    await p.route(
      (url) => url.pathname === '/api/v1/roles',
      (route) => json(route, [])
    );
    await p.route(
      (url) => url.pathname === '/api/v1/operational-ranks',
      (route) => json(route, [])
    );
  }

  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await page.clock.setFixedTime(now);
  await mock(page);

  // Off camera: plant the session on the app origin.
  await page.goto('/privacy');
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);

  await page.goto(`/elections/${THIS_ID}/ballot`);
  const main = page.getByRole('main');
  const itemsHeading = main.getByRole('heading', { name: /^Ballot Items \(\d+\)$/ });
  const saveAs = main.getByRole('button', { name: 'Save as Template', exact: true });
  const nameBox = main.getByRole('textbox', { name: 'Template name' });
  const note = main.getByText('Saves ballot configuration only—never candidates, voters, votes, or attendance.', {
    exact: true,
  });
  const saveTemplate = main.getByRole('button', { name: 'Save Template', exact: true });
  await expect(itemsHeading).toHaveText('Ballot Items (4)');
  await settle(page);

  await recordShots(page, '8gz-ballot-templates', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: `${year} Officer Election` }).first()).toBeVisible();
      await page.waitForTimeout(2200);
      await centre(page, itemsHeading);
      await expect(main.getByText('Election for Treasurer', { exact: true })).toBeAttached();
    });

    await shot('name', async () => {
      await tap(page, saveAs);
      await expect(nameBox).toBeVisible();
      await centre(page, nameBox);
      await nameBox.pressSequentially(TEMPLATE_NAME, { delay: 35 });
      await expect(nameBox).toHaveValue(TEMPLATE_NAME);
    });

    await shot('keeps', async () => {
      await centre(page, note);
      await page.waitForTimeout(1500);
    });

    await shot(
      'save',
      async () => {
        await page.waitForTimeout(1600);
        await tap(page, saveTemplate);
        await expect(page.getByText('Ballot template saved')).toBeVisible();
        await expect.poll(() => state.saves.length).toBe(1);
        await expect(nameBox).toBeHidden();
      },
      // Off camera: next year, the new draft's ballot.
      async () => {
        // An in-app navigation rather than a reload, so the cut holds no
        // longer than the app takes to read the other election.
        await page.evaluate((path) => {
          window.history.pushState({}, '', path);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }, `/elections/${NEXT_ID}/ballot`);
        await expect(main.getByRole('heading', { name: `${year + 1} Officer Election` }).first()).toBeVisible();
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(itemsHeading).toHaveText('Ballot Items (0)');
        await main.getByText('No ballot items yet', { exact: true }).waitFor();
        await settle(page);
      }
    );

    const popover = main.getByTestId('template-popover');
    const savedCard = popover.getByRole('button', { name: new RegExp(`^${TEMPLATE_NAME}`) });
    await shot('next', async () => {
      await expect(main.getByRole('heading', { name: `${year + 1} Officer Election` }).first()).toBeVisible();
      await page.waitForTimeout(1500);
      const use = main.getByRole('button', { name: 'Use Template', exact: true }).first();
      await tap(page, use);
      await expect(popover.getByText('Your saved ballots', { exact: true })).toBeVisible();
      await expect(savedCard).toContainText('4 items · replaces current ballot');
      await centre(page, savedCard);
    });

    await shot('replace', async () => {
      await page.waitForTimeout(800);
      await tap(page, savedCard);
      const replace = popover.getByRole('button', { name: 'Replace', exact: true });
      await expect(replace).toBeVisible();
      await page.waitForTimeout(1400);
      await tap(page, replace);
      await expect(page.getByText(`Applied "${TEMPLATE_NAME}"`)).toBeVisible();
      await expect.poll(() => state.applies.length).toBe(1);
    });

    await shot('result', async () => {
      await expect(itemsHeading).toHaveText('Ballot Items (4)');
      await centre(page, itemsHeading);
      await page.waitForTimeout(2500);
      await centre(page, main.getByText('Election for Treasurer', { exact: true }));
    });
  });

  // The save: the ballot's structure and nothing else.
  expect(state.saves).toEqual([
    { name: TEMPLATE_NAME, ballot_items: ITEMS, voting_method: 'simple_majority', allow_write_ins: true },
  ]);
  // The apply: the same items under fresh ids, with the template's method and write-ins.
  expect(state.applies).toHaveLength(1);
  const applied = state.applies[0] ?? {};
  expect(Object.keys(applied).sort()).toEqual(['allow_write_ins', 'ballot_items', 'voting_method']);
  expect(applied.voting_method).toBe('simple_majority');
  expect(applied.allow_write_ins).toBe(true);
  const appliedItems = applied.ballot_items as Record<string, unknown>[];
  expect(appliedItems.map(({ id: _id, ...rest }) => rest)).toEqual(ITEMS.map(({ id: _id, ...rest }) => rest));
  for (const [index, item] of appliedItems.entries()) {
    expect(item.id).toMatch(/^item_\d+_[a-z0-9]+$/);
    expect(item.id).not.toBe(ITEMS[index]?.id);
  }
  expect(candidates[NEXT_ID]).toEqual([]);
  await expect(page.locator('body')).not.toContainText(devOrigin);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
