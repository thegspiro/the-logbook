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
 * Short 12G — "Quorum: Making Elections Count".
 *
 * On a phone, as an election administrator. Election Settings, Defaults:
 * Quorum set to a percentage of eligible voters, 51
 * (`PATCH /elections/settings`, asserted). Then two closed elections held
 * under that rule: one with 44 of 72 eligible voting, quorum met and a winner
 * declared; one with 10 of 72, quorum not met, the tallies shown and no
 * winner. The wording of `quorum_detail` is the backend's
 * (`ElectionService` results).
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELIGIBLE = 72;
const QUORUM = 51;

let settings: Record<string, unknown> = {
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
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: [],
  tier_voting_rules: [],
  security: null,
};
let patched: Record<string, unknown> = {};

const election = (id: string, title: string, day: number) => ({
  id,
  organization_id: 'org-1',
  title,
  election_type: 'officer',
  positions: ['Treasurer'],
  ballot_items: [],
  start_date: zoned(zoneDay(day), 19, 0).toISOString(),
  end_date: zoned(zoneDay(day), 21, 0).toISOString(),
  status: 'closed',
  closed_at: zoned(zoneDay(day), 21, 0).toISOString(),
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
  quorum_type: 'percentage',
  quorum_value: QUORUM,
  created_at: zoneDay(day - 20).toISOString(),
  updated_at: zoned(zoneDay(day), 21, 0).toISOString(),
});

// As ElectionService builds it: turnout over the members allowed to vote,
// and a missed quorum clears every winner flag.
const results = (id: string, title: string, a: [string, number], b: [string, number]) => {
  const voters = a[1] + b[1];
  const turnout = Math.round((voters / ELIGIBLE) * 1000) / 10;
  const met = turnout >= QUORUM;
  const row = ([name, votes]: [string, number], i: number) => ({
    candidate_id: `${id}-c${i}`,
    candidate_name: name,
    position: 'Treasurer',
    vote_count: votes,
    percentage: Math.round((votes / voters) * 1000) / 10,
    is_winner: met && i === 0,
  });
  const candidates = [row(a, 0), row(b, 1)];
  return {
    election_id: id,
    election_title: title,
    status: 'closed',
    total_votes: voters,
    total_eligible_voters: ELIGIBLE,
    voter_turnout_percentage: turnout,
    results_by_position: [{ position: 'Treasurer', total_votes: voters, candidates, is_tie: false }],
    // Only candidates outside every contest are listed here.
    overall_results: [],
    quorum_met: met,
    quorum_detail:
      `Quorum requires ${QUORUM}% turnout. Actual: ${turnout}% (${voters}/${ELIGIBLE}).` +
      (met ? '' : ' Quorum NOT met — results are advisory only.'),
    tie_policy: 'co_winners',
    voter_rule_exceptions: [],
  };
};

const ELECTIONS = {
  'el-spring': {
    election: election('el-spring', 'Spring Treasurer Election', -60),
    results: results('el-spring', 'Spring Treasurer Election', ['Priya Natarajan', 29], ['Marco Reyes', 15]),
  },
  'el-special': {
    election: election('el-special', 'Special Treasurer Election', -2),
    results: results('el-special', 'Special Treasurer Election', ['Marco Reyes', 6], ['Jordan Lee', 4]),
  },
};

async function mockElections(page: Page) {
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/elections', '');
    if (path === '/settings' && req.method() === 'PATCH') {
      patched = { ...patched, ...(req.postDataJSON() as object) };
      settings = { ...settings, ...patched };
      return json(route, settings);
    }
    if (path === '/settings') return json(route, settings);
    for (const [id, e] of Object.entries(ELECTIONS)) {
      if (path === `/${id}`) return json(route, e.election);
      if (path === `/${id}/results`) return json(route, e.results);
    }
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

test('capture 12g-quorum', async ({ page }) => {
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
  await page.goto('/elections/settings?tab=defaults');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const banner = (text: string) => seen(page.getByText(text, { exact: true }));

  await recordShots(page, '12g-quorum', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('hook', async () => {
      const type = seen(page.locator('#election-default-quorum-type'));
      await type.waitFor();
      await centre(page, type);
      await page.waitForTimeout(1200);
      await tap(page, type);
      await type.selectOption('percentage');
      const value = seen(page.locator('#election-default-quorum-value'));
      await value.waitFor();
      await page.waitForTimeout(500);
      await tap(page, value);
      await value.pressSequentially(String(QUORUM), { delay: 180 });
      await value.blur();
      await seen(page.getByText('New elections start with this quorum.')).waitFor();
      for (let i = 0; i < 40 && patched['default_quorum_value'] !== QUORUM; i += 1) await page.waitForTimeout(100);
      if (patched['default_quorum_type'] !== 'percentage' || patched['default_quorum_value'] !== QUORUM)
        throw new Error(`the quorum was not saved: ${JSON.stringify(patched)}`);
      await page.waitForTimeout(1500);
      await offCamera(async () => {
        await goInApp(page, '/elections/el-spring/results');
        await centre(page, banner('Quorum Met'));
      });
    });
    await shot('met', async () => {
      const winner = seen(page.getByLabel(/^Priya Natarajan: 29 votes.*winner$/));
      await winner.waitFor();
      await page.waitForTimeout(1000);
      await centre(page, winner);
      await page.waitForTimeout(800);
      await offCamera(async () => {
        await goInApp(page, '/elections/el-special/results');
        await centre(page, banner('Quorum Not Met'));
      });
    });
    await shot('missed', async () => {
      await banner('Quorum Not Met').waitFor();
      await page.waitForTimeout(2500);
      await centre(page, seen(page.getByLabel(/^Marco Reyes: 6 votes/)));
    });
    await shot('fair', async () => {
      const detail = seen(page.getByText(/^Quorum requires 51% turnout/));
      await centre(page, detail);
    });
  });
});
