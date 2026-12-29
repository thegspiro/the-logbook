import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, choose, offCamera, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  CASEY,
  DANA,
  Department,
  HALL,
  ROOM,
  SAM,
  VIEW,
  day,
  iso,
  json,
  nextWeekday,
  nthWeekday,
  on,
  scene,
  toast,
  toastsGone,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 2: "Create an Event", on a landscape tablet.
 *
 * Events, Create Event, then a business meeting in January: the type, the
 * title, a start and a quick duration. The first room picked is taken, so the
 * save is refused in the words `create_event` uses ("Location is already booked
 * during this time"), and the hall is picked instead. The organizer and an
 * alternate are named, the event is saved as a draft and published. The saved
 * body is asserted.
 */

const ID = '19-events-02-create';
const NOW = on(0, 10);
const TITLE = 'January Business Meeting';
/** The second Tuesday of the next January, so the title is true whenever this is rendered. */
const DAY = nthWeekday(2, 2, 7, 0);

const dept = new Department(NOW, [
  scene('evt-ladder', 'Hose and Ladder Drill', 'training', on(nextWeekday(3, 2), 19), 2, { where: BAY }),
  scene('evt-pancake', 'Pancake Breakfast', 'fundraiser', on(nextWeekday(6, 3), 8), 3),
  scene('evt-recruit', 'Recruit Orientation', 'recruitment', on(DAY, 18), 3, { where: ROOM, organizer: CASEY }),
]);

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, '/events');
  const title = main.getByRole('textbox', { name: 'Title', exact: true });
  const submit = main.getByRole('button', { name: 'Create Event', exact: true }).last();
  await main.getByText('Hose and Ladder Drill').first().waitFor();
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot('type', async () => {
      await page.waitForTimeout(700);
      await tap(
        page,
        main
          .getByRole('link', { name: 'Create Event' })
          .or(main.getByRole('button', { name: 'Create Event' }))
          .first()
      );
      const kind = main.locator('#event-type');
      await kind.waitFor();
      await settle(page);
      await centre(page, kind);
      await expect(kind).toHaveValue('business_meeting');
      await expect(kind.locator('option[value="training"]')).toHaveCount(1);
      await page.waitForTimeout(1500);
      await choose(page, kind, 'social');
      await page.waitForTimeout(1500);
      await choose(page, kind, 'business_meeting');
    });

    await shot('title', () => type(page, title, TITLE));

    await shot('when', async () => {
      const start = main.locator('#start-datetime');
      await centre(page, start);
      await tap(page, start);
      await start.fill(day(DAY));
      await choose(page, main.getByRole('combobox', { name: 'Start time hour' }), '7');
      await choose(page, main.getByRole('combobox', { name: 'Start time AM/PM' }), 'PM');
      await tap(page, main.getByRole('button', { name: '2 hours', exact: true }));
      await expect(main.getByRole('combobox', { name: 'End time hour' })).toHaveValue('9');
    });

    await shot('where', async () => {
      const place = main.locator('#location-select');
      await choose(page, place, ROOM.id);
      await page.waitForTimeout(2500);
      dept.handlers.set('POST', (route) =>
        json(
          route,
          { detail: 'Location is already booked during this time. Conflicting event(s): Recruit Orientation' },
          400
        )
      );
      await tap(page, submit);
      const refused = main.getByText(/Location is already booked during this time/).first();
      await refused.waitFor();
      dept.handlers.delete('POST');
      await centre(page, refused);
      await page.waitForTimeout(3500);
      await choose(page, place, HALL.id);
    });

    await shot('organizer', async () => {
      const organizer = main.locator('#event-organizer');
      await centre(page, organizer);
      await expect(organizer.locator('option:checked')).toHaveText('Me (default)');
      await page.waitForTimeout(2000);
      await choose(page, organizer, DANA.id);
      await page.waitForTimeout(700);
      await choose(page, main.locator('#event-alternate'), SAM.id);
    });

    const saved = { list: [] as unknown[] };
    await shot('draft', async () => {
      const draft = main.getByRole('checkbox', { name: 'Save as Draft' });
      await tap(page, draft);
      await expect(draft).toBeChecked();
      await page.waitForTimeout(1200);
      await tap(page, submit);
      await main.getByRole('heading', { name: TITLE }).first().waitFor();
      saved.list = dept.sent('POST');
      expect(saved.list).toHaveLength(2);
      expect(saved.list[1]).toMatchObject({
        title: TITLE,
        event_type: 'business_meeting',
        location_id: HALL.id,
        start_datetime: iso(on(DAY, 19)),
        end_datetime: iso(on(DAY, 21)),
        organizer_id: DANA.id,
        alternate_organizer_id: SAM.id,
        is_draft: true,
      });
      await settle(page);
    });

    await shot('publish', async () => {
      const publish = main.getByRole('button', { name: 'Publish', exact: true });
      await expect(publish).toBeVisible();
      await page.waitForTimeout(700);
      await tap(page, publish);
      await toast(page, 'Event published').waitFor();
      await expect(publish).toBeHidden();
    });

    await shot('no-email', async () => {
      await toastsGone(page);
      await page.waitForTimeout(500);
      const card = main.getByText(TITLE).first();
      await offCamera(async () => {
        await page.goto('/events');
        await card.waitFor();
        await settle(page);
      });
      await centre(page, card);
    });
  });
});
