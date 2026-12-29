import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GU — "I Was There — Asking to Be Marked Present", on a phone, as a
 * member who cannot manage events or decide attendance requests.
 *
 * Last night's Hose Testing Drill (6:30–8:30 PM) is over and its check-in
 * window closed at the end, so EventDetailPage's attendancePetitionsOpen is
 * true and EventAttendancePetitionPrompt asks the server
 * (`GET /events/{id}/attendance-petitions/mine`), which answers can_request.
 * The card reads "Were you at this event but never checked in? Ask the
 * organizer to mark you present." with I was there; the dialog Ask to be
 * marked present takes a reason and the optional arrival and departure.
 *
 * Send request is asserted to POST /events/{id}/attendance-petitions with
 * exactly { reason, requested_check_in_at, requested_check_out_at } as UTC
 * instants for 6:30 and 8:30 PM yesterday in the department's zone, and to be
 * the only write. The notice then reads the pending request with Withdraw
 * request (can_withdraw). Off camera the organizer approves it — the mock
 * flips the request to approved — and a reload shows "Your attendance was
 * confirmed by Lt. Robin Hale." with the organizer's note.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const ME = TEST_USER.id;
const PERMISSIONS = ['events.view'];
const EVENT_ID = 'evt-hose-testing-drill';
const PETITION_ID = 'pet-8gu-0001';
const ORGANIZER = 'Lt. Robin Hale';
const REASON = 'My phone died on the way in, so I could not scan the code. I ran the hose tester with Engine 2.';
const NOTE = 'Saw you on the hose tester all night.';
const iso = (d: Date) => d.toISOString();

/** The capture's dates, read as the test starts (never at import). */
function clock() {
  const today = zoneDay(0);
  const yesterday = zoneDay(-1);
  return {
    now: zoned(today, 10, 20),
    sent: zoned(today, 10, 21),
    decided: zoned(today, 12, 5),
    yesterday,
    start: zoned(yesterday, 18, 30),
    end: zoned(yesterday, 20, 30),
    stamp: zoned(zoneDay(-20), 9, 0),
  };
}
type Clock = ReturnType<typeof clock>;

const state = {
  petition: null as null | Record<string, unknown>,
  bodies: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function drill(t: Clock) {
  return {
    id: EVENT_ID,
    organization_id: 'org-1',
    title: 'Hose Testing Drill',
    description: 'Annual service test of every length of supply and attack hose on Engines 1 and 2.',
    event_type: 'training',
    start_datetime: iso(t.start),
    end_datetime: iso(t.end),
    location_id: null,
    location: 'Station 1 Apparatus Floor',
    location_name: 'Station 1 Apparatus Floor',
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
    check_in_window_type: 'flexible',
    check_in_minutes_before: 30,
    check_in_minutes_after: 0,
    check_in_opens_at: iso(new Date(t.start.getTime() - 30 * 60_000)),
    check_in_closes_at: iso(t.end),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    going_count: 14,
    occupied_seats: 14,
    rsvp_count: 16,
    maybe_count: 0,
    not_going_count: 2,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: 'going',
    user_rsvp: { status: 'going', guest_count: 0, notes: null },
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: ORGANIZER,
    created_by_name: ORGANIZER,
    can_view_attendees: false,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_correct_attendance_times: false,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: iso(t.stamp),
    updated_at: iso(t.stamp),
  };
}

/** MyAttendancePetitionResponse for this member and drill. */
function mine() {
  if (!state.petition) return { petition: null, can_request: true, unavailable_reason: null, can_withdraw: false };
  const pending = state.petition.status === 'pending';
  return {
    petition: state.petition,
    can_request: false,
    unavailable_reason: 'You have already requested attendance credit for this event',
    can_withdraw: pending,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, t: Clock) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/me/event-needs', (route) =>
    json(route, { dietary_restrictions: null, accessibility_needs: null })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  // A drill that is over takes no waiver request; the card renders nothing.
  await page.route('**/api/v1/training/waivers/requests/eligibility**', (route) =>
    json(route, { detail: 'Not found' }, 404)
  );
  // The training event view loads these to label its details; the drill has none.
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();
      if (url.pathname === '/api/v1/events') return json(route, []);
      const [id = '', ...rest] = url.pathname.replace(/^\/api\/v1\/events\//, '').split('/');
      if (id !== EVENT_ID) return route.fallback();
      const sub = rest.join('/');
      if (sub === '' && method === 'GET') return json(route, drill(t));
      if (sub === 'attendance-petitions/mine' && method === 'GET') return json(route, mine());
      if (sub === 'attendance-petitions' && method === 'POST') {
        const body = req.postDataJSON() as {
          reason: string;
          requested_check_in_at?: string;
          requested_check_out_at?: string;
        };
        state.bodies.push(body);
        state.petition = {
          id: PETITION_ID,
          event_id: EVENT_ID,
          user_id: ME,
          user_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
          status: 'pending',
          reason: body.reason,
          requested_check_in_at: body.requested_check_in_at ?? null,
          requested_check_out_at: body.requested_check_out_at ?? null,
          reviewed_by: null,
          reviewed_by_name: null,
          reviewed_at: null,
          review_note: null,
          created_at: iso(t.sent),
          withdrawal_count: 0,
        };
        return json(route, state.petition, 201);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gu-i-was-there', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  const t = clock();
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await page.clock.setFixedTime(t.now);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, t);
  await page.goto(`/events/${EVENT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const prompt = main.getByText('Were you at this event but never checked in? Ask the organizer to mark you present.', {
    exact: true,
  });
  const iWasThere = main.getByRole('button', { name: 'I was there' });
  const dialog = page.getByRole('dialog', { name: 'Ask to be marked present' });
  const reason = dialog.getByLabel('Why is there no check-in?');
  const arrived = dialog.locator('#attendance-petition-arrived');
  const left = dialog.locator('#attendance-petition-left');

  await recordShots(page, '8gu-i-was-there', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Hose Testing Drill' }).first()).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('prompt', async () => {
      await expect(prompt).toBeVisible();
      await centre(page, prompt);
      await page.waitForTimeout(3500);
      await tap(page, iWasThere);
      await expect(dialog).toBeVisible();
    });

    await shot('reason', async () => {
      await expect(
        dialog.getByText(
          'The event organizer will be notified and can confirm your attendance or decline the request. You can withdraw it while it is waiting; once it has been decided, the decision stands.'
        )
      ).toBeVisible();
      await page.waitForTimeout(800);
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 22 });
    });

    await shot('times', async () => {
      await centre(page, arrived);
      await arrived.fill(dayKey(t.yesterday));
      await choose(page, dialog.getByRole('combobox', { name: 'Arrival time hour' }), '6');
      await choose(page, dialog.getByRole('combobox', { name: 'Arrival time minute' }), '30');
      await choose(page, dialog.getByRole('combobox', { name: 'Arrival time AM/PM' }), 'PM');
      await centre(page, left);
      await left.fill(dayKey(t.yesterday));
      await choose(page, dialog.getByRole('combobox', { name: 'Departure time hour' }), '8');
      await choose(page, dialog.getByRole('combobox', { name: 'Departure time minute' }), '30');
      await choose(page, dialog.getByRole('combobox', { name: 'Departure time AM/PM' }), 'PM');
      await page.waitForTimeout(500);
    });

    await shot('send', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Send request' }));
      await expect.poll(() => state.bodies.length).toBe(1);
      expect(state.bodies).toEqual([
        {
          reason: REASON,
          requested_check_in_at: iso(t.start),
          requested_check_out_at: iso(t.end),
        },
      ]);
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Request sent to the event organizer', { exact: true })).toBeVisible();
    });

    const waiting = main.getByText(/You asked to be marked present on .+ The event organizer has been notified/);
    await shot(
      'waiting',
      async () => {
        await expect(waiting).toBeVisible();
        await expect(main.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
        await expect(iWasThere).toHaveCount(0);
        await centre(page, waiting);
        await page.waitForTimeout(1500);
      },
      async () => {
        // The organizer approves it on their own phone, with the times they confirm.
        state.petition = {
          ...state.petition,
          status: 'approved',
          reviewed_by: 'crew-9',
          reviewed_by_name: ORGANIZER,
          reviewed_at: iso(t.decided),
          review_note: NOTE,
        };
        await page.clock.setFixedTime(t.decided);
        await page.reload();
        await settle(page);
      }
    );

    await shot('decided', async () => {
      const confirmed = main.getByText(`Your attendance was confirmed by ${ORGANIZER}.`);
      await expect(confirmed).toBeVisible();
      await expect(main.getByText(`Note: ${NOTE}`)).toBeVisible();
      await centre(page, confirmed);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([`POST /api/v1/events/${EVENT_ID}/attendance-petitions`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
