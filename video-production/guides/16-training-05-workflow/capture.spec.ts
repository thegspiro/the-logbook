import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { TRAUMA_ITEM } from '../15-skills-01-sheet/skills';
import {
  DASHBOARD_URL,
  KARA,
  PERMISSIONS,
  RILEY,
  SCORECARD,
  SCREEN,
  CPR,
  filed,
  full,
  mock,
} from '../05-officer-05-bookends/officer';

/**
 * Training Officer Part 2, Chapter 4 — "The Training Officer's Workflow", on
 * a landscape tablet.
 *
 * The weekly, before- and after-event, monthly and quarterly routine, played
 * over the screens each step uses, with the data of 05-officer-05-bookends:
 * Training Administration's Overview (an expiring CPR certificate asserted)
 * and its areas, the Skills Testing templates, an accepted skills test
 * scorecard, the Compliance Matrix queue and Program Management › Reports.
 * Nothing is changed. Every name, date and number is invented; the
 * dashboard's dates are relative to the render day.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-05-workflow', async ({ page }) => {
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
  await page.goto(DASHBOARD_URL);

  const main = page.getByRole('main');
  const widget = (title: string) => main.getByRole('link', { name: new RegExp(`^${title}`) });
  const compliance = widget('Department Compliance');
  const upcoming = widget('Upcoming Expirations');
  const areas = main.getByRole('tablist', { name: 'Training admin areas' });
  await compliance.waitFor({ timeout: 15_000 });
  await settle(page);
  await expect(upcoming).toContainText(`${full(RILEY)} · ${CPR}`);

  await recordShots(page, '16-training-05-workflow', async (shot) => {
    // ── Weekly ──
    await shot('intro', async () => {
      await centre(page, compliance);
      await page.waitForTimeout(1000);
    });
    await shot('weekly', async () => {
      await centre(page, upcoming);
      await page.waitForTimeout(2000);
    });
    await shot(
      'review',
      async () => {
        await centre(page, areas);
        await page.waitForTimeout(3000);
      },
      async () => {
        await page.goto('/training/skills-testing');
        await main.getByRole('button', { name: new RegExp(`^${TRAUMA_ITEM.name}`) }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Before and after training events ──
    await shot(
      'before',
      async () => {
        await centre(page, main.getByRole('button', { name: new RegExp(`^${TRAUMA_ITEM.name}`) }));
        await page.waitForTimeout(2500);
      },
      async () => {
        await page.goto(`/training/skills-testing/test/${SCORECARD.id}`);
        await main.getByRole('heading', { name: `${TRAUMA_ITEM.name} result` }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot('after', async () => {
      await expect(main.getByText(/^Passed/).first()).toBeVisible();
      await page.waitForTimeout(2500);
    });
    await shot(
      'scored',
      async () => {
        await centre(page, main.getByText('Controls major bleeding within 60 seconds'));
        await page.waitForTimeout(2000);
        await centre(page, main.getByText(/^Accepted .* by Alex Tester\./));
      },
      async () => {
        await page.goto(DASHBOARD_URL);
        await compliance.waitFor({ timeout: 15_000 });
        await tap(page, main.getByRole('tab', { name: /^Compliance Matrix/ }));
        await main.getByRole('navigation', { name: 'Compliance queue' }).waitFor();
        await settle(page);
      }
    );

    // ── Monthly ──
    await shot(
      'monthly',
      async () => {
        await expect(main.getByRole('heading', { level: 3, name: filed(KARA) })).toBeVisible();
        await centre(page, main.getByRole('navigation', { name: 'Compliance queue' }));
        await page.waitForTimeout(3000);
        await centre(page, main.getByRole('heading', { level: 3, name: filed(KARA) }));
      },
      async () => {
        await page.goto('/training/admin?page=enhancements&tab=reports');
        await main.getByRole('heading', { name: 'Reports & Analytics' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Quarterly ──
    await shot('quarterly', async () => {
      await centre(page, main.getByRole('button', { name: /^Compliance Report/ }));
      await page.waitForTimeout(3000);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(1000);
    });
  });
});
