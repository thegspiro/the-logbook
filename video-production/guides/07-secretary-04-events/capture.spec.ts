import { expect, test, type Locator, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { attentionButton, openAttention } from '../../lib/adminHub';
import {
  SCALE,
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
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 3 — "Events and Attendance", on
 * a landscape tablet.
 *
 * The Events page lists three upcoming events. Create Event opens Events
 * Administration's Create Event page, where the officer builds next month's
 * business meeting: title, the default Business Meeting type, a date ten days
 * out at 7 PM (the end follows to 9 PM), a saved location, Require RSVP with a
 * deadline at 9 AM the day before, and the default Flexible check-in window.
 * Create Event is asserted to POST exactly that payload.
 *
 * Then the hub itself: its figures, one public request in the list its attention
 * button opens, and the four area tabs. Past Events opens last night's business meeting,
 * whose check-in has closed: the Check In dialog's Add a member form records
 * Riley Park from 7:30 to 9 PM (asserted: the add-attendee body, then the
 * override body), the roster shows a member Excused by an approved request,
 * and Finalize Attendance is asserted to POST once.
 *
 * Last, Import from CSV on the Events page uploads a three-row file of past
 * events, built in memory (asserted: the multipart upload carries the file's
 * name and rows). Every name, place and address is invented, and every email
 * is at example.com.
 */

const SCREEN = { width: 1180, height: 820 };

const NEXT = zoneDay(10);
const DEADLINE_DAY = zoneDay(9);
const LAST = zoneDay(-1);
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(NEXT);
const NEW_TITLE = `${MONTH} Business Meeting`;
const LAST_TITLE = 'Special Business Meeting';
const NEW_ID = 'evt-new';
const LAST_ID = 'evt-last';

const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-30), 10, 0));
const LAST_START = zoned(LAST, 19, 0);
const LAST_END = zoned(LAST, 21, 0);

const HALL = {
  id: 'loc-hall',
  organization_id: 'org-1',
  name: 'Station 1 Meeting Hall',
  address: '100 Example Street',
  city: 'Oakville',
  state: 'IL',
  zip: '60000',
  building: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
};
const BAY = { ...HALL, id: 'loc-bay', name: 'Station 2 Apparatus Bay', address: '250 Sample Road' };

function listItem(
  id: string,
  title: string,
  eventType: string,
  start: Date,
  end: Date,
  location: string,
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    title,
    event_type: eventType,
    start_datetime: iso(start),
    end_datetime: iso(end),
    location_name: location,
    requires_rsvp: true,
    is_mandatory: false,
    is_cancelled: false,
    is_draft: false,
    allowed_rsvp_statuses: ['going', 'not_going'],
    rsvp_count: 0,
    going_count: 0,
    ...extra,
  };
}

const UPCOMING = [
  listItem(
    'evt-drill',
    'Hose and Ladder Drill',
    'training',
    zoned(zoneDay(3), 19, 0),
    zoned(zoneDay(3), 21, 0),
    BAY.name,
    { rsvp_count: 14, going_count: 12 }
  ),
  listItem(
    'evt-pancake',
    'Pancake Breakfast',
    'fundraiser',
    zoned(zoneDay(6), 8, 0),
    zoned(zoneDay(6), 11, 0),
    HALL.name,
    { requires_rsvp: false }
  ),
  listItem(
    'evt-open-house',
    'Station Open House',
    'public_education',
    zoned(zoneDay(17), 10, 0),
    zoned(zoneDay(17), 14, 0),
    HALL.name,
    { requires_rsvp: false }
  ),
];

const PAST = [
  listItem('evt-last', LAST_TITLE, 'business_meeting', LAST_START, LAST_END, HALL.name, {
    rsvp_count: 8,
    going_count: 7,
  }),
  listItem(
    'evt-cpr',
    'CPR Recertification',
    'training',
    zoned(zoneDay(-8), 18, 0),
    zoned(zoneDay(-8), 22, 0),
    BAY.name,
    { rsvp_count: 10, going_count: 9 }
  ),
  listItem(
    'evt-banquet',
    'Awards Banquet',
    'ceremony',
    zoned(zoneDay(-20), 18, 0),
    zoned(zoneDay(-20), 21, 0),
    HALL.name,
    { requires_rsvp: false }
  ),
];

const MEMBERS = [
  { id: 'u-jordan', first: 'Jordan', last: 'Reyes' },
  { id: 'u-sam', first: 'Sam', last: 'Whitfield' },
  { id: 'u-morgan', first: 'Morgan', last: 'Lee' },
  { id: 'u-casey', first: 'Casey', last: 'Nguyen' },
  { id: 'u-taylor', first: 'Taylor', last: 'Brooks' },
  { id: 'u-avery', first: 'Avery', last: 'Kim' },
  { id: 'u-drew', first: 'Drew', last: 'Patel' },
  { id: 'u-jamie', first: 'Jamie', last: 'Ortiz' },
  { id: 'u-riley', first: 'Riley', last: 'Park' },
];
const email = (m: { first: string; last: string }) => `${m.first}.${m.last}@example.com`.toLowerCase();
const RILEY = MEMBERS[8] ?? { id: 'u-riley', first: 'Riley', last: 'Park' };
const JAMIE = 'Jamie Ortiz';
const DREW = 'Drew Patel';

const RILEY_IN = zoned(LAST, 19, 30);

function rsvp(m: { id: string; first: string; last: string }, i: number) {
  const base = {
    id: `rsvp-${m.id}`,
    event_id: LAST_ID,
    user_id: m.id,
    status: 'going',
    guest_count: 0,
    notes: null,
    responded_at: iso(zoned(zoneDay(-5), 12, 0)),
    updated_at: iso(zoned(zoneDay(-5), 12, 0)),
    checked_in: false,
    checked_in_at: null as string | null,
    checked_out_at: null,
    user_name: `${m.first} ${m.last}`,
    user_email: email(m),
    excuse_request_status: null as string | null,
  };
  if (i < 6) {
    const at = iso(new Date(LAST_START.getTime() + (i - 5) * 60_000));
    return { ...base, checked_in: true, checked_in_at: at, updated_at: at };
  }
  if (i === 7) return { ...base, status: 'not_going', excuse_request_status: 'approved' };
  return base;
}

const ROSTER = MEMBERS.slice(0, 8).map(rsvp);

const RILEY_RSVP = {
  ...rsvp(RILEY, 6),
  checked_in: true,
  checked_in_at: iso(RILEY_IN),
  override_check_in_at: iso(RILEY_IN),
  override_check_out_at: iso(LAST_END),
  override_duration_minutes: 90,
  updated_at: new Date().toISOString(),
};

const state = {
  created: [] as unknown[],
  added: [] as unknown[],
  overrides: [] as unknown[],
  finalizes: 0,
  finalizedAt: null as string | null,
  riley: false,
  imports: [] as string[],
};

function detail(over: Record<string, unknown>) {
  return {
    organization_id: 'org-1',
    description: null,
    event_type: 'business_meeting',
    location_id: HALL.id,
    location: null,
    location_name: HALL.name,
    requires_rsvp: true,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: false,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: 'Alex Tester',
    created_by_name: 'Alex Tester',
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: 'events_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: false,
    can_view_attendees: false,
    user_attended: false,
    created_at: STAMP,
    updated_at: STAMP,
    ...over,
  };
}

function newEvent() {
  const start = zoned(NEXT, 19, 0);
  const end = zoned(NEXT, 21, 0);
  return detail({
    id: NEW_ID,
    title: NEW_TITLE,
    start_datetime: iso(start),
    end_datetime: iso(end),
    rsvp_deadline: iso(zoned(DEADLINE_DAY, 9, 0)),
    going_count: 0,
    occupied_seats: 0,
    rsvp_count: 0,
    check_in_opens_at: iso(new Date(start.getTime() - 60 * 60_000)),
    check_in_closes_at: iso(end),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
}

const rsvps = () => (state.riley ? [...ROSTER, RILEY_RSVP] : ROSTER);

function lastEvent() {
  const list = rsvps();
  const going = list.filter((r) => r.status === 'going').length;
  return detail({
    id: LAST_ID,
    title: LAST_TITLE,
    start_datetime: iso(LAST_START),
    end_datetime: iso(LAST_END),
    rsvp_deadline: iso(zoned(zoneDay(-2), 9, 0)),
    going_count: going,
    occupied_seats: going,
    rsvp_count: list.length,
    check_in_opens_at: iso(new Date(LAST_START.getTime() - 60 * 60_000)),
    check_in_closes_at: iso(LAST_END),
    attendance_finalized_at: state.finalizedAt,
    attendance_finalized_by_name: state.finalizedAt ? 'Alex Tester' : null,
  });
}

function stats() {
  const list = rsvps();
  return {
    event_id: LAST_ID,
    total_rsvps: list.length,
    going_count: list.filter((r) => r.status === 'going').length,
    not_going_count: list.filter((r) => r.status === 'not_going').length,
    maybe_count: 0,
    checked_in_count: list.filter((r) => r.checked_in).length,
    total_guests: 0,
  };
}

const SUMMARY = {
  moduleKey: 'events',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    { key: 'upcoming_events', label: 'Upcoming', value: '4', context: 'in the next 30 days', fixed: false },
    { key: 'rsvps_this_week', label: 'RSVPs this week', value: '12', context: '9 going', fixed: false },
    {
      key: 'check_ins_logged',
      label: 'Check-ins logged',
      value: '38',
      context: 'logged in the last 30 days',
      fixed: false,
    },
    { key: 'needs_attention', label: 'Needs attention', value: '1', context: 'oldest waiting 2 days', fixed: true },
  ],
  attention: [
    {
      key: 'pending_event_requests',
      title: '1 public event request awaiting a reply',
      detail: 'oldest waiting 2 days',
      actionLabel: 'Open requests',
      href: '/events/admin?tab=requests',
      severity: 'critical',
      count: 1,
      oldestAgeDays: 2,
    },
  ],
};

const CSV = [
  'title,event_type,start_datetime,end_datetime,location,description,is_mandatory',
  'June Business Meeting,business_meeting,2026-06-09 19:00,2026-06-09 21:00,Station 1 Meeting Hall,Regular monthly meeting,true',
  'July Business Meeting,business_meeting,2026-07-14 19:00,2026-07-14 21:00,Station 1 Meeting Hall,Regular monthly meeting,true',
  'Summer Picnic,social,2026-07-25 12:00,2026-07-25 16:00,Oakville Park,Families welcome,false',
].join('\n');
const CSV_NAME = 'past-events.csv';

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();

      if (path === '') {
        if (method === 'POST') {
          state.created.push(req.postDataJSON());
          return json(route, newEvent(), 201);
        }
        return json(route, url.searchParams.has('end_before') ? PAST : UPCOMING);
      }
      if (path === 'missed-mandatory' || path === 'templates') return json(route, []);
      if (path === 'visible-event-types') {
        return json(route, {
          visible_event_types: [
            'business_meeting',
            'public_education',
            'training',
            'social',
            'fundraiser',
            'ceremony',
            'recruitment',
            'other',
          ],
          custom_event_categories: [],
          visible_custom_categories: [],
          membership_types: [
            { value: 'active', label: 'Active' },
            { value: 'probationary', label: 'Probationary' },
          ],
        });
      }
      if (path === 'import-csv' && method === 'POST') {
        state.imports.push(req.postDataBuffer()?.toString('utf8') ?? '');
        return json(route, { imported_count: 3, errors: [] });
      }

      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== NEW_ID && id !== LAST_ID) return route.fallback();

      if (sub === '') return json(route, id === NEW_ID ? newEvent() : lastEvent());
      if (sub === 'rsvps') return json(route, id === NEW_ID ? [] : rsvps());
      if (sub === 'stats') {
        if (id === LAST_ID) return json(route, stats());
        return json(route, {
          event_id: NEW_ID,
          total_rsvps: 0,
          going_count: 0,
          not_going_count: 0,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (sub === 'rsvp-history' || sub === 'attendance-petitions' || sub === 'attachments' || sub === 'attendees') {
        return json(route, []);
      }
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      if (sub === 'eligible-members') {
        return json(
          route,
          MEMBERS.map((m) => ({
            id: m.id,
            first_name: m.first,
            last_name: m.last,
            preferred_name: null,
            email: email(m),
          }))
        );
      }
      if (sub === 'add-attendee' && method === 'POST') {
        state.added.push(req.postDataJSON());
        return json(route, { ...rsvp(RILEY, 6) }, 201);
      }
      if (sub === `rsvps/${RILEY.id}/override` && method === 'PATCH') {
        state.overrides.push(req.postDataJSON());
        state.riley = true;
        return json(route, RILEY_RSVP);
      }
      if (sub === 'finalize-attendance' && method === 'POST') {
        state.finalizes += 1;
        state.finalizedAt = new Date().toISOString();
        return json(route, {
          updated_count: rsvps().filter((r) => r.checked_in).length,
          training_credit: false,
          training_records_completed: 0,
          training_approval_pending: false,
          training_attendees_pending: 0,
          training_attendees_uncredited: 0,
          training_uncredited_names: [],
          admin_hours_entries_removed: 0,
        });
      }
      return route.fallback();
    }
  );
  await page.route('**/api/v1/locations**', (route) => json(route, [HALL, BAY]));
  await page.route('**/api/v1/admin-hub/events/summary**', (route) => json(route, SUMMARY));
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  // No excuse to request on someone else's meeting: the waiver card stays away.
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
}

async function holdToast(page: Page, toast: Locator) {
  const box = await toast.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-04-events', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await page.goto('/events');

  const main = page.getByRole('main');
  const createLink = main.getByRole('link', { name: 'Create Event' }).first();
  await createLink.waitFor({ timeout: 15_000 });
  await main.getByText('Hose and Ladder Drill').first().waitFor();
  await settle(page);

  await recordShots(page, '07-secretary-04-events', async (shot) => {
    await shot('calendar', async () => {
      await expect(main.getByText('Station Open House').first()).toBeVisible();
      await centre(page, createLink);
    });

    await shot('create', async () => {
      await tap(page, createLink);
      await page.waitForURL(/\/events\/admin\?tab=create$/);
      const title = main.getByRole('textbox', { name: 'Title', exact: true });
      await title.waitFor();
      await settle(page);
      await tap(page, title);
      await title.pressSequentially(NEW_TITLE, { delay: 40 });
      const type = main.locator('#event-type');
      await centre(page, type);
      await expect(type).toHaveValue('business_meeting');
    });

    await shot('when', async () => {
      const startDate = main.locator('#start-datetime');
      await tap(page, startDate);
      await startDate.fill(dayKey(NEXT));
      await choose(page, main.getByRole('combobox', { name: 'Start time hour' }), '7');
      await choose(page, main.getByRole('combobox', { name: 'Start time AM/PM' }), 'PM');
      await expect(main.getByRole('combobox', { name: 'End time hour' })).toHaveValue('9');
      await expect(main.getByRole('combobox', { name: 'End time AM/PM' })).toHaveValue('PM');
      await choose(page, main.locator('#location-select'), HALL.id);
    });

    await shot('rsvp', async () => {
      const requires = main.locator('#requires-rsvp');
      await tap(page, requires);
      await expect(requires).toBeChecked();
      const deadline = main.locator('#rsvp-deadline');
      await tap(page, deadline);
      await deadline.fill(dayKey(DEADLINE_DAY));
      await expect(main.getByRole('combobox', { name: 'RSVP deadline time hour' })).toHaveValue('9');
      await expect(main.getByRole('combobox', { name: 'RSVP deadline time AM/PM' })).toHaveValue('AM');
    });

    await shot('check-in', async () => {
      const window = main.locator('#checkin-window');
      await centre(page, window);
      await expect(window).toHaveValue('flexible');
      await expect(main.locator('#checkin-before')).toHaveValue('60');
    });

    await shot(
      'save',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Create Event', exact: true }).last());
        await expect.poll(() => state.created.length).toBe(1);
        expect(state.created[0]).toEqual({
          title: NEW_TITLE,
          event_type: 'business_meeting',
          location_id: HALL.id,
          start_datetime: iso(zoned(NEXT, 19, 0)),
          end_datetime: iso(zoned(NEXT, 21, 0)),
          requires_rsvp: true,
          rsvp_deadline: iso(zoned(DEADLINE_DAY, 9, 0)),
          allowed_rsvp_statuses: ['going', 'not_going'],
          is_mandatory: false,
          allow_guests: false,
          ask_dietary_restrictions: false,
          send_reminders: true,
          reminder_target: 'going',
          reminder_schedule: [24],
          check_in_window_type: 'flexible',
          check_in_minutes_before: 60,
          check_in_minutes_after: 15,
          require_checkout: false,
          allow_guest_check_in: false,
          guest_check_in_creates_prospect: false,
          is_draft: false,
          is_restricted: false,
          minutes_publish_target: 'none',
          attendance_mode: 'in_person',
        });
        await page.waitForURL(`**/events/${NEW_ID}`);
        await main.getByRole('heading', { name: NEW_TITLE }).first().waitFor();
        await settle(page);
      },
      async () => {
        await page.goto('/events/admin');
        await attentionButton(page).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot('hub', async () => {
      await expect(page.getByRole('heading', { name: 'Events Administration' })).toBeVisible();
      const figures = main.getByRole('list', { name: 'Headline metrics' });
      await expect(figures.getByRole('listitem').filter({ hasText: 'Upcoming' })).toContainText('4');
      await page.waitForTimeout(3000);
      await openAttention(page);
      const request = page.getByText('1 public event request awaiting a reply');
      await centre(page, request);
      await expect(page.getByRole('link', { name: 'Open requests' })).toBeVisible();
    });

    const areas = page.getByRole('tablist', { name: 'Events admin areas' });
    await shot('areas', async () => {
      await centre(page, areas);
      for (const name of ['Events', 'Community Outreach', 'Check-ins', 'Settings']) {
        await expect(areas.getByRole('tab', { name, exact: true })).toBeVisible();
      }
      await expect(areas.getByRole('tab', { name: 'Events', exact: true })).toHaveAttribute('aria-selected', 'true');
    });

    await shot('past', async () => {
      const strip = page.getByRole('tablist', { name: 'Events pages' });
      await tap(page, strip.getByRole('tab', { name: 'Past Events', exact: true }));
      const card = main.getByRole('link', { name: new RegExp(LAST_TITLE) });
      await card.waitFor();
      await settle(page);
      await tap(page, card);
      await page.waitForURL(`**/events/${LAST_ID}`);
      await main.getByRole('heading', { name: LAST_TITLE }).first().waitFor();
      await settle(page);
    });

    const dialog = page.getByRole('dialog', { name: 'Check In Members' });
    await shot('late', async () => {
      await tap(page, page.getByRole('button', { name: 'Check In', exact: true }));
      await dialog.waitFor();
      const member = dialog.locator('#late-attendee-member');
      await expect(member.locator(`option[value="${RILEY.id}"]`)).toHaveCount(1);
      await choose(page, member, RILEY.id);
      await choose(page, dialog.getByRole('combobox', { name: 'Arrival time minute' }), '30');
      await expect(dialog.getByRole('combobox', { name: 'Departure time hour' })).toHaveValue('9');
      await tap(page, dialog.getByRole('button', { name: 'Record attendance' }));
      await expect.poll(() => state.overrides.length).toBe(1);
      // One request adds the member and records the times.
      expect(state.added).toEqual([]);
      expect(state.overrides[0]).toEqual({
        add_member: true,
        override_check_in_at: iso(RILEY_IN),
        override_check_out_at: iso(LAST_END),
      });
      const toast = page.getByText('Riley Park recorded as present');
      await toast.waitFor();
      await holdToast(page, toast);
      await page.waitForTimeout(600);
    });

    await shot('roster', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Done' }));
      await expect(dialog).toBeHidden();
      const sections = main.getByRole('tablist', { name: 'Event sections', exact: true });
      await tap(page, sections.getByRole('tab', { name: /^Attendance/ }));
      const riley = main.getByRole('listitem').filter({ hasText: 'Riley Park' });
      await riley.waitFor();
      await expect(riley).toContainText('(times edited)');
      const jamie = main.getByRole('listitem').filter({ hasText: JAMIE });
      await expect(jamie.getByText('Excused', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: `Check in ${DREW}` })).toBeVisible();
      const menu = main.getByRole('button', { name: `Actions for ${DREW}` });
      await tap(page, menu);
      await expect(main.getByRole('button', { name: 'Edit Times' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, menu);
      await centre(page, jamie);
    });

    await shot(
      'finalize',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Finalize Attendance' }));
        const confirm = page.getByRole('dialog');
        await expect(confirm.getByText(/This closes the event\./)).toBeVisible();
        await page.waitForTimeout(900);
        await tap(page, confirm.getByRole('button', { name: 'Finalize and close' }));
        await expect.poll(() => state.finalizes).toBe(1);
        const toast = page.getByText('Attendance finalized for 7 members');
        await toast.waitFor();
        await holdToast(page, toast);
        await expect(page.getByRole('button', { name: 'Check In', exact: true })).toHaveCount(0);
        await page.waitForTimeout(600);
      },
      async () => {
        await page.goto('/events');
        await main.getByText('Hose and Ladder Drill').first().waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    const importDialog = page.getByRole('dialog', { name: 'Import Events from CSV' });
    await shot('import', async () => {
      await tap(page, page.getByRole('button', { name: 'More event actions' }));
      await tap(page, page.getByRole('button', { name: 'Import from CSV' }));
      await importDialog.waitFor();
      await importDialog
        .locator('input[type="file"]')
        .setInputFiles({ name: CSV_NAME, mimeType: 'text/csv', buffer: Buffer.from(CSV) });
      await expect(importDialog.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
      await page.waitForTimeout(900);
    });

    await shot('imported', async () => {
      await tap(page, importDialog.getByRole('button', { name: 'Import', exact: true }));
      await expect.poll(() => state.imports.length).toBe(1);
      const upload = state.imports[0] ?? '';
      expect(upload).toContain(`name="file"; filename="${CSV_NAME}"`);
      expect(upload).toContain(CSV);
      await expect(importDialog.getByText('3 events imported successfully')).toBeVisible();
      await page.waitForTimeout(900);
    });
  });
});
