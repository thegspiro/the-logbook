import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 12C — "Closed Early? Your Results Are Already Out".
 *
 * The script's production note retires its old premise (results held until
 * the scheduled end, then published by hand): closing releases them, early or
 * not. On a phone, as an election administrator: the Treasurer election open
 * with three hours still to run, Close Election (`POST /elections/{id}/close`,
 * asserted); the results are on screen at once; and the Results & Publishing
 * panel reads "Results are visible to members", where Send Me a Copy
 * (`POST /elections/{id}/send-report`, asserted) answers with the backend's
 * own wording.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-treasurer';
const START = new Date(Date.now() - 90 * 60 * 1000);
const END = new Date(Date.now() + 3 * 60 * 60 * 1000);

const state = { closed: false, reported: false };

const election = () => ({
  id: ELECTION,
  organization_id: 'org-1',
  title: 'Treasurer Election',
  description: 'Election of the Treasurer, at the December business meeting.',
  election_type: 'officer',
  positions: ['Treasurer'],
  ballot_items: [],
  start_date: START.toISOString(),
  end_date: END.toISOString(),
  status: state.closed ? 'closed' : 'open',
  closed_at: state.closed ? new Date().toISOString() : null,
  closed_by_name: state.closed ? `${TEST_USER.first_name} ${TEST_USER.last_name}` : null,
  total_votes: 38,
  total_voters: 38,
  voter_turnout_percentage: 82.6,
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
  created_at: zoneDay(-14).toISOString(),
  updated_at: new Date().toISOString(),
});

const row = (id: string, name: string, votes: number, winner: boolean) => ({
  candidate_id: id,
  candidate_name: name,
  position: 'Treasurer',
  vote_count: votes,
  percentage: Math.round((votes / 38) * 1000) / 10,
  is_winner: winner,
});

const results = {
  election_id: ELECTION,
  election_title: 'Treasurer Election',
  status: 'closed',
  total_votes: 38,
  total_eligible_voters: 46,
  voter_turnout_percentage: 82.6,
  results_by_position: [
    {
      position: 'Treasurer',
      total_votes: 38,
      candidates: [row('c-priya', 'Priya Natarajan', 24, true), row('c-jordan', 'Jordan Lee', 14, false)],
      is_tie: false,
    },
  ],
  // Only candidates outside every contest are listed here.
  overall_results: [],
  quorum_met: null,
  quorum_detail: null,
  tie_policy: 'co_winners',
  voter_rule_exceptions: [],
};

const stats = {
  election_id: ELECTION,
  total_candidates: 2,
  total_votes_cast: 38,
  total_eligible_voters: 46,
  total_voters: 38,
  voter_turnout_percentage: 82.6,
  votes_by_position: { Treasurer: 38 },
  voting_timeline: [],
};

async function mockElections(page: Page) {
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/elections', '');
    if (path === `/${ELECTION}/close` && req.method() === 'POST') {
      state.closed = true;
      return json(route, election());
    }
    if (path === `/${ELECTION}/send-report` && req.method() === 'POST') {
      state.reported = true;
      return json(route, { success: true, message: `Election report sent to ${TEST_USER.email}` });
    }
    if (path === `/${ELECTION}`) return json(route, election());
    if (path === `/${ELECTION}/results` && state.closed) return json(route, results);
    if (path === `/${ELECTION}/stats`) return json(route, stats);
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

test('capture 12c-closed-early', async ({ page }) => {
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
  await page.goto(`/elections/${ELECTION}`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '12c-closed-early', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('hook', async () => {
      const close = seen(page.getByRole('button', { name: 'Close Election' }));
      await close.waitFor();
      await page.waitForTimeout(2500);
      await tap(page, close);
      const dialog = page.getByRole('dialog', { name: 'Close election' });
      await tap(page, dialog.getByRole('button', { name: 'Close election' }));
      await seen(page.getByLabel(/^Priya Natarajan: 24 votes/)).waitFor();
      if (!state.closed) throw new Error('the close was not sent');
    });
    await shot('released', async () => {
      await centre(page, seen(page.getByLabel(/^Priya Natarajan: 24 votes/)));
      await page.waitForTimeout(5000);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}`);
        await tap(page, seen(page.getByRole('button', { name: 'More' })));
        await tap(page, seen(page.getByRole('button', { name: 'Details and all controls' })));
        await centre(page, seen(page.getByText('Results are visible to members')));
      });
    });
    await shot('report', async () => {
      await page.waitForTimeout(1500);
      const copy = seen(page.getByRole('button', { name: 'Send Me a Copy' }));
      await centre(page, copy);
      await page.waitForTimeout(2500);
      await tap(page, copy);
      await seen(page.getByText(`Election report sent to ${TEST_USER.email}`)).waitFor();
      if (!state.reported) throw new Error('the report was not requested');
      await page.waitForTimeout(1500);
    });
  });
});
