import { expect, test, type Locator } from '@playwright/test';

import { SCALE, ZONE, centre, choose, decoyQr, recordShots, settle, tap } from '../../lib/recorder';
import {
  CASEY,
  CHECK_IN_CODE,
  DANA,
  Department,
  JORDAN,
  QUINN,
  ROOM,
  TAYLOR,
  VIEW,
  going,
  more,
  nextWeekday,
  on,
  openEvent,
  scene,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 8: "Get Check-In Ready", on a landscape tablet.
 *
 * The create form's Check-In Settings, through the three kinds of window. Then
 * the QR page of Thursday's meeting: well before the day it says check-in is not
 * available, and on the night it shows the code (a decoy: the real one is
 * swapped before it is ever painted). A member who never answered checks in on
 * the page the code opens. Then Require manual check-out and guest sign-in,
 * both left off.
 */

const ID = '19-events-08-check-in';
const NOW = on(0, 10);
const THURSDAY = nextWeekday(4, 15);
const meeting = scene('evt-meeting', 'Company Meeting', 'business_meeting', on(THURSDAY, 19), 2, {
  where: ROOM,
  rows: going(CASEY, DANA, JORDAN),
});
const dept = new Department(NOW, [meeting]);

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, '/events/admin?tab=create');
  const kind = main.locator('#checkin-window');
  const form = async (field: Locator) => {
    dept.as('manager', TAYLOR);
    await page.goto('/events/admin?tab=create');
    await field.waitFor();
    await settle(page);
    await centre(page, field);
  };
  await form(kind);

  await recordShots(page, ID, async (shot) => {
    await shot('window', async () => {
      await expect(kind).toHaveValue('flexible');
      await kind.hover();
    });

    await shot(
      'kinds',
      async () => {
        await expect(main.locator('#checkin-before')).toHaveValue('60');
        await page.waitForTimeout(6500);
        await choose(page, kind, 'strict');
        await page.waitForTimeout(3200);
        await choose(page, kind, 'window');
        await expect(main.locator('#checkin-after')).toBeVisible();
        await main.locator('#checkin-after').hover();
      },
      () => openEvent(page, meeting)
    );

    const code = main.getByTestId('member-qr-section');
    await shot(
      'early',
      async () => {
        await page.waitForTimeout(700);
        await more(page, 'View QR Code');
        const closed = code.getByText('Check-in Not Available');
        await closed.waitFor();
        await centre(page, closed);
      },
      async () => {
        await dept.at(page, on(THURSDAY, 18, 10));
        await page.reload();
        await decoyQr(code.locator('.qr-container'));
        await settle(page);
        await centre(page, code.locator('.qr-container'));
      }
    );

    await shot(
      'shown',
      async () => {
        await expect(code.getByText('Check-in is Active')).toBeVisible();
      },
      async () => {
        dept.as('member', QUINN);
        await page.goto(`/events/${meeting.id}/check-in?code=${CHECK_IN_CODE}`);
        await page.getByRole('button', { name: 'Check In to This Event' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'member',
      async () => {
        await page.waitForTimeout(2600);
        await tap(page, page.getByRole('button', { name: 'Check In to This Event' }));
        await page.getByText("You're Checked In").first().waitFor();
        expect(meeting.rows.find((r) => r.p === QUINN)?.status).toBe('going');
      },
      () => form(main.locator('#require-checkout'))
    );

    await shot('checkout', async () => {
      const box = main.locator('#require-checkout');
      await expect(box).not.toBeChecked();
      await box.hover();
    });
    await shot('visitors', async () => {
      const box = main.locator('#allow-guest-check-in');
      await expect(box).not.toBeChecked();
      await centre(page, box);
      await box.hover();
      await page.waitForTimeout(2200);
      await tap(page, box);
      await page.waitForTimeout(3000);
      await tap(page, box);
      await expect(box).not.toBeChecked();
    });
  });
});
