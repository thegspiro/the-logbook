import { expect, test, type Locator } from '@playwright/test';

import { SCALE, ZONE, centre, choose, offCamera, recordShots, settle, tap } from '../../lib/recorder';
import {
  CASEY,
  DANA,
  DREW,
  Department,
  JAMIE,
  JORDAN,
  PAT,
  QUINN,
  RILEY,
  SAM,
  SKY,
  TAYLOR,
  VIEW,
  day,
  eventTab,
  going,
  iso,
  nameOf,
  nextWeekday,
  on,
  openEvent,
  scene,
  toast,
  toastsGone,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 6: "RSVPs, Limits and the Waitlist", on a
 * landscape tablet.
 *
 * The awards dinner's form takes a deadline, a limit and guests. A second
 * event, already full, shows the waitlist from both sides: Quinn asks to go and
 * is told their place in line, Drew backs out and the first in line is moved up
 * by the system (the RSVP Activity entry says so), and a higher limit moves the
 * rest. Back on the dinner: food, the requests on the Attendance tab, and who
 * can see the list.
 */

const ID = '19-events-06-rsvp';
const NOW = on(0, 10);
const DINNER_DAY = nextWeekday(6, 10);
const dinner = scene('evt-dinner', 'Awards Dinner', 'ceremony', on(DINNER_DAY, 18), 4, {
  rows: going(CASEY, DANA, JORDAN, PAT),
});
const skating = scene('evt-skating', 'Family Skating Night', 'social', on(nextWeekday(5, 13), 18), 2, {
  rows: [
    { p: JORDAN, status: 'going', guests: 3 },
    { p: DREW, status: 'going', guests: 2 },
    { p: RILEY, status: 'going', guests: 3 },
    { p: PAT, status: 'going' },
  ],
  extra: { requires_rsvp: true, max_attendees: 12, allow_guests: true },
});
const dept = new Department(NOW, [dinner, skating]);
const PLEASE = 'Gluten free, please';

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, `/events/${dinner.id}/edit`);
  const editDinner = async (field: Locator) => {
    await page.goto(`/events/${dinner.id}/edit`);
    await field.waitFor();
    await settle(page);
    await centre(page, field);
  };
  const requires = main.locator('#requires-rsvp');
  await editDinner(requires);

  await recordShots(page, ID, async (shot) => {
    await shot('deadline', async () => {
      await tap(page, requires);
      const deadline = main.locator('#rsvp-deadline');
      await tap(page, deadline);
      await deadline.fill(day(DINNER_DAY - 2));
      await choose(page, main.getByRole('combobox', { name: 'RSVP deadline time hour' }), '8');
      await choose(page, main.getByRole('combobox', { name: 'RSVP deadline time AM/PM' }), 'PM');
    });

    await shot(
      'limit',
      async () => {
        await type(page, main.locator('#max-attendees'), '60');
        await page.waitForTimeout(1200);
        await tap(page, main.locator('#allow-guests'));
        await expect(main.locator('#allow-guests')).toBeChecked();
      },
      async () => {
        await main.getByRole('button', { name: 'Save Changes', exact: true }).last().click();
        await expect.poll(() => dept.sent('PATCH evt-dinner').length).toBe(1);
        expect(dept.sent('PATCH evt-dinner')[0]).toMatchObject({
          requires_rsvp: true,
          rsvp_deadline: iso(on(DINNER_DAY - 2, 20)),
          max_attendees: 60,
          allow_guests: true,
        });
        await toastsGone(page);
        dept.as('member', QUINN);
        await openEvent(page, skating);
      }
    );

    await shot(
      'waitlist',
      async () => {
        await page.waitForTimeout(700);
        await tap(page, main.getByRole('button', { name: 'RSVP Now' }).first());
        const dialog = page.getByRole('dialog');
        await tap(page, dialog.getByRole('radio', { name: 'Going', exact: true }));
        await page.waitForTimeout(400);
        await tap(page, dialog.getByRole('button', { name: 'Submit RSVP' }));
        await expect(dialog).toBeHidden();
        const place = main.getByText(/You're #1 of 1 on the waitlist/).first();
        await centre(page, place);
      },
      async () => {
        skating.rows.push({ p: JAMIE, status: 'waitlisted', guests: 1 }, { p: SKY, status: 'waitlisted' });
        dept.backsOut(skating, DREW);
        expect(skating.rows.filter((r) => r.status === 'waitlisted').map((r) => r.p)).toEqual([SKY]);
        dept.as('manager', TAYLOR);
        await openEvent(page, skating);
        await eventTab(page, /^Attendance/).click();
        await main.getByText(/RSVP Activity/).waitFor();
        await settle(page);
      }
    );

    await shot(
      'promoted',
      async () => {
        const activity = main.getByRole('button', { name: /RSVP Activity/ });
        await tap(page, activity);
        const moved = main.getByText('(automatically, when a spot opened up)').first();
        await centre(page, moved);
      },
      async () => {
        await page.goto(`/events/${skating.id}/edit`);
        await main.locator('#max-attendees').waitFor();
        await settle(page);
        await centre(page, main.locator('#max-attendees'));
      }
    );

    await shot(
      'raise',
      async () => {
        const limit = main.locator('#max-attendees');
        await expect(limit).toHaveValue('12');
        await tap(page, limit);
        await limit.fill('');
        await limit.pressSequentially('20', { delay: 120 });
        await tap(page, main.getByRole('button', { name: 'Save Changes', exact: true }).last());
        await toast(page, 'Event updated').waitFor();
        expect(dept.sent('PATCH evt-skating')[0]).toMatchObject({ max_attendees: 20 });
        expect(skating.rows.filter((r) => r.status === 'waitlisted')).toEqual([]);
        await tap(page, eventTab(page, /^Attendance/));
      },
      () => editDinner(main.locator('#ask-dietary-restrictions'))
    );

    await shot(
      'food',
      async () => {
        const ask = main.locator('#ask-dietary-restrictions');
        await tap(page, ask);
        await expect(ask).toBeChecked();
      },
      async () => {
        dinner.extra.ask_dietary_restrictions = true;
        dinner.rows = [
          { p: CASEY, status: 'going', guests: 1 },
          { p: DANA, status: 'going', guests: 1, dietary: PLEASE },
          { p: JORDAN, status: 'going', guests: 2, dietary: 'Vegetarian' },
          { p: PAT, status: 'going', access: 'A seat near the door' },
          { p: RILEY, status: 'going', guests: 1 },
          { p: SAM, status: 'going', guests: 1, dietary: 'No shellfish' },
        ];
        await openEvent(page, dinner);
        await eventTab(page, /^Attendance/).click();
        await main.getByText('Requests:').waitFor();
        await settle(page);
      }
    );

    await shot(
      'requests',
      async () => {
        await expect(main.getByText('3 dietary, 1 accessibility')).toBeVisible();
        await page.waitForTimeout(1500);
        await tap(page, main.getByRole('button', { name: 'Has a request (4)' }));
        await page.waitForTimeout(1200);
        await tap(page, main.getByRole('button', { name: `Actions for ${nameOf(DANA)}` }));
        await expect(main.getByText(PLEASE)).toBeVisible();
      },
      () => editDinner(main.locator('#attendee-visibility'))
    );

    await shot('visibility', async () => {
      await page.waitForTimeout(2500);
      const who = main.locator('#attendee-visibility');
      await choose(page, who, 'members');
      await page.waitForTimeout(700);
      await tap(page, main.getByRole('button', { name: 'Save Changes', exact: true }).last());
      await toast(page, 'Event updated').waitFor();
      expect(dept.sent('PATCH evt-dinner').at(-1)).toMatchObject({ attendee_visibility: 'members' });
      await offCamera(async () => {
        await toastsGone(page);
        dept.as('member', QUINN);
        await openEvent(page, dinner);
        await centre(page, main.getByRole('heading', { name: /Who.s going/ }));
      });
    });
  });
});
