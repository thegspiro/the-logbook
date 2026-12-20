import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DP — "Volunteer for an Outreach Event", on a phone, as a member who
 * cannot manage events or assign seats.
 *
 * The Events page lists three upcoming events. The Spring Open House has a
 * live signup sheet of four seats, one Tour Guide already held, so its card
 * carries "Volunteers needed · 3 open" (EventListCard, from the list's
 * volunteer_seats_open, which open_volunteer_seats in
 * backend/app/services/event_staffing_service.py counts from the sheet's open
 * seats). Tapping the card opens /events/{id}?tab=staffing, where the member's
 * Volunteer staffing card (EventVolunteerSignupCard → VolunteerSeatBoard)
 * lists one row per seat. The member taps Sign up on the Educator seat; the
 * capture asserts that POSTs /scheduling/shifts/{sheet}/signup with
 * { outreach_role: "educator" }, as signupForShift sends it, and that the
 * board then reads the seat back as theirs. Back on Events the same mock
 * counts one seat fewer, and the list is read again because a scheduling
 * write invalidates the cached /events (RELATED_PREFIXES in apiCache.ts), so
 * the badge reads "2 open".
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name and place is invented.
 */

const ME = TEST_USER.id;
// A short name: on a 390px phone the seat row truncates the name to make room
// for Give up and Offer, and a longer one cuts off the "(You)" after it.
const ME_NAMED = { first_name: 'Sam', last_name: 'Ito' };
const MY_NAME = `${ME_NAMED.first_name} ${ME_NAMED.last_name}`;
const PERMISSIONS = ['events.view', 'scheduling.view', 'scheduling.swap'];

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 9, 15);
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

/** The first Saturday at least a week out, so the open house falls on a weekend. */
function saturdayFrom(from: number): Date {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 6) return zoneDay(offset);
  }
  throw new Error('no Saturday within a week');
}
const OPEN_HOUSE_DAY = saturdayFrom(7);

const SHEET_ID = '6f1c2a90-3b7d-4e1a-9c55-0d8e2f4b7a10';
const OPEN_HOUSE = 'evt-open-house';

interface Seat {
  role: string;
  label: string;
  essential: boolean;
  member_name: string | null;
  is_me: boolean;
}

const seats: Seat[] = [
  { role: 'tour_guide', label: 'Tour Guide', essential: true, member_name: 'Jordan Reyes', is_me: false },
  { role: 'tour_guide', label: 'Tour Guide', essential: true, member_name: null, is_me: false },
  { role: 'educator', label: 'Educator', essential: true, member_name: null, is_me: false },
  { role: 'greeter', label: 'Greeter', essential: false, member_name: null, is_me: false },
];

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
  going_count: number;
  sheet: boolean;
}

const EVENTS: Ev[] = [
  {
    id: 'evt-drill',
    title: 'Drill Night: Ladder Operations',
    event_type: 'training',
    start: zoned(zoneDay(3), 19, 0),
    end: zoned(zoneDay(3), 21, 30),
    location_name: 'Station 1 Training Grounds',
    description: 'Ground ladder raises and a timed evolution. Full turnout gear.',
    requires_rsvp: true,
    is_mandatory: false,
    going_count: 14,
    sheet: false,
  },
  {
    id: OPEN_HOUSE,
    title: 'Spring Open House',
    event_type: 'public_education',
    start: zoned(OPEN_HOUSE_DAY, 10, 0),
    end: zoned(OPEN_HOUSE_DAY, 14, 0),
    location_name: 'Station 2 Apparatus Bay',
    description: 'Station tours, a smoke alarm table and a kids corner for the neighborhood.',
    requires_rsvp: false,
    is_mandatory: false,
    going_count: 1,
    sheet: true,
  },
  {
    id: 'evt-meeting',
    title: 'Monthly Business Meeting',
    event_type: 'business_meeting',
    start: zoned(zoneDay(13), 19, 30),
    end: zoned(zoneDay(13), 21, 0),
    location_name: 'Station 1 Conference Room',
    description: 'Officer reports, the apparatus committee update and new business.',
    requires_rsvp: true,
    is_mandatory: true,
    going_count: 22,
    sheet: false,
  },
];

const state = {
  signups: [] as { path: string; body: unknown }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const open = () => seats.filter((s) => !s.member_name).length;
const mine = () => seats.find((s) => s.is_me) ?? null;

/** The sheet's roles as the event detail summarizes them (StaffingRoleStatus). */
function roles() {
  const byRole = new Map<
    string,
    { role: string; label: string; total: number; filled: number; remaining: number; essential: boolean }
  >();
  for (const seat of seats) {
    const r = byRole.get(seat.role) ?? {
      role: seat.role,
      label: seat.label,
      total: 0,
      filled: 0,
      remaining: 0,
      essential: seat.essential,
    };
    r.total += 1;
    if (seat.member_name) r.filled += 1;
    else r.remaining += 1;
    byRole.set(seat.role, r);
  }
  return [...byRole.values()];
}

function listItem(e: Ev) {
  const going = e.going_count + (e.sheet && mine() ? 1 : 0);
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
    counts_toward_attendance: false,
    is_draft: false,
    is_cancelled: false,
    is_recurring: false,
    going_count: going,
    occupied_seats: going,
    waitlist_count: 0,
    max_attendees: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    user_rsvp_status: e.sheet && mine() ? 'going' : null,
    rsvp_deadline: null,
    check_in_opens_at: iso(new Date(e.start.getTime() - 60 * 60_000)),
    check_in_closes_at: iso(e.end),
    user_attended: false,
    credited_hours: null,
    volunteer_seats_open: e.sheet ? open() : null,
  };
}

function detail(e: Ev) {
  const going = e.sheet && mine();
  return {
    ...listItem(e),
    organization_id: 'org-1',
    location: e.location_name,
    allow_guests: false,
    user_rsvp: going ? { status: 'going', guest_count: 0, notes: null } : null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    can_view_attendees: false,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_correct_attendance_times: false,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    volunteer_signup: e.sheet ? { shift_id: SHEET_ID, roles: roles(), signed_up: Boolean(mine()) } : null,
    custom_fields: [],
    attachments: [],
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    organizer_name: 'Capt. Dana Smith',
    created_by_name: 'Capt. Dana Smith',
    created_at: STAMP,
    updated_at: STAMP,
  };
}

function board() {
  const me = mine();
  return {
    shift_id: SHEET_ID,
    seats: seats.map((s) => ({ ...s })),
    signed_up: Boolean(me),
    my_role_label: me?.label ?? null,
    waitlist: [],
    waitable_roles: [],
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, { ...TEST_USER, ...ME_NAMED, permissions: PERMISSIONS })
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'scheduling', 'training'], module_settings: {} })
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
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
  await page.route(
    (url) => url.pathname === '/api/v1/events' || /^\/api\/v1\/events\/evt-/.test(url.pathname),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname === '/api/v1/events') {
        // Past events are asked for with end_before; none are shown here.
        return json(route, url.searchParams.has('end_before') ? [] : EVENTS.map(listItem));
      }
      const [, , , , id = '', ...rest] = url.pathname.split('/');
      const e = EVENTS.find((x) => x.id === id);
      if (!e) return route.fallback();
      const sub = rest.join('/');
      if (sub === '') return json(route, detail(e));
      if (sub === 'staffing/seats' && e.sheet) return json(route, board());
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
  await page.route(`**/api/v1/scheduling/shifts/${SHEET_ID}/signup`, (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    const body = req.postDataJSON() as { outreach_role?: string };
    state.signups.push({ path: new URL(req.url()).pathname, body });
    const seat = seats.find((s) => s.role === body.outreach_role && !s.member_name);
    if (!seat) return json(route, { detail: 'That role is full.' }, 400);
    seat.member_name = MY_NAME;
    seat.is_me = true;
    return json(
      route,
      {
        id: 'asg-open-house-educator',
        shift_id: SHEET_ID,
        user_id: ME,
        position: 'volunteer',
        outreach_role: seat.role,
        outreach_role_label: seat.label,
        status: 'confirmed',
      },
      201
    );
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dp-volunteer-for-outreach', async ({ page }) => {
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

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/events');
  await settle(page);

  const main = page.getByRole('main');
  const card = main.getByRole('heading', { name: 'Spring Open House', level: 3 });
  const sheet = main.getByRole('region', { name: 'Volunteer staffing' });
  const educator = sheet.getByRole('button', { name: 'Sign myself up as Educator' });

  await recordShots(page, '8dp-volunteer-for-outreach', async (shot) => {
    await shot('hook', async () => {
      const badge = main.getByText('Volunteers needed · 3 open', { exact: true });
      await expect(badge).toHaveCount(1);
      await page.waitForTimeout(700);
      await centre(page, badge);
      await page.waitForTimeout(1200);
    });

    await shot('open', async () => {
      await tap(page, card);
      await page.waitForURL(`**/events/${OPEN_HOUSE}?tab=staffing`);
      await sheet.getByRole('heading', { name: 'Volunteer staffing' }).waitFor();
      await expect(main.getByRole('tab', { name: 'Staffing & outreach' })).toHaveAttribute('aria-selected', 'true');
      await settle(page);
      await centre(page, sheet.getByRole('heading', { name: 'Volunteer staffing' }));
    });

    await shot('seats', async () => {
      await expect(sheet.getByText('3 open', { exact: true })).toBeVisible();
      await expect(sheet.getByText('Open position')).toHaveCount(2);
      await expect(sheet.getByText('Optional position')).toHaveCount(1);
      await centre(page, educator);
      await page.waitForTimeout(1500);
    });

    await shot('signup', async () => {
      // On a phone the button reads "Sign up"; "Sign myself up" is hidden below sm.
      await expect(educator.getByText('Sign up', { exact: true })).toBeVisible();
      await expect(educator.getByText('Sign myself up', { exact: true })).toBeHidden();
      await page.waitForTimeout(600);
      await tap(page, educator);
      await expect.poll(() => state.signups.length).toBe(1);
      expect(state.signups[0]).toEqual({
        path: `/api/v1/scheduling/shifts/${SHEET_ID}/signup`,
        body: { outreach_role: 'educator' },
      });
      await expect(sheet.getByText(MY_NAME)).toBeVisible();
    });

    await shot('signed', async () => {
      await expect(sheet.getByText('(You)')).toBeVisible();
      // Not truncated: the whole "Sam Ito (You)" fits beside Give up and Offer.
      const holder = sheet.getByText(MY_NAME).first();
      expect(await holder.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      // Signed up, no other seat offers Sign up.
      await expect(sheet.getByRole('button', { name: /^Sign myself up as/ })).toHaveCount(0);
      const note = sheet.getByText(/You are signed up as Educator\. You can give your spot up above, or from/);
      await expect(note).toBeVisible();
      await centre(page, note);
      await page.waitForTimeout(1500);
    });

    await shot('back', async () => {
      await tap(page, await bottomMost(page.getByRole('button', { name: 'Events', exact: true })));
      await page.waitForURL('**/events');
      await settle(page);
      const badge = main.getByText('Volunteers needed · 2 open', { exact: true });
      await expect(badge).toHaveCount(1);
      await centre(page, badge);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([`POST /api/v1/scheduling/shifts/${SHEET_ID}/signup`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
