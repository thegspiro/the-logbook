import { expect, test, type Locator, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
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
import { businessMeetingDates, mockPastMeetings, type PastMeetings } from '../../lib/pastMeetings';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Elections Deep Dive, Chapters 1–3 — "Introduction", "Election Settings" and
 * "Creating the Election", on a landscape tablet.
 *
 * Riverbend Fire Department, its Elections module on and its election
 * settings as a fresh installation returns them (every member type may vote,
 * no waiting period, no attendance rule, Most Votes Wins, no quorum). Quinn
 * Hollister, the secretary, signs in with the Secretary position's grants
 * (DEFAULT_POSITIONS["secretary"] in backend/app/core/permissions.py), which
 * include elections.view and elections.manage.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - Election Settings has six sections: Proxy Voting, Voter Eligibility,
 *   Features, Defaults, Test Ballot and Security. Every control writes on
 *   change (useSettingsAutosave) and each write is a PATCH carrying the whole
 *   settings object, so the last one is asserted whole.
 * - Defaults is where the winner rule, anonymity, write-ins and quorum start
 *   (ElectionDefaultsSection, ELEC2-9). The script said none of these live in
 *   settings. Quorum is set only there: the create form shows it as a line
 *   and has no control for it, and no election screen edits it.
 * - The create form has no election type. It always sends election_type
 *   "general"; the "kind of vote" is the meeting kind, which picks the set of
 *   voter rules the election copies. Linking an annual meeting record sets the
 *   kind to annual and the window to the meeting's start and end times.
 * - Six winner rules sit behind three ways of counting (WINNER_RULES in
 *   utils/electionDefaults.ts). Ranked choice elects one per race; a
 *   supermajority with no percentage counts as 67 (election_service).
 *
 * Every write is asserted, and any write this capture does not expect, and
 * any read none of its routes answers, fails the run at the end. Names are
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

/** The Secretary position's grants. */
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

const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-200), 10, 0));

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

// ── Election settings, as a fresh installation returns them ──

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

/** _settings_response({}) plus the security posture GET adds. */
const freshSettings = () => ({
  default_voting_method: 'simple_majority',
  default_victory_condition: 'most_votes',
  default_victory_percentage: null as number | null,
  default_anonymous_voting: true,
  default_allow_write_ins: false,
  default_quorum_type: 'none',
  default_quorum_value: null as number | null,
  proxy_voting_enabled: false,
  max_proxies_per_person: 1,
  nominations_enabled: true,
  paper_ballots_enabled: true,
  reminders_enabled: true,
  auto_open_enabled: true,
  paper_ballot_attestations_required: 2,
  eligibility: {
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
      types: Object.fromEntries(
        VOTER_ROWS.map((row): [string, TypeRule] => [row.key, { may_vote: true, wait: null, attendance: [] }])
      ),
    },
    default_require_attendance: true,
    default_voter_types: ['all'],
    position_voter_types: {} as Record<string, string[]>,
  },
  annual_eligibility: null as unknown,
  bylaws_eligibility: null as unknown,
  special_eligibility: null as unknown,
  voter_rows: VOTER_ROWS,
  tier_voting_rules: [],
  security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
});

/** What the settings hold once the chapter has made its changes. */
const SETTLED = (() => {
  const s = freshSettings();
  s.proxy_voting_enabled = true;
  s.max_proxies_per_person = 2;
  const types = s.eligibility.rules.types;
  types.regular = {
    may_vote: true,
    wait: null,
    attendance: [{ mode: 'count', min_meetings: 3, of_last_meetings: 6, meeting_types: ['business'] }],
  };
  types.probationary = { may_vote: true, wait: { months: 12, counted_from: 'joined' }, attendance: [] };
  types.honorary = { may_vote: false, wait: null, attendance: [] };
  s.eligibility.position_voter_types = { Captain: ['operational'] };
  // Switched on after the regular set was finished, so a copy of it.
  s.annual_eligibility = structuredClone(s.eligibility);
  s.default_victory_condition = 'majority';
  s.default_quorum_type = 'percentage';
  s.default_quorum_value = 51;
  return s;
})();

// ── People, positions and ranks the create form offers ──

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

// ── The annual meeting the election is held at ──

const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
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
const VOTING_OPENS = zoned(MEETING_DAY, 19, 0);
const VOTING_CLOSES = zoned(MEETING_DAY, 21, 0);

// ── Elections ──

const TITLE = `${YEAR} Annual Officer Election`;
const DESCRIPTION = 'President, vice president and treasurer, elected at the annual meeting.';
const OFFICES = ['President', 'Vice President', 'Treasurer'];
const NEW_ID = 'el-officers-new';

interface ListItem {
  id: string;
  title: string;
  election_type: string;
  start_date: string;
  end_date: string;
  closed_at: string | null;
  status: string;
  positions: string[];
  total_votes: number;
  meeting_id: string | null;
  meeting_title: string | null;
  meeting_date: string | null;
  is_runoff: boolean;
  parent_election_id: null;
  runoff_round: number;
  enable_runoffs: boolean;
}

const LAST_MEETING = zoneDay(30 - 364);
const ELECTIONS: ListItem[] = [
  {
    id: 'el-officers-past',
    title: `${YEAR - 1} Annual Officer Election`,
    election_type: 'general',
    start_date: iso(zoned(LAST_MEETING, 19, 0)),
    end_date: iso(zoned(LAST_MEETING, 21, 0)),
    closed_at: iso(zoned(LAST_MEETING, 20, 40)),
    status: 'closed',
    positions: OFFICES,
    total_votes: 102,
    meeting_id: null,
    meeting_title: null,
    meeting_date: null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: false,
  },
];

/** What the eligibility preview answers, for any rules this chapter sends. */
const PREVIEW = { eligible: 38, total: 46 };

// ── State ──

const state = {
  settings: freshSettings(),
  settingsPatches: [] as unknown[],
  previews: [] as unknown[],
  creates: [] as unknown[],
  logo: '',
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();

  if (path === '' && method === 'GET') {
    const status = url.searchParams.get('status_filter');
    return json(
      route,
      ELECTIONS.filter((e) => !status || e.status === status)
    );
  }
  if (path === '' && method === 'POST') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.creates.push(body);
    const created: ListItem = {
      id: NEW_ID,
      title: String(body.title),
      election_type: String(body.election_type),
      start_date: String(body.start_date),
      end_date: String(body.end_date),
      closed_at: null,
      status: 'draft',
      positions: (body.positions as string[] | undefined) ?? [],
      total_votes: 0,
      meeting_id: MEETING_ID,
      meeting_title: MEETING.title,
      meeting_date: MEETING.meeting_date,
      is_runoff: false,
      parent_election_id: null,
      runoff_round: 0,
      enable_runoffs: Boolean(body.enable_runoffs),
    };
    ELECTIONS.unshift(created);
    return json(route, { ...body, ...created, organization_id: ORG_ID, created_by: ME, created_at: STAMP }, 201);
  }
  if (path === 'settings' && method === 'GET') return json(route, state.settings);
  if (path === 'settings' && method === 'PATCH') {
    const body = request.postDataJSON() as ReturnType<typeof freshSettings>;
    state.settingsPatches.push(body);
    state.settings = structuredClone(body);
    return json(route, state.settings);
  }
  if (path === 'eligibility-preview' && method === 'POST') {
    state.previews.push(request.postDataJSON());
    return json(route, PREVIEW);
  }
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  state.unmocked.add(`GET /elections/${path}`);
  return route.fallback();
}

const PAST_NAMES = [
  'Avery Brooks',
  'Casey Morgan',
  'Dana Whitfield',
  'Jordan Reyes',
  'Morgan Lee',
  'Priya Natarajan',
  'Riley Park',
  'Sam Whitaker',
  'Taylor Shah',
];

/** Business meetings brought in from the department's old records, before anybody has checked them. */
const past: PastMeetings = {
  pending: businessMeetingDates(dayKey(zoneDay(0)), 3),
  members: PAST_NAMES.map((name, i) => ({ id: `past-member-${i}`, name, present: i % 4 !== 3 })),
  confirmed: [],
};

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
  await mockPastMeetings(page, past);
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: new Date(Date.now() + 11 * 3_600_000).toISOString(),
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

  // ── The create dialog's pickers: linked meeting or event, offices ──
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => json(route, { meetings: [MEETING], total: 1, skip: 0, limit: 100 })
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

/** Type into a box as a viewer would see it, replacing what it held. */
async function retype(page: Page, box: Locator, text: string) {
  await tap(page, box);
  await box.press('ControlOrMeta+a');
  await box.pressSequentially(text, { delay: 60 });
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

test('capture 12-elections-01-setup', async ({ page }) => {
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
  await mockElections(page);

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;
  // A secretary of some years has long since waved off the orientation card.
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);

  await page.goto('/elections');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Elections', exact: true, level: 1 }).waitFor({ timeout: 15_000 });
  const listed = (title: string) => main.getByRole('link', { name: new RegExp(`^${title}`) });
  await listed(`${YEAR - 1} Annual Officer Election`).waitFor({ timeout: 15_000 });
  await settle(page);

  const areaNav = main.getByRole('navigation', { name: 'Elections pages' });
  const sections = main.getByRole('navigation', { name: 'Election settings sections' });
  const section = (name: string) => sections.getByRole('button', { name, exact: true });
  const row = (label: string) => main.getByRole('group', { name: `${label} members`, exact: true });
  const dialog = page.getByRole('dialog', { name: 'Create New Election' });
  const field = (id: string) => dialog.locator(`#${id}`);
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await recordShots(page, '12-elections-01-setup', async (shot) => {
    // ── Why digital elections ──

    await shot('intro', async () => {
      await page.waitForTimeout(1200);
      const past = listed(`${YEAR - 1} Annual Officer Election`);
      await expect(past).toContainText('Closed');
      await expect(past).toContainText('102 votes');
      await centre(page, past);
    });

    await shot('overview', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('permission', async () => {
      await expect(main.getByRole('button', { name: 'Create Election', exact: true })).toBeVisible();
      await centre(page, areaNav);
      await page.waitForTimeout(1500);
    });

    // ── Election settings ──

    await shot('settings-open', async () => {
      await tap(page, areaNav.getByRole('link', { name: 'Settings', exact: true }));
      await page.waitForURL('**/elections/settings');
      await main.getByRole('heading', { name: 'Proxy Voting', exact: true }).waitFor();
      await expect(section('Proxy Voting')).toHaveAttribute('aria-current', 'page');
      await settle(page);
    });

    await shot('proxy', async () => {
      const allow = main.getByRole('switch', { name: 'Allow proxy voting', exact: true });
      await expect(allow).toHaveAttribute('aria-checked', 'false');
      await tap(page, allow);
      await expect(allow).toHaveAttribute('aria-checked', 'true');
      const max = main.locator('#election-max-proxies');
      await expect(max).toHaveValue('1');
      await retype(page, max, '2');
      await expect(max).toHaveValue('2');
      await expect.poll(() => state.settings.max_proxies_per_person).toBe(2);
    });

    await shot('eligibility-open', async () => {
      await tap(page, section('Voter Eligibility'));
      await main.getByRole('heading', { name: 'Voter Eligibility', exact: true }).waitFor();
      await expect(
        main
          .getByRole('group', { name: 'Which meetings these rules are for' })
          .getByRole('button', { name: 'Regular business meeting', exact: true })
      ).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(1500);
    });

    await shot('eligibility-regular', async () => {
      const regular = row('Regular');
      await centre(page, regular);
      await expect(main.locator('#regular-eligibility-rules-regular-may-vote')).toHaveValue('yes');
      await tap(page, regular.getByRole('button', { name: 'Add attendance rule', exact: true }));
      const min = main.locator('#regular-eligibility-rules-regular-att-0-min_meetings');
      const of = main.locator('#regular-eligibility-rules-regular-att-0-of_last_meetings');
      await expect(min).toHaveValue('6');
      await expect(of).toHaveValue('12');
      await retype(page, min, '3');
      await retype(page, of, '6');
      await expect(min).toHaveValue('3');
      await expect(of).toHaveValue('6');
      await expect(main.locator('#regular-eligibility-rules-regular-att-0-mode')).toHaveValue('count');
    });

    await shot('eligibility-wait', async () => {
      const probationary = row('Probationary');
      await centre(page, probationary);
      await choose(page, main.locator('#regular-eligibility-rules-probationary-wait'), 'months');
      await expect(main.locator('#regular-eligibility-rules-probationary-wait-months')).toHaveValue('12');
      await expect(main.locator('#regular-eligibility-rules-probationary-wait-from')).toHaveValue('joined');
      await page.waitForTimeout(900);
      await centre(page, row('Honorary'));
      await choose(page, main.locator('#regular-eligibility-rules-honorary-may-vote'), 'no');
      await expect(row('Honorary').getByText('Meeting attendance', { exact: true })).toHaveCount(0);
    });

    await shot('eligibility-positions', async () => {
      await centre(page, main.getByRole('heading', { name: 'New ballot items', exact: true }));
      await page.waitForTimeout(1500);
      const heading = main.getByRole('heading', { name: 'Who votes for each position', exact: true });
      await centre(page, heading);
      await tap(page, main.getByRole('button', { name: 'Add position', exact: true }));
      const name = main.locator('#regular-eligibility-position-name-0');
      await tap(page, name);
      await name.pressSequentially('Captain', { delay: 60 });
      await choose(page, main.locator('#regular-eligibility-position-voters-0'), 'operational');
      await expect(main.getByText('The list is not saved until this is fixed.')).toHaveCount(0);
      await expect.poll(() => state.settings.eligibility.position_voter_types).toEqual({ Captain: ['operational'] });
    });

    await shot('eligibility-annual', async () => {
      const kinds = main.getByRole('group', { name: 'Which meetings these rules are for' });
      await centre(page, kinds);
      await tap(page, kinds.getByRole('button', { name: 'Annual meeting', exact: true }));
      await expect(main.getByText('The annual meeting uses the regular business meeting rules.')).toBeVisible();
      const own = main.getByRole('switch', { name: 'Use different rules at the annual meeting', exact: true });
      await tap(page, own);
      await expect(own).toHaveAttribute('aria-checked', 'true');
      await expect(main.locator('#annual-eligibility-rules-regular-att-0-min_meetings')).toHaveValue('3');
      await expect(main.locator('#annual-eligibility-rules-honorary-may-vote')).toHaveValue('no');
      await centre(page, row('Regular'));
    });

    await shot('features', async () => {
      await tap(page, section('Features'));
      await main.getByRole('heading', { name: 'Features', exact: true }).waitFor();
      for (const name of ['Nomination phase', 'Paper-ballot entry', 'Non-voter reminders', 'Scheduled opening']) {
        await expect(main.getByRole('switch', { name, exact: true })).toHaveAttribute('aria-checked', 'true');
      }
      await expect(main.locator('#paper_ballot_attestations_required')).toHaveValue('2');
      await page.waitForTimeout(1200);
    });

    await shot('defaults', async () => {
      await tap(page, section('Defaults'));
      await main.getByRole('heading', { name: 'Defaults', exact: true }).waitFor();
      await choose(page, main.locator('#election-default-rule'), 'simple_majority|majority');
      await choose(page, main.locator('#election-default-quorum-type'), 'percentage');
      const quorum = main.locator('#election-default-quorum-value');
      await tap(page, quorum);
      await quorum.pressSequentially('51', { delay: 80 });
      await expect(main.getByText('New elections start with this quorum.')).toBeVisible();
      // Every change wrote the whole settings object; the last write holds them all.
      await expect.poll(() => state.settingsPatches.at(-1), { timeout: 10_000 }).toEqual(SETTLED);
    });

    await shot(
      'security',
      async () => {
        await tap(page, section('Test Ballot'));
        await expect(
          main.getByText('There is no draft election to preview. Create one, then send its test ballot from here.')
        ).toBeVisible();
        await page.waitForTimeout(1500);
        await tap(page, section('Security'));
        await expect(main.getByTestId('security-vote-signatures')).toHaveText('HMAC-SHA256, dedicated signing key');
        await expect(main.getByTestId('security-salt-rotation')).toHaveText('Auto-destroyed on close');
        await expect(main.getByTestId('security-chain-hashing')).toHaveText('Enabled');
      },
      async () => {
        await tap(page, areaNav.getByRole('link', { name: 'All Elections', exact: true }));
        await page.waitForURL(/\/elections$/);
        await listed(`${YEAR - 1} Annual Officer Election`).waitFor();
        await settle(page);
      }
    );

    // ── Past meetings ──

    await shot('past-notice', async () => {
      const notice = main.getByText('3 past meetings are not confirmed');
      await expect(notice).toBeVisible();
      await expect(main.getByText('Confirm before the next election.')).toBeVisible();
      await centre(page, notice);
    });

    await shot(
      'past-confirm',
      async () => {
        await tap(page, main.getByRole('link', { name: 'Confirm past meetings' }));
        await main.getByText('Finish this before the next election.').waitFor();
        await page.waitForTimeout(1500);
        await tap(page, main.getByRole('link', { name: /^Check attendance/ }).first());
        await main.getByRole('heading', { name: 'Who was there' }).waitFor();
        await expect(main.getByRole('button', { name: 'Confirm and next' })).toBeInViewport();
      },
      async () => {
        await page.goto('/elections');
        await listed(`${YEAR - 1} Annual Officer Election`).waitFor();
        await settle(page);
      }
    );

    // ── Creating the election ──

    await shot(
      'create-open',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Create Election', exact: true }));
        await dialog.getByRole('heading', { name: 'Create New Election' }).waitFor();
        // The kind's count arrives after its debounce.
        await expect.poll(() => state.previews.at(-1)).toEqual({ meeting_kind: 'regular' });
        const save = dialog.getByRole('button', { name: 'Create Election', exact: true });
        await centre(page, save);
        await tap(page, save);
        await expect(field('election-end-date-error')).toHaveText('Choose when voting closes.');
        await expect(field('election-start-date-error')).toHaveText('Choose when voting opens.');
        await expect(field('election-title-error')).toHaveText('Enter a title for the election.');
        expect(state.creates).toEqual([]);
        await centre(page, field('election-title'));
      },
      async () => {
        // Off camera, start a clean form: linking a meeting fills the dates but
        // leaves their "Choose when voting…" errors standing under them.
        await tap(page, dialog.getByRole('button', { name: 'Cancel', exact: true }));
        await dialog.waitFor({ state: 'detached' });
        await tap(page, main.getByRole('button', { name: 'Create Election', exact: true }));
        await dialog.getByRole('heading', { name: 'Create New Election' }).waitFor();
        await expect(field('election-title-error')).toHaveCount(0);
        await settle(page);
      }
    );

    await shot('title', async () => {
      const title = field('election-title');
      await tap(page, title);
      await title.pressSequentially(TITLE, { delay: 30 });
      await expect(field('election-title-error')).toHaveCount(0);
      const description = field('election-description');
      await tap(page, description);
      await description.pressSequentially(DESCRIPTION, { delay: 20 });
    });

    await shot('linked', async () => {
      const linked = field('election-meeting');
      await centre(page, linked);
      await choose(page, linked, `meeting:${MEETING_ID}`);
      await expect(field('election-start-date')).toHaveValue(dayKey(MEETING_DAY));
      await expect(dialog.getByRole('combobox', { name: 'Start time hour' })).toHaveValue('7');
      await expect(dialog.getByRole('combobox', { name: 'End time hour' })).toHaveValue('9');
      await expect(field('election-meeting-kind')).toHaveValue('annual');
      await expect(field('election-start-date-error')).toHaveCount(0);
      await centre(page, field('election-meeting-kind'));
    });

    const rules = dialog.locator('section[aria-labelledby="create-voter-rules-heading"]');
    await shot('who-may-vote', async () => {
      await expect(rules.getByText('Voter rules for annual meetings', { exact: true })).toBeVisible();
      await expect.poll(() => state.previews.at(-1)).toEqual({ meeting_kind: 'annual' });
      await expect(
        rules.getByText(`${PREVIEW.eligible} of ${PREVIEW.total} active members would receive a ballot today.`, {
          exact: false,
        })
      ).toBeVisible();
      await page.waitForTimeout(900);
      const customize = rules.getByRole('checkbox', { name: 'Customize the rules for this election', exact: true });
      await tap(page, customize);
      await expect(customize).toBeChecked();
      const reason = field('election-override-reason');
      await centre(page, reason);
      await expect(dialog.locator('#election-override-reason-help')).toContainText('Recorded in the audit log');
      await page.waitForTimeout(1500);
      await centre(page, customize);
      await tap(page, customize);
      await expect(customize).not.toBeChecked();
      await expect(reason).toHaveCount(0);
      await expect.poll(() => state.previews.at(-1)).toEqual({ meeting_kind: 'annual' });
    });

    await shot('window', async () => {
      await centre(page, field('election-end-date'));
      await expect(dialog.getByRole('combobox', { name: 'Start time AM/PM' })).toHaveValue('PM');
      await expect(dialog.getByRole('combobox', { name: 'End time AM/PM' })).toHaveValue('PM');
      for (const name of ['1 Hour', '2 Hours', '4 Hours', 'End of Day (Default)']) {
        await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible();
      }
      const quick = dialog.getByRole('button', { name: '2 Hours', exact: true });
      const box = await quick.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await page.waitForTimeout(1200);
    });

    await shot('positions', async () => {
      const office = dialog.getByRole('combobox', { name: 'Position name' });
      const offered = dialog.getByRole('listbox', { name: 'Available positions' });
      await centre(page, office);
      for (const [typed, name] of [
        ['Pres', 'President'],
        ['Vice', 'Vice President'],
        ['Trea', 'Treasurer'],
      ] as const) {
        await tap(page, office);
        await office.pressSequentially(typed, { delay: 60 });
        const option = offered.getByRole('option', { name: new RegExp(`^${name}\\s*Position`) });
        await expect(option).toHaveCount(1);
        await pickOption(page, option);
        await dialog.getByRole('button', { name: `Remove position ${name}`, exact: true }).waitFor();
      }
      await expect(office).toHaveValue('');
    });

    const rule = field('election-voting-method');
    const help = rule.locator('xpath=following-sibling::p[1]');
    await shot('winner-rule', async () => {
      await centre(page, rule);
      await expect(rule).toHaveValue('simple_majority|majority');
      await expect(help).toHaveText('Each voter picks one candidate. Winner must receive more than 50% of the votes.');
      await page.waitForTimeout(1500);
      await choose(page, rule, 'simple_majority|most_votes');
      await expect(help).toHaveText(
        'Each voter picks one candidate. The candidate with the most votes wins, even without a majority.'
      );
    });

    await shot('ranked', async () => {
      await choose(page, rule, 'ranked_choice|majority');
      await expect(help).toContainText('Voters rank candidates in order of preference.');
      await centre(page, field('election-seats'));
      await expect(field('election-seats')).toBeDisabled();
      await page.waitForTimeout(1000);
      await centre(page, rule);
    });

    await shot('other-rules', async () => {
      await choose(page, rule, 'approval|most_votes');
      await expect(help).toHaveText(
        'Voters approve or disapprove each candidate. The candidate with the most approvals wins.'
      );
      await page.waitForTimeout(1200);
      await choose(page, rule, 'simple_majority|supermajority');
      await expect(field('election-pct-threshold')).toHaveValue('67');
      await page.waitForTimeout(1200);
      await choose(page, rule, 'simple_majority|threshold');
      await expect(field('election-num-threshold')).toBeVisible();
      await expect(field('election-pct-threshold')).toHaveValue('');
    });

    await shot('runoffs', async () => {
      await choose(page, rule, 'simple_majority|majority');
      await expect(field('election-num-threshold')).toHaveCount(0);
      const runoffs = field('election-enable-runoffs');
      await centre(page, runoffs);
      await tap(page, runoffs);
      await expect(runoffs).toBeChecked();
      await expect(field('election-runoff-type')).toHaveValue('top_two');
      await expect(field('election-max-runoff-rounds')).toHaveValue('3');
      await centre(page, field('election-max-runoff-rounds'));
    });

    await shot('quorum', async () => {
      const note = dialog.getByText('Quorum:', { exact: true }).locator('xpath=..');
      await centre(page, note);
      await expect(note).toHaveText(
        "Quorum: 51% of eligible voters must vote. This is the department's default, set in Election Settings."
      );
      await page.waitForTimeout(1500);
    });

    await shot('options', async () => {
      await centre(page, field('election-anonymous'));
      await expect(field('election-anonymous')).toBeChecked();
      await expect(field('election-write-ins')).not.toBeChecked();
      await expect(field('election-results-visible')).not.toBeChecked();
      await expect(field('election-auto-open')).not.toBeChecked();
      await expect(field('election-reminder-hours')).toHaveValue('');
      await page.waitForTimeout(1500);
      await centre(page, field('election-reminder-hours'));
    });

    await shot('ties-seats', async () => {
      await centre(page, field('election-tie-policy'));
      await expect(field('election-tie-policy')).toHaveValue('co_winners');
      await page.waitForTimeout(1500);
      await centre(page, field('election-seats'));
      await expect(field('election-seats')).toBeEnabled();
      await expect(field('election-seats')).toHaveValue('1');
    });

    await shot('created', async () => {
      const save = dialog.getByRole('button', { name: 'Create Election', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect
        .poll(() => state.creates)
        .toEqual([
          {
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
            meeting_kind: 'annual',
            meeting_id: MEETING_ID,
            meeting_date: MEETING.meeting_date,
            voting_method: 'simple_majority',
            victory_condition: 'majority',
            anonymous_voting: true,
            allow_write_ins: false,
            quorum_type: 'percentage',
            quorum_value: 51,
            rcv_last_place_tie: 'earlier_rounds',
          },
        ]);
      await dialog.waitFor({ state: 'detached' });
      const created = listed(TITLE);
      await created.waitFor();
      await expect(created).toContainText('Draft');
      await centre(page, created);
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
