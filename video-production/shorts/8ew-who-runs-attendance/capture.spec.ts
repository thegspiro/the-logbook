import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  buildDir,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  decoyOrigin,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EW — "Run Your Own Event's Attendance", on a phone, in a
 * Central-time department.
 *
 * The viewer holds training.manage but not events.manage, and is the
 * alternate organizer of tonight's Monthly Officers Meeting (a business
 * meeting, so attendance_access is "organizer": attendance_access in
 * backend/app/api/v1/endpoints/events.py checks events.manage, then
 * training.manage on a Training event, then the organizer pair). The meeting
 * started at 7:00 PM and it is 7:10; the viewer checked themselves in by
 * scanning, so the header reads "You're checked in".
 *
 * EventDetailPage gives them, with no events.manage, the header's **Check In**
 * (checkInMembersButton, which opens EventCheckInModal) and the Attendance
 * tab (EventRSVPSection), and nothing else: no Edit, End Event, Finalize,
 * Record Times or More. fetchEligibleMembers leaves the viewer out of the
 * Check In Members list (the mock serves them in it, as the server does), and
 * readOnlyUserId takes Check In, Edit Times and Remove off their own row,
 * matching _refuse_own_attendance on the server. Checking in Jordan Reyes is
 * asserted to send exactly `POST /events/{id}/check-in` with `{ user_id }`.
 *
 * Then, off camera, this morning's Saturday Pump Training (a Training event,
 * over and not finalized), which the viewer does not organize: attendance_access
 * "training_manager", can_edit_event true, so the header carries Check In,
 * Edit, Finalize Attendance and Record Times, and the roster's menu Edit
 * Times. The organizer's missing Edit Times on a Training event
 * (may_correct_attendance_times) is narrated over it, not shown.
 *
 * The browser's clock is fixed. Every GET the fixtures' catch-all answers
 * with `{}` is recorded and fails the capture, and every write is recorded and
 * asserted. Every name and address is invented; no QR code is on screen.
 */

const SHORT = '8ew-who-runs-attendance';
const ORG = 'org-1';
const MEETING_ID = 'evt-officers-meeting';
const DRILL_ID = 'evt-pump-training';
const ME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 19, 10);
const STAMP = iso(zoned(zoneDay(-6), 9, 0));

interface Row {
  id: string;
  name: string;
  status: string | null;
  checkedInAt?: Date;
  checkedOutAt?: Date;
}

interface Scene {
  id: string;
  title: string;
  description: string;
  type: string;
  start: Date;
  end: Date;
  location: string;
  members: Row[];
  extra: Record<string, unknown>;
}

const MEETING_START = zoned(TODAY, 19, 0);
const DRILL_START = zoned(TODAY, 8, 0);
const DRILL_END = zoned(TODAY, 12, 0);

const meeting: Scene = {
  id: MEETING_ID,
  title: 'Monthly Officers Meeting',
  description: 'Budget review, apparatus report and the spring training calendar.',
  type: 'business_meeting',
  start: MEETING_START,
  end: zoned(TODAY, 21, 0),
  location: 'Station 1 Training Room',
  members: [
    { id: 'whitfield', name: 'Dana Whitfield', status: 'going', checkedInAt: MEETING_START },
    { id: 'me', name: ME, status: 'going', checkedInAt: MEETING_START },
    { id: 'reyes', name: 'Jordan Reyes', status: 'going' },
    { id: 'natarajan', name: 'Priya Natarajan', status: 'going', checkedInAt: zoned(TODAY, 19, 4) },
    { id: 'porter', name: 'Sam Porter', status: 'maybe' },
    { id: 'lee', name: 'Morgan Lee', status: null },
  ],
  extra: {
    organizer_id: 'u-whitfield',
    alternate_organizer_id: TEST_USER.id,
    organizer_name: 'Dana Whitfield',
    alternate_organizer_name: ME,
    user_rsvp_status: 'going',
    user_attended: true,
    can_manage_organizers: true,
    can_review_attendance_requests: true,
    attendance_access: 'organizer',
    can_correct_attendance_times: true,
    can_edit_event: false,
    can_reopen_attendance: false,
  },
};

const drill: Scene = {
  id: DRILL_ID,
  title: 'Saturday Pump Training',
  description: 'Drafting, relay pumping and pump panel operation at the pond.',
  type: 'training',
  start: DRILL_START,
  end: DRILL_END,
  location: 'Station 2 Training Ground',
  members: [
    { id: 'reyes', name: 'Jordan Reyes', status: 'going', checkedInAt: DRILL_START, checkedOutAt: DRILL_END },
    { id: 'porter', name: 'Sam Porter', status: 'going', checkedInAt: DRILL_START, checkedOutAt: DRILL_END },
    { id: 'lee', name: 'Morgan Lee', status: 'going', checkedInAt: zoned(TODAY, 8, 20), checkedOutAt: DRILL_END },
    { id: 'natarajan', name: 'Priya Natarajan', status: 'not_going' },
  ],
  extra: {
    organizer_id: 'u-whitfield',
    alternate_organizer_id: null,
    organizer_name: 'Dana Whitfield',
    alternate_organizer_name: null,
    user_rsvp_status: null,
    user_attended: false,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: 'training_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: true,
  },
};

const uid = (row: Row) => (row.id === 'me' ? TEST_USER.id : `u-${row.id}`);
const email = (row: Row) => (row.id === 'me' ? TEST_USER.email : `${row.id}@example.com`);
const minutes = (row: Row) =>
  row.checkedInAt && row.checkedOutAt
    ? Math.round((row.checkedOutAt.getTime() - row.checkedInAt.getTime()) / 60_000)
    : null;

function rsvp(scene: Scene, row: Row) {
  const checkedIn = Boolean(row.checkedInAt);
  return {
    id: `rsvp-${scene.id}-${row.id}`,
    event_id: scene.id,
    user_id: uid(row),
    user_name: row.name,
    user_email: email(row),
    status: row.status,
    guest_count: 0,
    responded_at: STAMP,
    updated_at: STAMP,
    checked_in: checkedIn,
    checked_in_at: row.checkedInAt ? iso(row.checkedInAt) : null,
    checked_out_at: row.checkedOutAt ? iso(row.checkedOutAt) : null,
    attendance_duration_minutes: minutes(row),
    early_check_in_minutes: null,
    credited_check_in_at: row.checkedInAt ? iso(row.checkedInAt) : null,
    credited_check_out_at: row.checkedOutAt ? iso(row.checkedOutAt) : null,
    credited_duration_minutes: minutes(row),
    override_check_in_at: null,
    override_check_out_at: null,
    override_duration_minutes: null,
    overridden_by: null,
    overridden_at: null,
    source: 'logbook',
    source_label: 'The Logbook',
  };
}

const responded = (scene: Scene) => scene.members.filter((m) => m.status !== null);
const count = (scene: Scene, status: string) => scene.members.filter((m) => m.status === status).length;

function eventResponse(scene: Scene) {
  return {
    id: scene.id,
    organization_id: ORG,
    title: scene.title,
    description: scene.description,
    event_type: scene.type,
    start_datetime: iso(scene.start),
    end_datetime: iso(scene.end),
    actual_start_time: null,
    actual_end_time: null,
    location_id: null,
    location: null,
    location_name: scene.location,
    requires_rsvp: false,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going', 'maybe'],
    is_mandatory: false,
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: false,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 30,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(new Date(scene.start.getTime() - 30 * 60_000)),
    check_in_closes_at: iso(scene.end),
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
    going_count: count(scene, 'going'),
    occupied_seats: count(scene, 'going'),
    rsvp_count: responded(scene).length,
    maybe_count: count(scene, 'maybe'),
    not_going_count: count(scene, 'not_going'),
    checked_in_count: scene.members.filter((m) => m.checkedInAt).length,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    created_by_name: 'Dana Whitfield',
    can_view_attendees: true,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: STAMP,
    updated_at: STAMP,
    ...scene.extra,
  };
}

const state = {
  checkIns: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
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
  await page.route('**/api/v1/training/waivers/requests/eligibility**', (route) =>
    json(route, { detail: 'Not found' }, 404)
  );
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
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
      const scene = [meeting, drill].find((s) => s.id === id);
      if (!scene) return route.fallback();
      if (sub === '' && method === 'GET') return json(route, eventResponse(scene));
      if (sub === 'check-in' && method === 'POST') {
        const body = req.postDataJSON() as { user_id?: string };
        state.checkIns.push(body);
        const row = scene.members.find((m) => uid(m) === body.user_id);
        if (!row) return json(route, { detail: 'User not found in organization' }, 400);
        // After the scheduled start an officer's check-in is stored at the
        // start (check_in_attendee in event_service.py).
        row.checkedInAt = scene.start;
        return json(route, rsvp(scene, row));
      }
      if (sub === 'stats') {
        return json(route, {
          event_id: scene.id,
          total_rsvps: responded(scene).length,
          going_count: count(scene, 'going'),
          not_going_count: count(scene, 'not_going'),
          maybe_count: count(scene, 'maybe'),
          checked_in_count: scene.members.filter((m) => m.checkedInAt).length,
          total_guests: 0,
        });
      }
      if (sub === 'rsvps')
        return json(
          route,
          responded(scene).map((m) => rsvp(scene, m))
        );
      if (sub === 'eligible-members') {
        // The server lists every active member, the organizer included; the
        // page is what leaves them out of their own list.
        return json(
          route,
          scene.members.map((m) => {
            const [first = '', last = ''] = m.name.split(' ');
            return { id: uid(m), first_name: first, last_name: last, email: email(m) };
          })
        );
      }
      if (['rsvp-history', 'attachments', 'attendance-petitions', 'external-attendees', 'attendees'].includes(sub)) {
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

test('capture 8ew-who-runs-attendance', async ({ page }) => {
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
  await decoyOrigin(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['events.view', 'training.manage'] });
  await mock(page);
  await page.goto(`/events/${MEETING_ID}`);

  const main = page.getByRole('main');
  const header = (title: string) => main.getByRole('heading', { name: title }).first();
  const checkInButton = main.getByRole('button', { name: 'Check In', exact: true });
  await header(meeting.title).waitFor();
  await checkInButton.waitFor();
  await expect(main.getByText("You're checked in", { exact: true })).toBeVisible();
  for (const name of ['More', 'End Event', 'Finalize Attendance', 'Record Times']) {
    await expect(main.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(main.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  const organizedBy = main.getByText('Organized by', { exact: true }).locator('..');
  await expect(organizedBy.getByText(`Alternate: ${ME}`, { exact: true })).toBeVisible();
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Check In Members' });
  const dialogRow = (name: string) =>
    dialog.locator('div.border-b').filter({ has: page.getByText(name, { exact: true }) });
  const actions = (name: string) => page.getByRole('button', { name: `Actions for ${name}`, exact: true });
  const line = (name: string) => main.locator('li').filter({ has: actions(name) });
  const tab = (n: number) => main.getByRole('tab', { name: `Attendance (${n})`, exact: true });

  await recordShots(page, SHORT, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2500);
      await centre(page, organizedBy);
      await page.waitForTimeout(1500);
    });

    await shot('checkin', async () => {
      await centre(page, header(meeting.title));
      await page.waitForTimeout(500);
      await tap(page, checkInButton);
      await expect(dialog).toBeVisible();
      await expect(dialogRow('Jordan Reyes')).toBeVisible();
      await expect(dialogRow('Morgan Lee')).toBeVisible();
      // The page leaves the organizer out of their own list.
      await expect(dialog.getByText(ME, { exact: true })).toHaveCount(0);
      await page.waitForTimeout(1500);
      const jordan = dialogRow('Jordan Reyes');
      await centre(page, jordan);
      expect(state.checkIns).toEqual([]);
      await tap(page, dialog.getByRole('button', { name: 'Check in Jordan Reyes', exact: true }));
      await expect(jordan.getByText('Checked In', { exact: true })).toBeVisible();
      expect(state.checkIns).toEqual([{ user_id: 'u-reyes' }]);
      await page.waitForTimeout(800);
    });

    await shot('own', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Done', exact: true }));
      await expect(dialog).toBeHidden();
      const attendance = tab(responded(meeting).length);
      await centre(page, attendance);
      await tap(page, attendance);
      await expect(attendance).toHaveAttribute('aria-selected', 'true');
      const mine = line(ME);
      await mine.waitFor();
      await expect(line('Jordan Reyes').getByText('Checked In', { exact: true })).toBeVisible();
      await centre(page, mine);
      await page.waitForTimeout(800);
      await tap(page, actions(ME));
      await expect(mine.getByText(TEST_USER.email, { exact: true })).toBeVisible();
      await expect(mine.getByRole('button', { name: 'Edit Times', exact: true })).toHaveCount(0);
      await expect(mine.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
      await page.waitForTimeout(1500);
    });

    await shot('limits', async () => {
      await tap(page, actions(ME));
      await centre(page, header(meeting.title));
      // The training event is opened off camera at the end of this line, so
      // the meeting's header stays on screen for all of it and no silent
      // frozen frame follows.
      const said = (
        JSON.parse(readFileSync(join(buildDir(SHORT), 'audio', 'durations.json'), 'utf8')) as Record<string, number>
      ).limits;
      await page.waitForTimeout(Math.max(1500, ((said ?? 0) - 2.5) * 1000));
      await offCamera(async () => {
        await page.goto(`/events/${DRILL_ID}`);
        await header(drill.title).waitFor();
        await main.getByRole('button', { name: 'Record Times', exact: true }).waitFor();
        await settle(page);
      });
    });

    await shot('training', async () => {
      for (const name of ['Check In', 'Finalize Attendance', 'Record Times']) {
        await expect(main.getByRole('button', { name, exact: true })).toBeVisible();
      }
      await expect(main.getByRole('link', { name: 'Edit', exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('button', { name: 'Record Times', exact: true }));
      await page.waitForTimeout(1500);
    });

    await shot('credit', async () => {
      const attendance = tab(responded(drill).length);
      await centre(page, attendance);
      await tap(page, attendance);
      await expect(attendance).toHaveAttribute('aria-selected', 'true');
      const morgan = line('Morgan Lee');
      await morgan.waitFor();
      await centre(page, morgan);
      await page.waitForTimeout(500);
      await tap(page, actions('Morgan Lee'));
      await expect(morgan.getByRole('button', { name: 'Edit Times', exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([`POST ${MEETING_ID}/check-in`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
