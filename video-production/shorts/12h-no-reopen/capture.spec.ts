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
 * Short 12H — "Why You Can't Reopen a Closed Election".
 *
 * On a phone, as an election administrator, in each election's full controls
 * (the phone dashboard's More, then Details and all controls). A closed
 * anonymous election with votes: Roll Back is disabled, with the page's own
 * reason beneath it. A closed election nobody voted in: Roll Back, a written
 * reason, Roll Back Election (`POST /elections/{id}/rollback`, asserted to
 * carry the reason), and the election open again with leadership notified.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const NIGHT = zoneDay(-1);
const REASON = 'Closed by mistake during the meeting, before any member had voted.';

let rolledBack: string | null = null;

const election = (id: string, title: string, votes: number, status: string) => ({
  id,
  organization_id: 'org-1',
  title,
  election_type: 'officer',
  positions: ['Captain'],
  ballot_items: [],
  start_date: zoned(NIGHT, 19, 0).toISOString(),
  end_date: zoned(zoneDay(1), 21, 0).toISOString(),
  status,
  closed_at: status === 'closed' ? zoned(NIGHT, 20, 15).toISOString() : null,
  total_votes: votes,
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  is_runoff: false,
  runoff_round: 0,
  created_at: zoneDay(-20).toISOString(),
  updated_at: zoned(NIGHT, 20, 15).toISOString(),
});

const ELECTIONS: Record<string, () => ReturnType<typeof election>> = {
  'el-captain': () => election('el-captain', 'Captain Election', 41, 'closed'),
  'el-secretary': () => election('el-secretary', 'Secretary Election', 0, rolledBack === null ? 'closed' : 'open'),
};

const stats = (id: string, votes: number) => ({
  election_id: id,
  total_candidates: 2,
  total_votes_cast: votes,
  total_eligible_voters: 48,
  total_voters: votes,
  voter_turnout_percentage: Math.round((votes / 48) * 1000) / 10,
  votes_by_position: { Captain: votes },
  voting_timeline: [],
});

async function mockElections(page: Page) {
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const [, id = '', ...rest] = new URL(req.url()).pathname.replace('/api/v1/elections', '').split('/');
    const sub = rest.join('/');
    const make = ELECTIONS[id];
    if (!make) return json(route, []);
    if (sub === 'rollback' && req.method() === 'POST') {
      rolledBack = (req.postDataJSON() as { reason: string }).reason;
      return json(route, {
        success: true,
        election: make(),
        message: 'Election rolled back',
        notifications_sent: 3,
      });
    }
    if (sub === '') return json(route, make());
    if (sub === 'stats') return json(route, stats(id, make().total_votes));
    if (sub === 'manual-ballots') return json(route, { batches: [] });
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

test('capture 12h-no-reopen', async ({ page }) => {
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

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const rollBack = () => seen(page.getByRole('button', { name: 'Roll Back', exact: true }));
  const openControls = async () => {
    await tap(page, seen(page.getByRole('button', { name: 'More' })));
    await tap(page, seen(page.getByRole('button', { name: 'Details and all controls' })));
    await centre(page, rollBack());
  };

  await page.goto('/elections/el-captain');
  await settle(page);
  await openControls();

  await recordShots(page, '12h-no-reopen', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('hook', async () => {
      const button = rollBack();
      await button.waitFor();
      if (await button.isEnabled()) throw new Error('Roll Back should be disabled with votes cast');
      await page.waitForTimeout(800);
      await centre(page, seen(page.locator('#rollback-blocked-reason')));
    });
    await shot('why', async () => {
      await page.waitForTimeout(9000);
      await offCamera(async () => {
        await goInApp(page, '/elections/el-secretary');
        await openControls();
      });
    });
    await shot('zero', async () => {
      await page.waitForTimeout(500);
      await tap(page, rollBack());
      const dialog = page.getByRole('dialog', { name: 'Roll Back Election' });
      await dialog.waitFor();
      const reason = dialog.locator('#rollback-reason');
      await centre(page, reason);
      await tap(page, reason);
      await reason.fill(REASON);
      await page.waitForTimeout(600);
      await tap(page, dialog.getByRole('button', { name: 'Roll Back Election' }));
      await seen(page.getByText('Election rolled back. 3 leadership members notified.')).waitFor();
      if (rolledBack !== REASON) throw new Error(`the reason was not sent: ${rolledBack}`);
    });
  });
});
