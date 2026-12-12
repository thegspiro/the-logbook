import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 12O — "Ties: Decide the Rule Before the Vote".
 *
 * On a phone, as an election administrator: last night's closed election, the
 * Lieutenant race tied at nineteen votes each. Then Create Election, where "If
 * the Top Candidates Tie" is set to "Revote at the meeting". Back on the
 * results, the tie is flagged with no winner declared and the resolution the
 * election's `tie_policy` named.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-officers';
const NIGHT = zoneDay(-1);

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: '2027 Line Officer Election',
  description: 'Election of the line officers for 2027.',
  election_type: 'officer',
  positions: ['Captain', 'Lieutenant'],
  ballot_items: [],
  start_date: zoned(NIGHT, 19, 0).toISOString(),
  end_date: zoned(NIGHT, 21, 0).toISOString(),
  status: 'closed',
  closed_at: zoned(NIGHT, 21, 0).toISOString(),
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: true,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  is_runoff: false,
  runoff_round: 0,
  tie_policy: 'revote',
  created_at: zoneDay(-30).toISOString(),
  updated_at: zoned(NIGHT, 21, 0).toISOString(),
};

const result = (id: string, name: string, position: string, votes: number, total: number, extra: object) => ({
  candidate_id: id,
  candidate_name: name,
  position,
  vote_count: votes,
  percentage: Math.round((votes / total) * 1000) / 10,
  is_winner: false,
  ...extra,
});

const lieutenant = [
  result('c-priya', 'Priya Natarajan', 'Lieutenant', 19, 41, { is_tied: true }),
  result('c-marco', 'Marco Reyes', 'Lieutenant', 19, 41, { is_tied: true }),
  result('c-lee', 'Jordan Lee', 'Lieutenant', 3, 41, {}),
];
const captain = [
  result('c-sam', 'Sam Ortiz', 'Captain', 27, 41, { is_winner: true }),
  result('c-dana', 'Dana Whitfield', 'Captain', 14, 41, {}),
];

const results = {
  election_id: ELECTION,
  election_title: election.title,
  status: 'closed',
  total_votes: 82,
  total_eligible_voters: 48,
  voter_turnout_percentage: 85.4,
  results_by_position: [
    { position: 'Captain', total_votes: 41, candidates: captain, is_tie: false },
    { position: 'Lieutenant', total_votes: 41, candidates: lieutenant, is_tie: true },
  ],
  // Only candidates outside every contest are listed here.
  overall_results: [],
  quorum_met: null,
  quorum_detail: null,
  tie_policy: 'revote',
  voter_rule_exceptions: [],
};

async function mockElections(page: Page) {
  await page.route(`**/api/v1/elections/${ELECTION}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname.replace(`/api/v1/elections/${ELECTION}`, '');
    if (path === '/results') return json(route, results);
    return json(route, []);
  });
  await page.route(
    (url) => url.pathname === `/api/v1/elections/${ELECTION}`,
    (route) => json(route, election)
  );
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

test('capture 12o-tie-rule', async ({ page }) => {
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
    permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage'],
  });
  await mockElections(page);
  await page.goto(`/elections/${ELECTION}/results`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const tied = seen(page.getByLabel(/^Priya Natarajan: 19 votes/));

  await recordShots(page, '12o-tie-rule', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('hook', async () => {
      await tied.waitFor();
      await centre(page, tied);
      await page.waitForTimeout(4500);
      await offCamera(async () => {
        await goInApp(page, '/elections');
        await tap(page, seen(page.getByRole('button', { name: 'Create Election' })));
        await centre(page, seen(page.locator('#election-tie-policy')));
      });
    });
    await shot('policy', async () => {
      const policy = seen(page.locator('#election-tie-policy'));
      await page.waitForTimeout(900);
      await tap(page, policy);
      await policy.selectOption('revote');
      await seen(page.getByText('With any option other than co-winners')).waitFor();
      await page.waitForTimeout(2500);
      await offCamera(async () => {
        await page.keyboard.press('Escape');
        await goInApp(page, `/elections/${ELECTION}/results`);
        await centre(page, seen(page.getByText(/^Unresolved tie for Lieutenant/)));
      });
    });
    await shot('flagged', async () => {
      const flag = seen(page.getByText(/^Unresolved tie for Lieutenant/));
      await flag.waitFor();
      await page.waitForTimeout(2500);
      await centre(page, seen(page.getByLabel(/^Marco Reyes: 19 votes/)));
    });
  });
});
