import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 12M — "Nominated? You Have to Accept".
 *
 * On a phone, as a member (no election management grant): the officers'
 * election is taking nominations, and a colleague has nominated you for both
 * Lieutenant and Captain. Both rows read Pending with Accept and Decline.
 * Accept the Lieutenant one (`POST .../nominations/{id}/accept`, asserted);
 * decline the Captain one through its confirmation
 * (`POST .../nominations/{id}/decline`, asserted), and the row is gone. The
 * last shot rests on the nomination deadline.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ME = TEST_USER.id;
const ELECTION = 'el-officers';

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: '2027 Line Officer Election',
  description: 'Election of the line officers for 2027.',
  election_type: 'officer',
  positions: ['Captain', 'Lieutenant'],
  ballot_items: [],
  start_date: zoned(zoneDay(21), 19, 0).toISOString(),
  end_date: zoned(zoneDay(21), 21, 0).toISOString(),
  status: 'nominations',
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
  nomination_deadline: zoned(zoneDay(7), 21, 0).toISOString(),
  nominations_closed_at: null,
  created_at: zoneDay(-10).toISOString(),
  updated_at: zoneDay(-1).toISOString(),
};

const candidate = (
  id: string,
  userId: string,
  name: string,
  position: string,
  accepted: boolean,
  order: number,
  statement?: string
) => ({
  id,
  election_id: ELECTION,
  user_id: userId,
  name,
  position,
  statement,
  nomination_date: zoneDay(-2).toISOString(),
  nominated_by: userId === ME ? 'u-avery' : userId,
  accepted,
  is_write_in: false,
  display_order: order,
  created_at: zoneDay(-2).toISOString(),
  updated_at: zoneDay(-2).toISOString(),
});

const myName = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
let acceptedLt = false;
let declinedCapt = false;

const candidates = () =>
  [
    candidate('c-sam', 'u-sam', 'Sam Ortiz', 'Captain', true, 1),
    declinedCapt
      ? null
      : candidate('c-me-capt', ME, myName, 'Captain', false, 2, 'Steady on the fireground and good with probies.'),
    candidate('c-priya', 'u-priya', 'Priya Natarajan', 'Lieutenant', true, 3),
    candidate('c-me-lt', ME, myName, 'Lieutenant', acceptedLt, 4, 'Ran the ladder drills all year.'),
  ].filter(Boolean);

async function mockElection(page: Page) {
  await page.route(`**/api/v1/elections/${ELECTION}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(`/api/v1/elections/${ELECTION}`, '');
    if (path === '/candidates') return json(route, candidates());
    if (path === '/nominations/c-me-lt/accept' && req.method() === 'POST') {
      acceptedLt = true;
      return json(route, { success: true, message: 'Nomination accepted' });
    }
    if (path === '/nominations/c-me-capt/decline' && req.method() === 'POST') {
      declinedCapt = true;
      return json(route, { success: true, message: 'Nomination declined' });
    }
    return json(route, []);
  });
  await page.route(
    (url) => url.pathname === `/api/v1/elections/${ELECTION}`,
    (route) => json(route, election)
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12m-accept-nomination', async ({ page }) => {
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
  // A member: no election management grant, so the page shows what a member sees.
  await signIn(page, {
    permissions: TEST_USER.permissions.filter((p) => !p.startsWith('elections')),
  });
  await mockElection(page);
  await page.goto(`/elections/${ELECTION}/nominations`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const row = (position: string) =>
    seen(page.getByRole('listitem').filter({ hasText: myName }).filter({ hasText: position }));

  await recordShots(page, '12m-accept-nomination', async (shot) => {
    await shot('hook', async () => {
      const lt = row('Lieutenant');
      await lt.waitFor();
      await centre(page, lt);
    });
    await shot('accept', async () => {
      const lt = row('Lieutenant');
      await page.waitForTimeout(600);
      await tap(page, lt.getByRole('button', { name: 'Accept' }));
      await seen(page.getByText('Nomination accepted')).waitFor();
      if (!acceptedLt) throw new Error('the acceptance was not posted');
      await lt.getByText('Accepted').waitFor();
    });
    await shot('decline', async () => {
      const capt = row('Captain');
      await centre(page, capt);
      await page.waitForTimeout(600);
      await tap(page, capt.getByRole('button', { name: 'Decline' }));
      const dialog = page.getByRole('dialog', { name: 'Decline this nomination?' });
      await dialog.waitFor();
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Decline nomination' }));
      await seen(page.getByText('Nomination declined')).waitFor();
      if (!declinedCapt) throw new Error('the decline was not posted');
    });
    await shot('deadline', async () => {
      const close = seen(page.getByTestId('nominations-close'));
      await close.waitFor();
      await centre(page, close);
    });
  });
});
