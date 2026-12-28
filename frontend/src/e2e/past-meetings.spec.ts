import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

/**
 * Confirming a past meeting's attendance, at a phone's width and a laptop's:
 * the roll must fit, and the confirm buttons must stay on screen however long
 * the roll is.
 */

const NAMES = ['Alexandra Ayala-Montgomery', 'Christopher Vandenberghe-Whitfield', 'Ann Ng', 'Ben Diaz'];

const summary = (id: string, date: string) => ({
  id,
  title: 'Business Meeting',
  meeting_type: 'business',
  meeting_date: date,
  state: 'pending',
  present: 10,
  recorded: 60,
  imported: true,
  confirmed_by_name: null,
  confirmed_at: null,
});

const MEETINGS = [summary('m-nov', '2026-11-09'), summary('m-oct', '2026-10-12')];

const members = Array.from({ length: 60 }, (_, i) => ({
  user_id: `user-${i}`,
  name: `${NAMES[i % NAMES.length] ?? ''} ${i}`,
  present: i % 6 === 0,
  excused: i === 1,
  excused_reason: i === 1 ? 'Working a shift' : null,
  joined_after: i > 57,
  excused_by_request: false,
}));

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'laptop', width: 1280, height: 720 },
]) {
  test(`a secretary confirms a past meeting — ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page, { permissions: [...TEST_USER.permissions, 'elections.manage', 'meetings.manage'] });
    const confirmed: unknown[] = [];
    await page.route('**/api/v1/past-meetings**', (route) =>
      route.fulfill(
        json({
          meetings: MEETINGS.slice(confirmed.length),
          total: MEETINGS.length - confirmed.length,
          counts: { pending: MEETINGS.length - confirmed.length, confirmed: confirmed.length, dismissed: 0 },
        })
      )
    );
    await page.route('**/api/v1/past-meetings/*', (route) => {
      const id = route.request().url().split('/').pop();
      const found = MEETINGS.find((m) => m.id === id);
      return found
        ? route.fulfill(json({ ...found, members, may_excuse_self: false, approved: false }))
        : route.fulfill(json({ pending: 2 }));
    });
    await page.route('**/api/v1/past-meetings/*/match-names', (route) =>
      route.fulfill(
        json({
          names: [
            { text: 'A. Ng', match: null, candidates: [{ user_id: 'user-2', name: 'Ann Ng 2' }] },
            { text: 'Ben Diaz 3', match: { user_id: 'user-3', name: 'Ben Diaz 3' }, candidates: [] },
          ],
        })
      )
    );
    await page.route('**/api/v1/past-meetings/*/confirm', (route) => {
      confirmed.push(route.request().postDataJSON());
      return route.fulfill({ status: 204, body: '' });
    });

    await page.goto('/elections/past-meetings');
    await page.getByRole('link', { name: /Check attendance, Monday, November 9/ }).click();
    await expect(page.getByRole('heading', { name: 'Monday, November 9, 2026' })).toBeFocused();

    // Reachable before any scrolling, at the top of a sixty-name roll.
    await expect(page.getByRole('button', { name: 'Confirm and next' })).toBeInViewport({ ratio: 1 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.getByLabel('Members present').fill('A. Ng\nBen Diaz 3');
    await page.getByRole('button', { name: 'Tick these names' }).click();
    await page.getByRole('button', { name: 'A. Ng is Ann Ng 2' }).click();
    await expect(page.getByRole('checkbox', { name: 'Ann Ng 2', exact: true })).toBeChecked();
    await page.getByRole('button', { name: 'Confirm and next' }).click();

    await expect(page.getByRole('heading', { name: 'Monday, October 12, 2026' })).toBeFocused();
    expect(confirmed).toEqual([
      {
        present_user_ids: expect.arrayContaining(['user-0', 'user-2', 'user-3']) as unknown,
        excused: [{ user_id: 'user-1', reason: 'Working a shift' }],
      },
    ]);
  });
}
