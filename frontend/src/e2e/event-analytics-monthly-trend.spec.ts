import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

const PERMISSIONS = [...TEST_USER.permissions, 'analytics.view'];

// Three and four events, beside a quiet month. The bars must keep the 3:4
// difference: each bar's height is a share of the space set aside for bars,
// not of a column that also holds the count above it and the two-line date
// below, where the taller requests were shrunk to the same height.
const ANALYTICS_SUMMARY = {
  total_events: 8,
  total_rsvps: 40,
  total_checked_in: 31,
  avg_attendance_rate: 0.78,
  check_in_rate: 0.77,
  avg_checkin_minutes_before: 9,
  event_type_distribution: [{ event_type: 'training', count: 8 }],
  monthly_event_counts: [
    { month: '2026-01', count: 3 },
    { month: '2026-02', count: 4 },
    { month: '2026-03', count: 1 },
  ],
  top_events: [],
};

test.describe('Event analytics — monthly event trend', () => {
  test('bars keep the ratio between months, with both label lines showing', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, { permissions: PERMISSIONS });
    await page.route('**/api/v1/events/analytics/summary**', (route) => {
      void route.fulfill(json(ANALYTICS_SUMMARY));
    });
    await page.goto('/events/analytics');

    const chart = page.getByRole('region', { name: 'Monthly event trend chart' });
    const january = chart.locator('[title="Jan 2026: 3 events"]');
    const february = chart.locator('[title="Feb 2026: 4 events"]');
    await february.waitFor();

    const jan = await january.boundingBox();
    const feb = await february.boundingBox();
    expect(jan).not.toBeNull();
    expect(feb).not.toBeNull();
    expect((jan?.height ?? 0) / (feb?.height ?? 1)).toBeCloseTo(0.75, 1);

    for (const text of ['Jan', 'Feb', 'Mar']) await expect(chart.getByText(text, { exact: true })).toBeVisible();
    await expect(chart.getByText('2026', { exact: true })).toHaveCount(3);
    for (const count of ['3', '4']) await expect(chart.getByText(count, { exact: true })).toBeVisible();
  });
});
