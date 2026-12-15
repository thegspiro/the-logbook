import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { PERMISSIONS, ZELLE, order, product, storefront, variant } from '../../guides/13-store-01-setup/store';

/**
 * Short 13b — "Why There's No Zelle Button" (The Department Store, Chapter 5,
 * Paying).
 *
 * On a phone, from the member's seat: My Orders with ORD-2027-0042 owing
 * $56.18. The Venmo and Cash App lines are buttons; Zelle is a handle with a
 * copy button, which is pressed and the clipboard checked. Pay links point at
 * an `.invalid` host and are never followed; the Zelle handle is on an
 * `example.org` address. Every name, handle and number is invented. The
 * browser clock is fixed at 7:30 PM on Monday, September 13, 2027.
 */

const NOW = zoned(new Date('2027-09-14T00:00:00Z'), 19, 30);

const SHIRT = product('prd-shirt', 'Department Job Shirt', '45.00', {
  requiresVariant: true,
  variants: ['S', 'M', 'L', 'XL'].map((label, i) => variant('prd-shirt', label, i)),
});

const NUMBER = 'ORD-2027-0042';
const MINE = order('ord-42', NUMBER, 'Alex Tester', [
  { product: SHIRT.name, size: 'XL', name: 'GARCIA', price: '53.00' },
]);

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/storefront**', (route) => json(route, storefront([SHIRT])));
  await page.route('**/api/v1/store/orders/mine', (route) => json(route, [MINE]));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13b-no-zelle-button', async ({ page }) => {
  test.setTimeout(300_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockStore(page);
  await page.goto('/store/orders');
  await settle(page);

  const main = page.getByRole('main');
  const card = main.locator('article').filter({ hasText: NUMBER });
  await card.waitFor();
  const copy = card.getByRole('button', { name: `Copy Zelle handle ${ZELLE}` });

  await recordShots(page, '13b-no-zelle-button', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card.getByRole('link', { name: /^Pay \$56\.18 with Venmo/ }));
    });
    await shot('buttons', async () => {
      await centre(page, card.getByRole('link', { name: /with Cash App/ }).first());
    });
    await shot('why', async () => {
      await centre(page, copy);
    });
    await shot('copy', async () => {
      await tap(page, copy);
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(ZELLE);
    });
    await shot('honest', async () => {
      await page.waitForTimeout(800);
    });
  });

  await expect(card.getByRole('link', { name: /Zelle/ })).toHaveCount(0);
});
