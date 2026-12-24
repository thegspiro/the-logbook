import { expect, test, type Locator } from '@playwright/test';

import { SCALE, ZONE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  CASEY,
  DANA,
  Department,
  EVERYONE,
  HALL,
  JORDAN,
  TAYLOR,
  VIEW,
  day,
  eventTab,
  going,
  monthOf,
  more,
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
 * Event Manager Guide, Episode 3: "Who Has to Come, and Who Gets Reminded", on
 * a landscape tablet.
 *
 * A business meeting two members have answered. Its first, then
 * the create form: Mandatory attendance for chosen member types, and what a
 * mandatory event looks like to a member (Needs You). On a new event ticking
 * Mandatory moves the reminder to all active members by itself; editing a saved
 * event does not. Two more reminders are added and the saved body asserted.
 * Then, on the first meeting, Remind Non-respondents and a message to everyone.
 */

const ID = '19-events-03-reminders';
const NOW = on(0, 10);
const MEETING_DAY = nthWeekday(2, 2, 9);
const meeting = scene(
  'evt-meeting',
  `${monthOf(MEETING_DAY)} Business Meeting`,
  'business_meeting',
  on(MEETING_DAY, 19),
  2,
  {
    rows: going(CASEY, DANA),
    extra: { requires_rsvp: true },
  }
);
const dept = new Department(NOW, [
  scene('evt-ladder', 'Hose and Ladder Drill', 'training', on(nextWeekday(3, 2), 19), 2, { where: BAY }),
  scene('evt-pancake', 'Pancake Breakfast', 'fundraiser', on(nextWeekday(6, 3), 8), 3),
  meeting,
]);
const NOTE = 'Bring your turnout gear for inspection, and park in the back.';

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, `/events/${meeting.id}`);
  await openEvent(page, meeting);

  const target = main.locator('#reminder-target');
  const mandatory = main.locator('#is-mandatory');
  /** A new meeting with its basics already typed (Episode 2 films those), stopped at `field`. */
  const newMeeting = async (field: Locator) => {
    dept.as('manager', TAYLOR);
    await page.goto('/events/admin?tab=create');
    await main.getByRole('textbox', { name: 'Title', exact: true }).fill('Annual Safety Meeting');
    await main.locator('#start-datetime').fill(day(MEETING_DAY + 14));
    await main.getByRole('combobox', { name: 'Start time hour' }).selectOption('7');
    await main.getByRole('combobox', { name: 'Start time AM/PM' }).selectOption('PM');
    await main.locator('#location-select').selectOption(HALL.id);
    await settle(page);
    await centre(page, field);
  };

  await recordShots(page, ID, async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(2500);
        await tap(page, eventTab(page, /^Attendance/));
      },
      () => newMeeting(mandatory)
    );

    await shot(
      'mandatory',
      async () => {
        await page.waitForTimeout(1200);
        await tap(page, mandatory);
        await page.waitForTimeout(900);
        await tap(page, main.locator('#mandatory-scope-all'));
        await page.waitForTimeout(900);
        await tap(page, main.locator('#mandatory-scope-some'));
        const probationary = main.getByRole('checkbox', { name: 'Probationary', exact: true });
        await tap(page, probationary);
        await expect(probationary).toBeChecked();
      },
      async () => {
        // The other side of it: a mandatory event, to a member who has not answered.
        meeting.extra.is_mandatory = true;
        dept.as('member', JORDAN);
        await page.goto('/events');
        await main.getByTestId('needs-you-band').waitFor();
        await settle(page);
      }
    );

    await shot(
      'needs-you',
      async () => {
        const band = main.getByTestId('needs-you-band');
        await expect(band).toContainText(`${meeting.title} is mandatory and you haven't responded`);
        await centre(page, band);
      },
      () => newMeeting(target)
    );

    await shot('reminder', async () => {
      await expect(target).toHaveValue('going');
      await expect(main.getByText(/^1 day before/)).toBeVisible();
      await target.hover();
    });

    await shot('all-members', async () => {
      await page.waitForTimeout(2500);
      await tap(page, mandatory);
      await tap(page, main.locator('#mandatory-scope-all'));
      await centre(page, target);
      // Moved by the tick alone: nobody touched the reminder.
      await expect(target).toHaveValue('all');
    });

    await shot(
      'more-than-one',
      async () => {
        await centre(page, main.locator('#add-reminder'));
        await choose(page, main.locator('#add-reminder'), '48');
        await expect(main.getByText(/^2 days before/)).toBeVisible();
        await page.waitForTimeout(1500);
        await choose(page, main.locator('#add-reminder'), '2');
        await expect(main.getByText(/^2 hours before/)).toBeVisible();
      },
      async () => {
        await main.getByRole('button', { name: 'Create Event', exact: true }).last().click();
        await expect.poll(() => dept.sent('POST').length).toBe(1);
        expect(dept.sent('POST')[0]).toMatchObject({
          is_mandatory: true,
          send_reminders: true,
          reminder_target: 'all',
          reminder_schedule: [24, 48, 2],
        });
        await openEvent(page, meeting);
      }
    );

    await shot(
      'push',
      async () => {
        await page.waitForTimeout(1500);
        await more(page, 'Remind Non-respondents');
        await toast(page, `${EVERYONE.length - 2} reminder(s) queued`).waitFor();
        expect(dept.sent(`POST ${meeting.id}/send-reminders`)).toEqual([{ reminder_type: 'non_respondents' }]);
      },
      () => toastsGone(page)
    );

    await shot('message', async () => {
      await tap(page, eventTab(page, 'Messages'));
      await tap(page, main.getByRole('radio', { name: 'All members', exact: true }));
      await type(page, main.locator('#notification-message'), NOTE);
      await tap(page, main.getByRole('button', { name: 'Send Notification', exact: true }));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'Confirm & Send', exact: true }));
      await expect
        .poll(() => dept.sent(`POST ${meeting.id}/notify`))
        .toEqual([{ notification_type: 'announcement', target: 'all', message: NOTE }]);
    });
  });
});
