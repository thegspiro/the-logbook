import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../../guides/15-skills-01-sheet/skills';
import { TESTS } from '../../guides/15-skills-09-member/results';

/**
 * Short 15F — "Why Your Old Test Says Seven Hours".
 *
 * On a phone, a member reads two of their trauma results. One completed
 * before August 2026 carries the wall-clock time the old code recorded,
 * 09:00 to 16:00, which reads 420:00 (asserted). One completed since carries
 * the stopwatch reading, 9:41 (asserted), which is what
 * `resolve_elapsed_seconds` now prefers. Every name and number is invented.
 */

const [official] = TESTS;
const OLD = {
  ...official,
  id: 't-old',
  started_at: '2026-06-04T13:00:00Z',
  completed_at: '2026-06-04T20:00:00Z',
  validated_at: '2026-06-04T21:00:00Z',
  elapsed_seconds: 7 * 60 * 60,
};
const NEW = {
  ...official,
  id: 't-new',
  started_at: '2027-03-09T13:00:00Z',
  completed_at: '2027-03-09T20:00:00Z',
  elapsed_seconds: 9 * 60 + 41,
};

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const path = new URL(route.request().url()).pathname.slice(base.length);
      const found = [OLD, NEW].find((t) => path === `/tests/${t.id}`);
      if (found) return json(route, found);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15f-seven-hours', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: ['training.view'] });
  await mock(page);

  const main = page.getByRole('main');
  const total = main.getByText('Total time').locator('xpath=../..');
  const open = async (id: string) => {
    await page.goto(`/training/my-skill-tests/${id}`);
    await total.waitFor();
    await settle(page);
  };
  await open(OLD.id);
  await expect(total).toContainText('420:00');

  await recordShots(page, '15f-seven-hours', async (shot) => {
    await shot('hook', async () => {
      await centre(page, total);
      await page.waitForTimeout(1000);
    });
    await shot('why', async () => {
      await centre(page, main.getByText('Completed', { exact: true }).last());
      await page.waitForTimeout(1500);
      await offCamera(() => open(NEW.id));
    });
    await shot('fixed', async () => {
      await expect(total).toContainText('9:41');
      await centre(page, total);
      await page.waitForTimeout(1500);
      await offCamera(() => open(OLD.id));
    });
    await shot('check', async () => {
      await expect(total).toContainText('420:00');
      await centre(page, total);
    });
  });
});
