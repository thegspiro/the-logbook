import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief guide, Chapter 3 — Events › Attendance Trends (the page the
 * script calls Event Analytics), on a landscape tablet.
 *
 * The summary is worked out from the invented events below by the rules
 * `EventService.get_analytics_summary` states: every RSVP counts toward Total
 * RSVPs and the check-in rate; the average attendance rate is the mean of each
 * ended event's checked-in share of its Going; top events are those with
 * anyone Going, by check-ins, ten at most. The response is snake_case, as the
 * events schemas serialize it.
 */

const SCREEN = { width: 1180, height: 820 };
const PERMISSIONS = [...TEST_USER.permissions, 'analytics.view', 'events.manage'];

// title, type, days from today (negative is past), going, checked in, other RSVPs
type EventRow = [string, string, number, number, number, number];

const EVENTS: EventRow[] = [
  ['Station 1 Business Meeting', 'business_meeting', -330, 24, 19, 3],
  ['Pump Operations Drill', 'training', -316, 16, 14, 2],
  ['Pancake Breakfast', 'fundraiser', -296, 22, 20, 4],
  ['Station 1 Business Meeting', 'business_meeting', -268, 23, 17, 2],
  ['Hose Testing', 'training', -255, 12, 11, 1],
  ['Station 1 Business Meeting', 'business_meeting', -240, 25, 18, 4],
  ['Fire Prevention Open House', 'public_education', -210, 18, 15, 5],
  ['Ladder Drill', 'training', -196, 15, 12, 3],
  ['Station 1 Business Meeting', 'business_meeting', -177, 24, 16, 3],
  ['Summer Cookout', 'social', -160, 30, 21, 6],
  ['Vehicle Extrication Drill', 'training', -133, 17, 15, 2],
  ['Station 1 Business Meeting', 'business_meeting', -121, 24, 20, 2],
  ['Smoke Alarm Canvass', 'public_education', -102, 10, 8, 2],
  ['Live Burn Training', 'training', -88, 20, 19, 1],
  ['Station 1 Business Meeting', 'business_meeting', -64, 25, 19, 3],
  ['Boot Drive', 'fundraiser', -49, 14, 9, 3],
  ['Awards Banquet', 'ceremony', -33, 34, 31, 5],
  ['Search and Rescue Drill', 'training', -19, 18, 16, 2],
  ['Station 1 Business Meeting', 'business_meeting', -6, 24, 21, 2],
  ['Holiday Toy Drive', 'fundraiser', 6, 19, 0, 4],
];

const startOf = (row: EventRow) => zoned(zoneDay(row[2]), row[1] === 'business_meeting' ? 19 : 9, 0);

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

function summary(from: string | null, to: string | null) {
  const events = EVENTS.filter((row) => {
    const key = dayKey(zoneDay(row[2]));
    return (from === null || key >= from) && (to === null || key <= to);
  });
  const rsvps = events.reduce((sum, row) => sum + row[3] + row[5], 0);
  const checkedIn = events.reduce((sum, row) => sum + row[4], 0);
  const ended = events.filter((row) => row[2] < 0 && row[3] > 0);
  const avg = ended.length ? ended.reduce((sum, row) => sum + row[4] / row[3], 0) / ended.length : 0;

  const byType = new Map<string, number>();
  const byMonth = new Map<string, number>();
  for (const row of events) {
    byType.set(row[1], (byType.get(row[1]) ?? 0) + 1);
    const month = dayKey(zoneDay(row[2])).slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
  }

  const top = events
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row[3] > 0)
    .sort((a, b) => b.row[4] - a.row[4])
    .slice(0, 10)
    .map(({ row, index }) => ({
      event_id: `ev-${index}`,
      title: row[0],
      event_type: row[1],
      start_datetime: startOf(row).toISOString(),
      going_count: row[3],
      checked_in_count: row[4],
      attendance_rate: round4(row[4] / row[3]),
    }));

  return {
    total_events: events.length,
    total_rsvps: rsvps,
    total_checked_in: checkedIn,
    avg_attendance_rate: round4(avg),
    check_in_rate: rsvps ? round4(checkedIn / rsvps) : 0,
    avg_checkin_minutes_before: 11.4,
    event_type_distribution: [...byType.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([event_type, count]) => ({ event_type, count })),
    monthly_event_counts: [...byMonth.entries()].sort().map(([month, count]) => ({ month, count })),
    top_events: top,
  };
}

async function mock(page: Page, asked: (string | null)[][]) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/events/analytics/summary**', (route: Route) => {
    const params = new URL(route.request().url()).searchParams;
    const range = [params.get('start_date'), params.get('end_date')];
    asked.push(range);
    return json(route, summary(range[0] ?? null, range[1] ?? null));
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-11-analytics', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  const asked: (string | null)[][] = [];
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, asked);
  await page.goto('/events/analytics');

  const main = page.getByRole('main');
  const all = summary(null, null);
  await expect(main.getByRole('heading', { name: 'Attendance Trends' })).toBeVisible();
  await expect(main.getByText('Total Events')).toBeVisible();
  await settle(page);

  await recordShots(page, '04-chief-11-analytics', async (shot) => {
    await shot('cards', async () => {
      await expect(main.getByText(String(all.total_events), { exact: true }).first()).toBeVisible();
      await expect(main.getByText('Check-in Rate', { exact: true })).toBeVisible();
    });

    await shot('types', async () => {
      const heading = main.getByRole('heading', { name: 'Event Type Distribution' });
      await expect(main.getByRole('heading', { name: 'Monthly Event Trend' })).toBeVisible();
      await centre(page, heading);
    });

    await shot('top', async () => {
      const table = main.getByRole('region', { name: 'Top events by attendance' });
      const rows = table.locator('tbody tr');
      await expect(rows).toHaveCount(10);
      await expect(rows.first()).toContainText('Awards Banquet');
      await centre(page, table);
    });

    await shot('rule', async () => {
      const awards = main
        .getByRole('region', { name: 'Top events by attendance' })
        .getByRole('row')
        .filter({ hasText: 'Awards Banquet' });
      await expect(awards).toContainText('91%');
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await settle(page);
    });

    await shot('period', async () => {
      await tap(page, main.getByRole('button', { name: 'Presets' }));
      await tap(page, page.getByRole('menuitem', { name: 'Last 90 days' }));
      await expect.poll(() => asked.at(-1)?.[0] ?? null).not.toBeNull();
      const recent = summary(asked.at(-1)?.[0] ?? null, asked.at(-1)?.[1] ?? null);
      expect(recent.total_events).toBeLessThan(all.total_events);
      await expect(main.getByText(String(recent.total_rsvps), { exact: true }).first()).toBeVisible();
      await settle(page);
    });
  });
});
