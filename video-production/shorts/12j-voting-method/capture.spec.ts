import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 12J — "Choosing a Voting Method".
 *
 * On a phone, as an election administrator: Create Election and its "How is
 * the Winner Determined?" selector, set in turn to each rule the form offers,
 * with the explanation beneath it changing to match: plurality, majority,
 * ranked choice, approval and the two-thirds supermajority. Nothing is saved.
 *
 * The script also promises every ranked-choice elimination round on the
 * results; the results screen shows no rounds, so the short does not say so.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const RULES = {
  plurality: 'simple_majority|most_votes',
  majority: 'simple_majority|majority',
  ranked: 'ranked_choice|majority',
  approval: 'approval|most_votes',
  supermajority: 'simple_majority|supermajority',
} as const;

const HELP = {
  plurality: 'The candidate with the most votes wins, even without a majority.',
  majority: 'Winner must receive more than 50% of the votes.',
  ranked: 'Lowest-ranked candidates are eliminated until one has a majority.',
  approval: 'The candidate with the most approvals wins.',
  supermajority: 'Winner must receive at least 2/3 of the votes.',
} as const;

async function mockElections(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/elections',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/elections/**', (route) => json(route, []));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12j-voting-method', async ({ page }) => {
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
  await page.goto('/elections');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  await tap(page, seen(page.getByRole('button', { name: 'Create Election' })));
  const method = seen(page.locator('#election-voting-method'));
  await centre(page, method);

  const pick = async (rule: keyof typeof RULES, hold: number) => {
    await page.waitForTimeout(700);
    await tap(page, method);
    await method.selectOption(RULES[rule]);
    await seen(page.getByText(HELP[rule], { exact: false })).waitFor();
    await page.waitForTimeout(hold);
  };

  await recordShots(page, '12j-voting-method', async (shot) => {
    await shot('plurality', async () => {
      await page.waitForTimeout(2500);
      await pick('plurality', 1500);
    });
    await shot('majority', async () => pick('majority', 1500));
    await shot('ranked', async () => pick('ranked', 3000));
    await shot('approval', async () => pick('approval', 2000));
    await shot('supermajority', async () => pick('supermajority', 2000));
  });
});
