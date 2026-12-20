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
 * Short 8EQ — "Who Tapped a Card", on a phone, for an officer who manages
 * events (events.manage), room tags (locations.manage_nfc_tags) and member ID
 * cards (members.manage_id_cards), in a Central-time department.
 *
 * The Thursday Night Drill is under way at 7:20 PM. Its Attendance tab ends in
 * the Card taps section (EventCardTapsCard, events.manage only), which loads
 * `GET /nfc-activity/event-taps?event_id=…` and lists each tap with its
 * outcome, member, card and reader. Taylor Brooks's tap at the check-in
 * station Pat Morgan ran reads **Card not active**.
 *
 * Events Admin › Card Check-ins (EventCardCheckinsTab) lists taps across all
 * events. Choosing **Card not active** in its Outcome filter is asserted to
 * send `outcome=card_inactive` with no event_id.
 *
 * Card Readers (/locations/card-readers) lists every room with its reader
 * switch and its kiosk taps over the last 7 days. **Recent taps** on the
 * Training Room loads that room's kiosk taps, including a tap refused because
 * no event was open (which belongs to no event, so it is listed here and not
 * on Card Check-ins). Turning the Apparatus Bay reader off asks nothing (only
 * turning one on does) and is asserted to send exactly
 * `PUT /locations/loc-bay/badge-check-in` with `{ enabled: false }`.
 *
 * Cards show only the four-character preview the API returns; the unknown
 * card shows an invented eight-character key, never a serial. The browser's
 * clock is fixed. Every GET the fixtures' catch-all answers with `{}` is
 * recorded and fails the capture. Every name and room is invented; no QR
 * code or app address is on screen.
 */

const ORG = 'org-1';
const EVENT_ID = 'evt-thursday-drill';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 19, 20);
const START = zoned(TODAY, 19, 0);
const END = zoned(TODAY, 21, 0);
const STAMP = iso(zoned(zoneDay(-5), 9, 0));
const at = (daysAgo: number, hour: number, minute: number) => iso(zoned(zoneDay(-daysAgo), hour, minute));

const PERMISSIONS = [
  ...TEST_USER.permissions,
  'events.view',
  'events.edit',
  'events.manage',
  'locations.manage',
  'locations.manage_nfc_tags',
  'members.manage_id_cards',
];

interface Member {
  id: string;
  name: string;
  status: string;
  checkedInAt?: Date;
}

const MEMBERS: Member[] = [
  { id: 'porter', name: 'Sam Porter', status: 'going', checkedInAt: zoned(TODAY, 18, 52) },
  { id: 'patel', name: 'Riya Patel', status: 'going', checkedInAt: zoned(TODAY, 18, 55) },
  { id: 'brooks', name: 'Taylor Brooks', status: 'going' },
  { id: 'nguyen', name: 'Jamie Nguyen', status: 'maybe' },
];

function rsvp(row: Member) {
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
    checked_in: Boolean(row.checkedInAt),
    checked_in_at: row.checkedInAt ? iso(row.checkedInAt) : null,
    checked_out_at: null,
    attendance_duration_minutes: null,
    early_check_in_minutes: null,
    credited_check_in_at: row.checkedInAt ? iso(row.checkedInAt) : null,
    credited_check_out_at: null,
    credited_duration_minutes: null,
    override_check_in_at: null,
    override_check_out_at: null,
    override_duration_minutes: null,
    overridden_by: null,
    overridden_at: null,
    source: 'logbook',
    source_label: 'The Logbook',
  };
}

function drill() {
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
    going_count: 3,
    occupied_seats: 3,
    rsvp_count: MEMBERS.length,
    maybe_count: 1,
    not_going_count: 0,
    checked_in_count: MEMBERS.filter((m) => m.checkedInAt).length,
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

// The camelCase the nfc_tag schemas serialize (NfcCardTapResponse).
interface Tap {
  id: string;
  tappedAt: string;
  outcome: string;
  source: 'station' | 'kiosk';
  member: string | null;
  preview: string | null;
  room: string | null;
  event: string | null;
}

const DRILL = 'Thursday Night Drill';
const MEETING = 'Station 1 Business Meeting';
const TAPS: Tap[] = [
  {
    id: 't1',
    tappedAt: at(0, 19, 8),
    outcome: 'card_inactive',
    source: 'station',
    member: 'Taylor Brooks',
    preview: '7D02',
    room: null,
    event: DRILL,
  },
  {
    id: 't2',
    tappedAt: at(0, 18, 58),
    outcome: 'already_checked_in',
    source: 'station',
    member: 'Sam Porter',
    preview: 'A41C',
    room: null,
    event: DRILL,
  },
  {
    id: 't3',
    tappedAt: at(0, 18, 55),
    outcome: 'checked_in',
    source: 'kiosk',
    member: 'Riya Patel',
    preview: '3B9E',
    room: 'Training Room',
    event: DRILL,
  },
  {
    id: 't4',
    tappedAt: at(0, 18, 52),
    outcome: 'checked_in',
    source: 'station',
    member: 'Sam Porter',
    preview: 'A41C',
    room: null,
    event: DRILL,
  },
  {
    id: 't5',
    tappedAt: at(2, 19, 4),
    outcome: 'card_inactive',
    source: 'station',
    member: 'Chris Reyes',
    preview: 'E2D7',
    room: null,
    event: MEETING,
  },
  {
    id: 't6',
    tappedAt: at(2, 19, 1),
    outcome: 'checked_in',
    source: 'kiosk',
    member: 'Jordan Lee',
    preview: 'C615',
    room: 'Training Room',
    event: MEETING,
  },
  {
    id: 't7',
    tappedAt: at(3, 7, 40),
    outcome: 'refused',
    source: 'kiosk',
    member: 'Jordan Lee',
    preview: 'C615',
    room: 'Training Room',
    event: null,
  },
  {
    id: 't8',
    tappedAt: at(3, 7, 38),
    outcome: 'unknown_card',
    source: 'kiosk',
    member: null,
    preview: null,
    room: 'Training Room',
    event: null,
  },
];

const tapJson = (t: Tap) => ({
  id: t.id,
  tappedAt: t.tappedAt,
  outcome: t.outcome,
  source: t.source,
  tagId: t.preview ? `card-${t.preview.toLowerCase()}` : null,
  cardUidPreview: t.preview,
  cardLabel: null,
  unknownCardKey: t.preview ? null : '5c1e7a90',
  userId: t.member ? `u-${t.member.split(' ')[1]?.toLowerCase() ?? 'x'}` : null,
  memberName: t.member,
  locationId: t.room ? 'loc-training' : null,
  locationName: t.room,
  operatorId: t.source === 'station' ? 'u-morgan' : null,
  operatorName: t.source === 'station' ? 'Pat Morgan' : null,
  targetType: t.event ? 'event' : null,
  targetId: t.event === DRILL ? EVENT_ID : t.event ? 'evt-business-meeting' : null,
  targetName: t.event,
});

const page_ = (rows: Tap[], limit: number) => ({ items: rows.map(tapJson), total: rows.length, limit, offset: 0 });

const readers = (bayOn: boolean) => ({
  items: [
    {
      locationId: 'loc-training',
      name: 'Training Room',
      building: 'Station 1',
      roomNumber: '104',
      readerEnabled: true,
      taps: 23,
      refusals: 2,
      lastTapAt: at(0, 18, 55),
    },
    {
      locationId: 'loc-bay',
      name: 'Apparatus Bay',
      building: 'Station 1',
      roomNumber: null,
      readerEnabled: bayOn,
      taps: 9,
      refusals: 0,
      lastTapAt: at(2, 7, 15),
    },
    {
      locationId: 'loc-hall',
      name: 'Meeting Hall',
      building: 'Station 2',
      roomNumber: '201',
      readerEnabled: false,
      taps: 0,
      refusals: 0,
      lastTapAt: null,
    },
  ],
  days: 7,
  cardsEnabled: true,
  canSwitch: true,
  canSeeMembers: true,
});

const EVENTS_SUMMARY = {
  moduleKey: 'events',
  generatedAt: iso(NOW),
  timezone: ZONE,
  metrics: [
    { key: 'upcoming_events', label: 'Upcoming', value: '3', context: 'in the next 30 days', fixed: false },
    { key: 'rsvps_this_week', label: 'RSVPs this week', value: '6', context: '6 going', fixed: false },
    {
      key: 'check_ins_logged',
      label: 'Check-ins logged',
      value: '18',
      context: 'logged in the last 30 days',
      fixed: false,
    },
    { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
  ],
  attention: [],
};

const state = {
  eventTapQueries: [] as Record<string, string>[],
  switches: [] as { path: string; body: unknown }[],
  writes: [] as string[],
  bayOn: true,
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/integrations/connected**', (route) =>
    json(route, [{ integration_type: 'nfc-id-cards', status: 'connected', enabled: true }])
  );
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'integrations'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/eligibility**', (route) =>
    json(route, { detail: 'Not found' }, 404)
  );
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/admin-hub/events/summary**', (route) => json(route, EVENTS_SUMMARY));

  await page.route('**/api/v1/nfc-activity/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    if (route.request().method() !== 'GET') return route.fulfill({ status: 405, body: '' });
    if (path === '/nfc-activity/readers') return json(route, readers(state.bayOn));
    if (path === '/nfc-activity/readers/loc-training/taps') {
      return json(
        route,
        page_(
          TAPS.filter((t) => t.source === 'kiosk' && t.room === 'Training Room'),
          25
        )
      );
    }
    if (path === '/nfc-activity/event-taps') {
      const q = Object.fromEntries(url.searchParams.entries());
      state.eventTapQueries.push(q);
      let rows = TAPS.filter((t) => t.event !== null);
      if (q.event_id) rows = rows.filter((t) => (t.event === DRILL ? EVENT_ID : 'evt-business-meeting') === q.event_id);
      if (q.outcome) rows = rows.filter((t) => t.outcome === q.outcome);
      if (q.source) rows = rows.filter((t) => t.source === q.source);
      return json(route, page_(rows, Number(q.limit ?? 50)));
    }
    return route.fulfill({ status: 404, body: '' });
  });

  await page.route('**/api/v1/locations/*/badge-check-in', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    state.writes.push(`${req.method()} ${path}`);
    const body = req.postDataJSON() as { enabled?: boolean };
    state.switches.push({ path, body });
    if (path !== '/locations/loc-bay/badge-check-in' || req.method() !== 'PUT') {
      return json(route, { detail: 'Not found' }, 404);
    }
    state.bayOn = Boolean(body.enabled);
    return json(route, {
      id: 'loc-bay',
      organization_id: ORG,
      name: 'Apparatus Bay',
      building: 'Station 1',
      is_active: true,
      nfc_badge_check_in_enabled: state.bayOn,
      created_at: STAMP,
      updated_at: iso(NOW),
    });
  });

  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();
      if (method !== 'GET') state.writes.push(`${method} events/${path}`);

      if (path === '' && method === 'GET') return json(route, []);
      if (path === 'missed-mandatory') return json(route, []);
      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== EVENT_ID) return route.fallback();
      if (sub === '' && method === 'GET') return json(route, drill());
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT_ID,
          total_rsvps: MEMBERS.length,
          going_count: 3,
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

test('capture 8eq-who-tapped-a-card', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(`/events/${EVENT_ID}`);

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: DRILL }).first().waitFor();
  const tab = main.getByRole('tab', { name: `Attendance (${MEMBERS.length})` });
  await tab.waitFor();
  await settle(page);

  const taps = main.locator('section[aria-labelledby="event-card-taps-heading"]');
  const tapRow = (text: string) => taps.locator('tbody tr').filter({ hasText: text });

  await recordShots(page, '8eq-who-tapped-a-card', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, tab);
      await tap(page, tab);
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(taps.getByRole('heading', { name: /Card taps/ })).toBeVisible();
      await expect(taps.locator('tbody tr')).toHaveCount(4);
      await page.waitForTimeout(600);
      await centre(page, taps.getByRole('heading', { name: /Card taps/ }));
      // The section asked for this event's taps only.
      expect(state.eventTapQueries[0]).toMatchObject({ event_id: EVENT_ID, limit: '25', offset: '0' });
      expect(state.eventTapQueries[0]).not.toHaveProperty('outcome');
    });

    const outcome = main.getByLabel('Outcome');

    await shot(
      'list',
      async () => {
        const taylor = tapRow('Taylor Brooks');
        await expect(taylor.getByText('Card not active', { exact: true })).toBeVisible();
        await expect(taylor.getByText('ID card …7D02', { exact: true })).toBeVisible();
        await expect(taylor.getByText('Check-in station · run by Pat Morgan', { exact: true })).toBeVisible();
        await expect(tapRow('Riya Patel').getByText('Room kiosk · Training Room', { exact: true })).toBeVisible();
        await centre(page, taylor);
        await page.waitForTimeout(1500);
      },
      async () => {
        await page.goto('/events/admin?tab=card_checkins');
        await outcome.waitFor();
        await expect(main.getByText(MEETING).first()).toBeVisible();
        // Off camera, so jump rather than scroll: a smooth scroll only lengthens the pause.
        await outcome.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(400);
      }
    );

    await shot(
      'admin',
      async () => {
        await page.waitForTimeout(1200);
        const before = state.eventTapQueries.length;
        await choose(page, outcome, 'card_inactive');
        await expect(main.getByText('Chris Reyes')).toBeVisible();
        await expect(main.getByText('Riya Patel')).toHaveCount(0);
        const sent = state.eventTapQueries.slice(before);
        expect(sent.at(-1)).toEqual({ outcome: 'card_inactive', limit: '50', offset: '0' });
        await page.waitForTimeout(600);
        await centre(page, main.locator('tbody tr').first());
      },
      async () => {
        await page.goto('/locations/card-readers');
        await main.getByRole('heading', { name: 'Card Readers', exact: true }).waitFor();
        await main.getByText(/2 of 3 rooms have a reader turned on/).waitFor();
        await page.waitForTimeout(400);
      }
    );

    await shot('readers', async () => {
      await expect(main.getByText(/2 of 3 rooms have a reader turned on/)).toBeVisible();
      await expect(main.getByText('Counts cover the last 7 days.', { exact: false })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, main.getByRole('heading', { name: /Training Room/ }));
    });

    await shot('recent', async () => {
      const training = main.locator('li').filter({ has: page.getByRole('heading', { name: /Training Room/ }) });
      await tap(page, training.getByRole('button', { name: 'Recent taps' }));
      await expect(training.getByText('Unknown card 5c1e7a90', { exact: true })).toBeVisible();
      await expect(training.getByText('Refused', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
      await centre(page, training.locator('tbody tr').nth(1));
      await page.waitForTimeout(1200);
    });

    await shot('switch', async () => {
      const bay = main.getByRole('switch', { name: 'Badge check-in at Apparatus Bay' });
      await centre(page, bay);
      await expect(bay).toHaveAttribute('aria-checked', 'true');
      await page.waitForTimeout(600);
      expect(state.switches).toEqual([]);
      await tap(page, bay);
      await expect(bay).toHaveAttribute('aria-checked', 'false');
      await expect(bay).toContainText('Reader off');
      await expect(page.getByText('Badge check-in turned off')).toBeVisible();
      // Turning a reader off asks nothing; only turning one on confirms.
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(state.switches).toEqual([{ path: '/locations/loc-bay/badge-check-in', body: { enabled: false } }]);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(['PUT /locations/loc-bay/badge-check-in']);
  expect([...state.unmocked]).toEqual([]);
});
