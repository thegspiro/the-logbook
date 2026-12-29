import { expect, test, type Locator, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ID, NO_TIME, SCREEN, mock, state } from './events';

/**
 * Training Officer Part 2, Chapter 4 — "Training Events", on a landscape
 * tablet.
 *
 * Last night's "Monday Night Drill: Search and Rescue" is a Training event
 * that has ended with twelve members checked in and attendance still open.
 * The officer reads its Training details card, then selects Finalize
 * Attendance and confirms (the POST to finalize-attendance is asserted); the
 * toasts report eleven training records completed and name the one member
 * with no time to credit. Then Edit training details opens the training form
 * on Training Info, locked except Counts toward attendance; the officer ticks
 * the Drill Attendance requirement, steps through to Review and saves (the
 * PATCH is asserted to carry only the attendance links in training_details),
 * and the event page shows the link and the Counts toward attendance badge.
 * Every name, course and number is invented. Responses are snake_case, as the
 * event and training session schemas are.
 */

/** Rest the (unseen) pointer on a toast: react-hot-toast holds every toast while one is hovered. */
async function holdToast(page: Page, toast: Locator) {
  const box = await toast.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-01-events', async ({ page }) => {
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
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await page.goto(`/events/${ID}`);

  const main = page.getByRole('main');
  const finalize = main.getByRole('button', { name: 'Finalize Attendance' });
  await finalize.waitFor({ timeout: 15_000 });
  const card = main
    .locator('div.card', { has: page.getByRole('heading', { name: 'Training details', exact: true }) })
    .last();
  await card.getByText('SAR-210 - Primary and Secondary Search').waitFor();
  await settle(page);

  await recordShots(page, '16-training-01-events', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(800);
    });
    await shot('card', async () => {
      await centre(page, card);
      await card.getByText('Annual Training Hours').waitFor();
    });
    await shot('finalize', async () => {
      await tap(page, finalize);
      await page
        .getByRole('dialog')
        .getByText(/writes a training record for each checked-in member/)
        .waitFor();
    });
    await shot('dialog', async () => {
      await page
        .getByRole('dialog')
        .getByText(/time comes from Edit Times first/)
        .waitFor();
      await page.waitForTimeout(600);
    });
    await shot('records', async () => {
      await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Finalize and close' }));
      await expect.poll(() => state.finalizes).toBe(1);
      const done = page.getByText('Attendance finalized. 11 training records completed');
      await done.waitFor();
      await holdToast(page, done);
    });
    await shot('uncredited', async () => {
      const missed = page.getByText(new RegExp(`^No time to credit for: ${NO_TIME} `));
      await missed.waitFor();
      await holdToast(page, missed);
      await page.waitForTimeout(600);
    });
    await shot('edit', async () => {
      // An error notice stays until it is closed, and would cover the rest of the guide.
      await tap(page, page.getByRole('button', { name: 'Close this notice' }));
      await card.getByText(/Attendance is finalized/).waitFor();
      const edit = card.getByRole('link', { name: 'Edit training details' });
      await centre(page, edit);
      await tap(page, edit);
      await page.waitForURL(`**/events/${ID}/edit?step=training`);
      await main.getByRole('heading', { name: /Training Information/ }).waitFor();
      await settle(page);
      await main.getByText('Locked except Counts toward attendance').waitFor();
    });
    await shot('tick', async () => {
      const counts = main.getByRole('group', { name: 'Counts toward attendance' });
      await centre(page, counts);
      const drill = counts.getByRole('checkbox', { name: 'Drill Attendance (60%)' });
      await tap(page, drill);
      await expect(drill).toBeChecked();
      await centre(page, counts.getByText(/Saving re-grades this session/));
    });
    await shot('save', async () => {
      await tap(page, main.getByRole('button', { name: 'Next', exact: true }));
      await main.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Next', exact: true }));
      const save = main.getByRole('button', { name: 'Save Changes' });
      await save.waitFor();
      await settle(page);
      await tap(page, save);
      await expect.poll(() => state.patches.length).toBe(1);
      expect(state.patches[0]?.training_details).toEqual({ attendance_requirement_ids: ['req-drill'] });
      await page.waitForURL(`**/events/${ID}`);
      await card.getByText('Drill Attendance (60%)').waitFor();
      await settle(page);
      await centre(page, card.getByText('Drill Attendance (60%)'));
      await page.waitForTimeout(1500);
      // The header's badge comes first in the page; the card's heading of the same words after it.
      await centre(page, main.getByText('Counts toward attendance', { exact: true }).first());
    });
  });
});
