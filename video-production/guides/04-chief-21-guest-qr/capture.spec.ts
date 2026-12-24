import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  ZONE,
  centre,
  decoyOrigin,
  decoyQr,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Fire Chief guide, Chapter 3 — "The Guest Code on the Event's Own QR Page",
 * on a landscape tablet.
 *
 * A recruitment open house at a community centre, where there is no room
 * kiosk. As an officer with events.manage, the event's QR code page: the
 * member code, which changes every minute and has no print button, and below it the Guest Check-In card — the
 * guest code, its link, Print Guest QR Code and Reset code. Check-in is open,
 * so both codes show.
 *
 * Then the public guest page that code opens. The event adds its guests to
 * the prospective members pipeline, so it asks for an email: an applicant's
 * address is recognised ("Is this you, Taylor Q.?"), confirmed, and signed in
 * against the application; a walk-in's address is told to see a member of
 * staff. The lookup and confirm mocks follow `link_guest_lookup` and
 * `link_guest_confirm`, messages included.
 *
 * Both QR codes on screen are swapped for decoys that decode to nothing, and
 * the guest link shows a `.invalid` address. Every name and address is
 * invented.
 */

const SCREEN = { width: 1180, height: 820 };
const EVENT_ID = 'evt-open-house';
const EVENT = 'Recruitment Open House';
const TOKEN = 'decoy-guest-token';
const VENUE = 'Oakville Community Center';
const APPLICANT_EMAIL = 'taylor.quinn@example.com';
const APPLICANT = 'Taylor Q.';
const WALK_IN_EMAIL = 'sam.walker@example.com';
const NOT_FOUND = "We couldn't find you. Please see a member of staff to sign in.";

const DAY = zoneDay(0);
const iso = (d: Date) => d.toISOString();
const START = zoned(DAY, 10, 0);
const END = zoned(DAY, 14, 0);
// Opened an hour before the start, and long enough before "now" whatever time
// of day the render runs that the page reads open; the mocks say so outright.
const OPENS = zoned(zoneDay(-1), 9, 0);

const QR_DATA = {
  event_id: EVENT_ID,
  event_name: EVENT,
  event_type: 'public_education',
  start_datetime: iso(START),
  end_datetime: iso(END),
  check_in_start: iso(zoned(DAY, 9, 0)),
  check_in_end: iso(END),
  is_valid: true,
  can_check_in: true,
  location: VENUE,
  timezone: ZONE,
  user_checked_in_at: null,
  allow_guest_check_in: true,
  // The app's codes change every minute; only the people running the event
  // receive one.
  check_in_code: 'code-on-the-screen',
  check_in_pass: null,
};

const GUEST_LINK = {
  event_id: EVENT_ID,
  allow_guest_check_in: true,
  guest_token: TOKEN,
  is_open: true,
  closed_reason: null,
  check_in_opens_at: iso(OPENS),
  check_in_closes_at: iso(END),
};

const GUEST_INFO = {
  event_id: EVENT_ID,
  event_name: EVENT,
  event_type: 'public_education',
  start_datetime: iso(START),
  end_datetime: iso(END),
  location_name: VENUE,
  organization_name: 'Oakville Fire Department',
  is_open: true,
  closed_reason: null,
  collects_prospect_details: true,
  timezone: ZONE,
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const lookups: unknown[] = [];
const confirms: unknown[] = [];

async function mock(page: Page) {
  await page.route(`**/api/v1/events/${EVENT_ID}/qr-check-in-data**`, (route) => json(route, QR_DATA));
  await page.route(`**/api/v1/events/${EVENT_ID}/guest-check-in-link**`, (route) => json(route, GUEST_LINK));
  await page.route(`**/api/public/v1/event-guest/${TOKEN}/**`, (route) => {
    const req = route.request();
    const sub = new URL(req.url()).pathname.split('/').pop();
    if (sub === 'guest' && req.method() === 'GET') return json(route, GUEST_INFO);
    if (sub === 'guest-lookup' && req.method() === 'POST') {
      const body = req.postDataJSON() as { email: string };
      lookups.push(body);
      if (body.email === APPLICANT_EMAIL) {
        return json(route, {
          status: 'prospect',
          display_name: APPLICANT,
          confirm_token: 'decoy-confirm-token',
          message: 'Welcome back! Please confirm this is you.',
        });
      }
      return json(route, { status: 'not_found', message: NOT_FOUND });
    }
    if (sub === 'guest-confirm' && req.method() === 'POST') {
      confirms.push(req.postDataJSON());
      return json(route, {
        status: 'checked_in',
        attendee_id: 'att-taylor',
        event_name: EVENT,
        checked_in_at: new Date().toISOString(),
        message: `You're signed in to ${EVENT}.`,
      });
    }
    return route.fallback();
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-21-guest-qr', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await decoyOrigin(page);
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await page.goto(`/events/${EVENT_ID}/qr-code`);

  const main = page.getByRole('main');
  const memberCode = main.getByTestId('member-qr-section');
  const guestCard = main.getByTestId('guest-qr-card');
  await expect(main.getByRole('heading', { name: EVENT, level: 2 })).toBeVisible();
  await expect(memberCode.getByText('Check-in is Active')).toBeVisible();
  await decoyQr(memberCode.locator('.qr-container'));
  await decoyQr(guestCard.locator('.qr-container'));
  await expect(guestCard.getByRole('textbox', { name: 'Guest check-in link' })).toHaveValue(
    `https://logbook.oakville-fire.invalid/event-guest/${TOKEN}`
  );
  await settle(page);

  const email = page.getByLabel(/^Email/);
  const lookUp = async (address: string) => {
    await tap(page, email);
    await email.pressSequentially(address, { delay: 45 });
    await page.waitForTimeout(400);
    await email.press('Enter');
  };

  await recordShots(page, '04-chief-21-guest-qr', async (shot) => {
    await shot('member-code', async () => {
      await expect(main.getByRole('button', { name: 'Print QR Code', exact: true })).toHaveCount(0);
      await centre(page, memberCode.getByText('The code changes every minute', { exact: false }));
      await page.waitForTimeout(2500);
    });

    await shot('guest-card', async () => {
      await expect(guestCard.getByRole('heading', { name: 'Guest Check-In' })).toBeVisible();
      await centre(page, guestCard.locator('.qr-container'));
      await page.waitForTimeout(3000);
    });

    await shot(
      'controls',
      async () => {
        await expect(guestCard.getByRole('button', { name: 'Reset code' })).toBeVisible();
        await centre(page, guestCard.getByRole('button', { name: 'Print Guest QR Code' }));
        await page.waitForTimeout(3500);
      },
      // The guest page is a different address; it opens under the held frame.
      async () => {
        await page.goto(`/event-guest/${TOKEN}`);
        await expect(page.getByRole('heading', { name: 'Welcome!' })).toBeVisible();
        await expect(email).toBeVisible();
        await settle(page);
      }
    );

    await shot('guest-page', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('email', async () => {
      await centre(page, email);
      await page.waitForTimeout(1500);
      await lookUp(APPLICANT_EMAIL);
      await expect(page.getByRole('heading', { name: `Is this you, ${APPLICANT}?` })).toBeVisible();
      expect(lookups.at(-1)).toEqual({ email: APPLICANT_EMAIL });
      await page.waitForTimeout(2000);
    });

    await shot(
      'confirm',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Yes, check me in' }));
        await expect(page.getByRole('heading', { name: `You're signed in, ${APPLICANT}!` })).toBeVisible();
        await expect(page.getByText('Your attendance has been added to your application.')).toBeVisible();
        expect(confirms).toEqual([{ confirm_token: 'decoy-confirm-token' }]);
        await page.waitForTimeout(2500);
      },
      // The next visitor starts from a fresh page.
      async () => {
        await page.goto(`/event-guest/${TOKEN}`);
        await expect(email).toBeVisible();
        await settle(page);
      }
    );

    await shot('walk-in', async () => {
      await centre(page, email);
      await page.waitForTimeout(800);
      await lookUp(WALK_IN_EMAIL);
      await expect(page.getByText(NOT_FOUND)).toBeVisible();
      await page.waitForTimeout(3000);
    });

    await shot('outro', async () => {
      await centre(page, page.getByRole('button', { name: 'Try a different email' }));
      await page.waitForTimeout(800);
    });
  });
});
