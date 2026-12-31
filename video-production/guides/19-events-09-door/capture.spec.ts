import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  CASEY,
  DANA,
  DREW,
  Department,
  JAMIE,
  QUINN,
  RILEY,
  ROOM,
  SAM,
  SKY,
  VIEW,
  eventTab,
  going,
  iso,
  more,
  nameOf,
  on,
  openEvent,
  scene,
  toastsGone,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 9: "Run the Door", on a landscape tablet.
 *
 * A meeting with check-in open. Quinn is searched for and checked in from Check
 * In. Ten minutes after the start, Jamie is checked in and stored at the
 * scheduled start, which is what an officer's check-in records. Drew came at
 * 7:40, so their time is corrected through Edit Times. Then the monitoring
 * dashboard, the members who tapped in early, and Print Roster.
 */

const ID = '19-events-09-door';
const START = on(0, 19);
const meeting = scene('evt-door', 'Company Meeting', 'business_meeting', START, 2, {
  where: ROOM,
  rows: [
    { p: CASEY, status: 'going', inAt: on(0, 18, 4) },
    { p: DANA, status: 'going', inAt: on(0, 18, 47) },
    { p: SAM, status: 'going', inAt: on(0, 18, 51) },
    { p: RILEY, status: 'going', inAt: on(0, 18, 53) },
    ...going(QUINN, JAMIE, DREW, SKY),
  ],
  extra: { requires_rsvp: true },
});
const dept = new Department(on(0, 18, 55), [meeting]);

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, `/events/${meeting.id}`);
  await openEvent(page, meeting);
  const list = page.getByRole('dialog', { name: 'Check In Members' });
  const search = list.getByPlaceholder('Search by name, email or number…');

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2500);
      await tap(page, eventTab(page, /^Attendance/));
    });

    await shot(
      'check-in',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Check In', exact: true }).first());
        await list.waitFor();
        await page.waitForTimeout(3500);
        await type(page, search, 'Quinn');
        await page.waitForTimeout(500);
        await tap(page, list.getByRole('button', { name: `Check in ${nameOf(QUINN)}` }));
        await expect.poll(() => dept.sent('POST evt-door/check-in')).toEqual([{ user_id: QUINN.id }]);
      },
      async () => {
        await toastsGone(page);
        await dept.at(page, on(0, 19, 10));
      }
    );

    await shot(
      'credited',
      async () => {
        await search.fill('');
        await type(page, search, 'Jamie');
        await tap(page, list.getByRole('button', { name: `Check in ${nameOf(JAMIE)}` }));
        await expect.poll(() => meeting.rows.find((r) => r.p === JAMIE)?.inAt).toEqual(START);
        await page.waitForTimeout(1500);
        await tap(page, list.getByRole('button', { name: 'Done', exact: true }));
        await expect(list).toBeHidden();
        await centre(page, main.getByRole('listitem').filter({ hasText: nameOf(JAMIE) }));
      },
      async () => {
        await toastsGone(page);
        await dept.at(page, on(0, 19, 42));
      }
    );

    await shot(
      'late',
      async () => {
        await tap(page, main.getByRole('button', { name: `Check in ${nameOf(DREW)}` }));
        await expect.poll(() => dept.sent('POST evt-door/check-in').length).toBe(3);
        await page.waitForTimeout(700);
        await tap(page, main.getByRole('button', { name: `Actions for ${nameOf(DREW)}` }));
        await tap(page, main.getByRole('button', { name: 'Edit Times', exact: true }));
        const dialog = page.getByRole('dialog', {
          name: 'Edit Attendance Times',
        });
        await dialog.waitFor();
        await choose(page, dialog.getByRole('combobox', { name: 'Check-in time minute' }), '45');
        await page.waitForTimeout(700);
        await tap(page, dialog.getByRole('button', { name: 'Save Times' }));
        await expect(dialog).toBeHidden();
        expect(dept.sent(`PATCH evt-door/rsvps/${DREW.id}/override`)[0]).toMatchObject({
          override_check_in_at: iso(on(0, 19, 45)),
        });
      },
      () => toastsGone(page)
    );

    await shot('watch', async () => {
      await page.waitForTimeout(700);
      await more(page, 'Monitoring Dashboard');
      await main.getByRole('heading', { name: 'Check-In Monitoring' }).waitFor();
      await settle(page);
      await page.waitForTimeout(2200);
      await centre(page, main.getByRole('heading', { name: 'Recent Check-Ins' }));
    });

    await shot(
      'early',
      async () => {
        const banner = main.getByRole('status').filter({ hasText: 'before the event started' });
        await expect(banner).toContainText(nameOf(CASEY));
        await centre(page, banner);
      },
      async () => {
        await openEvent(page, meeting);
        await eventTab(page, /^Attendance/).click();
        await settle(page);
      }
    );

    await shot('print', async () => {
      await page.waitForTimeout(600);
      const print = main.getByRole('button', { name: 'Print Roster' });
      await print.hover();
    });
  });
});
