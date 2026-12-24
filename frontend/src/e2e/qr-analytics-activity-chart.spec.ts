import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

// Each bar's height is a percentage, which needs a parent with a height of its
// own. In a column sized by its content every bar resolved to 0px and the
// chart drew nothing; jsdom does no layout, so only a browser can tell.
test('Activity by Hour draws a bar for each busy hour, in proportion', async ({ page }) => {
  await signIn(page, { permissions: [...TEST_USER.permissions, 'analytics.view'] });
  await page.route(
    '**/api/v1/analytics/metrics**',
    (route) =>
      void route.fulfill(
        json({
          total_scans: 60,
          successful_check_ins: 58,
          failed_check_ins: 2,
          success_rate: 96.7,
          avg_time_to_check_in: 12,
          device_breakdown: { mobile: 60 },
          error_breakdown: { closed: 2 },
          hourly_activity: Array.from({ length: 24 }, (_, hour) => ({
            hour,
            count: hour === 18 ? 40 : hour === 19 ? 20 : 0,
          })),
        })
      )
  );
  await page.goto('/admin/analytics');

  const heightOf = async (title: string) => (await page.getByTitle(title, { exact: true }).boundingBox())?.height ?? 0;
  await expect(page.getByLabel('Activity by hour')).toBeVisible();
  await expect.poll(() => heightOf('18:00: 40')).toBeGreaterThan(100);
  const ratio = (await heightOf('19:00: 20')) / (await heightOf('18:00: 40'));
  expect(ratio).toBeCloseTo(0.5, 1);
});
