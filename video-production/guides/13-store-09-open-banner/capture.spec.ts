import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  ADMIN_PATH,
  PERMISSIONS,
  emptyDashboard,
  metricSettings,
  product,
  settings,
  storefront,
} from '../13-store-01-setup/store';

/**
 * The Department Store, Chapter 1 — "The Ordering Is Open Banner", on a
 * landscape tablet.
 *
 * A store that is always open: one order window with no closing date. The
 * member's store first reads "Year-Round Gear is open" beside a green tick.
 * The quartermaster unticks "Show the 'Ordering is open' banner" in Store
 * Settings and saves (the PUT is asserted to carry it false and nothing else
 * changed). Back on the store, the window card names the window without
 * "is open", and the products can still be ordered: the window, its dates and
 * the store being live are untouched.
 *
 * The storefront mock reads the saved setting, as `get_storefront` does. Every
 * name and price is invented. The browser clock is fixed at 9 AM on Tuesday,
 * September 14, 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-09-14T00:00:00Z'), 9, 0);
const WINDOW = {
  id: 'win-year-round',
  name: 'Year-Round Gear',
  description: 'Always open. Orders go to the vendor on the first of each month.',
  opensAt: null,
  closesAt: null,
  expectedDeliveryDate: null,
  pickupInstructions: 'Pick up at the Station 1 office on drill night.',
};
const PRODUCTS = [
  product('prd-shirt', 'Department Job Shirt', '45.00'),
  product('prd-coin', 'Challenge Coin', '15.00', { category: 'Keepsakes', isTaxable: false }),
];

const state = {
  current: settings({ isEnabled: true }),
  saves: [] as Record<string, unknown>[],
};

async function mockStore(page: Page) {
  // Live: the store is on throughout, and only the banner changes.
  await page.route('**/api/v1/store/dashboard', (route) =>
    json(route, { ...emptyDashboard, isEnabled: true, activeProductCount: PRODUCTS.length })
  );
  await page.route('**/api/v1/admin-hub/storefront/metrics', (route) => json(route, metricSettings));
  await page.route('**/api/v1/store/settings', (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') return json(route, state.current);
    const body = request.postDataJSON() as Record<string, unknown>;
    state.saves.push(body);
    state.current = { ...state.current, ...body };
    return json(route, state.current);
  });
  await page.route('**/api/v1/store/storefront**', (route) =>
    json(
      route,
      storefront(PRODUCTS, {
        window: WINDOW,
        showOpenOrderBanner: state.current.showOpenOrderBanner,
      })
    )
  );
  await page.route('**/api/v1/store/orders/mine', (route) => json(route, []));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-09-open-banner', async ({ page }) => {
  test.setTimeout(600_000);
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockStore(page);
  await page.goto('/store');

  const main = page.getByRole('main');
  const opened = main.getByText(`${WINDOW.name} is open`, { exact: true });
  await expect(opened).toBeVisible();
  await settle(page);
  const banner = main.getByRole('checkbox', { name: /Show the “Ordering is open” banner/ });

  await recordShots(page, '13-store-09-open-banner', async (shot) => {
    await shot(
      'before',
      async () => {
        await centre(page, opened);
        await page.waitForTimeout(2500);
      },
      async () => {
        await page.goto(ADMIN_PATH);
        await tap(page, main.getByRole('tab', { name: /Store Settings/ }));
        await expect(banner).toBeChecked();
        await settle(page);
      }
    );

    await shot(
      'setting',
      async () => {
        await centre(page, banner);
        await page.waitForTimeout(1500);
        await tap(page, banner);
        await expect(banner).not.toBeChecked();
        await page.waitForTimeout(800);
      },
      // The long scroll to Save is off camera: frames taken mid-scroll caught
      // the settings page before it had painted.
      async () => {
        await centre(page, main.getByRole('button', { name: 'Save settings' }));
        await settle(page);
      }
    );

    await shot(
      'save',
      async () => {
        const save = main.getByRole('button', { name: 'Save settings' });
        await centre(page, save);
        await tap(page, save);
        await expect(page.getByText('Store settings saved')).toBeVisible();
        const saved = state.saves.at(-1) ?? {};
        expect(saved.showOpenOrderBanner).toBe(false);
        expect(saved.isEnabled).toBe(true);
        await page.waitForTimeout(1500);
      },
      async () => {
        await page.goto('/store');
        await expect(main.getByText(WINDOW.name, { exact: true })).toBeVisible();
        await settle(page);
      }
    );

    await shot('after', async () => {
      await expect(opened).toHaveCount(0);
      await centre(page, main.getByText(WINDOW.name, { exact: true }));
      await page.waitForTimeout(2500);
    });

    await shot('outro', async () => {
      await expect(main.getByText('Challenge Coin')).toBeVisible();
      await centre(page, main.getByText('Challenge Coin'));
      await page.waitForTimeout(1500);
    });
  });
});
