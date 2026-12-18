import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle } from '../../lib/recorder';
import { KARA, PERMISSIONS, SCREEN, CPR, filed, mock } from '../05-officer-05-bookends/officer';

/**
 * Training Officer Part 2, Chapter 1 — "Where We Left Off", on a landscape
 * tablet.
 *
 * The cold open over the Compliance Matrix queue as Part 1 leaves it (the
 * data of 05-officer-05-bookends): worst first, with Kara Smithers open at
 * the top, six of twenty-four hours and a CPR certificate lapsed forty-one
 * days ago, then the groups below. Nothing is changed. Every name, date and
 * number is invented; the dates are relative to the render day.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-00-cold-open', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/training/admin?page=dashboard&tab=compliance');

  const main = page.getByRole('main');
  const queue = main.getByRole('navigation', { name: 'Compliance queue' });
  await queue.waitFor({ timeout: 15_000 });
  await settle(page);
  const kara = main.getByRole('heading', { level: 3, name: filed(KARA) });
  await expect(kara).toBeVisible();

  await recordShots(page, '16-training-00-cold-open', async (shot) => {
    await shot('cold', async () => {
      await centre(page, queue);
      await page.waitForTimeout(1500);
    });
    await shot('member', async () => {
      await centre(page, kara);
      await expect(main.getByText(/^6 of 24/).first()).toBeVisible();
      await expect(main.getByText(CPR).first()).toBeVisible();
      await page.waitForTimeout(2500);
    });
    await shot('proof', async () => {
      await page.waitForTimeout(800);
    });
    await shot('three', async () => {
      await centre(page, queue);
      await page.waitForTimeout(1500);
    });
    await shot('routine', async () => {
      await page.waitForTimeout(800);
    });
    await shot('part1', async () => {
      await centre(page, kara);
      await page.waitForTimeout(800);
    });
  });
});
