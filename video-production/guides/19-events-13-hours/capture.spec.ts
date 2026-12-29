import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  CASEY,
  DANA,
  Department,
  JORDAN,
  RILEY,
  SAM,
  TAYLOR,
  VIEW,
  eventTab,
  hourCategory,
  mapping,
  nameOf,
  on,
  openEvent,
  scene,
  toastsGone,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 13: "Decide Where the Hours Go", on a landscape
 * tablet.
 *
 * Hour Tracking in Events Administration's settings, with the four mappings a
 * new department is seeded with. Taylor's first Add is refused with the 403 the
 * server gives anyone without `admin_hours.manage`; the permission is then
 * granted off camera and Social is split over two hours categories. A custom
 * Honor Guard category is added and mapped, and the create form's Training type
 * closes it, since training hours go to training records.
 */

const ID = '19-events-13-hours';
const NOW = on(0, 10);
const banquet = scene('evt-banquet', 'Awards Banquet', 'ceremony', on(-2, 18), 4, {
  finalizedBy: nameOf(TAYLOR),
  rows: [CASEY, DANA, JORDAN, RILEY, SAM].map((p, i) => ({
    p,
    status: 'going',
    inAt: on(-2, 17, 50 + i),
    outAt: on(-2, 22),
  })),
});
const dept = new Department(NOW, [banquet]);
const outreach = hourCategory('cat-outreach', 'Community Outreach', '#10B981', 1);
const funds = hourCategory('cat-funds', 'Fundraising', '#F59E0B', 2);
const governance = hourCategory('cat-meet', 'Meetings & Governance', '#3B82F6', 3);
const volunteer = hourCategory('cat-vol', 'Volunteer Hours', '#EC4899', 6);
dept.hourCategories = [
  outreach,
  funds,
  governance,
  hourCategory('cat-admin', 'Administrative Work', '#6366F1', 4),
  hourCategory('cat-maint', 'Station Maintenance', '#8B5CF6', 5),
  volunteer,
];
dept.mappings = [
  mapping('map-a', { eventType: 'public_education', customCategory: null }, outreach),
  mapping('map-b', { eventType: 'fundraiser', customCategory: null }, funds),
  mapping('map-c', { eventType: 'business_meeting', customCategory: null }, governance),
  mapping('map-d', { eventType: 'recruitment', customCategory: null }, outreach),
];

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, `/events/${banquet.id}`);
  await openEvent(page, banquet);
  const source = main.getByRole('combobox', { name: 'Event source' });
  const into = main.getByRole('combobox', { name: 'Admin hours category' });
  const add = main.getByRole('button', { name: 'Add', exact: true });
  const percent = main.getByRole('spinbutton', {
    name: 'Percentage of event hours',
  });
  const tracking = async () => {
    await page.goto('/events/admin?tab=settings&section=hour_tracking');
    await source.waitFor();
    await settle(page);
  };
  const addHalf = async (category: string) => {
    await choose(page, source, 'event_type:social');
    await choose(page, into, category);
    await tap(page, percent);
    await percent.fill('50');
    await tap(page, add);
  };

  await recordShots(page, ID, async (shot) => {
    await shot(
      'question',
      async () => {
        await page.waitForTimeout(2500);
        await tap(page, eventTab(page, /^Attendance/));
      },
      tracking
    );

    await shot('cards', async () => {
      await centre(
        page,
        main
          .getByRole('group', { name: /mappings$/ })
          .or(main.getByLabel(/ mappings$/))
          .first()
      );
      for (const name of ['Community Outreach', 'Fundraising', 'Meetings & Governance']) {
        await expect(main.getByText(name, { exact: true }).first()).toBeVisible();
      }
    });
    await shot('missing', async () => {
      await expect(main.getByLabel('Social mappings')).toHaveCount(0);
      await expect(main.getByLabel('Ceremony mappings')).toHaveCount(0);
      await main
        .getByLabel(/ mappings$/)
        .last()
        .hover();
    });

    await shot(
      'permission',
      async () => {
        dept.refuseMappings = true;
        await centre(page, source);
        await choose(page, source, 'event_type:social');
        await choose(page, into, volunteer.id);
        await tap(page, add);
        await page.getByRole('alert').filter({ hasText: 'Insufficient permissions' }).waitFor();
        expect(dept.mappings).toHaveLength(4);
      },
      async () => {
        dept.refuseMappings = false;
        await tracking();
        await centre(page, source);
      }
    );

    await shot(
      'add',
      async () => {
        await addHalf(volunteer.id);
        await expect.poll(() => dept.mappings.length).toBe(5);
        await addHalf(outreach.id);
        await expect.poll(() => dept.mappings.length).toBe(6);
        expect(dept.mappings.slice(4)).toMatchObject([
          {
            eventType: 'social',
            adminHoursCategoryName: 'Volunteer Hours',
            percentage: 50,
          },
          {
            eventType: 'social',
            adminHoursCategoryName: 'Community Outreach',
            percentage: 50,
          },
        ]);
        await centre(page, main.getByLabel('Social mappings'));
      },
      async () => {
        await toastsGone(page);
        await page.goto('/events/admin?tab=settings&section=categories');
        await main.locator('#new-category-label').waitFor();
        await settle(page);
        await centre(page, main.locator('#new-category-label'));
      }
    );

    await shot(
      'category',
      async () => {
        await type(page, main.locator('#new-category-label'), 'Honor Guard Detail');
        await tap(page, add);
        await expect.poll(() => dept.customCategories.map((c) => c.label)).toEqual(['Honor Guard Detail']);
      },
      async () => {
        await toastsGone(page);
        await tracking();
        await centre(page, source);
      }
    );

    await shot(
      'category-map',
      async () => {
        await choose(page, source, `custom:${dept.customCategories[0]?.value ?? ''}`);
        await choose(page, into, volunteer.id);
        await tap(page, add);
        await expect.poll(() => dept.mappings.length).toBe(7);
        await centre(page, main.getByLabel('Honor Guard Detail mappings'));
      },
      async () => {
        await toastsGone(page);
        await page.goto('/events/admin?tab=create');
        await main.locator('#event-type').waitFor();
        await settle(page);
      }
    );

    await shot('training', async () => {
      const kind = main.locator('#event-type');
      await centre(page, kind);
      await page.waitForTimeout(3500);
      await choose(page, kind, 'training');
      await main.getByRole('status').filter({ hasText: 'Switched to the training form' }).waitFor();
    });
  });
});
