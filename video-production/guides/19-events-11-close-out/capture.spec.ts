import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  AVERY,
  BAY,
  CASEY,
  DANA,
  DREW,
  Department,
  JORDAN,
  PAT,
  RILEY,
  ROOM,
  SAM,
  SKY,
  VIEW,
  day,
  eventTab,
  going,
  iso,
  more,
  nameOf,
  on,
  openEvent,
  scene,
  toast,
  toastsGone,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 11: "Close It Out So Everyone Gets Credit", on a
 * landscape tablet.
 *
 * Last night's work session: the Attendance tab filtered to Not checked in,
 * Drew recorded through Add a member (with arrival and
 * departure), and Finalize Attendance, after which the row actions are gone.
 * Two other ways to close an event: End Event while one is running, and Record
 * Times on one that ran long. Last, the chief's side, where Reopen Attendance
 * asks for a reason.
 */

const ID = '19-events-11-close-out';
const NOW = on(0, 9);
const here = (r: { p: typeof DANA; at: number }) => ({
  p: r.p,
  status: 'going',
  inAt: on(-1, 18, r.at),
});
const last = scene('evt-last', 'Hose Testing Night', 'other', on(-1, 19), 2, {
  where: BAY,
  rows: [
    ...[
      { p: CASEY, at: 52 },
      { p: DANA, at: 53 },
      { p: JORDAN, at: 55 },
      { p: RILEY, at: 56 },
      { p: SAM, at: 58 },
    ].map(here),
    ...going(DREW),
  ],
  extra: { requires_rsvp: true },
});
const early = scene('evt-early', 'Equipment Inventory', 'other', on(0, 8), 3, {
  where: BAY,
  rows: [JORDAN, SAM, SKY].map((p, i) => ({
    p,
    status: 'going',
    inAt: on(0, 7, 50 + i),
  })),
});
const long = scene('evt-long', 'Officers Meeting', 'business_meeting', on(-2, 19), 2, {
  where: ROOM,
  rows: [CASEY, DANA, PAT, AVERY].map((p, i) => ({
    p,
    status: 'going',
    inAt: on(-2, 18, 50 + i),
  })),
});
const dept = new Department(NOW, [last, early, long]);

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, `/events/${last.id}`);
  await openEvent(page, last);
  const finalize = main.getByRole('button', {
    name: 'Finalize Attendance',
    exact: true,
  });

  await recordShots(page, ID, async (shot) => {
    await shot('why', async () => {
      await page.waitForTimeout(3000);
      await finalize.hover();
    });

    await shot('look', async () => {
      await tap(page, eventTab(page, /^Attendance/));
      await page.waitForTimeout(700);
      await tap(page, main.getByRole('button', { name: 'Not checked in (1)' }));
      await main
        .getByRole('listitem')
        .filter({ hasText: nameOf(DREW) })
        .hover();
    });

    await shot(
      'add',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Check In', exact: true }).first());
        const dialog = page.getByRole('dialog', { name: 'Check In Members' });
        await dialog.waitFor();
        const member = dialog.locator('#late-attendee-member');
        await choose(page, member, DREW.id);
        await choose(page, dialog.getByRole('combobox', { name: 'Arrival time minute' }), '15');
        await page.waitForTimeout(700);
        await tap(page, dialog.getByRole('button', { name: 'Record attendance' }));
        await toast(page, 'recorded as present').waitFor();
        expect(dept.sent(`PATCH evt-last/rsvps/${DREW.id}/override`)[0]).toMatchObject({
          override_check_in_at: iso(on(-1, 19, 15)),
          override_check_out_at: iso(on(-1, 21)),
        });
        await tap(page, dialog.getByRole('button', { name: 'Done', exact: true }));
        await expect(dialog).toBeHidden();
      },
      () => toastsGone(page)
    );

    await shot(
      'finalize',
      async () => {
        await tap(page, finalize);
        const confirm = page.getByRole('dialog', {
          name: 'Finalize attendance?',
        });
        await confirm.waitFor();
        await page.waitForTimeout(2500);
        await tap(page, confirm.getByRole('button', { name: 'Finalize and close' }));
        await toast(page, /^Attendance finalized/).waitFor();
        expect(dept.sent('POST evt-last/finalize-attendance')).toHaveLength(1);
        await expect(finalize).toHaveCount(0);
      },
      async () => {
        await toastsGone(page);
        await dept.at(page, on(0, 10, 15));
        await openEvent(page, early);
      }
    );

    await shot(
      'end-early',
      async () => {
        await tap(page, main.getByRole('button', { name: 'End Event', exact: true }));
        const dialog = page.getByRole('dialog', { name: 'End Event Early' });
        await dialog.waitFor();
        await page.waitForTimeout(4500);
        await tap(page, dialog.getByRole('button', { name: 'End Event Now' }));
        await expect(dialog).toBeHidden();
        expect(dept.sent('POST evt-early/end-event')).toHaveLength(1);
      },
      async () => {
        await toastsGone(page);
        await openEvent(page, long);
      }
    );

    await shot(
      'ran-long',
      async () => {
        await more(page, 'Record Times');
        const dialog = page.getByRole('dialog', {
          name: 'Record Official Event Times',
        });
        await dialog.waitFor();
        const end = dialog.locator('#actual_end_time');
        await tap(page, end);
        await end.fill(day(-2));
        const hour = end.locator('xpath=..').getByRole('combobox').first();
        await choose(page, hour, '10');
        await choose(page, end.locator('xpath=..').getByRole('combobox').nth(2), 'PM');
        await expect(dialog.getByText('Saving an end time finalizes attendance and closes the event.')).toBeVisible();
      },
      async () => {
        await page.goto('/events');
        await openEvent(page, last);
        await eventTab(page, /^Attendance/).click();
        await settle(page);
      }
    );

    await shot(
      'locked',
      async () => {
        await expect(main.getByRole('button', { name: /^Check in / })).toHaveCount(0);
        await expect(main.getByRole('button', { name: 'Reopen Attendance' })).toHaveCount(0);
        await centre(page, main.getByRole('listitem').filter({ hasText: nameOf(DREW) }));
      },
      async () => {
        dept.as('chief', AVERY);
        await openEvent(page, last);
      }
    );

    await shot('reopen', async () => {
      await tap(page, main.getByRole('button', { name: 'Reopen Attendance' }));
      const dialog = page.getByRole('dialog', { name: 'Reopen attendance?' });
      await type(page, dialog.getByRole('textbox', { name: /^Reason/ }), 'Two members were left off the list');
      await page.waitForTimeout(2200);
      await tap(page, dialog.getByRole('button', { name: 'Leave it closed' }));
      expect(dept.sent('POST evt-last/reopen-attendance')).toEqual([]);
    });
  });
});
