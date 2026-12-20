import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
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
 * Short 8FH — "Volunteers for an Event You Put on the Calendar", on a phone,
 * as the officer who created the department's fall open house.
 *
 * The event is Public Education, upcoming and not cancelled, with no request
 * behind it, so the detail carries can_staff_event (events.manage, not
 * cancelled, can_open_signup_sheet in dashboard_widget_service.py) and the
 * Staffing & outreach tab draws EventStaffingCard. GET /events/{id}/staffing
 * answers as get_event_staffing does for an event with no sheet and no
 * planned roles: no shift_id, request_id null, planned_roles []. The card's
 * Start from list is the department's request types that carry a role preset
 * (GET /events/settings, outreach_event_types[].default_roles); the roles are
 * GET /event-requests/outreach-roles.
 *
 * The officer picks Station Tour (2 Tour Guide, 1 optional Greeter), taps Add
 * a role (which adds the first configured role not on the sheet, Educator)
 * and makes it two. The capture asserts that Open signups sends exactly one
 * POST /events/{id}/staffing with { roles } as the card holds them, and the
 * mock answers as open_event_staffing + get_event_staffing would. The card
 * then reads the sheet seat by seat (GET /events/{id}/staffing/seats, laid out
 * by seat_board: essential roles first), with Email the Membership below.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name and place is invented.
 */

const ME_NAMED = { first_name: 'Dana', last_name: 'Smith' };
const PERMISSIONS = ['events.view', 'events.manage'];

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 9, 15);
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

/** The first Saturday at least a week out. */
function saturdayFrom(from: number): Date {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 6) return zoneDay(offset);
  }
  throw new Error('no Saturday within a week');
}
const DAY = saturdayFrom(7);
const START = zoned(DAY, 10, 0);
const END = zoned(DAY, 14, 0);

const EVENT = 'evt-fall-open-house';
const SHEET_ID = '3c8e1f52-7a4d-4b9e-8f10-2d6a5c9b0e47';
const TITLE = 'Fall Open House';

/** The department's outreach roles, in their configured order (the backend defaults). */
const ROLES = [
  { value: 'tour_guide', label: 'Tour Guide' },
  { value: 'educator', label: 'Educator' },
  { value: 'facilitator', label: 'Facilitator' },
  { value: 'demonstrator', label: 'Demonstrator' },
  { value: 'greeter', label: 'Greeter' },
  { value: 'apparatus_operator', label: 'Apparatus Operator' },
  { value: 'setup_teardown', label: 'Setup & Teardown' },
];
const label = (role: string) => ROLES.find((r) => r.value === role)?.label ?? role;

/** Request types; two carry a role preset, so only those two are offered under Start from. */
const TYPES = [
  {
    value: 'fire_safety_demo',
    label: 'Fire Safety Demo',
    default_roles: [
      { role: 'demonstrator', count: 2, essential: true },
      { role: 'educator', count: 1, essential: true },
    ],
  },
  {
    value: 'station_tour',
    label: 'Station Tour',
    default_roles: [
      { role: 'tour_guide', count: 2, essential: true },
      { role: 'greeter', count: 1, essential: false },
    ],
  },
  { value: 'cpr_first_aid', label: 'CPR / First Aid Class' },
  { value: 'career_talk', label: 'Career Talk' },
  { value: 'other', label: 'Other' },
];

interface Need {
  role: string;
  count: number;
  essential?: boolean;
}

const state = {
  sheet: null as Need[] | null,
  opens: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** EventStaffingResponse, as get_event_staffing builds it. */
function staffing() {
  if (!state.sheet) {
    return {
      slots_total: 0,
      slots_filled: 0,
      essential_total: 0,
      essential_filled: 0,
      roles: [],
      volunteers: [],
      request_id: null,
      planned_roles: [],
    };
  }
  const roles = state.sheet.map((n) => ({
    role: n.role,
    label: label(n.role),
    total: n.count,
    filled: 0,
    remaining: n.count,
    essential: n.essential !== false,
  }));
  const total = roles.reduce((s, r) => s + r.total, 0);
  const essential = roles.filter((r) => r.essential).reduce((s, r) => s + r.total, 0);
  return {
    shift_id: SHEET_ID,
    shift_date: iso(DAY).slice(0, 10),
    slots_total: total,
    slots_filled: 0,
    essential_total: essential,
    essential_filled: 0,
    roles,
    volunteers: [],
    request_id: null,
    planned_roles: [],
  };
}

/** The seat board, as seat_board lays it out: essential roles first, sheet order otherwise. */
function board() {
  const roles = staffing().roles;
  const ordered = [...roles].sort((a, b) => Number(!a.essential) - Number(!b.essential));
  return {
    shift_id: SHEET_ID,
    seats: ordered.flatMap((r) =>
      Array.from({ length: r.total }, () => ({
        role: r.role,
        label: r.label,
        member_name: null,
        is_me: false,
        essential: r.essential,
      }))
    ),
    signed_up: false,
    my_role_label: null,
    waitlist: [],
    waitable_roles: [],
  };
}

function detail() {
  return {
    id: EVENT,
    organization_id: 'org-1',
    title: TITLE,
    description: 'Station tours, a smoke alarm table and a kids corner for the neighborhood.',
    event_type: 'public_education',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_name: 'Station 2 Apparatus Bay',
    location: 'Station 2 Apparatus Bay',
    requires_rsvp: false,
    is_mandatory: false,
    counts_toward_attendance: false,
    is_draft: false,
    is_cancelled: false,
    is_recurring: false,
    going_count: 0,
    occupied_seats: 0,
    waitlist_count: 0,
    max_attendees: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    user_rsvp_status: null,
    rsvp_deadline: null,
    check_in_opens_at: iso(new Date(START.getTime() - 60 * 60_000)),
    check_in_closes_at: iso(END),
    user_attended: false,
    credited_hours: null,
    volunteer_seats_open: null,
    allow_guests: false,
    user_rsvp: null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    can_view_attendees: true,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_correct_attendance_times: false,
    can_staff_event: true,
    can_record_crr: false,
    can_record_guest_headcount: false,
    guest_headcount: null,
    volunteer_signup: null,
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
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
    json(route, {
      roles: ROLES,
      staffable_event_types: ['public_education', 'fundraiser', 'ceremony', 'social', 'recruitment'],
    })
  );
  await page.route('**/api/v1/events/settings', (route) =>
    json(route, { outreach_event_types: TYPES, outreach_roles: ROLES })
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/events/${EVENT}`),
    async (route) => {
      const req = route.request();
      const method = req.method();
      const sub = new URL(req.url()).pathname.slice(`/api/v1/events/${EVENT}`.length).replace(/^\//, '');
      if (sub === '' && method === 'GET') return json(route, detail());
      if (sub === 'staffing' && method === 'GET') return json(route, staffing());
      if (sub === 'staffing' && method === 'POST') {
        const body = req.postDataJSON() as { roles: Need[] };
        state.opens.push(body);
        if (state.sheet) return json(route, { detail: 'Volunteer signups are already open for this event.' }, 400);
        state.sheet = body.roles;
        return json(route, staffing(), 201);
      }
      if (sub === 'staffing/seats' && method === 'GET') {
        if (!state.sheet) return json(route, { detail: 'No volunteer signup sheet' }, 404);
        return json(route, board());
      }
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT,
          total_rsvps: 0,
          going_count: 0,
          not_going_count: 0,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (sub === 'rsvps' || sub === 'rsvp-history' || sub === 'external-attendees') return json(route, []);
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fh-outreach-volunteers', async ({ page }) => {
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
  await page.goto(`/events/${EVENT}`);
  await settle(page);

  const main = page.getByRole('main');
  const header = main.getByRole('heading', { name: TITLE, level: 1 });
  const staffingTab = main.getByRole('tab', { name: 'Staffing & outreach' });
  const card = main.getByRole('region', { name: 'Volunteer staffing' });
  const preset = card.getByLabel('Start from');
  const open = card.getByRole('button', { name: 'Open signups' });

  await recordShots(page, '8fh-outreach-volunteers', async (shot) => {
    await shot('hook', async () => {
      await expect(header).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, staffingTab);
      await expect(staffingTab).toHaveAttribute('aria-selected', 'true');
      await card.getByRole('heading', { name: 'Volunteer staffing' }).waitFor();
      await settle(page);
    });

    await shot('card', async () => {
      const intro = card.getByText(
        'Say what help you need and members can claim a role from Scheduling → Open Shifts.',
        { exact: true }
      );
      await expect(intro).toBeVisible();
      // No roles were set when the event was created, so no planned-roles note.
      await expect(card.getByTestId('planned-staffing-note')).toHaveCount(0);
      await centre(page, card.getByRole('heading', { name: 'Volunteer staffing' }));
      await page.waitForTimeout(1500);
    });

    await shot('preset', async () => {
      // Only the request types that carry a preset are offered.
      await expect(preset.locator('option')).toHaveText(['No preset', 'Fire Safety Demo', 'Station Tour']);
      await centre(page, preset);
      await page.waitForTimeout(700);
      await choose(page, preset, 'station_tour');
      await expect(card.getByRole('combobox', { name: 'Role 1', exact: true })).toHaveValue('tour_guide');
      await expect(card.getByRole('spinbutton', { name: 'How many for role 1' })).toHaveValue('2');
      await expect(card.getByRole('checkbox', { name: 'Role 1 is essential' })).toBeChecked();
      await expect(card.getByRole('combobox', { name: 'Role 2', exact: true })).toHaveValue('greeter');
      await expect(card.getByRole('spinbutton', { name: 'How many for role 2' })).toHaveValue('1');
      await expect(card.getByRole('checkbox', { name: 'Role 2 is essential' })).not.toBeChecked();
      await page.waitForTimeout(800);
    });

    await shot('add', async () => {
      const add = card.getByRole('button', { name: 'Add a role' });
      await centre(page, add);
      await tap(page, add);
      const role3 = card.getByRole('combobox', { name: 'Role 3', exact: true });
      await expect(role3).toHaveValue('educator');
      const count = card.getByRole('spinbutton', { name: 'How many for role 3' });
      await expect(count).toHaveValue('1');
      await page.waitForTimeout(600);
      await tap(page, count);
      await count.fill('');
      await count.pressSequentially('2', { delay: 120 });
      await expect(count).toHaveValue('2');
      await expect(card.getByRole('checkbox', { name: 'Role 3 is essential' })).toBeChecked();
      await centre(page, open);
      await page.waitForTimeout(600);
    });

    await shot('open', async () => {
      await tap(page, open);
      await expect.poll(() => state.opens.length).toBe(1);
      expect(state.opens[0]).toEqual({
        roles: [
          { role: 'tour_guide', count: 2, essential: true },
          { role: 'greeter', count: 1, essential: false },
          { role: 'educator', count: 2 },
        ],
      });
      await expect(page.getByText('Volunteer signups are open on the schedule.')).toBeVisible();
      await expect(card.getByText('Essential 0/4 · 0 of 5 signed up', { exact: true })).toBeVisible();
      await expect(card.getByText('5 open', { exact: true })).toBeVisible();
      await expect(card.getByText('Open position', { exact: true })).toHaveCount(4);
      await expect(card.getByText('Optional position', { exact: true })).toHaveCount(1);
      await centre(page, card.getByRole('heading', { name: 'Volunteer staffing' }));
      await page.waitForTimeout(800);
    });

    await shot('seats', async () => {
      // Essential seats first: two tour guides, two educators, then the greeter.
      const labels = await card.locator('ul > li p.text-sm').allTextContents();
      expect(labels).toEqual(['Tour Guide', 'Tour Guide', 'Educator', 'Educator', 'Greeter']);
      const greeter = card.getByText('Optional position', { exact: true });
      await centre(page, greeter);
      await page.waitForTimeout(1500);
    });

    await shot('going', async () => {
      const call = card.getByRole('button', { name: 'Email the Membership' });
      await expect(call).toBeVisible();
      await centre(page, call);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([`POST /api/v1/events/${EVENT}/staffing`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
