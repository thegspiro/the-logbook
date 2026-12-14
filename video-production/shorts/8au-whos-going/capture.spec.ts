import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';

/**
 * Short 8AU — "Who's Going, and Your Place on the Waitlist".
 *
 * Recorded as an ordinary member (events.view only): an officer always sees
 * the full roster, which is the opposite of the point. The event has three
 * places, all taken, and the department lets members see who's going, so the
 * page lists three names. The RSVP endpoint answers a Yes on a full event with
 * a waitlist place, and the event then reports the member as #1 of 1, as the
 * server's promotion order does.
 */

const EVENT_ID = 'evt-open-house';
const saturday = new Date(Date.now() + 9 * 86_400_000);
saturday.setUTCDate(saturday.getUTCDate() + ((6 - saturday.getUTCDay() + 7) % 7));
const START = zoned(saturday, 8, 0).toISOString();
const END = zoned(saturday, 11, 0).toISOString();

const GOING = [
  { user_id: 'u-patel', user_name: 'Riya Patel', status: 'going' },
  { user_id: 'u-lee', user_name: 'Jordan Lee', status: 'going' },
  { user_id: 'u-okafor', user_name: 'Ada Okafor', status: 'going' },
];

let waitlisted = false;

const detail = () => ({
  id: EVENT_ID,
  organization_id: 'org-1',
  title: 'Station Open House: Setup Crew',
  description: 'Tables, the kids’ engine tour and the pancake line. Three people, three hours.',
  event_type: 'community',
  start_datetime: START,
  end_datetime: END,
  location_name: 'Station 1',
  location: 'Station 1, 200 Mill Road',
  requires_rsvp: true,
  is_mandatory: false,
  is_cancelled: false,
  is_draft: false,
  allow_guests: false,
  max_attendees: 3,
  rsvp_count: 3 + (waitlisted ? 1 : 0),
  going_count: 3,
  occupied_seats: 3,
  not_going_count: 0,
  maybe_count: 0,
  waitlist_count: waitlisted ? 1 : 0,
  allowed_rsvp_statuses: ['going', 'not_going'],
  can_view_attendees: true,
  send_reminders: true,
  reminder_target: 'going',
  reminder_schedule: [24],
  organizer_name: 'Lt. Dana Reyes',
  created_by_name: 'Lt. Dana Reyes',
  created_at: '2026-11-20T15:00:00Z',
  updated_at: '2026-11-20T15:00:00Z',
  ...(waitlisted ? { user_rsvp_status: 'waitlisted', user_waitlist_position: 1 } : {}),
});

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function mockEvent(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith(`/api/v1/events/${EVENT_ID}`),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === '/api/v1/events') return json(route, [detail()]);
      if (path === `/api/v1/events/${EVENT_ID}`) return json(route, detail());
      if (path === `/api/v1/events/${EVENT_ID}/attendees`) return json(route, GOING);
      if (path === `/api/v1/events/${EVENT_ID}/rsvp` && req.method() === 'POST') {
        waitlisted = true;
        return json(route, {
          id: 'rsvp-me',
          event_id: EVENT_ID,
          user_id: 'e2e-user-id',
          status: 'waitlisted',
          guest_count: 0,
          responded_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          checked_in: false,
        });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8au-whos-going', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['events.view'] });
  await mockEvent(page);
  await page.goto(`/events/${EVENT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8au-whos-going', async (shot) => {
    await shot('hook', async () => {
      await seen(main.getByRole('heading', { name: /Station Open House/ })).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('list', async () => {
      await centre(page, seen(main.getByRole('heading', { name: /Who.s going/ })));
    });
    await shot('full', async () => {
      await centre(page, seen(main.getByText('3 / 3 spots filled')));
    });
    await shot('rsvp', async () => {
      await tap(page, seen(main.getByRole('button', { name: 'RSVP Now' })));
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(700);
      await tap(page, page.getByRole('radio', { name: 'Going', exact: true }));
      await page.waitForTimeout(400);
      await tap(page, page.getByRole('button', { name: 'Submit RSVP' }));
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
    });
    await shot('place', async () => {
      await centre(page, seen(main.getByText(/You're #1 of 1 on the waitlist/)));
    });
    await shot('moves', async () => {
      await page.waitForTimeout(400);
    });
    await shot('outro', async () => {
      await centre(page, seen(main.getByRole('heading', { name: /Who.s going/ })));
    });
  });
});
