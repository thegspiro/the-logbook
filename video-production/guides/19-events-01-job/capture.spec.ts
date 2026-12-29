import { expect, test } from '@playwright/test';

import { attentionButton, openAttention } from '../../lib/adminHub';
import { SCALE, ZONE, centre, recordShots, settle, tap } from '../../lib/recorder';
import {
  AVERY,
  BAY,
  CASEY,
  DANA,
  DREW,
  Department,
  JAMIE,
  JORDAN,
  PAT,
  QUINN,
  RILEY,
  ROOM,
  SAM,
  SKY,
  VIEW,
  going,
  nextWeekday,
  on,
  openEvent,
  scene,
} from './department';

/**
 * Event Manager Guide, Episode 1: "Your Job in Events", on a landscape tablet.
 *
 * The Events page with a month of events, then Events Administration: its
 * four area tabs and a Needs attention list built the way
 * `_events_attention` builds one (two upcoming events nobody has answered,
 * one finished with nobody checked in, three requests waiting). Then the
 * three parts of the job on three events: one next month, one with check-in
 * open now, and one that ended last night and still offers Finalize
 * Attendance.
 */

const ID = '19-events-01-job';
const NOW = on(0, 18, 40);

const tonight = scene('evt-tonight', 'Officers Meeting', 'business_meeting', on(0, 19), 2, {
  where: ROOM,
  organizer: CASEY,
  rows: [
    { p: CASEY, status: 'going', inAt: on(0, 18, 20) },
    { p: DANA, status: 'going', inAt: on(0, 18, 31) },
    { p: PAT, status: 'going', inAt: on(0, 18, 36) },
    ...going(AVERY, SAM),
  ],
});
const lastNight = scene('evt-last', 'Station Cleanup Night', 'other', on(-1, 19), 2, {
  where: BAY,
  rows: [JORDAN, RILEY, QUINN, DREW, JAMIE, SKY].map((p, i) => ({
    p,
    status: 'going',
    inAt: on(-1, 18, 48 + i),
  })),
});
const nextMonth = scene('evt-banquet', 'Awards Banquet', 'ceremony', on(nextWeekday(6, 31), 18), 4, {
  rows: going(JORDAN, RILEY, QUINN),
  extra: { requires_rsvp: true, max_attendees: 60 },
});

const dept = new Department(NOW, [
  tonight,
  scene('evt-ladder', 'Hose and Ladder Drill', 'training', on(nextWeekday(3, 2), 19), 2, {
    where: BAY,
    rows: going(JORDAN, RILEY, DREW, SAM),
    extra: { requires_rsvp: true },
  }),
  scene('evt-pancake', 'Pancake Breakfast', 'fundraiser', on(nextWeekday(6, 3), 8), 3, {
    extra: { requires_rsvp: true },
  }),
  scene('evt-work', 'Tuesday Work Night', 'other', on(nextWeekday(2, 7), 19), 2, { where: BAY }),
  scene('evt-tour', 'Scout Troop Station Tour', 'public_education', on(nextWeekday(6, 12), 10), 2, {
    extra: { requires_rsvp: true },
  }),
  scene('evt-meeting', 'Monthly Business Meeting', 'business_meeting', on(15, 19), 2, {
    rows: going(CASEY, DANA, PAT, AVERY, SKY),
    extra: { requires_rsvp: true },
  }),
  nextMonth,
  lastNight,
]);
dept.attention = [
  {
    key: 'events_without_rsvps',
    title: '2 upcoming events with nobody signed up',
    detail: `soonest starts in ${nextWeekday(6, 3)} days`,
    actionLabel: 'Send call-out',
    href: '/events',
    severity: 'critical',
    count: 2,
    oldestAgeDays: null,
  },
  {
    key: 'unrecorded_attendance',
    title: '1 finished event with no attendance recorded',
    detail: 'waiting 3 days · does not count toward tier requirements',
    actionLabel: 'Record attendance',
    href: '/events/admin?tab=past_events',
    severity: 'warning',
    count: 1,
    oldestAgeDays: 3,
  },
  {
    key: 'pending_attendance_requests',
    title: '3 attendance requests awaiting a decision',
    detail: 'oldest waiting 2 days',
    actionLabel: 'Review requests',
    href: '/events/attendance-requests?scope=all',
    severity: 'warning',
    count: 3,
    oldestAgeDays: 2,
  },
];

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  await dept.open(page, '/events');
  const main = page.getByRole('main');
  await main.getByText('Hose and Ladder Drill').first().waitFor();
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(3000);
        await centre(page, main.getByText('Monthly Business Meeting').first());
        await page.waitForTimeout(3500);
        await centre(page, main.getByText('Awards Banquet').first());
      },
      async () => {
        await page.goto('/events/admin');
        await attentionButton(page).waitFor();
        await settle(page);
      }
    );

    const area = (name: string) =>
      main.getByRole('tablist', { name: 'Events admin areas' }).getByRole('tab', { name: new RegExp(`^${name}`) });
    await shot('areas', async () => {
      await centre(page, area('Community Outreach'));
      await page.waitForTimeout(5000);
      for (const name of ['Community Outreach', 'Check-ins', 'Settings']) {
        await expect(area(name)).toBeVisible();
      }
    });

    const row = (text: string) => main.getByRole('paragraph').filter({ hasText: text });
    await shot('attention', async () => {
      await centre(page, attentionButton(page));
      await page.waitForTimeout(1500);
      await openAttention(page);
      await centre(page, row('2 upcoming events with nobody signed up'));
    });
    await shot('attention-rest', async () => {
      await expect(row('1 finished event with no attendance recorded')).toBeVisible();
      await centre(page, row('3 attendance requests awaiting a decision'));
    });
    await shot(
      'not-listed',
      async () => {},
      async () => {
        await openEvent(page, nextMonth);
      }
    );

    await shot(
      'setup',
      async () => {
        await expect(main.getByRole('button', { name: 'More', exact: true })).toBeVisible();
      },
      () => openEvent(page, tonight)
    );
    await shot(
      'door',
      async () => {
        await expect(main.getByRole('button', { name: 'Check In', exact: true })).toBeVisible();
        await tap(page, main.getByRole('tab', { name: /^Attendance/ }));
      },
      () => openEvent(page, lastNight)
    );
    await shot('close', async () => {
      const finalize = main.getByRole('button', {
        name: 'Finalize Attendance',
        exact: true,
      });
      await expect(finalize).toBeVisible();
      await finalize.hover();
      await tap(page, main.getByRole('tab', { name: /^Attendance/ }));
    });
  });
});
