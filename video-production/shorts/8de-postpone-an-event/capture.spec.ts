import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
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
 * Short 8DE — "Postpone an Event, Keep the RSVPs", on a phone, for an events
 * manager (events.manage), in a Central-time department.
 *
 * Tonight's Ladder Drill starts at 6:30 PM; it is 5:45 PM and check-in opened
 * at 5:30, so one of the four members going is already checked in. More ›
 * Change status › Postpone Event opens EventPostponeModal, whose warning says
 * the RSVPs are kept and that 1 member will need to check in again
 * (checkedInCount, from the roster). The new start and end are moved a week
 * on, same times, and a reason typed. Postpone Event is asserted to POST
 * /events/evt-ladder-drill/postpone with exactly the body handlePostponeEvent
 * builds: the new start and end in UTC, the trimmed reason and
 * send_notifications true. The page then reads the event the way
 * EventService.postpone_event leaves it (new times, postponed_from_start the
 * old start, the reason, check-ins cleared) and shows the Postponed badge and
 * "Postponed from … — reason".
 *
 * The narration's notice and email to Going, Maybe and waitlisted members is
 * members_to_tell_of_a_change + _notify_postponement, and the reminders going
 * out again is the reminders_sent marker the service drops. The browser's
 * clock is fixed. Every GET the fixtures' catch-all answers with `{}` is
 * recorded and fails the capture. Every name is invented.
 */

const ORG = 'org-1';
const EVENT_ID = 'evt-ladder-drill';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NEXT = zoneDay(7);
const NOW = zoned(TODAY, 17, 45);
const START = zoned(TODAY, 18, 30);
const END = zoned(TODAY, 20, 30);
const NEW_START = zoned(NEXT, 18, 30);
const NEW_END = zoned(NEXT, 20, 30);
const STAMP = iso(zoned(zoneDay(-14), 9, 0));
const REASON = 'Ice storm warning tonight. The roads are not safe.';

const rsvp = (id: string, name: string, status: string, checkedIn = false) => ({
  id: `rsvp-${id}`,
  event_id: EVENT_ID,
  user_id: `u-${id}`,
  user_name: name,
  user_email: `${id}@example.com`,
  status,
  guest_count: 0,
  responded_at: STAMP,
  updated_at: STAMP,
  checked_in: checkedIn,
  ...(checkedIn ? { checked_in_at: iso(zoned(TODAY, 17, 36)) } : {}),
});

const state = {
  postponed: false,
  sent: [] as unknown[],
  unmocked: new Set<string>(),
};

function rsvps() {
  return [
    rsvp('brooks', 'Avery Brooks', 'going', !state.postponed),
    rsvp('reyes', 'Jordan Reyes', 'going'),
    rsvp('whitfield', 'Dana Whitfield', 'going'),
    rsvp('okafor', 'Sam Okafor', 'going'),
    rsvp('natarajan', 'Priya Natarajan', 'maybe'),
    rsvp('lee', 'Morgan Lee', 'maybe'),
    rsvp('ortiz', 'Casey Ortiz', 'not_going'),
  ];
}

/** EventResponse, before the postponement and as postpone_event leaves it. */
function drill() {
  const start = state.postponed ? NEW_START : START;
  const end = state.postponed ? NEW_END : END;
  return {
    id: EVENT_ID,
    organization_id: ORG,
    title: 'Ladder Drill',
    description: 'Ground ladder raises and a roof ladder carry. Turnout gear, helmet and gloves.',
    event_type: 'training',
    start_datetime: iso(start),
    end_datetime: iso(end),
    location_id: null,
    location: null,
    location_name: 'Station 1 Training Ground',
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going', 'maybe'],
    is_mandatory: false,
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(new Date(start.getTime() - 60 * 60_000)),
    check_in_closes_at: iso(end),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    postponed_at: state.postponed ? iso(NOW) : null,
    postponed_from_start: state.postponed ? iso(START) : null,
    postponement_reason: state.postponed ? REASON : null,
    going_count: 4,
    occupied_seats: 4,
    rsvp_count: 7,
    maybe_count: 2,
    not_going_count: 1,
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
    updated_at: state.postponed ? iso(NOW) : STAMP,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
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
  // A Training event's page asks for these to describe its training details,
  // and for the officer's own excusal answer, which this short never shows.
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/eligibility**', (route) =>
    json(route, { detail: 'Not found' }, 404)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();

      if (path === '' && method === 'GET') return json(route, []);
      if (path === 'missed-mandatory') return json(route, []);
      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== EVENT_ID) return route.fallback();
      if (sub === '' && method === 'GET') return json(route, drill());
      if (sub === 'postpone' && method === 'POST') {
        state.sent.push(req.postDataJSON());
        state.postponed = true;
        return json(route, drill());
      }
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT_ID,
          total_rsvps: 7,
          going_count: 4,
          not_going_count: 1,
          maybe_count: 2,
          checked_in_count: state.postponed ? 0 : 1,
          total_guests: 0,
        });
      }
      if (sub === 'rsvps') return json(route, rsvps());
      if (sub === 'attendees') {
        return json(
          route,
          rsvps()
            .filter((r) => r.status === 'going')
            .map((r) => ({ user_id: r.user_id, user_name: r.user_name, status: r.status }))
        );
      }
      if (
        ['rsvp-history', 'attachments', 'attendance-petitions', 'external-attendees', 'eligible-members'].includes(sub)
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

test('capture 8de-postpone-an-event', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['events.view', 'events.edit', 'events.manage'] });
  await mock(page);
  await page.goto(`/events/${EVENT_ID}`);

  const main = page.getByRole('main');
  const title = main.getByRole('heading', { name: 'Ladder Drill' }).first();
  const more = main.getByRole('button', { name: 'More', exact: true });
  await title.waitFor();
  await more.waitFor();
  await settle(page);

  const dialog = page.getByRole('dialog');
  const warning = dialog.locator('#postpone-event-description');
  const startDate = dialog.locator('#postpone-start');
  const endDate = dialog.locator('#postpone-end');
  const reason = dialog.getByRole('textbox', { name: /Reason/ });
  const notify = dialog.getByRole('checkbox', {
    name: "Tell members who RSVP'd Going or Maybe, with the old and new time",
  });
  const submit = dialog.getByRole('button', { name: 'Postpone Event', exact: true });

  await recordShots(page, '8de-postpone-an-event', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, title);
      await page.waitForTimeout(1500);
    });

    await shot('menu', async () => {
      await centre(page, more);
      await tap(page, more);
      const item = main.getByRole('button', { name: 'Postpone Event', exact: true });
      await expect(main.getByText('Change status', { exact: true })).toBeVisible();
      await centre(page, item);
      await page.waitForTimeout(900);
      await tap(page, item);
      await expect(dialog.getByRole('heading', { name: 'Postpone Event' })).toBeVisible();
    });

    await shot('kept', async () => {
      await expect(warning).toContainText(
        'RSVPs are kept. Check-ins and corrected times recorded so far are cleared, so attendance starts afresh at the new time.'
      );
      await expect(warning).toContainText('1 member is checked in now and will need to check in again.');
      await centre(page, warning);
      await page.waitForTimeout(1500);
    });

    await shot('time', async () => {
      await expect(startDate).toHaveValue(dayKey(TODAY));
      await centre(page, startDate);
      await tap(page, startDate);
      await startDate.fill(dayKey(NEXT));
      await page.waitForTimeout(500);
      await centre(page, endDate);
      await tap(page, endDate);
      await endDate.fill(dayKey(NEXT));
      await expect(dialog.getByRole('combobox', { name: 'New start time hour' })).toHaveValue('6');
      await expect(submit).toBeDisabled();
      await centre(page, reason);
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 35 });
      await expect(submit).toBeEnabled();
    });

    await shot('notify', async () => {
      await expect(notify).toBeChecked();
      await centre(page, notify);
      await page.waitForTimeout(1500);
    });

    await shot('save', async () => {
      await centre(page, submit);
      // The page re-reads the summary after the save, which the postponement
      // has left with no one checked in.
      const restats = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith('/evt-ladder-drill/stats'));
      await tap(page, submit);
      await expect.poll(() => state.sent.length).toBe(1);
      expect(state.sent[0]).toEqual({
        new_start_datetime: iso(NEW_START),
        new_end_datetime: iso(NEW_END),
        reason: REASON,
        send_notifications: true,
      });
      await expect(dialog).toBeHidden();
      await page.getByText('Event postponed', { exact: true }).waitFor();
      const badge = main.getByText('Postponed', { exact: true }).first();
      await expect(badge).toBeVisible();
      const from = main.getByText(/^Postponed from /);
      await expect(from).toContainText(REASON);
      expect(((await (await restats).json()) as { checked_in_count: number }).checked_in_count).toBe(0);
      await page.waitForTimeout(400);
      await centre(page, from);
      await page.waitForTimeout(2500);
    });
  });

  expect(state.sent).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
