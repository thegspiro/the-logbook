import { test, type Locator, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, bottomMost, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8S — "Everything's Within Thumb Reach".
 *
 * On a phone: the bottom bar, More opening the full menu, and My Account →
 * Appearance → Phone navigation bar, where the tab right of Add is changed
 * from Schedule to Training and the bar changes with it. The save endpoint is
 * mocked and echoes the slots back, as `PUT /users/me/bottom-navigation` does.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: 'America/Chicago' });

test('capture 8s-bottom-bar', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page);
  // My Account opens on the Account form; without the member's record it
  // flashes an empty, already-invalid First Name on the way to Appearance.
  await page.route('**/api/v1/users/*/with-roles**', (route) =>
    json(route, {
      ...TEST_USER,
      organization_id: 'org-1',
      full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
      membership_number: '100',
      status: 'active',
      mobile: '555-0142',
      emergency_contacts: [],
      roles: [],
    })
  );
  await page.route('**/api/v1/users/me/bottom-navigation**', (route) => {
    const body = (route.request().postDataJSON() ?? {}) as { slots?: string[] | null };
    return json(route, { slots: body.slots ?? null });
  });
  await page.goto('/dashboard');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const bar = page.getByRole('navigation', { name: 'Primary' });

  await recordShots(page, '8s-bottom-bar', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
    });
    await shot('bar', async () => {
      await seen(bar.getByText('Schedule', { exact: true })).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('more', async () => {
      await tap(page, await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ })));
      await page.waitForTimeout(1200);
    });
    await shot('appearance', async () => {
      // A second tap on More closes the menu (see BottomNavigation).
      await tap(page, await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ })));
      await page.waitForTimeout(500);
      // An in-app navigation, as a link would make; page.goto reloads the app
      // and flashes its loading screen.
      await page.evaluate(() => {
        window.history.pushState({}, '', '/account');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await settle(page);
      await tap(page, seen(main.getByRole('button', { name: /^Appearance/ })));
      await settle(page);
      await centre(page, seen(main.getByRole('heading', { name: 'Phone navigation bar' })));
    });
    await shot('choose', async () => {
      await choose(page, seen(main.getByLabel('Right of Add')), '/training/my-training');
      await seen(bar.getByText('Training', { exact: true })).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('saved', async () => {
      await page.waitForTimeout(400);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
