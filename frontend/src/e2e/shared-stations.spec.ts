import { expect, test, type Page } from '@playwright/test';
import { TEST_USER, json, mockApi, signIn } from './helpers';

/**
 * A shared station's screen and what a member sees once signed in at it. Touch
 * only, so its controls are held to the touch minimum at every width.
 */

const STATION_USER = {
  ...TEST_USER,
  station: { id: 'e2e-station-1', name: "Quartermaster's office", areas: ['inventory', 'events'] },
};

const signInAtStation = async (page: Page) => {
  await signIn(page);
  await page.route('**/api/v1/auth/me', (route) => void route.fulfill(json(STATION_USER)));
};

/**
 * A code as a reader sends it: every key in one burst. Keys pressed through
 * `page.keyboard` are a round trip each, and on a busy machine the gaps grow
 * to those of a person typing, which the station ignores on purpose.
 */
const readCode = (page: Page, code: string) =>
  page.evaluate(
    (keys) => {
      for (const key of keys) {
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        );
      }
    },
    [...code, 'Enter']
  );

for (const viewport of [
  { name: 'phone-width screen', width: 390, height: 844 },
  { name: '7-inch touchscreen', width: 800, height: 480 },
  { name: 'monitor', width: 1280, height: 800 },
]) {
  test(`station home fits and is touchable: ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signInAtStation(page);
    await page.goto('/station/home');
    await expect(page.getByRole('heading', { name: 'Welcome, Alex' })).toBeVisible();
    await expect(page.getByText("signed in at Quartermaster's office")).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const controls = page.locator('a:visible, button:visible');
    expect(await controls.count()).toBeGreaterThan(4);
    for (const control of await controls.all()) {
      const box = await control.boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
  });
}

test('only the pages of its areas open', async ({ page }) => {
  await signInAtStation(page);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/station\/home$/);
  await page.getByRole('link', { name: /My equipment/ }).click();
  await expect(page).toHaveURL(/\/inventory\/my-equipment/);
  // Arrived, not only addressed: leaving mid-navigation is refused by WebKit.
  await expect(page.getByRole('heading', { name: 'My Issued Gear' })).toBeVisible();

  await page.goto('/finance');
  await expect(page.getByRole('heading', { name: 'Not available at this station' })).toBeVisible();
  await page.getByRole('link', { name: 'Station home' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Alex' })).toBeVisible();
});

test('a scanned item opens from the home screen with no box selected', async ({ page }) => {
  await signIn(page, { permissions: ['inventory.view'] });
  await page.route(
    '**/api/v1/auth/me',
    (route) => void route.fulfill(json({ ...STATION_USER, permissions: ['inventory.view'] }))
  );
  await page.route(
    '**/api/v1/inventory/lookup?*',
    (route) =>
      void route.fulfill(
        json({
          results: [
            {
              item: { id: 'e2e-item-1', name: 'Structural helmet', barcode: 'INV-0042' },
              matched_field: 'barcode',
              matched_value: 'INV-0042',
            },
          ],
          total: 1,
          storage_areas: [],
        })
      )
  );
  await page.goto('/station/home');
  await expect(page.getByRole('heading', { name: 'Welcome, Alex' })).toBeVisible();
  await readCode(page, 'INV-0042');
  await expect(page).toHaveURL(/\/inventory\/items\/e2e-item-1$/);
});

test('signing out returns to the code, not the sign-in form', async ({ page }) => {
  await signInAtStation(page);
  await page.goto('/station/home');
  await page.evaluate(() => localStorage.setItem('station_device', '1'));
  await page.route(
    '**/api/v1/station-device/status',
    (route) => void route.fulfill(json({ state: 'waiting', station_name: "Quartermaster's office" }))
  );
  await page.route(
    '**/api/v1/station-device/sign-in-code',
    (route) => void route.fulfill(json({ code: 'e2e-code', refresh_in: 30 }))
  );
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page).toHaveURL(/\/station$/);
  await expect(page.getByRole('heading', { name: 'Scan with your phone to sign in' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Sign-in code' })).toBeVisible();

  await page.goto('/login');
  await expect(page).toHaveURL(/\/station$/);
});

test('a sign-out from the phone clears the station with nobody touching it', async ({ page }) => {
  await signInAtStation(page);
  await page.route(
    '**/api/v1/station-device/status',
    (route) => void route.fulfill(json({ state: 'waiting', station_name: "Quartermaster's office" }))
  );
  await page.route(
    '**/api/v1/station-device/sign-in-code',
    (route) => void route.fulfill(json({ code: 'e2e-code', refresh_in: 30 }))
  );
  await page.goto('/station/home');
  await page.evaluate(() => localStorage.setItem('station_device', '1'));
  await expect(page.getByRole('heading', { name: 'Welcome, Alex' })).toBeVisible();
  // Settled, so that what finds out is the screen's own check and not a
  // request left over from opening the page.
  await page.waitForLoadState('networkidle');

  for (const url of ['**/api/v1/auth/session-settings', '**/api/v1/auth/refresh', '**/api/v1/auth/me']) {
    await page.route(url, (route) => void route.fulfill({ ...json({ detail: 'Not signed in' }), status: 401 }));
  }
  await expect(page.getByRole('img', { name: 'Sign-in code' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Alex')).toHaveCount(0);
});

test('the Wi-Fi sign-in page opens over the station and closes when the connection returns', async ({
  page,
  context,
}) => {
  let connected = false;
  await mockApi(page);
  await context.route(
    'http://network-test.debian.org/**',
    (route) => void route.fulfill({ contentType: 'text/html', body: '<h1>Guest Wi-Fi: accept the terms</h1>' })
  );
  await page.route('**/api/v1/station-device/status', (route) =>
    connected ? route.fulfill(json({ state: 'waiting', station_name: 'Meeting hall' })) : route.abort()
  );
  await page.route(
    '**/api/v1/station-device/sign-in-code',
    (route) => void route.fulfill(json({ code: 'e2e-code', refresh_in: 30 }))
  );
  await page.goto('/station');
  await expect(page.getByRole('heading', { name: 'Not connected' })).toBeVisible();
  await expect(page.getByRole('img')).toHaveCount(0);

  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Connect to Wi-Fi' }).click();
  const portal = await opened;
  await expect(portal.getByRole('heading', { name: /accept the terms/ })).toBeVisible();
  // A hostile network's page tries every window it can reach.
  await portal.evaluate(() => {
    const opener = window.opener as Window | null;
    for (const target of [opener, opener?.top, opener?.parent]) {
      try {
        if (target) target.location.href = 'http://network-test.debian.org/copy';
      } catch {
        // Refused, as it should be.
      }
    }
  });
  await portal.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/station$/);
  expect(page.frames().map((frame) => frame.url())).not.toContain('http://network-test.debian.org/copy');

  const closed = portal.waitForEvent('close');
  connected = true;
  await closed;
  await expect(page.getByRole('img', { name: 'Sign-in code' })).toBeVisible();
});

test('setting the browser up as a station clears the tabs left open in it', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/account');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();

  // Setup done in a second tab: the server now knows this browser as a station.
  const setup = await context.newPage();
  await mockApi(setup);
  for (const tab of [page, setup]) {
    await tab.route(
      '**/api/v1/station-device/status',
      (route) => void route.fulfill(json({ state: 'waiting', station_name: 'Meeting hall' }))
    );
    await tab.route(
      '**/api/v1/station-device/sign-in-code',
      (route) => void route.fulfill(json({ code: 'e2e-code', refresh_in: 30 }))
    );
  }
  await setup.addInitScript(() => localStorage.removeItem('has_session'));
  await setup.goto('/station');
  await expect(setup.getByRole('img', { name: 'Sign-in code' })).toBeVisible();

  await expect(page).toHaveURL(/\/station$/);
});

for (const viewport of [
  { name: 'phone-width screen', width: 390, height: 844 },
  { name: '7-inch touchscreen', width: 800, height: 480 },
  { name: 'monitor', width: 1280, height: 800 },
]) {
  test(`a card and PIN open the station: ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockApi(page);
    await page.route(
      '**/api/v1/station-device/status',
      (route) =>
        void route.fulfill(json({ state: 'waiting', station_name: "Quartermaster's office", card_sign_in: true }))
    );
    await page.route(
      '**/api/v1/station-device/sign-in-code',
      (route) => void route.fulfill(json({ code: 'e2e-code', refresh_in: 30 }))
    );
    let sent: unknown;
    await page.route('**/api/v1/station-device/card-sign-in', async (route) => {
      sent = route.request().postDataJSON();
      await page.route('**/api/v1/auth/me', (me) => void me.fulfill(json(STATION_USER)));
      await route.fulfill(json({ user: STATION_USER, return_path: null }));
    });
    await page.goto('/station');
    const useCard = page.getByRole('button', { name: 'Use my card instead' });
    await expect(useCard).toBeInViewport({ ratio: 1 });
    await useCard.click();
    await expect(page.getByRole('heading', { name: 'Scan or tap your ID card' })).toBeVisible();

    await readCode(page, 'MB-23456789AB');
    await expect(page.getByRole('heading', { name: 'Enter your PIN' })).toBeInViewport({ ratio: 1 });
    // Every key within reach without scrolling, and big enough to hit.
    for (const key of await page.getByRole('group', { name: 'PIN pad' }).getByRole('button').all()) {
      await expect(key).toBeInViewport({ ratio: 1 });
      const box = await key.boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
    for (const digit of '482913') await page.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome, Alex' })).toBeVisible();
    expect(sent).toEqual({ card: 'MB-23456789AB', pin: '482913' });
  });
}
