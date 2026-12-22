import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, choose, offCamera, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  DREW,
  Department,
  JAMIE,
  JORDAN,
  RILEY,
  ROOM,
  SAM,
  TAYLOR,
  VIEW,
  eventTab,
  going,
  nameOf,
  nextWeekday,
  on,
  openEvent,
  scene,
  toast,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 7: "Let Somebody Else Run the Door", on a
 * landscape tablet.
 *
 * Three events on one Saturday, then Transfer event on the car seat check, one
 * date of a series: Jordan runs this one, Riley is the alternate. The same
 * event as Jordan sees it on the night, with check-in open: Check In, the QR
 * code and the attendance list, no Edit and no Finalize Attendance, and no
 * check-in on Jordan's own row. Last, Taylor's side after it ends, where
 * Finalize Attendance is.
 */

const ID = '19-events-07-organizers';
const NOW = on(0, 10);
const SATURDAY = nextWeekday(6, 4);
const seats = scene('evt-seats', 'Car Seat Check', 'public_education', on(SATURDAY, 9), 3, {
  where: BAY,
  rows: going(JORDAN, RILEY, SAM, DREW, JAMIE),
  extra: {
    requires_rsvp: true,
    is_recurring: true,
    recurrence_pattern: 'monthly_weekday',
  },
});
const dept = new Department(NOW, [
  scene('evt-pancake', 'Pancake Breakfast', 'fundraiser', on(SATURDAY, 8), 3),
  seats,
  scene('evt-cpr', 'CPR Class', 'public_education', on(SATURDAY, 13), 3, {
    where: ROOM,
  }),
  scene('evt-ladder', 'Hose and Ladder Drill', 'training', on(nextWeekday(4, 9), 19), 2, { where: BAY }),
]);

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, '/events');
  await main.getByText('Pancake Breakfast').first().waitFor();
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(700);
        await tap(page, main.getByRole('button', { name: 'Calendar view' }));
        await centre(page, main.getByText('CPR Class').first());
      },
      () => openEvent(page, seats)
    );

    const dialog = page.getByRole('dialog', { name: 'Transfer Event' });
    await shot('transfer', async () => {
      const link = main
        .getByRole('button', { name: 'Transfer event' })
        .or(main.getByRole('link', { name: 'Transfer event' }));
      await centre(page, link);
      await page.waitForTimeout(1200);
      await tap(page, link);
      await dialog.waitFor();
      await choose(page, dialog.locator('#transfer-organizer'), JORDAN.id);
      await page.waitForTimeout(500);
      await choose(page, dialog.locator('#transfer-alternate'), RILEY.id);
    });

    await shot(
      'told',
      async () => {
        await page.waitForTimeout(1800);
        await tap(page, dialog.getByRole('radio', { name: 'This event only' }));
        await page.waitForTimeout(1200);
        await tap(page, dialog.getByRole('button', { name: 'Transfer', exact: true }));
        await toast(page, 'Event transferred').waitFor();
        expect(dept.sent('POST evt-seats/transfer')).toEqual([
          {
            organizer_id: JORDAN.id,
            alternate_organizer_id: RILEY.id,
            scope: 'this',
          },
        ]);
      },
      async () => {
        // The event itself, on Jordan's tablet.
        await dept.at(page, on(SATURDAY, 8, 50));
        dept.as('organizer', JORDAN);
        const sam = seats.rows.find((r) => r.p === SAM);
        if (sam) sam.inAt = on(SATURDAY, 8, 44);
        await openEvent(page, seats);
      }
    );

    await shot('can-do', async () => {
      await page.waitForTimeout(1200);
      const code = main.getByRole('button', {
        name: 'View QR Code',
        exact: true,
      });
      await expect(code).toBeVisible();
      await code.hover();
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('button', { name: 'Check In', exact: true }).first());
      const list = page.getByRole('dialog', { name: 'Check In Members' });
      await tap(page, list.getByRole('button', { name: `Check in ${nameOf(DREW)}` }));
      await expect.poll(() => dept.sent('POST evt-seats/check-in')).toEqual([{ user_id: DREW.id }]);
      await page.waitForTimeout(700);
      await tap(page, list.getByRole('button', { name: 'Done', exact: true }));
    });

    await shot('not-self', async () => {
      await tap(page, eventTab(page, /^Attendance/));
      await expect(main.getByRole('button', { name: `Check in ${nameOf(RILEY)}` })).toBeVisible();
      await expect(main.getByRole('button', { name: `Check in ${nameOf(JORDAN)}` })).toHaveCount(0);
      const own = main.getByRole('listitem').filter({ hasText: nameOf(JORDAN) });
      await centre(page, own);
      await own.hover();
    });

    await shot('stays', async () => {
      for (const name of ['Edit', 'Finalize Attendance', 'Cancel Event']) {
        await expect(main.getByRole('button', { name, exact: true })).toHaveCount(0);
      }
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(5500);
      await offCamera(async () => {
        await dept.at(page, on(SATURDAY, 14));
        dept.as('manager', TAYLOR);
        for (const r of seats.rows) r.inAt ??= on(SATURDAY, 8, 55);
        await openEvent(page, seats);
      });
      const finalize = main.getByRole('button', {
        name: 'Finalize Attendance',
        exact: true,
      });
      await expect(finalize).toBeVisible();
      await finalize.hover();
    });
  });
});
