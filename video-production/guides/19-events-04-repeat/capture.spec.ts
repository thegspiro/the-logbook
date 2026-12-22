import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  DREW,
  Department,
  JAMIE,
  JORDAN,
  RILEY,
  ROOM,
  SAM,
  VIEW,
  day,
  going,
  iso,
  more,
  nextWeekday,
  on,
  openEvent,
  scene,
  template,
  toast,
  toastsGone,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 4: "Stop Filling In the Same Form", on a
 * landscape tablet.
 *
 * A series on the calendar, then the two shortcuts for one event: Save as
 * Template, picked again under Start from a Template on a new event, and
 * Duplicate Event, whose draft copy is moved to a new date and published by
 * unticking Save as Draft. Last, an old template is switched off. Each write is
 * asserted.
 */

const ID = '19-events-04-repeat';
const NOW = on(0, 10);
const TUESDAY = nextWeekday(2, 1);
const nights = [0, 1, 2, 3].map((week) =>
  scene(`evt-night-${week}`, 'Tuesday Work Night', 'other', on(TUESDAY + week * 7, 19), 2, {
    where: BAY,
    extra: {
      is_recurring: true,
      recurrence_pattern: 'weekly',
      ...(week ? { recurrence_parent_id: 'evt-night-0' } : {}),
    },
  })
);
const social = scene('evt-social', 'Family Potluck', 'social', on(nextWeekday(0, 4), 16), 3, {
  rows: going(JORDAN, RILEY, DREW, SAM, JAMIE),
  extra: {
    requires_rsvp: true,
    allow_guests: true,
    ask_dietary_restrictions: true,
    max_attendees: 60,
    reminder_target: 'all',
    reminder_schedule: [24, 168],
  },
});
const NEXT = nextWeekday(0, 32);
const COPY_DAY = nextWeekday(0, 60);
const dept = new Department(NOW, [...nights, social]);
dept.templates = [
  template('tpl-old', {
    name: 'Drill (old schedule)',
    description: 'Three-hour format',
    event_type: 'other',
    default_duration_minutes: 180,
  }),
  template('tpl-meeting', {
    name: 'Officers Meeting',
    description: 'Training Room A, two hours',
    default_title: 'Officers Meeting',
    default_duration_minutes: 120,
    default_location_id: ROOM.id,
    requires_rsvp: true,
  }),
];

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, '/events');
  await main.getByText('Tuesday Work Night').first().waitFor();
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2500);
      await centre(page, main.getByText('Family Potluck').first());
    });
    await shot(
      'series',
      async () => {
        const calendar = main.getByRole('button', { name: 'Calendar view' });
        await tap(page, calendar);
        await main.getByText('Tuesday Work Night').first().waitFor();
      },
      () => openEvent(page, social)
    );

    await shot(
      'save-template',
      async () => {
        await page.waitForTimeout(2500);
        await more(page, 'Save as Template');
        const dialog = page.getByRole('dialog', { name: 'Save as Template' });
        // Named after the event already.
        await expect(dialog.getByPlaceholder('e.g., Weekly Business Meeting')).toHaveValue('Family Potluck');
        await page.waitForTimeout(1200);
        await tap(page, dialog.getByRole('button', { name: 'Save Template' }));
        await toast(page, 'Template saved').waitFor();
        expect(dept.sent('POST templates')).toHaveLength(1);
        expect(dept.sent('POST templates')[0]).toMatchObject({
          name: 'Family Potluck',
          event_type: 'social',
          max_attendees: 60,
          reminder_target: 'all',
          default_duration_minutes: 180,
        });
      },
      async () => {
        await page.goto('/events/admin?tab=create');
        await main.getByRole('combobox', { name: 'Start from a template' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'use-template',
      async () => {
        const picker = main.getByRole('combobox', { name: 'Start from a template' });
        await choose(page, picker, 'tpl-3');
        await expect(main.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Family Potluck');
        await expect(main.locator('#event-type')).toHaveValue('social');
        await page.waitForTimeout(1500);
        await centre(page, main.locator('#max-attendees'));
        await expect(main.locator('#max-attendees')).toHaveValue('60');
        await expect(main.locator('#reminder-target')).toHaveValue('all');
        await page.waitForTimeout(1500);
        const start = main.locator('#start-datetime');
        await tap(page, start);
        await start.fill(day(NEXT));
        await choose(page, main.getByRole('combobox', { name: 'Start time hour' }), '4');
        await choose(page, main.getByRole('combobox', { name: 'Start time AM/PM' }), 'PM');
      },
      () => openEvent(page, social)
    );

    await shot('copy', async () => {
      await page.waitForTimeout(700);
      await more(page, 'Duplicate Event');
      await expect(main.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Family Potluck (Copy)');
      await settle(page);
    });

    const copy = () => dept.scene('evt-social-copy');
    await shot(
      'copy-date',
      async () => {
        const start = main.locator('#start-datetime');
        await tap(page, start);
        await start.fill(day(COPY_DAY));
        await main.locator('#end-datetime').fill(day(COPY_DAY));
        await page.waitForTimeout(500);
        const draft = main.getByRole('checkbox', { name: 'Save as Draft' });
        await tap(page, draft);
        await expect(draft).not.toBeChecked();
        await tap(page, main.getByRole('button', { name: 'Save Changes', exact: true }).last());
        await expect.poll(() => dept.sent('PATCH evt-social-copy').length).toBe(1);
        expect(dept.sent('PATCH evt-social-copy')[0]).toMatchObject({
          start_datetime: iso(on(COPY_DAY, 16)),
          end_datetime: iso(on(COPY_DAY, 19)),
          is_draft: false,
        });
        expect(copy().rows).toEqual([]);
        await main.getByRole('tablist', { name: 'Event sections', exact: true }).waitFor();
        await settle(page);
      },
      async () => {
        await toastsGone(page);
        await page.goto('/events/templates');
        await main.getByRole('heading', { name: 'Family Potluck' }).waitFor();
        await settle(page);
      }
    );

    await shot('tidy', async () => {
      await page.waitForTimeout(1800);
      await tap(page, main.getByRole('button', { name: 'Deactivate Drill (old schedule)', exact: true }));
      await expect(main.getByText('Inactive', { exact: true })).toBeVisible();
      expect(dept.sent('PATCH templates/tpl-old')).toMatchObject([{ is_active: false }]);
    });
  });
});
