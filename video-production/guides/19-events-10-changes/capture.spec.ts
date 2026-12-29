import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  CASEY,
  DANA,
  DREW,
  Department,
  JAMIE,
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
  nextWeekday,
  on,
  openEvent,
  scene,
  toast,
  toastsGone,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 10: "When Plans Change", on a landscape tablet.
 *
 * Tomorrow's drill moves to the training room half an hour later through Edit.
 * Then it is postponed a week with a reason, which the event page repeats. The
 * potluck is cancelled with Notify ticked (it starts unticked) and keeps its
 * page, marked Cancelled. A duplicate is deleted, and Cancel Entire Series is
 * opened and left alone, after an announcement from Messages, because
 * `cancel_event_series` sends nothing whatever its box says.
 */

const ID = '19-events-10-changes';
const NOW = on(0, 15);
const drill = scene('evt-drill', 'Mutual Aid Planning Night', 'business_meeting', on(1, 19), 2, {
  rows: going(CASEY, DANA, JORDAN, RILEY, SAM),
  extra: { requires_rsvp: true },
});
const potluck = scene('evt-potluck', 'Family Potluck', 'social', on(nextWeekday(0, 5), 16), 3, {
  rows: going(JORDAN, RILEY, DREW, PAT, SKY, JAMIE),
  extra: { requires_rsvp: true },
});
const twice = scene('evt-twice', 'Family Potluck', 'social', on(nextWeekday(0, 5), 16), 3, {});
const TUESDAY = nextWeekday(2, 2);
const night = scene('evt-night', 'Tuesday Work Night', 'other', on(TUESDAY, 19), 2, {
  where: BAY,
  rows: going(JORDAN, DREW),
  extra: { is_recurring: true, recurrence_pattern: 'weekly' },
});
const dept = new Department(NOW, [drill, potluck, twice, night]);
const ICE = 'Ice on the roads. New date is a week later, so please update your RSVP.';
const OFF = 'The hall has no heat this week.';
const LAST = 'Work night is ending after the next one. Thank you for all your help.';

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, `/events/${drill.id}`);
  await openEvent(page, drill);

  await recordShots(page, ID, async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(3500);
        await tap(page, main.getByRole('button', { name: 'More', exact: true }));
        const postpone = main.getByRole('button', { name: 'Postpone Event', exact: true });
        await postpone.hover();
        await page.waitForTimeout(900);
        await main.getByRole('button', { name: 'Cancel Event', exact: true }).hover();
        await page.waitForTimeout(900);
        await main.getByRole('button', { name: 'Delete Event', exact: true }).hover();
      },
      () => openEvent(page, drill)
    );

    await shot(
      'edit',
      async () => {
        await tap(
          page,
          main
            .getByRole('button', { name: 'Edit', exact: true })
            .or(main.getByRole('link', { name: 'Edit', exact: true }))
            .first()
        );
        const minute = main.getByRole('combobox', { name: 'Start time minute' });
        await minute.waitFor();
        await settle(page);
        await choose(page, minute, '30');
        await page.waitForTimeout(500);
        await choose(page, main.locator('#location-select'), ROOM.id);
        await page.waitForTimeout(500);
        await tap(page, main.getByRole('button', { name: 'Save Changes', exact: true }).last());
        await toast(page, 'Event updated').waitFor();
        expect(dept.sent('PATCH evt-drill')[0]).toMatchObject({
          start_datetime: iso(on(1, 19, 30)),
          location_id: ROOM.id,
        });
        await main.getByRole('tablist', { name: 'Event sections', exact: true }).waitFor();
        await settle(page);
      },
      async () => {
        await toastsGone(page);
        await settle(page);
      }
    );

    await shot(
      'postpone',
      async () => {
        await more(page, 'Postpone Event');
        const dialog = page.getByRole('dialog', { name: 'Postpone Event' });
        await dialog.waitFor();
        for (const field of ['#postpone-start', '#postpone-end']) {
          await tap(page, dialog.locator(field));
          await dialog.locator(field).fill(day(8));
        }
        await type(page, dialog.locator('#postpone-reason'), ICE);
        await page.waitForTimeout(400);
        await tap(page, dialog.getByRole('button', { name: 'Postpone Event', exact: true }));
        await expect(dialog).toBeHidden();
        expect(dept.sent('POST evt-drill/postpone')[0]).toMatchObject({
          new_start_datetime: iso(on(8, 19, 30)),
          reason: ICE,
          send_notifications: true,
        });
      },
      () => toastsGone(page)
    );

    await shot(
      'postponed',
      async () => {
        const moved = main.getByText(/^Postponed from /);
        await expect(moved).toContainText('please update your RSVP');
        await centre(page, moved);
      },
      () => openEvent(page, potluck)
    );

    await shot(
      'cancel',
      async () => {
        await more(page, 'Cancel Event');
        const dialog = page.getByRole('dialog', { name: 'Cancel Event' });
        await dialog.waitFor();
        await type(page, dialog.locator('#cancel_reason'), OFF);
        const notify = dialog.getByRole('checkbox', { name: /^Notify members/ });
        await expect(notify).not.toBeChecked();
        await notify.hover();
        await page.waitForTimeout(1800);
        await tap(page, notify);
        await page.waitForTimeout(900);
        await tap(page, dialog.getByRole('button', { name: 'Cancel Event', exact: true }));
        await expect(dialog).toBeHidden();
        expect(dept.sent('POST evt-potluck/cancel')).toEqual([{ cancellation_reason: OFF, send_notifications: true }]);
      },
      () => toastsGone(page)
    );

    await shot(
      'cancelled',
      async () => {
        await expect(main.getByText(/cancelled/i).first()).toBeVisible();
      },
      async () => {
        await openEvent(page, twice);
      }
    );

    await shot(
      'delete',
      async () => {
        await more(page, 'Delete Event');
        const dialog = page.getByRole('dialog', { name: 'Delete Event' });
        await dialog.waitFor();
        await page.waitForTimeout(6000);
        await tap(page, dialog.getByRole('button', { name: 'Delete Permanently', exact: true }));
        await toast(page, 'Event deleted').waitFor();
      },
      async () => {
        await toastsGone(page);
        await openEvent(page, night);
      }
    );

    await shot('series', async () => {
      await more(page, 'Cancel Entire Series');
      const dialog = page.getByRole('dialog', { name: 'Cancel Recurring Series' });
      await dialog.waitFor();
      const box = dialog.getByRole('checkbox', { name: "Notify members who RSVP'd Going or Maybe" });
      await expect(box).not.toBeChecked();
      await page.waitForTimeout(4000);
      await tap(page, box);
      await expect(box).toBeChecked();
      await page.waitForTimeout(5000);
      await tap(page, dialog.getByRole('button', { name: 'Keep Series', exact: true }));
      await tap(page, eventTab(page, 'Messages'));
      await tap(page, main.getByRole('radio', { name: 'All members', exact: true }));
      await type(page, main.locator('#notification-message'), LAST);
      expect(dept.writes.filter((w) => w.call.includes('cancel-series'))).toEqual([]);
    });
  });
});
