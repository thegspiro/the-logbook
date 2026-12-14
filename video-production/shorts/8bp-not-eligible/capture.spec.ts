import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 8BP — "'Not Eligible' Before You Tap".
 *
 * On a phone, an ordinary member's dashboard, Next 30 Days: two open shifts. The dashboard asks
 * `/scheduling/eligibility/positions/bulk` about every open shift it shows
 * (Dashboard.tsx), and Rescue 1's answer is an empty list — it wants a
 * technical rescue seat this member does not hold — so that row reads Not
 * eligible in place of Sign Up. Engine 1's Sign Up opens the position picker
 * with the seats the member is cleared for.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ymd = (offset: number) => zoneDay(offset).toISOString().slice(0, 10);

const shift = (id: string, offset: number, start: string, end: string, apparatus: string, extra = {}) => ({
  id,
  organization_id: 'org-1',
  shift_date: ymd(offset),
  start_time: start,
  end_time: end,
  apparatus_name: apparatus,
  shift_officer_name: null,
  ...extra,
});

// None of the member's own: a phone shows the first two rows of Next 30 Days
// and folds the rest, and both open shifts should be on screen.
const MY_SHIFTS: ReturnType<typeof shift>[] = [];
const OPEN_SHIFTS = [
  shift('s-open-engine', 3, '07:00', '19:00', 'Engine 1', { min_staffing: 4, attendee_count: 2 }),
  shift('s-open-rescue', 5, '19:00', '07:00', 'Rescue 1', { min_staffing: 3, attendee_count: 1 }),
];

async function mockShifts(page: Page) {
  await page.route('**/api/v1/scheduling/my-shifts**', (route) =>
    json(route, { shifts: MY_SHIFTS, total: MY_SHIFTS.length })
  );
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, OPEN_SHIFTS));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/bulk')) {
      const ids = (url.searchParams.get('shift_ids') ?? '').split(',').filter(Boolean);
      return json(
        route,
        Object.fromEntries(ids.map((id) => [id, id === 's-open-rescue' ? [] : ['firefighter', 'driver']]))
      );
    }
    return json(route, { positions: ['firefighter', 'driver'], is_excluded: false });
  });
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 24, shifts: 2, calls: 5 }, months: [], years: [], all_time: { hours: 640 } })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8bp-not-eligible', async ({ page }) => {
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
  await signIn(page, { permissions: ['scheduling.view', 'events.view'] });
  await mockShifts(page);
  await page.goto('/dashboard');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const row = (apparatus: string) => seen(page.locator('li').filter({ hasText: apparatus }).last());

  await recordShots(page, '8bp-not-eligible', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await centre(page, seen(page.getByText('Next 30 Days')));
      await row('Rescue 1').getByText('Not eligible').waitFor();
      await centre(page, row('Rescue 1'));
    });
    await shot('instead', async () => {
      await page.waitForTimeout(500);
    });
    await shot('positions', async () => {
      const signUp = row('Engine 1').getByRole('button', { name: /Sign Up/ });
      await tap(page, signUp);
      await seen(page.getByRole('combobox', { name: 'Position for this shift' })).waitFor();
      await page.waitForTimeout(400);
      await centre(page, seen(page.getByRole('combobox', { name: 'Position for this shift' })));
    });
    await shot('ask', async () => {
      await centre(page, row('Rescue 1'));
    });
  });
});
