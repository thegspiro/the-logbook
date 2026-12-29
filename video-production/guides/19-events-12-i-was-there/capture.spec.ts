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
  QUINN,
  RILEY,
  ROOM,
  SAM,
  SKY,
  TAYLOR,
  VIEW,
  day,
  going,
  iso,
  nameOf,
  on,
  openEvent,
  scene,
  toastsGone,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 12: "But I Was There", on a landscape tablet.
 *
 * Jamie, whose phone died, asks to be marked present from the event page. The
 * request reaches Attendance Requests, where All events shows the older ones
 * too. One is approved with its times checked, one declined with a reason, and
 * one is for an event already finalized, so its Approve button is off. Last,
 * the meeting from the start, still open for another day.
 */

const ID = '19-events-12-i-was-there';
const NOW = on(0, 9);
const meeting = scene('evt-meeting', 'Company Meeting', 'business_meeting', on(-1, 19), 2, {
  where: ROOM,
  rows: [
    ...[CASEY, DANA, JORDAN, RILEY].map((p, i) => ({
      p,
      status: 'going',
      inAt: on(-1, 18, 50 + i),
    })),
    ...going(JAMIE),
  ],
  extra: { requires_rsvp: true },
});
const cleanup = scene('evt-cleanup', 'Station Cleanup', 'other', on(-3, 9), 3, {
  where: BAY,
  organizer: CASEY,
  rows: [SAM, QUINN].map((p, i) => ({
    p,
    status: 'going',
    inAt: on(-3, 8, 50 + i),
  })),
  petitions: [
    {
      id: 'pet-sky',
      p: SKY,
      status: 'pending',
      reason: 'I stopped by around noon to drop off supplies.',
      asked: on(-3, 14),
      from: on(-3, 11, 45),
      until: on(-3, 12),
      note: null,
    },
  ],
});
const banquet = scene('evt-social', 'Family Potluck', 'social', on(-8, 16), 3, {
  organizer: CASEY,
  finalizedBy: nameOf(CASEY),
  rows: [PAT, SAM].map((p, i) => ({
    p,
    status: 'going',
    inAt: on(-8, 15, 50 + i),
  })),
  petitions: [
    {
      id: 'pet-drew',
      p: DREW,
      status: 'pending',
      reason: 'I was in the kitchen and never made it to the sign-in table.',
      asked: on(-6, 20),
      from: null,
      until: null,
      note: null,
    },
  ],
});
const dept = new Department(NOW, [meeting, cleanup, banquet]);
const WHY = 'My phone died before I could scan the code.';
const NO = 'Dropping off supplies was a big help, but it was not the cleanup shift.';

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  dept.as('member', JAMIE);
  await dept.open(page, `/events/${meeting.id}`);
  await openEvent(page, meeting);
  const requests = async () => {
    await page.goto('/events/attendance-requests');
    await main.getByText(WHY).waitFor();
    await settle(page);
  };

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2500);
      await centre(page, main.getByRole('button', { name: 'I was there' }));
    });

    await shot(
      'ask',
      async () => {
        await tap(page, main.getByRole('button', { name: 'I was there' }));
        const dialog = page.getByRole('dialog', {
          name: 'Ask to be marked present',
        });
        await type(page, dialog.locator('#attendance-petition-reason'), WHY);
        for (const [field, label, hour] of [
          ['#attendance-petition-arrived', 'Arrival time', '7'],
          ['#attendance-petition-left', 'Departure time', '9'],
        ] as const) {
          const box = dialog.locator(field);
          await tap(page, box);
          await box.fill(day(-1));
          await choose(page, dialog.getByRole('combobox', { name: `${label} hour` }), hour);
          await choose(page, dialog.getByRole('combobox', { name: `${label} AM/PM` }), 'PM');
        }
        await tap(page, dialog.getByRole('button', { name: 'Send request' }));
        await expect(dialog).toBeHidden();
        expect(dept.sent('POST evt-meeting/attendance-petitions')).toEqual([
          {
            reason: WHY,
            requested_check_in_at: iso(on(-1, 19)),
            requested_check_out_at: iso(on(-1, 21)),
          },
        ]);
      },
      async () => {
        await toastsGone(page);
        dept.as('manager', TAYLOR);
        await requests();
      }
    );

    const approveJamie = main.getByRole('button', {
      name: `Approve ${nameOf(JAMIE)}'s request for ${meeting.title}`,
    });
    await shot('inbox', async () => {
      await expect(approveJamie).toBeVisible();
      await page.waitForTimeout(3500);
      await tap(page, main.getByRole('button', { name: 'All events', exact: true }));
      await main.getByText('Station Cleanup').waitFor();
    });

    await shot(
      'approve',
      async () => {
        await tap(page, approveJamie);
        const dialog = page.getByRole('dialog', { name: 'Confirm attendance' });
        await dialog.locator('#petition-check-in').hover();
        await page.waitForTimeout(1800);
        await tap(page, dialog.getByRole('button', { name: /^(Confirm|Approve)/ }));
        await expect(dialog).toBeHidden();
        expect(meeting.petitions[0]?.status).toBe('approved');
      },
      () => toastsGone(page)
    );

    await shot(
      'decline',
      async () => {
        await tap(
          page,
          main.getByRole('button', {
            name: `Decline ${nameOf(SKY)}'s request for ${cleanup.title}`,
          })
        );
        const dialog = page.getByRole('dialog', {
          name: 'Decline attendance request',
        });
        await type(page, dialog.getByRole('textbox', { name: /^Reason/ }), NO);
        await tap(page, dialog.getByRole('button', { name: 'Decline request' }));
        await expect(dialog).toBeHidden();
        expect(cleanup.petitions[0]).toMatchObject({
          status: 'rejected',
          note: NO,
        });
      },
      () => toastsGone(page)
    );

    await shot(
      'catch',
      async () => {
        const locked = main.getByRole('button', {
          name: `Approve ${nameOf(DREW)}'s request for ${banquet.title}`,
        });
        await expect(locked).toBeDisabled();
        const why = main.getByText(/^Attendance for this event is finalized/);
        await centre(page, why);
        await why.hover();
      },
      async () => {
        await openEvent(page, meeting);
      }
    );

    await shot('wait', async () => {
      await page.waitForTimeout(4500);
      await main.getByRole('button', { name: 'Finalize Attendance', exact: true }).hover();
    });
  });
});
