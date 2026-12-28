import { expect, test } from '@playwright/test';

import { attentionButton, openAttention } from '../../lib/adminHub';
import { SCALE, ZONE, centre, decoyQr, offCamera, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  CASEY,
  DANA,
  DREW,
  Department,
  JAMIE,
  JORDAN,
  RILEY,
  SAM,
  VIEW,
  eventTab,
  going,
  hourCategory,
  iso,
  mapping,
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
 * Event Manager Guide, Episode 14: "Your Weekly Routine", on a landscape
 * tablet.
 *
 * Fifteen minutes, on camera: approve the one waiting request, finalize last
 * week's open event from Past Events, and send a reminder for the event nobody
 * has answered. Then the day of (the code, the roster, the organizer) and the
 * yearly jobs: when a series runs out, a template nobody uses, and Hour
 * Tracking. Ends back on Events Administration with nothing waiting.
 */

const ID = '19-events-14-routine';
const NOW = on(0, 9);
const last = scene('evt-last', 'Hose Testing Night', 'other', on(-4, 19), 2, {
  where: BAY,
  rows: [CASEY, DANA, JORDAN, RILEY, SAM].map((p, i) => ({ p, status: 'going', inAt: on(-4, 18, 50 + i) })),
  petitions: [
    {
      id: 'pet-jamie',
      p: JAMIE,
      status: 'pending',
      reason: 'My hands were full with the hose cart and I forgot to scan.',
      asked: on(-3, 8),
      from: on(-4, 19),
      until: on(-4, 21),
      note: null,
    },
  ],
});
const quiet = scene('evt-quiet', 'Smoke Alarm Walk', 'public_education', on(nextWeekday(6, 7), 10), 3, {
  extra: { requires_rsvp: true },
});
const TUESDAY = nextWeekday(2, 1);
const weekly = [0, 1, 2, 3, 4, 5].map((week) =>
  scene(`evt-night-${week}`, 'Tuesday Work Night', 'other', on(TUESDAY + week * 7, 19), 2, {
    where: BAY,
    organizer: SAM,
    rows: week === 0 ? going(CASEY, DANA, DREW, SAM) : [],
    extra: {
      is_recurring: true,
      recurrence_pattern: 'weekly',
      recurrence_end_date: iso(on(TUESDAY + 35, 23, 59)),
      ...(week ? { recurrence_parent_id: 'evt-night-0' } : {}),
    },
  })
);
const night = weekly[0] ?? quiet;
const dept = new Department(NOW, [last, quiet, ...weekly]);
dept.templates = [
  template('tpl-old', { name: 'Drill (old schedule)', event_type: 'other', default_duration_minutes: 180 }),
  template('tpl-meeting', { name: 'Officers Meeting', default_duration_minutes: 120, requires_rsvp: true }),
  template('tpl-potluck', { name: 'Family Potluck', event_type: 'social', default_duration_minutes: 180 }),
];
const outreach = hourCategory('cat-outreach', 'Community Outreach', '#10B981', 1);
const governance = hourCategory('cat-meet', 'Meetings & Governance', '#3B82F6', 3);
dept.hourCategories = [outreach, governance];
dept.mappings = [
  mapping('map-a', { eventType: 'public_education', customCategory: null }, outreach),
  mapping('map-c', { eventType: 'business_meeting', customCategory: null }, governance),
  mapping('map-d', { eventType: 'recruitment', customCategory: null }, outreach),
];
dept.attention = [
  {
    key: 'events_without_rsvps',
    title: '1 upcoming event with nobody signed up',
    detail: 'soonest starts next week',
    actionLabel: 'Send call-out',
    href: '/events',
    severity: 'critical',
    count: 1,
    oldestAgeDays: null,
  },
  {
    key: 'pending_attendance_requests',
    title: '1 attendance request awaiting a decision',
    detail: 'oldest waiting 3 days',
    actionLabel: 'Review requests',
    href: '/events/attendance-requests?scope=all',
    severity: 'warning',
    count: 1,
    oldestAgeDays: 3,
  },
];

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, '/events/admin');
  await attentionButton(page).waitFor();
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot(
      'hook',
      async () => {
        const queue = await openAttention(page);
        await centre(page, queue.getByText('1 attendance request awaiting a decision').first());
      },
      async () => {
        await page.goto('/events/attendance-requests?scope=all');
        await main.getByRole('button', { name: /^Approve / }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'requests',
      async () => {
        await tap(page, main.getByRole('button', { name: /^Approve / }));
        const dialog = page.getByRole('dialog', { name: 'Confirm attendance' });
        await tap(page, dialog.getByRole('button', { name: /^(Confirm|Approve)/ }));
        await expect(dialog).toBeHidden();
      },
      async () => {
        await toastsGone(page);
        await page.goto('/events/admin?tab=past_events');
        await main.getByRole('heading', { name: last.title }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'past',
      async () => {
        const card = main.getByRole('link', { name: new RegExp(last.title) });
        await centre(page, card);
        await page.waitForTimeout(700);
        await tap(page, card);
        const finalize = main.getByRole('button', { name: 'Finalize Attendance', exact: true });
        await finalize.waitFor();
        await settle(page);
        await tap(page, finalize);
        const confirm = page.getByRole('dialog', { name: 'Finalize attendance?' });
        await tap(page, confirm.getByRole('button', { name: 'Finalize and close' }));
        await toast(page, /^Attendance finalized/).waitFor();
        expect(dept.sent('POST evt-last/finalize-attendance')).toHaveLength(1);
      },
      async () => {
        await toastsGone(page);
        await page.goto('/events');
        await main.getByText(quiet.title).first().waitFor();
        await settle(page);
      }
    );

    await shot(
      'ahead',
      async () => {
        const card = main.getByRole('link', { name: new RegExp(quiet.title) }).first();
        await centre(page, card);
        await page.waitForTimeout(3000);
        await tap(page, main.getByRole('heading', { name: quiet.title }).first());
        await main.getByRole('tablist', { name: 'Event sections', exact: true }).waitFor();
        await settle(page);
        await page.waitForTimeout(2000);
        await more(page, 'Remind Non-respondents');
        await toast(page, /\d+ reminders sent/).waitFor();
        expect(dept.sent('POST evt-quiet/send-reminders')).toEqual([{ reminder_type: 'non_respondents' }]);
      },
      async () => {
        await toastsGone(page);
        await dept.at(page, on(TUESDAY, 18, 15));
        await page.goto(`/events/${night.id}/qr-code`);
        await decoyQr(main.getByTestId('member-qr-section').locator('.qr-container'));
        await settle(page);
        await centre(page, main.getByTestId('member-qr-section').locator('.qr-container'));
      }
    );

    await shot(
      'day-of',
      async () => {
        await page.waitForTimeout(3800);
        await offCamera(async () => {
          await openEvent(page, night);
          await eventTab(page, /^Attendance/).click();
          await settle(page);
        });
        await main.getByRole('button', { name: 'Print Roster' }).hover();
        await page.waitForTimeout(3000);
        await tap(page, eventTab(page, 'Overview'));
        await centre(page, main.getByText('Organized by'));
      },
      async () => {
        await dept.at(page, NOW);
        await openEvent(page, night);
      }
    );

    await shot(
      'series',
      async () => {
        const all = main.getByRole('button', { name: /^View All/ }).first();
        await tap(page, all);
      },
      async () => {
        await page.goto('/events/templates');
        await main.getByRole('heading', { name: 'Family Potluck' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'templates',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Deactivate Drill (old schedule)', exact: true }));
        await expect(main.getByText('Inactive', { exact: true })).toBeVisible();
      },
      async () => {
        await toastsGone(page);
        await page.goto('/events/admin?tab=settings&section=hour_tracking');
        await main.getByRole('combobox', { name: 'Event source' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'hours',
      async () => {
        await centre(page, main.getByLabel(/ mappings$/).first());
      },
      async () => {
        dept.attention = [];
        await page.goto('/events/admin');
        await main.getByRole('tablist', { name: 'Events admin areas' }).waitFor();
        await settle(page);
      }
    );

    await shot('good', async () => {
      await expect(attentionButton(page)).toHaveCount(0);
    });
  });
});
