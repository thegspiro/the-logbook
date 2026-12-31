import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { mockPlainProfile } from '../../lib/clearance';
import {
  SCALE,
  SCREEN,
  ZONE,
  bottomMost,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8KU — "Why Am I Not Cleared to Staff?", on the member's own phone.
 *
 * The member's CPR card ran out and an officer marked them not cleared, with a
 * note naming the next class. Their profile shows it; they then open that class
 * under Events and answer Going (the POST is asserted). Every name is invented.
 */

const EVENT_ID = 'evt-cpr';
const day = (offset: number) => zoneDay(offset).toISOString().slice(0, 10);
const NOW = zoned(zoneDay(0), 10, 0);
const CLASS = 'CPR and AED Renewal';
const NOTE = 'Your CPR card ran out. The next class is on the Events page, and Lieutenant Park teaches it.';
const posted: unknown[] = [];
const event = () => ({
  id: EVENT_ID,
  organization_id: 'org-1',
  title: CLASS,
  description: 'Two-year renewal. Bring your current card.',
  event_type: 'training',
  start_datetime: zoned(zoneDay(9), 18, 0).toISOString(),
  end_datetime: zoned(zoneDay(9), 21, 0).toISOString(),
  location: 'Station 1 Classroom',
  location_name: 'Station 1 Classroom',
  requires_rsvp: true,
  is_mandatory: false,
  is_cancelled: false,
  is_draft: false,
  allow_guests: false,
  send_reminders: true,
  reminder_target: 'going',
  reminder_schedule: [24],
  rsvp_count: 6 + posted.length,
  going_count: 6 + posted.length,
  not_going_count: 0,
  maybe_count: 0,
  max_attendees: 12,
  occupied_seats: 6 + posted.length,
  waitlist_count: 0,
  allowed_rsvp_statuses: ['going', 'not_going'],
  rsvp_deadline: zoned(zoneDay(7), 23, 59).toISOString(),
  organizer_name: 'Lt. Riley Park',
  created_by_name: 'Lt. Riley Park',
  created_at: `${day(-20)}T15:00:00Z`,
  updated_at: `${day(-20)}T15:00:00Z`,
  ...(posted.length > 0 ? { user_rsvp_status: 'going' } : {}),
});

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function mock(page: Page) {
  await mockPlainProfile(page, day(-1500));
  await page.route('**/api/v1/users/*/with-roles', (route) =>
    json(route, {
      ...TEST_USER,
      full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
      organization_id: 'org-1',
      membership_number: '118',
      status: 'active',
      membership_type: 'active',
      member_class: 'operational',
      member_status: 'regular',
      service_since: day(-1500),
      emergency_contacts: [],
      positions: [],
      roles: [],
    })
  );
  await page.route('**/api/v1/users/*/clearance', (route) =>
    json(route, {
      applies: true,
      cleared: false,
      can_see_reason: true,
      can_change: false,
      can_add: false,
      reasons: ['out_of_compliance'],
      stops: ['training_seats'],
      leave_start: null,
      leave_end: null,
      holds: [
        {
          id: 'h-1',
          reason: 'out_of_compliance',
          state: 'in_effect',
          label: 'CPR and AED',
          note: NOTE,
          effective_at: `${day(-1)}T15:00:00Z`,
          placed_by_name: 'Chief Dana Reyes',
        },
      ],
      lapses: [],
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith(`/api/v1/events/${EVENT_ID}`),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === '/api/v1/events') return json(route, [event()]);
      if (path === `/api/v1/events/${EVENT_ID}`) return json(route, event());
      if (path === `/api/v1/events/${EVENT_ID}/rsvp` && req.method() === 'POST') {
        posted.push(req.postDataJSON());
        return json(route, {
          id: 'rsvp-1',
          event_id: EVENT_ID,
          user_id: TEST_USER.id,
          status: 'going',
          guest_count: 0,
          responded_at: NOW.toISOString(),
          updated_at: NOW.toISOString(),
          checked_in: false,
        });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ku-why-am-i-not-cleared', async ({ page }) => {
  test.setTimeout(300_000);
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { memberRecord: true });
  await mock(page);
  await page.goto(`/members/${TEST_USER.id}`);

  const card = page.getByRole('region', { name: 'Cleared to staff' });
  await card.waitFor();
  await settle(page);

  await recordShots(page, '8ku-why-am-i-not-cleared', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(700);
      await centre(page, card.getByText('Not cleared to staff'));
      await page.waitForTimeout(1200);
    });
    await shot('why', async () => {
      await centre(page, card.getByText(NOTE));
      await page.waitForTimeout(2500);
    });
    await shot('still', async () => {
      const line = card.getByText('You can still sign in and sign up for classes.', { exact: false });
      await expect(line).toContainText('For now you also cannot ride in a training seat.');
      await centre(page, line);
      await page.waitForTimeout(2200);
    });
    await shot('who', async () => {
      await centre(page, card.getByText('Out of compliance'));
      await page.waitForTimeout(1800);
    });
    await shot('book', async () => {
      await tap(page, await bottomMost(page.getByRole('link', { name: 'Events', exact: true })));
      await settle(page);
      await tap(page, page.getByText(CLASS).locator('visible=true').first());
      await settle(page);
      await tap(page, page.getByRole('button', { name: 'RSVP Now' }));
      await page.getByRole('dialog').waitFor();
      await tap(page, page.getByRole('radio', { name: 'Going', exact: true }));
      await page.waitForTimeout(400);
      await tap(page, page.getByRole('button', { name: 'Submit RSVP' }));
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      expect(posted).toEqual([expect.objectContaining({ status: 'going' })]);
    });
    await shot('done', async () => {
      const heading = page.getByRole('heading', { name: 'Your RSVP' });
      await heading.waitFor();
      await centre(page, heading);
      await page.waitForTimeout(2500);
    });
  });
});
