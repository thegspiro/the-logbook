import { expect, test, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A row in Next 30 Days names what it is — "Open Shift · Engine 1" — and on a
 * phone that name shares its line with the date column and the row's Sign Up
 * button or status. It was one truncated line, so at 390px the apparatus was
 * the part cut off: "Open Shift …" told the member a seat was open but not on
 * which truck. A two-line clamp is not enough either: at 360px the name takes
 * three. The title and the detail line under it wrap on a phone.
 */

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const openShift = (id: string, offset: number, start: string, end: string, apparatus: string) => ({
  id,
  organization_id: 'org-1',
  shift_date: day(offset),
  start_time: start,
  end_time: end,
  apparatus_name: apparatus,
  shift_officer_name: null,
  min_staffing: 4,
  attendee_count: 2,
});

async function mockTimeline(page: Page) {
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => route.fulfill(json({ shifts: [], total: 0 })));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) =>
    route.fulfill(
      json([
        openShift('s-engine', 3, '07:00', '19:00', 'Engine 1'),
        openShift('s-rescue', 5, '19:00', '07:00', 'Rescue 1'),
      ])
    )
  );
  // Rescue 1 reads "Not eligible"; Engine 1 offers Sign Up.
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
    const url = new URL(route.request().url());
    // Opening Sign Up asks about the one shift, and is answered with a list.
    if (!url.pathname.endsWith('/bulk')) return route.fulfill(json({ positions: ['firefighter'] }));
    const ids = (url.searchParams.get('shift_ids') ?? '').split(',').filter(Boolean);
    return route.fulfill(json(Object.fromEntries(ids.map((id) => [id, id === 's-rescue' ? [] : ['firefighter']]))));
  });
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    route.fulfill(
      json({ current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
    )
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => route.fulfill(json([]))
  );
}

for (const viewport of [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'small phone 360x740', width: 360, height: 740 },
]) {
  test.describe(`Next 30 Days row titles at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('show the whole name of each open shift beside its action', async ({ page }) => {
      await signIn(page, { permissions: ['scheduling.view', 'events.view'] });
      await mockTimeline(page);
      await page.goto('/dashboard');

      const timeline = page.getByRole('region', { name: 'Next 30 Days' });
      await expect(
        timeline
          .getByRole('listitem')
          .filter({ hasText: 'Engine 1' })
          .getByRole('button', { name: /Sign Up/ })
      ).toBeVisible({ timeout: 10000 });
      await expect(timeline.getByText('Not eligible')).toBeVisible();

      for (const title of ['Open Shift · Engine 1', 'Open Shift · Rescue 1', /2 of 4 filled/]) {
        const line = (
          typeof title === 'string' ? timeline.getByText(title, { exact: true }) : timeline.getByText(title)
        ).first();
        await expect(line).toBeVisible();
        const clipped = await line.evaluate((el) => ({
          x: el.scrollWidth - el.clientWidth,
          y: el.scrollHeight - el.clientHeight,
        }));
        expect(clipped.x, `${String(title)} is cut off sideways`).toBeLessThanOrEqual(1);
        expect(clipped.y, `${String(title)} is cut off below`).toBeLessThanOrEqual(1);
      }
    });

    test('a tap on a shift row opens that shift, and Sign Up still signs up', async ({ page }) => {
      await signIn(page, { permissions: ['scheduling.view', 'events.view'] });
      await mockTimeline(page);
      await page.goto('/dashboard');

      const rows = page.getByRole('region', { name: 'Next 30 Days' }).getByRole('listitem');
      const engine = rows.filter({ hasText: 'Engine 1' });
      await engine.getByRole('button', { name: /Sign Up/ }).click();
      await expect(engine.getByRole('combobox', { name: 'Position for this shift' })).toBeVisible();
      await expect(page).toHaveURL(/\/dashboard$/);

      const shiftRequest = page.waitForRequest((request) => request.url().endsWith('/scheduling/shifts/s-rescue'));
      await rows.filter({ hasText: 'Rescue 1' }).getByText('Not eligible').click();
      await shiftRequest;
      await expect(page).toHaveURL(/\/scheduling/);
    });
  });
}
