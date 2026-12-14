import { test, type Locator, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8BR — "Sign-Out Didn't Go Through".
 *
 * On a phone: More → Logout → Logout. `POST /auth/logout` is refused at the
 * network level, as a dropped connection would, so the store's three tries
 * (`confirmServerSignOut`: the first, then two retries after 0.5 s and 1.5 s)
 * all fail and the full-screen "Sign-out could not be confirmed" notice
 * covers the app. Then the connection comes back, and "Try signing out
 * again" is confirmed and the notice clears.
 */

let connected = false;
let attempts = 0;

async function mockLogout(page: Page) {
  await page.route('**/api/v1/auth/logout**', (route) => {
    attempts += 1;
    if (!connected) return route.abort('internetdisconnected');
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"message":"Logged out"}' });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8br-sign-out', async ({ page }) => {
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
  await signIn(page);
  await mockLogout(page);
  await page.goto('/dashboard');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const notice = page.getByRole('alertdialog', { name: 'Sign-out could not be confirmed' });

  await recordShots(page, '8br-sign-out', async (shot) => {
    await shot('hook', async () => {
      await tap(page, seen(page.getByRole('button', { name: /^More/ })));
      const logout = seen(page.getByRole('button', { name: 'Logout', exact: true }));
      await logout.waitFor();
      await page.waitForTimeout(500);
      await logout.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await tap(page, logout);
      await page.getByRole('dialog', { name: 'Confirm Logout' }).waitFor();
      await page.waitForTimeout(500);
    });
    await shot('tries', async () => {
      await tap(page, page.getByRole('dialog', { name: 'Confirm Logout' }).getByRole('button', { name: 'Logout' }));
      await notice.waitFor({ timeout: 10_000 });
      if (attempts !== 3) throw new Error(`expected three sign-out tries, saw ${String(attempts)}`);
    });
    await shot('covers', async () => {
      await page.waitForTimeout(400);
    });
    await shot('close', async () => {
      await page.waitForTimeout(400);
    });
    await shot('retry', async () => {
      connected = true;
      await tap(page, notice.getByRole('button', { name: 'Try signing out again' }));
      await notice.waitFor({ state: 'hidden' });
      await page.waitForTimeout(900);
    });
  });
});
