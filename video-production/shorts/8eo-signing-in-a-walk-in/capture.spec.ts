import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EO — "Sign In a Walk-In Yourself", on a phone, at a recruitment open
 * house that is under way.
 *
 * As an officer with events.manage (the Guests card and its endpoints are
 * gated on it), the event page's Staffing & outreach tab: the Guests card
 * with two applicants the kiosk signed in and one guest entered earlier who
 * has not signed in. Add guest takes a walk-in's first and last name, email
 * and phone; Add and sign in is asserted to POST /external-attendees with
 * {name, email, phone} and then PATCH that row's /check-in, whose prospect_id
 * gives the "signed in and linked to their application" toast. The guest
 * entered earlier, who has no email, is then signed in with their own Sign in
 * button: one PATCH, and the plain "signed in." toast.
 *
 * What the check-in does on the server — the application opened for a
 * walk-in with an email, marked as entered by staff, and a member account
 * left alone — is check_in_external_attendee in
 * backend/app/api/v1/endpoints/events.py and open_prospect_for_staff_entry in
 * backend/app/services/guest_check_in_service.py.
 *
 * The event's guest QR code, further down the tab, is swapped for a decoy and
 * its link shows the `.invalid` address. Every name, email and phone is
 * invented. Every GET the signIn fixtures answer with their `{}` fallback is
 * recorded and fails the capture.
 */

const ORG = 'org-1';
const EVENT_ID = 'evt-open-house';
const TITLE = 'Spring Recruitment Open House';
const TOKEN = 'decoy-guest-token';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 11, 0);
const START = zoned(TODAY, 10, 0);
const END = zoned(TODAY, 14, 0);
const STAMP = iso(zoned(zoneDay(-21), 9, 0));

const WALK_IN = { first: 'Sam', last: 'Walker', email: 'sam.walker@example.com', phone: '555-0142' };
const WALK_IN_NAME = `${WALK_IN.first} ${WALK_IN.last}`;

type Guest = {
  id: string;
  event_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  organization_name: string | null;
  checked_in: boolean;
  checked_in_at: string | null;
  source: string | null;
  notes: string | null;
  prospect_id: string | null;
  created_at: string;
};

const guest = (id: string, name: string, extra: Partial<Guest>): Guest => ({
  id,
  event_id: EVENT_ID,
  name,
  email: null,
  phone: null,
  organization_name: null,
  checked_in: false,
  checked_in_at: null,
  source: null,
  notes: null,
  prospect_id: null,
  created_at: iso(zoned(TODAY, 9, 30)),
  ...extra,
});

const state = {
  guests: [
    guest('att-taylor', 'Taylor Quinn', {
      email: 'taylor.quinn@example.com',
      phone: '555-0118',
      checked_in: true,
      checked_in_at: iso(zoned(TODAY, 10, 4)),
      source: 'kiosk_qr',
      prospect_id: 'pros-taylor',
    }),
    guest('att-jordan', 'Jordan Ellis', { notes: 'Came with the Scout troop' }),
    guest('att-riley', 'Riley Moreno', {
      email: 'riley.moreno@example.org',
      phone: '555-0163',
      checked_in: true,
      checked_in_at: iso(zoned(TODAY, 10, 21)),
      source: 'kiosk_qr',
      prospect_id: 'pros-riley',
    }),
  ] as Guest[],
  posts: [] as unknown[],
  checkIns: [] as { id: string; body: string | null }[],
  unmocked: new Set<string>(),
};

const sorted = () => [...state.guests].sort((a, b) => a.name.localeCompare(b.name));

/** EventResponse for the open house, which started an hour ago. */
function openHouse() {
  return {
    id: EVENT_ID,
    organization_id: ORG,
    title: TITLE,
    description: 'Meet the crews, tour the station and learn how to apply.',
    event_type: 'recruitment',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_id: 'loc-station-1',
    location: null,
    location_name: 'Station 1 Apparatus Floor',
    requires_rsvp: false,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: false,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: false,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(zoned(TODAY, 9, 0)),
    check_in_closes_at: iso(END),
    require_checkout: false,
    allow_guest_check_in: true,
    guest_check_in_creates_prospect: true,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    postponed_from_start: null,
    postponement_reason: null,
    going_count: 0,
    occupied_seats: 0,
    rsvp_count: 0,
    user_rsvp_status: null,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
    created_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
    can_manage_organizers: true,
    can_review_attendance_requests: true,
    attendance_access: 'events_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: true,
    can_view_attendees: true,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'prospective_members'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/events/${EVENT_ID}`),
    async (route) => {
      const req = route.request();
      const sub = new URL(req.url()).pathname.replace(`/api/v1/events/${EVENT_ID}`, '').replace(/^\//, '');
      const method = req.method();

      if (sub === '') return json(route, openHouse());
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT_ID,
          total_rsvps: 0,
          going_count: 0,
          not_going_count: 0,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (sub === 'external-attendees' && method === 'GET') return json(route, sorted());
      if (sub === 'external-attendees' && method === 'POST') {
        const body = req.postDataJSON() as { name: string; email?: string; phone?: string };
        state.posts.push(body);
        const row = guest('att-sam', body.name, { email: body.email ?? null, phone: body.phone ?? null });
        state.guests.push(row);
        return json(route, row, 201);
      }
      const checkIn = /^external-attendees\/([^/]+)\/check-in$/.exec(sub);
      if (checkIn && method === 'PATCH') {
        const id = checkIn[1] ?? '';
        state.checkIns.push({ id, body: req.postData() });
        const row = state.guests.find((g) => g.id === id);
        if (!row) return json(route, { detail: 'External attendee not found' }, 404);
        row.checked_in = true;
        row.checked_in_at = iso(NOW);
        // As the server does: an email at an event feeding the pipeline opens an application.
        if (row.email) row.prospect_id = `pros-${id.replace('att-', '')}`;
        return json(route, { status: 'checked_in', attendee_id: id, prospect_id: row.prospect_id });
      }
      if (sub === 'guest-check-in-link' && method === 'GET') {
        return json(route, {
          event_id: EVENT_ID,
          allow_guest_check_in: true,
          guest_token: TOKEN,
          is_open: true,
          closed_reason: null,
          check_in_opens_at: iso(zoned(TODAY, 9, 0)),
          check_in_closes_at: iso(END),
        });
      }
      if (
        ['rsvps', 'rsvp-history', 'attachments', 'attendees', 'attendance-petitions', 'eligible-members'].includes(sub)
      ) {
        return json(route, []);
      }
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8eo-signing-in-a-walk-in', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\//, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await decoyOrigin(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['events.view', 'events.manage'] });
  await mock(page);
  await page.goto(`/events/${EVENT_ID}`);

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: TITLE }).first().waitFor();
  const guests = main.locator('section[aria-labelledby="event-guests-heading"]');
  const staffing = main.getByRole('tab', { name: 'Staffing & outreach', exact: true });
  await settle(page);

  await recordShots(page, '8eo-signing-in-a-walk-in', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, staffing);
      await tap(page, staffing);
      await expect(staffing).toHaveAttribute('aria-selected', 'true');
      await guests.waitFor();
      const guestCode = main.locator('section[aria-labelledby="guest-qr-heading"]');
      await decoyQr(guestCode.locator('.qr-container'));
      await page.waitForTimeout(400);
    });

    await shot('card', async () => {
      await centre(page, guests);
      await expect(guests.getByRole('heading', { name: 'Guests (3)' })).toBeVisible();
      await expect(guests).toContainText(
        'People who are not members. Guests are not counted in attendance. 2 signed in.'
      );
      await page.waitForTimeout(1500);
    });

    const dialog = page.getByRole('dialog', { name: 'Add guest' });
    await shot('add', async () => {
      await tap(page, guests.getByRole('button', { name: 'Add guest' }));
      await dialog.waitFor();
      await expect(dialog).toContainText(
        'With an email, a visitor who is not yet an applicant gets an application opened in the prospective members pipeline.'
      );
      await page.waitForTimeout(600);
      const first = dialog.getByLabel('First name');
      await tap(page, first);
      await first.pressSequentially(WALK_IN.first, { delay: 60 });
      const last = dialog.getByLabel('Last name');
      await tap(page, last);
      await last.pressSequentially(WALK_IN.last, { delay: 60 });
      await page.waitForTimeout(400);
    });

    await shot('contact', async () => {
      const email = dialog.getByLabel('Email');
      await tap(page, email);
      await email.pressSequentially(WALK_IN.email, { delay: 40 });
      const phone = dialog.getByLabel('Phone');
      await tap(page, phone);
      await phone.pressSequentially(WALK_IN.phone, { delay: 60 });
      await page.waitForTimeout(500);
    });

    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Add and sign in' }));
      await expect(page.getByText(`${WALK_IN_NAME} signed in and linked to their application.`)).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(state.posts).toEqual([{ name: WALK_IN_NAME, email: WALK_IN.email, phone: WALK_IN.phone }]);
      expect(state.checkIns).toEqual([{ id: 'att-sam', body: null }]);
      await expect(guests.getByRole('heading', { name: 'Guests (4)' })).toBeVisible();
      await expect(guests).toContainText('3 signed in.');
      await centre(page, guests.getByText(WALK_IN_NAME, { exact: true }));
      await page.waitForTimeout(1500);
    });

    const jordan = guests.getByRole('button', { name: 'Sign in Jordan Ellis' });
    await shot('earlier', async () => {
      await centre(page, jordan);
      await page.waitForTimeout(1200);
      await tap(page, jordan);
      await expect(page.getByText('Jordan Ellis signed in.', { exact: true })).toBeVisible();
      expect(state.checkIns).toEqual([
        { id: 'att-sam', body: null },
        { id: 'att-jordan', body: null },
      ]);
      await expect(jordan).toBeHidden();
      await expect(guests).toContainText('4 signed in.');
      await page.waitForTimeout(800);
    });

    await shot('member', async () => {
      await page.waitForTimeout(1500);
    });
  });

  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
