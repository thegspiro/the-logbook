import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, decoyQr, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Member Guide, Chapter 3 — "Events & RSVPs", on a landscape tablet.
 *
 * Serves a week of events around a fixed clock (6:20 PM on the render day):
 * a drill that counts toward attendance, a meeting, a kitchen-crew slot that
 * is already full, tonight's hose testing with check-in open, and two past
 * events, one of them mandatory with no check-in. RSVPs, the waitlist, the
 * check-in and the "I was there" request are all remembered, so each screen
 * shows what the one before it did. Responses are snake_case, as the event
 * schemas are.
 */

const ME = 'e2e-user-id'; // signIn's fixture user
const SCREEN = { width: 1180, height: 820 };
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 18, 20);
const day = (offset: number) => zoneDay(offset);
const iso = (d: Date) => d.toISOString();

interface Ev {
  id: string;
  title: string;
  event_type: string;
  start: Date;
  end: Date;
  location_name: string;
  description: string;
  requires_rsvp: boolean;
  is_mandatory: boolean;
  counts_toward_attendance: boolean;
  going_count: number;
  max_attendees: number | null;
  rsvp_deadline: Date | null;
  check_in_opens_at: Date;
  check_in_closes_at: Date;
  user_attended: boolean;
  /** The outreach signup sheet's seats, for an event that has one. */
  seats?: { role: string; label: string; member_name: string | null }[];
}

const EVENTS: Ev[] = [
  {
    id: 'evt-hose',
    title: 'Annual Hose Testing',
    event_type: 'training',
    start: zoned(TODAY, 19, 0),
    end: zoned(TODAY, 21, 0),
    location_name: 'Station 1 Apparatus Bay',
    description: 'Service testing of every length on Engine 1 and Engine 2. Gloves and eye protection.',
    requires_rsvp: false,
    is_mandatory: false,
    counts_toward_attendance: false,
    going_count: 11,
    max_attendees: null,
    rsvp_deadline: null,
    check_in_opens_at: zoned(TODAY, 18, 0),
    check_in_closes_at: zoned(TODAY, 21, 0),
    user_attended: false,
  },
  {
    id: 'evt-drill',
    title: 'Monday Night Drill: Ladder Operations',
    event_type: 'training',
    start: zoned(day(2), 19, 0),
    end: zoned(day(2), 21, 30),
    location_name: 'Station 1 Training Grounds',
    description: 'Ground ladder raises, roof work and a timed evolution. Full turnout gear.',
    requires_rsvp: true,
    is_mandatory: true,
    counts_toward_attendance: true,
    going_count: 14,
    max_attendees: null,
    rsvp_deadline: zoned(day(1), 21, 0),
    check_in_opens_at: zoned(day(2), 18, 0),
    check_in_closes_at: zoned(day(2), 21, 30),
    user_attended: false,
  },
  {
    id: 'evt-meeting',
    title: 'Monthly Business Meeting',
    event_type: 'business_meeting',
    start: zoned(day(5), 19, 30),
    end: zoned(day(5), 21, 0),
    location_name: 'Station 1 Conference Room',
    description: 'Officer reports, the apparatus committee update and new business.',
    requires_rsvp: true,
    is_mandatory: true,
    counts_toward_attendance: false,
    going_count: 22,
    max_attendees: null,
    rsvp_deadline: null,
    check_in_opens_at: zoned(day(5), 18, 30),
    check_in_closes_at: zoned(day(5), 21, 0),
    user_attended: false,
  },
  {
    id: 'evt-breakfast',
    title: 'Pancake Breakfast: Kitchen Crew',
    event_type: 'fundraiser',
    start: zoned(day(9), 6, 30),
    end: zoned(day(9), 11, 0),
    location_name: 'Station 1 Hall',
    description: 'Three people on the griddle and the coffee for the spring fundraiser.',
    requires_rsvp: true,
    is_mandatory: false,
    counts_toward_attendance: false,
    going_count: 3,
    max_attendees: 3,
    rsvp_deadline: null,
    check_in_opens_at: zoned(day(9), 6, 0),
    check_in_closes_at: zoned(day(9), 11, 0),
    user_attended: false,
  },
  {
    id: 'evt-openhouse',
    title: 'Open House: Smoke Alarm Booth',
    event_type: 'public_education',
    start: zoned(day(12), 10, 0),
    end: zoned(day(12), 14, 0),
    location_name: 'Station 2 Apparatus Bay',
    description: 'Smoke alarm demonstrations and a kids corner for the spring open house.',
    requires_rsvp: false,
    is_mandatory: false,
    counts_toward_attendance: false,
    going_count: 0,
    max_attendees: null,
    rsvp_deadline: null,
    check_in_opens_at: zoned(day(12), 9, 30),
    check_in_closes_at: zoned(day(12), 14, 0),
    user_attended: false,
    seats: [
      { role: 'booth_lead', label: 'Booth lead', member_name: 'Capt. Dana Smith' },
      { role: 'alarm_demo', label: 'Smoke alarm demo', member_name: 'Jordan Reyes' },
      { role: 'alarm_demo', label: 'Smoke alarm demo', member_name: null },
      { role: 'kids_corner', label: 'Kids corner', member_name: null },
      { role: 'kids_corner', label: 'Kids corner', member_name: null },
    ],
  },
];

const PAST: Ev[] = [
  {
    id: 'evt-pastdrill',
    title: 'Monday Night Drill: Hose Advancement',
    event_type: 'training',
    start: zoned(day(-6), 19, 0),
    end: zoned(day(-6), 21, 30),
    location_name: 'Station 1 Training Grounds',
    description: 'Stretching and advancing attack lines, with a stairwell evolution.',
    requires_rsvp: true,
    is_mandatory: true,
    counts_toward_attendance: true,
    going_count: 16,
    max_attendees: null,
    rsvp_deadline: null,
    check_in_opens_at: zoned(day(-6), 18, 0),
    check_in_closes_at: zoned(day(-6), 21, 30),
    user_attended: false,
  },
  {
    id: 'evt-pastmeeting',
    title: 'Monthly Business Meeting',
    event_type: 'business_meeting',
    start: zoned(day(-12), 19, 30),
    end: zoned(day(-12), 21, 0),
    location_name: 'Station 1 Conference Room',
    description: 'Officer reports and the budget review.',
    requires_rsvp: true,
    is_mandatory: true,
    counts_toward_attendance: false,
    going_count: 24,
    max_attendees: null,
    rsvp_deadline: null,
    check_in_opens_at: zoned(day(-12), 18, 30),
    check_in_closes_at: zoned(day(-12), 21, 0),
    user_attended: true,
  },
];

// What this member has done, so each screen reflects the step before it.
const rsvp: Record<string, string> = { 'evt-pastmeeting': 'going' };
const checkedIn: Record<string, string> = {};
let petition: Record<string, unknown> | null = null;

const occupied = (e: Ev) => e.going_count + (rsvp[e.id] === 'going' ? 1 : 0);
const waitlisted = (e: Ev) => rsvp[e.id] === 'waitlisted';
const seatsOpen = (e: Ev) => (e.seats ?? []).filter((x) => !x.member_name).length;

// The sheet's roles as the event detail summarizes them (StaffingRoleStatus).
function roles(e: Ev) {
  const byRole = new Map<string, { role: string; label: string; total: number; filled: number; remaining: number }>();
  for (const seat of e.seats ?? []) {
    const r = byRole.get(seat.role) ?? { role: seat.role, label: seat.label, total: 0, filled: 0, remaining: 0 };
    r.total += 1;
    if (seat.member_name) r.filled += 1;
    else r.remaining += 1;
    byRole.set(seat.role, r);
  }
  return [...byRole.values()].map((r) => ({ ...r, essential: true }));
}

function listItem(e: Ev) {
  return {
    id: e.id,
    title: e.title,
    description: e.description,
    event_type: e.event_type,
    start_datetime: iso(e.start),
    end_datetime: iso(e.end),
    location_name: e.location_name,
    requires_rsvp: e.requires_rsvp,
    is_mandatory: e.is_mandatory,
    counts_toward_attendance: e.counts_toward_attendance,
    is_draft: false,
    is_cancelled: false,
    is_recurring: false,
    going_count: occupied(e),
    occupied_seats: occupied(e),
    waitlist_count: waitlisted(e) ? 1 : 0,
    max_attendees: e.max_attendees,
    allowed_rsvp_statuses: ['going', 'not_going'],
    user_rsvp_status: rsvp[e.id] ?? null,
    rsvp_deadline: e.rsvp_deadline ? iso(e.rsvp_deadline) : null,
    check_in_opens_at: iso(e.check_in_opens_at),
    check_in_closes_at: iso(e.check_in_closes_at),
    user_attended: e.user_attended || e.id in checkedIn,
    credited_hours: null,
    volunteer_seats_open: seatsOpen(e),
  };
}

function detail(e: Ev) {
  const status = rsvp[e.id];
  return {
    ...listItem(e),
    organization_id: 'org-1',
    location: e.location_name,
    allow_guests: false,
    user_rsvp: status ? { status, guest_count: 0, notes: null } : null,
    user_waitlist_position: waitlisted(e) ? 1 : null,
    user_waitlist_exceeds_capacity: false,
    can_view_attendees: false,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_correct_attendance_times: false,
    can_staff_event: false,
    can_record_guest_headcount: false,
    volunteer_signup: e.seats ? { shift_id: `shift-${e.id}`, roles: roles(e), signed_up: false } : null,
    custom_fields: [],
    attachments: [],
    allow_guest_check_in: false,
    organizer_name: 'Capt. Dana Smith',
    created_by_name: 'Capt. Dana Smith',
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-01T12:00:00Z',
  };
}

const qrData = (e: Ev) => ({
  event_id: e.id,
  event_name: e.title,
  event_type: e.event_type,
  location: e.location_name,
  start_datetime: iso(e.start),
  end_datetime: iso(e.end),
  check_in_start: iso(e.check_in_opens_at),
  check_in_end: iso(e.check_in_closes_at),
  is_valid: true,
  can_check_in: !(e.id in checkedIn),
  check_in_code: 'decoy-check-in-code',
  check_in_pass: 'decoy-check-in-pass',
  timezone: ZONE,
  records_training: false,
  user_checked_in_at: checkedIn[e.id] ?? null,
  user_checked_out_at: null,
});

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const all = [...EVENTS, ...PAST];

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mockEvents(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/events' || /^\/api\/v1\/events\/evt-/.test(url.pathname),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      if (path === '/api/v1/events') {
        const past = url.searchParams.has('end_before');
        return json(route, (past ? PAST : EVENTS).map(listItem));
      }
      const [, , , , id, ...rest] = path.split('/');
      const e = all.find((x) => x.id === id);
      if (!e) return route.fallback();
      const sub = rest.join('/');
      if (sub === '') return json(route, detail(e));
      if (sub === 'rsvp' && req.method() === 'POST') {
        const body = req.postDataJSON() as { status: string };
        const full = e.max_attendees !== null && occupied(e) >= e.max_attendees;
        rsvp[e.id] = body.status === 'going' && full ? 'waitlisted' : body.status;
        return json(route, { id: `rsvp-${e.id}`, event_id: e.id, user_id: ME, status: rsvp[e.id], guest_count: 0 });
      }
      if (sub === 'qr-check-in-data') return json(route, qrData(e));
      if (sub === 'staffing/seats' && e.seats) {
        return json(route, {
          shift_id: `shift-${e.id}`,
          seats: e.seats.map((x) => ({ ...x, is_me: false, essential: true })),
          signed_up: false,
          my_role_label: null,
          waitlist: [],
          waitable_roles: [],
        });
      }
      if (sub === 'self-check-in' && req.method() === 'POST') {
        checkedIn[e.id] = NOW.toISOString();
        return json(route, {
          id: `rsvp-${e.id}`,
          event_id: e.id,
          user_id: ME,
          status: 'going',
          guest_count: 0,
          checked_in: true,
          checked_in_at: checkedIn[e.id],
          checked_out_at: null,
        });
      }
      if (sub === 'attendance-petitions/mine') {
        if (req.method() === 'DELETE') {
          petition = null;
          return route.fulfill({ status: 204 });
        }
        return json(route, {
          petition,
          can_request: e.id === 'evt-pastdrill' && !petition,
          unavailable_reason: null,
          can_withdraw: !!petition,
        });
      }
      if (sub === 'attendance-petitions' && req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, string | null>;
        petition = {
          id: 'petition-1',
          event_id: e.id,
          user_id: ME,
          user_name: 'Alex Tester',
          status: 'pending',
          reason: body.reason,
          requested_check_in_at: body.requested_check_in_at ?? null,
          requested_check_out_at: body.requested_check_out_at ?? null,
          reviewed_by: null,
          reviewed_by_name: null,
          reviewed_at: null,
          review_note: null,
          created_at: NOW.toISOString(),
          withdrawal_count: 0,
        };
        return json(route, petition, 201);
      }
      return route.fallback();
    }
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/events/attendance-petitions/pending**', (route) => json(route, []));
  await page.route('**/api/v1/elections?**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-03-events', async ({ page }) => {
  // A chapter runs minutes, not the config's two-minute allowance for a short.
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page);
  await mockEvents(page);
  await page.goto('/events');
  await settle(page);

  const main = page.getByRole('main');
  const card = (title: string) => main.getByRole('heading', { name: title, level: 3 }).first();

  await recordShots(page, '6-member-03-events', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(800);
    });
    await shot('cards', async () => {
      await centre(page, card('Monthly Business Meeting'));
    });
    await shot('badge', async () => {
      await centre(page, main.getByText('Counts toward attendance').first());
    });
    await shot(
      'volunteers',
      async () => {
        const badge = main.getByText('Volunteers needed · 3 open');
        await centre(page, badge);
        await page.waitForTimeout(1200);
        await tap(page, card('Open House: Smoke Alarm Booth'));
        await page.waitForURL('**/events/evt-openhouse?tab=staffing');
        const sheet = main.getByRole('heading', { name: 'Volunteer staffing' });
        await sheet.waitFor();
        await settle(page);
        await centre(page, sheet);
        await expect(main.getByText('3 open', { exact: true })).toBeVisible();
      },
      async () => {
        await page.goto('/events');
        await settle(page);
      }
    );
    await shot('calendar', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'Calendar view' }));
      await page.waitForTimeout(2200);
      await tap(page, main.getByRole('button', { name: 'List view' }));
      await settle(page);
    });
    await shot('open', async () => {
      await tap(page, card('Monday Night Drill: Ladder Operations'));
      await page.waitForURL('**/events/evt-drill');
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'RSVP Now' }));
      await page.getByRole('dialog').waitFor();
    });
    await shot('choose', async () => {
      const dialog = page.getByRole('dialog');
      await tap(page, dialog.getByRole('radio', { name: 'Going', exact: true }));
      const notes = dialog.getByLabel('Notes (optional)');
      await tap(page, notes);
      await notes.pressSequentially('Bringing my own helmet light.', { delay: 30 });
      await tap(page, dialog.getByRole('button', { name: 'Submit RSVP' }));
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
    });
    await shot('answered', async () => {
      await centre(page, main.getByText('Your RSVP').first());
    });
    await shot('closed', async () => {
      await page.waitForTimeout(400);
    });
    await shot('full', async () => {
      await page.goto('/events');
      await settle(page);
      await tap(page, card('Pancake Breakfast: Kitchen Crew'));
      await page.waitForURL('**/events/evt-breakfast');
      await settle(page);
      await centre(page, main.getByText('Event Full').first());
    });
    await shot('waitlist', async () => {
      await tap(page, main.getByRole('button', { name: 'RSVP Now' }));
      const dialog = page.getByRole('dialog');
      await tap(page, dialog.getByRole('radio', { name: 'Going', exact: true }));
      await tap(page, dialog.getByRole('button', { name: 'Submit RSVP' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
      await centre(page, main.getByText(/on the waitlist/).first());
    });
    await shot('promote', async () => {
      await page.waitForTimeout(400);
    });
    await shot('qr', async () => {
      // The code an officer puts up at the door. It is swapped for a decoy
      // before it is painted: the real one encodes this capture's link.
      await page.goto('/events/evt-hose/qr-code');
      await settle(page);
      const qr = page.locator('.qr-container').first();
      await decoyQr(qr);
      await centre(page, qr);
    });
    await shot('checkin', async () => {
      // The scan happens on the member's phone; this is the page it opens.
      await page.goto('/events/evt-hose/check-in?code=decoy-check-in-code');
      await settle(page);
      await tap(page, page.getByRole('button', { name: 'Check In to This Event' }));
    });
    await shot('checked', async () => {
      await centre(page, page.getByText("You're Checked In").first());
    });
    await shot('early', async () => {
      await page.waitForTimeout(400);
    });
    await shot('petition', async () => {
      await page.goto('/events/evt-pastdrill');
      await settle(page);
      const button = main.getByRole('button', { name: 'I was there' });
      await centre(page, button);
      await tap(page, button);
      await page.getByRole('dialog').waitFor();
    });
    await shot('form', async () => {
      const dialog = page.getByRole('dialog');
      const reason = dialog.getByLabel(/Why is there no check-in/);
      await tap(page, reason);
      await reason.pressSequentially('My phone died before I could scan the code at the door.', { delay: 22 });
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: 'Send request' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    });
    await shot('waiting', async () => {
      await centre(page, main.getByRole('button', { name: 'Withdraw request' }));
    });
    await shot('past', async () => {
      await page.goto('/events');
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Past', exact: true }));
      await settle(page);
      await centre(page, main.getByText('No check-in recorded').first());
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
