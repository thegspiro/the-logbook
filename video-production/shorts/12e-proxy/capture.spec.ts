import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 12E — "Proxy Voting in Under a Minute".
 *
 * On a phone, as the secretary, who also holds the proxy: Election Settings →
 * Proxy Voting switched on (`PATCH /elections/settings`, asserted) and the
 * per-person cap set to 2. On the election's Proxies tab, + Add Authorization
 * with Jordan Lee absent and the signed-in member voting for them, both chosen
 * by name from the election's eligibility roster (`POST /proxy-authorizations`,
 * asserted). On Cast Your Vote, Voting for → Jordan Lee (as their proxy) loads Jordan's ballot, which is cast
 * (`POST /ballot` with the authorization id, asserted); it then reads that
 * Jordan has voted on every item. Last, the integrity section's audit log
 * with the grant, the proxy vote and a blocked second attempt.
 *
 * The script also says revoking never un-casts a vote; the backend goes
 * further and refuses to revoke an authorization that has voted, so the
 * short says a revocation stops a proxy before it is used.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-officers';
const JORDAN = 'u-jordan';
const ME = TEST_USER.id;
const ME_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const AUTH = 'pa-jordan';
const REASON = 'Out of town for work on the meeting night.';

const state = {
  settingsSaved: null as { proxy_voting_enabled?: boolean; max_proxies_per_person?: number } | null,
  granted: null as { delegating_user_id: string; proxy_user_id: string; reason: string } | null,
  cast: null as { proxy_authorization_id?: string; votes: unknown[] } | null,
};

const settings = {
  default_voting_method: 'simple_majority',
  default_victory_condition: 'most_votes',
  default_victory_percentage: null,
  default_anonymous_voting: false,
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
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: [],
  tier_voting_rules: [],
  security: null,
};

const item = (id: string, position: string) => ({
  id,
  type: 'officer_election',
  title: position,
  position,
  vote_type: 'candidate_selection',
  eligible_voter_types: ['all'],
});

const candidate = (id: string, name: string, position: string, order: number) => ({
  id,
  election_id: ELECTION,
  name,
  position,
  nomination_date: '2026-11-20T12:00:00Z',
  accepted: true,
  is_write_in: false,
  display_order: order,
  created_at: '2026-11-20T12:00:00Z',
  updated_at: '2026-11-20T12:00:00Z',
});

const ITEMS = [item('item-captain', 'Captain'), item('item-lieutenant', 'Lieutenant')];
const CANDIDATES = [
  candidate('c-sam', 'Sam Ortiz', 'Captain', 1),
  candidate('c-dana', 'Dana Whitfield', 'Captain', 2),
  candidate('c-priya', 'Priya Natarajan', 'Lieutenant', 3),
  candidate('c-marco', 'Marco Reyes', 'Lieutenant', 4),
];

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: '2027 Line Officer Election',
  election_type: 'officer',
  positions: ['Captain', 'Lieutenant'],
  ballot_items: ITEMS,
  start_date: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
  end_date: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
  status: 'open',
  closed_at: null,
  total_votes: 24,
  anonymous_voting: false,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: true,
  email_sent_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  is_runoff: false,
  runoff_round: 0,
  created_at: zoneDay(-14).toISOString(),
  updated_at: zoneDay(0).toISOString(),
};

const authorization = () => ({
  id: AUTH,
  delegating_user_id: JORDAN,
  delegating_user_name: 'Jordan Lee',
  proxy_user_id: ME,
  proxy_user_name: ME_NAME,
  proxy_type: 'single_election',
  reason: state.granted?.reason ?? REASON,
  authorized_by: ME,
  authorized_by_name: ME_NAME,
  authorized_at: new Date().toISOString(),
});

const ballot = (proxy: boolean) => ({
  election: {
    id: ELECTION,
    title: election.title,
    election_type: 'officer',
    start_date: election.start_date,
    end_date: election.end_date,
    status: 'open',
    allow_write_ins: false,
    voting_method: 'simple_majority',
    max_votes_per_position: 1,
    ballot_items: ITEMS,
  },
  candidates: CANDIDATES,
  items: ITEMS.map((i) => ({
    ballot_item_id: i.id,
    eligible: true,
    reason: null,
    voted: proxy ? state.cast !== null : false,
  })),
  proxy: proxy ? { authorization_id: AUTH, delegating_user_id: JORDAN, delegating_user_name: 'Jordan Lee' } : null,
});

const user = (id: string, first: string, last: string) => ({
  id,
  username: `${first}.${last}`.toLowerCase(),
  email: `${first}.${last}@example.org`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  status: 'active',
  organization_id: 'org-1',
});

const USERS = [
  user(ME, TEST_USER.first_name, TEST_USER.last_name),
  user(JORDAN, 'Jordan', 'Lee'),
  user('u-ortiz', 'Sam', 'Ortiz'),
  user('u-reyes', 'Marco', 'Reyes'),
];

const entry = (id: string, minutesAgo: number, type: string, severity: string) => ({
  id,
  timestamp: new Date(Date.now() - minutesAgo * 60 * 1000).toISOString(),
  event_type: type,
  severity,
  user_id: null,
  ip_address: null,
  event_data: { election_id: ELECTION },
});

const forensics = () => ({
  election_id: ELECTION,
  election_title: election.title,
  election_status: 'open',
  anonymous_voting: false,
  voting_method: 'simple_majority',
  created_at: election.created_at,
  vote_integrity: {
    election_id: ELECTION,
    total_votes: 26,
    counted_votes: 26,
    pending_paper_votes: 0,
    test_votes: 0,
    valid_signatures: 26,
    unsigned_votes: 0,
    tampered_votes: 0,
    tampered_vote_ids: [],
    chain_verified: true,
    chain_break_at: null,
    integrity_status: 'PASS',
    voided_votes: 0,
    voids: [],
  },
  deleted_votes: { count: 0, paper_batch_count: 0, records: [] },
  rollback_history: [],
  voting_tokens: {
    total_issued: 38,
    total_used: 24,
    total_superseded: 0,
    total_expired: 0,
    total_live: 14,
    records: [],
  },
  // Newest first, as the endpoint orders them.
  audit_log: {
    total_entries: 5,
    entries: [
      entry('a-double', 0, 'proxy_vote_double_attempt', 'warning'),
      entry('a-cast', 1, 'proxy_vote_cast', 'info'),
      entry('a-grant', 2, 'proxy_authorization_granted', 'info'),
      entry('a-revoke', 40, 'proxy_authorization_revoked', 'info'),
      entry('a-open', 50, 'election_opened', 'info'),
    ],
  },
  anomaly_detection: { suspicious_ips: {}, unique_ip_count: 0, ip_metadata_purged: true },
  voting_timeline: {},
  voting_timeline_timezone: ZONE,
});

async function mockApi(page: Page) {
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/elections', '');
    if (path === '/settings') {
      if (req.method() === 'PATCH') {
        state.settingsSaved = req.postDataJSON() as typeof state.settingsSaved;
        Object.assign(settings, state.settingsSaved);
      }
      return json(route, settings);
    }
    if (path === `/${ELECTION}`) return json(route, election);
    if (path === `/${ELECTION}/proxy-authorizations`) {
      if (req.method() === 'POST') {
        state.granted = req.postDataJSON() as typeof state.granted;
        return json(route, authorization());
      }
      return json(route, {
        authorizations: state.granted ? [authorization()] : [],
        proxy_voting_enabled: true,
        anonymous_voting: false,
      });
    }
    if (path === `/${ELECTION}/ballot/proxies`)
      return json(route, {
        proxies: state.granted
          ? [{ authorization_id: AUTH, delegating_user_id: JORDAN, delegating_user_name: 'Jordan Lee' }]
          : [],
      });
    if (path === `/${ELECTION}/ballot`) {
      if (req.method() === 'POST') {
        state.cast = req.postDataJSON() as typeof state.cast;
        return json(route, {
          success: true,
          votes_cast: 2,
          abstentions: 0,
          message: 'Vote recorded',
          receipt_hashes: [],
        });
      }
      return json(route, ballot(url.searchParams.get('proxy_authorization_id') === AUTH));
    }
    if (path === `/${ELECTION}/eligibility-roster`)
      return json(route, {
        roster: USERS.map((u) => ({ user_id: u.id, full_name: u.full_name, email: u.email })),
      });
    if (path === `/${ELECTION}/forensics`) return json(route, forensics());
    if (path === `/${ELECTION}/manual-ballots`) return json(route, { batches: [] });
    return json(route, []);
  });
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12e-proxy', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage', 'settings.manage'],
  });
  await mockApi(page);
  await page.goto('/elections/settings');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const toggle = seen(page.getByRole('switch', { name: /Allow proxy voting/ }));
  await toggle.waitFor();
  await centre(page, toggle);

  await recordShots(page, '12e-proxy', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('enable', async () => {
      await page.waitForTimeout(1500);
      await tap(page, toggle);
      const cap = seen(page.locator('#election-max-proxies'));
      await cap.waitFor();
      if (state.settingsSaved?.proxy_voting_enabled !== true)
        throw new Error(`proxy voting was not saved: ${JSON.stringify(state.settingsSaved)}`);
      await centre(page, cap);
      await tap(page, cap);
      await cap.fill('2');
      await page.waitForTimeout(2500);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}/proxies`);
        await centre(page, seen(page.getByRole('button', { name: '+ Add Authorization' })));
      });
    });
    await shot('authorize', async () => {
      await page.waitForTimeout(400);
      await tap(page, seen(page.getByRole('button', { name: '+ Add Authorization' })));
      const absent = seen(page.getByRole('combobox', { name: 'Delegating Member (Absent) *' }));
      await centre(page, absent);
      await absent.locator('option', { hasText: 'Jordan Lee' }).waitFor({ state: 'attached' });
      await tap(page, absent);
      await absent.selectOption(JORDAN);
      const holder = seen(page.getByRole('combobox', { name: 'Proxy Member (Voting on behalf) *' }));
      await tap(page, holder);
      await holder.selectOption(ME);
      const reason = seen(page.getByRole('textbox', { name: 'Reason *' }));
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 20 });
      const add = seen(page.getByRole('button', { name: 'Add Authorization', exact: true }));
      await centre(page, add);
      await tap(page, add);
      await seen(page.getByText('Proxy authorization added')).waitFor();
      if (
        state.granted?.delegating_user_id !== JORDAN ||
        state.granted.proxy_user_id !== ME ||
        state.granted.reason !== REASON
      )
        throw new Error(`the authorization was not sent: ${JSON.stringify(state.granted)}`);
      await centre(page, seen(page.getByText(REASON)));
      await page.waitForTimeout(1200);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}/voting`);
        await centre(page, seen(page.locator('#ballot-voting-for')));
      });
    });
    await shot('vote', async () => {
      await page.waitForTimeout(400);
      const votingFor = seen(page.locator('#ballot-voting-for'));
      await tap(page, votingFor);
      await votingFor.selectOption(AUTH);
      const banner = seen(page.getByText('Voting as proxy for: Jordan Lee'));
      await banner.waitFor();
      await centre(page, banner);
      await page.waitForTimeout(1500);
      for (const name of ['Sam Ortiz', 'Priya Natarajan']) {
        const option = seen(page.getByRole('radio', { name }));
        await centre(page, option);
        await tap(page, option);
        await page.waitForTimeout(300);
      }
      const castButton = seen(page.getByRole('button', { name: "Cast Jordan Lee's Ballot" }));
      await centre(page, castButton);
      await tap(page, castButton);
      const dialog = page.getByRole('dialog', { name: "Cast Jordan Lee's ballot" });
      await dialog.waitFor();
      await page.waitForTimeout(800);
      await tap(page, dialog.getByRole('button', { name: 'Cast ballot' }));
    });
    await shot('done', async () => {
      const done = seen(page.getByText('Jordan Lee has voted on every item they can vote on.'));
      await done.waitFor();
      if (state.cast?.proxy_authorization_id !== AUTH || state.cast.votes.length !== 2)
        throw new Error(`the proxy ballot was not cast: ${JSON.stringify(state.cast)}`);
      await centre(page, done);
      await page.waitForTimeout(3000);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}/integrity`);
        await centre(page, seen(page.getByRole('heading', { name: /^Audit Log/ })));
      });
    });
    await shot('audit', async () => {
      await seen(page.getByText('proxy_vote_double_attempt')).waitFor();
      await page.waitForTimeout(3000);
      await centre(page, seen(page.getByText('proxy_authorization_revoked')));
      await page.waitForTimeout(1500);
    });
  });
});
