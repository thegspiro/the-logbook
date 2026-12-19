import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DX — "Checked In Late by an Officer", on a phone, for an events
 * manager (events.manage), in a Central-time department.
 *
 * The Thursday Night Drill was scheduled for 7:00 PM and it is now 7:20.
 * The header's **Check In** (checkInMembersButton in EventDetailPage, in the
 * header once the event has started) opens EventCheckInModal, whose
 * description reads "Anyone you check in after it starts is credited from the
 * scheduled start; use Edit Times for someone who arrived late." Tapping
 * **Check In** beside Jordan Reyes is asserted to send exactly
 * `POST /events/{id}/check-in` with `{ user_id }` and nothing else. The mock
 * answers the way check_in_attendee in event_service.py does after the start:
 * checked_in_at is the scheduled start and no override field is set, so the
 * dialog reads "Checked in at 7:00 PM" and the Attendance tab's line carries
 * no "(times edited)".
 *
 * Morgan Lee was checked in by an officer at 7:05 (so stored at 7:00) but
 * really arrived at 7:15. Edit Times (useOverrideAttendance) opens on the
 * credited check-in, 7:00 PM; with no check-out yet the check-out box opens
 * empty, with "No check-out recorded. Left empty, they are credited until the
 * event ends." and a Use the scheduled end button, and is not sent. So Save Times
 * is asserted to send override_check_in_at (7:15 PM) alone; the mock answers
 * as override_rsvp_attendance would, with no check-out and no stored minutes,
 * so Morgan stays checked in.
 * Sam Porter checked in on their own at 7:12, which a self check-in keeps.
 *
 * The browser's clock is fixed. Every GET the fixtures' catch-all answers
 * with `{}` is recorded and fails the capture. Every name and address is
 * invented; no QR code is on screen.
 */

const ORG = 'org-1';
const EVENT_ID = 'evt-thursday-drill';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 19, 20);
const START = zoned(TODAY, 19, 0);
const END = zoned(TODAY, 21, 0);
const SAM_TAP = zoned(TODAY, 19, 12);
const MORGAN_ARRIVED = zoned(TODAY, 19, 15);
const STAMP = iso(zoned(zoneDay(-5), 9, 0));

interface Row {
  id: string;
  name: string;
  status: string;
  checkedInAt?: Date;
}

const MEMBERS: Row[] = [
  { id: 'reyes', name: 'Jordan Reyes', status: 'going' },
  { id: 'porter', name: 'Sam Porter', status: 'going', checkedInAt: SAM_TAP },
  { id: 'lee', name: 'Morgan Lee', status: 'going', checkedInAt: START },
  { id: 'natarajan', name: 'Priya Natarajan', status: 'going' },
  { id: 'brooks', name: 'Avery Brooks', status: 'maybe' },
];

const overrides: Record<string, { in: string }> = {};

function rsvp(row: Row) {
  const o = overrides[row.id];
  const checkedIn = Boolean(row.checkedInAt) || Boolean(o);
  return {
    id: `rsvp-${row.id}`,
    event_id: EVENT_ID,
    user_id: `u-${row.id}`,
    user_name: row.name,
    user_email: `${row.id}@example.com`,
    status: row.status,
    guest_count: 0,
    responded_at: STAMP,
    updated_at: STAMP,
    checked_in: checkedIn,
    checked_in_at: row.checkedInAt ? iso(row.checkedInAt) : null,
    checked_out_at: null,
    attendance_duration_minutes: null,
    early_check_in_minutes: null,
    credited_check_in_at: o ? o.in : row.checkedInAt ? iso(row.checkedInAt) : null,
    credited_check_out_at: null,
    credited_duration_minutes: null,
    override_check_in_at: o ? o.in : null,
    override_check_out_at: null,
    override_duration_minutes: null,
    overridden_by: o ? TEST_USER.id : null,
    overridden_at: o ? iso(NOW) : null,
    source: 'logbook',
    source_label: 'The Logbook',
  };
}

const state = {
  checkIns: [] as unknown[],
  overrides: [] as { user: string; body: unknown }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** EventResponse for the drill, which is under way. */
function drill() {
  const checkedIn = MEMBERS.filter((m) => m.checkedInAt).length;
  return {
    id: EVENT_ID,
    organization_id: ORG,
    title: 'Thursday Night Drill',
    description: 'Hose handling and forcible entry at the training ground.',
    event_type: 'training',
    start_datetime: iso(START),
    end_datetime: iso(END),
    actual_start_time: null,
    actual_end_time: null,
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
    check_in_minutes_before: 30,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(new Date(START.getTime() - 30 * 60_000)),
    check_in_closes_at: iso(END),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    postponed_at: null,
    postponed_from_start: null,
    postponement_reason: null,
    going_count: 4,
    occupied_seats: 4,
    rsvp_count: MEMBERS.length,
    maybe_count: 1,
    not_going_count: 0,
    checked_in_count: checkedIn,
    // The officer running the drill is there and checked in, so the header
    // shows "You're checked in" rather than their own green Check In link.
    user_rsvp_status: 'going',
    user_attended: true,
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
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events'], module_settings: {} })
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
  await page.route('**/api/v1/training/waivers/requests/eligibility**', (route) =>
    json(route, { detail: 'Not found' }, 404)
  );
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();
      if (method !== 'GET') state.writes.push(`${method} ${path}`);

      if (path === '' && method === 'GET') return json(route, []);
      if (path === 'missed-mandatory') return json(route, []);
      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== EVENT_ID) return route.fallback();
      if (sub === '' && method === 'GET') return json(route, drill());
      if (sub === 'check-in' && method === 'POST') {
        const body = req.postDataJSON() as { user_id?: string };
        state.checkIns.push(body);
        const row = MEMBERS.find((m) => `u-${m.id}` === body.user_id);
        if (!row) return json(route, { detail: 'User not found in organization' }, 400);
        // After the scheduled start an officer's check-in is stored at the
        // start (check_in_attendee), with no override.
        row.checkedInAt = START;
        return json(route, rsvp(row));
      }
      const overrideMatch = /^rsvps\/u-([a-z]+)\/override$/.exec(sub);
      if (overrideMatch && method === 'PATCH') {
        const body = req.postDataJSON() as { override_check_in_at: string };
        state.overrides.push({ user: `u-${overrideMatch[1]}`, body });
        const row = MEMBERS.find((m) => m.id === overrideMatch[1]);
        if (!row) return json(route, { detail: 'RSVP not found for this user' }, 404);
        overrides[row.id] = { in: body.override_check_in_at };
        return json(route, rsvp(row));
      }
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT_ID,
          total_rsvps: MEMBERS.length,
          going_count: 4,
          not_going_count: 0,
          maybe_count: 1,
          checked_in_count: MEMBERS.filter((m) => m.checkedInAt).length,
          total_guests: 0,
        });
      }
      if (sub === 'rsvps') return json(route, MEMBERS.map(rsvp));
      if (sub === 'eligible-members') {
        return json(
          route,
          MEMBERS.map((m) => {
            const [first = '', last = ''] = m.name.split(' ');
            return { id: `u-${m.id}`, first_name: first, last_name: last, email: `${m.id}@example.com` };
          })
        );
      }
      if (sub === 'attendees') {
        return json(
          route,
          MEMBERS.filter((m) => m.status === 'going').map((m) => ({
            user_id: `u-${m.id}`,
            user_name: m.name,
            status: m.status,
          }))
        );
      }
      if (['rsvp-history', 'attachments', 'attendance-petitions', 'external-attendees'].includes(sub)) {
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

test('capture 8dx-checked-in-after-the-start', async ({ page }) => {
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
  const title = main.getByRole('heading', { name: 'Thursday Night Drill' }).first();
  const checkInButton = main.getByRole('button', { name: 'Check In', exact: true });
  await title.waitFor();
  await checkInButton.waitFor();
  await expect(main.getByText("You're checked in", { exact: true })).toBeVisible();
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Check In Members' });
  const rule = dialog.getByText(
    'Check in members who are at the event. Anyone you check in after it starts is credited from the scheduled start; use Edit Times for someone who arrived late.',
    { exact: true }
  );
  const dialogRow = (name: string) =>
    dialog.locator('div.border-b').filter({ has: page.getByText(name, { exact: true }) });

  const tab = main.getByRole('tab', { name: `Attendance (${MEMBERS.length})` });
  const actions = (name: string) => page.getByRole('button', { name: `Actions for ${name}`, exact: true });
  const roster = main.locator('ul').filter({ has: actions('Jordan Reyes') });
  const line = (name: string) => roster.locator('li').filter({ has: actions(name) });
  const editDialog = page.getByRole('dialog', { name: 'Edit Attendance Times' });

  await recordShots(page, '8dx-checked-in-after-the-start', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1800);
      await tap(page, checkInButton);
      await expect(dialog).toBeVisible();
      await expect(dialogRow('Jordan Reyes')).toBeVisible();
      await settle(page);
    });

    await shot('rule', async () => {
      await expect(rule).toBeVisible();
      await centre(page, rule);
      await page.waitForTimeout(1500);
    });

    await shot('checkin', async () => {
      const jordan = dialogRow('Jordan Reyes');
      await centre(page, jordan);
      await page.waitForTimeout(600);
      expect(state.checkIns).toEqual([]);
      await tap(page, dialog.getByRole('button', { name: 'Check in Jordan Reyes', exact: true }));
      await expect(jordan.getByText('✓ Checked in at 7:00 PM', { exact: true })).toBeVisible();
      await expect(jordan.getByText('Checked In', { exact: true })).toBeVisible();
      expect(state.checkIns).toEqual([{ user_id: 'u-reyes' }]);
      await page.waitForTimeout(1500);
    });

    await shot('roster', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Done', exact: true }));
      await expect(dialog).toBeHidden();
      await centre(page, tab);
      await tap(page, tab);
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await roster.waitFor();
      const jordan = line('Jordan Reyes');
      await expect(jordan.getByText('In: 7:00 PM', { exact: true })).toBeVisible();
      await expect(jordan.getByText('(times edited)', { exact: true })).toHaveCount(0);
      await centre(page, jordan);
      await page.waitForTimeout(1500);
    });

    await shot('late', async () => {
      const morgan = line('Morgan Lee');
      await expect(morgan.getByText('In: 7:00 PM', { exact: true })).toBeVisible();
      await centre(page, morgan);
      await page.waitForTimeout(400);
      await tap(page, actions('Morgan Lee'));
      await tap(page, morgan.getByRole('button', { name: 'Edit Times', exact: true }));
      await expect(editDialog).toBeVisible();
      const checkInField = editDialog.locator('#override_check_in').locator('..');
      const checkOutField = editDialog.locator('#override_check_out').locator('..');
      // It opens on the credited check-in, the scheduled start.
      await expect(checkInField.getByLabel('Check-in time hour')).toHaveValue('7');
      await expect(checkInField.getByLabel('Check-in time minute')).toHaveValue('00');
      await expect(checkInField.getByLabel('Check-in time AM/PM')).toHaveValue('PM');
      // With no check-out the box opens empty, saying what empty means.
      await expect(editDialog.locator('#override_check_out')).toHaveValue('');
      await expect(checkOutField.getByLabel('Check-out time hour')).toHaveValue('');
      await expect(
        editDialog.getByText('No check-out recorded. Left empty, they are credited until the event ends.', {
          exact: true,
        })
      ).toBeVisible();
      await expect(editDialog.getByRole('button', { name: 'Use the scheduled end', exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      await choose(page, checkInField.getByLabel('Check-in time minute'), '15');
      await expect(checkInField.getByLabel('Check-in time minute')).toHaveValue('15');
      await page.waitForTimeout(800);
      expect(state.overrides).toEqual([]);
      await tap(page, editDialog.getByRole('button', { name: 'Save Times', exact: true }));
      await expect(editDialog).toBeHidden();
      expect(state.overrides).toHaveLength(1);
      const sent = state.overrides[0];
      expect(sent?.user).toBe('u-lee');
      expect(sent?.body).toEqual({
        override_check_in_at: iso(MORGAN_ARRIVED),
      });
      expect(sent?.body).not.toHaveProperty('override_check_out_at');
      await expect(morgan.getByText('In: 7:15 PM', { exact: true })).toBeVisible();
      await expect(morgan.getByText('(times edited)', { exact: true })).toBeVisible();
      // Still at the drill: no check-out, no duration, not Checked Out.
      await expect(morgan.getByText('Checked In', { exact: true })).toBeVisible();
      await expect(morgan.getByText('Checked Out', { exact: true })).toHaveCount(0);
      await expect(morgan.getByText(/^Out:/)).toHaveCount(0);
      await expect(morgan.getByText(/^Duration:/)).toHaveCount(0);
      await centre(page, morgan);
      await page.waitForTimeout(1200);
    });

    await shot('self', async () => {
      const sam = line('Sam Porter');
      await expect(sam.getByText('In: 7:12 PM', { exact: true })).toBeVisible();
      await expect(sam.getByText('(times edited)', { exact: true })).toHaveCount(0);
      await centre(page, sam);
      await page.waitForTimeout(1800);
    });
  });

  expect(state.writes).toEqual([`POST ${EVENT_ID}/check-in`, `PATCH ${EVENT_ID}/rsvps/u-lee/override`]);
  expect([...state.unmocked]).toEqual([]);
});
