import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  Department,
  VIEW,
  day,
  eventTab,
  iso,
  nextWeekday,
  nthWeekday,
  on,
  openEvent,
  scene,
  toast,
  toastsGone,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 5: "Set Up a Weekly Event Once", on a landscape
 * tablet.
 *
 * Work night is built as a weekly series: Make this a recurring event, a look
 * at Monthly (by weekday), the rolling cycle, a skipped date, and a
 * search for what is already in the room, because `create_recurring_event` is not refused
 * over a taken room. The body is asserted. Then one night is edited, first as
 * This event only and then as This and all future events with a new start time,
 * and an announcement goes out from the Messages tab.
 */

const ID = '19-events-05-weekly';
const NOW = on(0, 10);
const TUESDAY = nextWeekday(2, 8);
const SKIP = nthWeekday(4, 2, 16, 11);
const TITLE = 'Tuesday Work Night';
const NOTE = 'Work night now starts at 6:30, every Tuesday.';

const dept = new Department(NOW, [
  scene('evt-ladder', 'Hose and Ladder Drill', 'training', on(nextWeekday(3, 2), 19), 2, { where: BAY }),
  scene('evt-pancake', 'Pancake Breakfast', 'fundraiser', on(nextWeekday(6, 3), 8), 3),
  scene('evt-pump', 'Pump Testing', 'other', on(TUESDAY + 9, 9), 4, {
    where: BAY,
  }),
]);

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, '/events/admin?tab=create');
  const title = main.getByRole('textbox', { name: 'Title', exact: true });
  await title.waitFor();
  await settle(page);

  let made: typeof dept.events = [];
  const night = () => dept.events.find((e) => e.title === TITLE) ?? dept.scene('evt-ladder');

  await recordShots(page, ID, async (shot) => {
    await shot('first', async () => {
      await choose(page, main.locator('#event-type'), 'other');
      await type(page, title, TITLE);
      const start = main.locator('#start-datetime');
      await tap(page, start);
      await start.fill(day(TUESDAY));
      await choose(page, main.getByRole('combobox', { name: 'Start time hour' }), '7');
      await choose(page, main.getByRole('combobox', { name: 'Start time AM/PM' }), 'PM');
      await tap(page, main.getByRole('button', { name: '2 hours', exact: true }));
      await tap(page, main.locator('#is-recurring'));
      await expect(main.locator('#recurrence-pattern')).toBeVisible();
    });

    const pattern = main.locator('#recurrence-pattern');
    await shot('pattern', async () => {
      await centre(page, pattern);
      await expect(pattern).toHaveValue('weekly');
      await page.waitForTimeout(2200);
      await choose(page, pattern, 'monthly_weekday');
      await page.waitForTimeout(700);
      await choose(page, main.locator('#recurrence-ordinal'), '2');
      await choose(page, main.locator('#recurrence-weekday'), '0');
      await page.waitForTimeout(2500);
      await choose(page, pattern, 'weekly');
    });

    await shot('start-date', async () => {
      const start = main.locator('#start-datetime');
      await centre(page, start);
      await expect(start).toHaveValue(day(TUESDAY));
      await start.hover();
    });

    await shot('how-long', async () => {
      const end = main.locator('#recurrence-end-date');
      await centre(page, end);
      await end.hover();
      await page.waitForTimeout(1500);
      const rolling = main.getByRole('checkbox', {
        name: 'Rolling 12-month cycle',
        exact: true,
      });
      await tap(page, rolling);
      await expect(rolling).toBeChecked();
    });

    await shot(
      'skip',
      async () => {
        const skip = main.getByLabel('Date to skip');
        await tap(page, skip);
        await skip.fill(day(SKIP));
        await tap(page, main.getByRole('button', { name: 'Add', exact: true }));
        await expect(main.getByRole('button', { name: `Remove ${day(SKIP)}` })).toBeVisible();
      },
      async () => {
        await main.locator('#location-select').selectOption(BAY.id);
        await main.getByRole('button', { name: 'Create Event', exact: true }).last().click();
        await toast(page, /^Created \d+ recurring events/).waitFor();
        expect(dept.sent('POST recurring')).toHaveLength(1);
        expect(dept.sent('POST recurring')[0]).toMatchObject({
          title: TITLE,
          event_type: 'other',
          location_id: BAY.id,
          start_datetime: iso(on(TUESDAY, 19)),
          end_datetime: iso(on(TUESDAY, 21)),
          recurrence_pattern: 'weekly',
          rolling_recurrence: true,
          recurrence_exceptions: [day(SKIP)],
        });
        await toastsGone(page);
        // The calendar as it stood before the series was saved.
        made = dept.events.filter((e) => e.title === TITLE);
        dept.events = dept.events.filter((e) => e.title !== TITLE);
        await page.goto('/events');
        await main.getByText('Pump Testing').first().waitFor();
        await settle(page);
      }
    );

    await shot(
      'room',
      async () => {
        await type(page, main.getByPlaceholder('Search events...'), 'Apparatus Bay');
        await expect(main.getByText('Pancake Breakfast')).toHaveCount(0);
        await expect(main.getByText('Pump Testing').first()).toBeVisible();
      },
      async () => {
        dept.events.push(...made);
        await openEvent(page, night());
      }
    );

    await shot('scope', async () => {
      await page.waitForTimeout(2600);
      await tap(
        page,
        main
          .getByRole('link', { name: 'Edit', exact: true })
          .or(main.getByRole('button', { name: 'Edit', exact: true }))
          .first()
      );
      await main.getByRole('radio', { name: 'This event only' }).waitFor();
      await settle(page);
    });

    await shot('scope-choice', async () => {
      const only = main.getByRole('radio', { name: 'This event only' });
      const all = main.getByRole('radio', {
        name: 'This and all future events',
      });
      await centre(page, only);
      await expect(only).toBeChecked();
      await page.waitForTimeout(2500);
      await tap(page, all);
      await expect(all).toBeChecked();
    });

    await shot(
      'tell',
      async () => {
        await choose(page, main.getByRole('combobox', { name: 'Start time hour' }), '6');
        await choose(page, main.getByRole('combobox', { name: 'Start time minute' }), '30');
        await page.waitForTimeout(1500);
        await tap(page, main.getByRole('button', { name: 'Save Changes', exact: true }).last());
        await toast(page, /^Updated \d+ event\(s\) in the series/).waitFor();
        await main.getByRole('tablist', { name: 'Event sections', exact: true }).waitFor();
        await settle(page);
      },
      async () => {
        await toastsGone(page);
        await openEvent(page, night());
      }
    );

    await shot('announce', async () => {
      await tap(page, eventTab(page, 'Messages'));
      await tap(page, main.getByRole('radio', { name: 'All members', exact: true }));
      await type(page, main.locator('#notification-message'), NOTE);
      await tap(page, main.getByRole('button', { name: 'Send Notification', exact: true }));
      await tap(page, main.getByRole('button', { name: 'Confirm & Send', exact: true }));
      await expect
        .poll(() => dept.sent(`POST ${night().id}/notify`))
        .toEqual([{ notification_type: 'announcement', target: 'all', message: NOTE }]);
    });
  });
});
