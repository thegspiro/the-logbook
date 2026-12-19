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
 * Short 8CG — "One Tap Excuses the Whole Series", on a phone, for a training
 * officer.
 *
 * Training › Waiver Requests (/attendance-waivers): Sam Member asked to be
 * excused from three Thursday sessions of Company Drill in one submission, so
 * Waiting for a decision shows them under one line, "Sam Member · Company
 * Drill series · 3 sessions", earliest first, with Approve all. A request
 * from another member sits on its own row beside it. Approve all opens its
 * confirmation ("Approve all 3 requests?", Approve all / Go back); confirming
 * is asserted to POST /training/waivers/requests/series/{batch}/approve with
 * exactly the three request ids, earliest first, and the toast reads "3
 * requests approved". The queue reloads with only the other member's request
 * waiting.
 *
 * The first drill's event page then shows Sam Member's Not Going with the
 * Excused badge on its attendance list (excuse_request_status "approved",
 * EventRSVPSection).
 *
 * Every GET that reaches the fixtures' catch-all (which answers `{}`) is
 * recorded and fails the capture. Every name is invented.
 */

const ORG = 'org-1';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 9, 0);
const BASE = '/api/v1/training/waivers/requests';

/** The first Thursday at least three days out. */
function thursdayFrom(from: number): number {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 4) return offset;
  }
  throw new Error('no Thursday within a week');
}
const FIRST = thursdayFrom(3);
const DRILL_DAYS = [FIRST, FIRST + 7, FIRST + 14].map((offset) => zoneDay(offset));
const BATCH = 'batch-sam-drill';
const SAM = { id: 'u-sam', name: 'Sam Member' };
const JORDAN = { id: 'u-jordan', name: 'Jordan Reyes' };
const OFFICER = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const ASKED = iso(zoned(zoneDay(-1), 18, 42));

const eventId = (i: number) => `evt-drill-${i + 1}`;
const requestId = (i: number) => `req-drill-${i + 1}`;

function request(fields: {
  id: string;
  user: { id: string; name: string };
  eventId: string;
  title: string;
  day: Date;
  category: string;
  batch: string | null;
  submitted: string;
}) {
  const start = zoned(fields.day, 19, 0);
  return {
    id: fields.id,
    workflow: 'training_session',
    user_id: fields.user.id,
    member_name: fields.user.name,
    event_id: fields.eventId,
    series_batch_id: fields.batch,
    event_title: fields.title,
    event_start: iso(start),
    session_date: dayKey(fields.day),
    status: 'pending',
    category: fields.category,
    reason: 'Working nights at the plant for the next three weeks.',
    submitted_at: fields.submitted,
    decided_at: null as string | null,
    decided_by: null as string | null,
    decided_by_name: null as string | null,
    chief_override: false,
    // The backend's: a pending request closes undecided seven days after its session.
    expires_at: iso(new Date(start.getTime() + 7 * 86_400_000)) as string | null,
    info_requested_at: null,
    reconfirm_requested_at: null,
    can_withdraw: false,
    can_respond: false,
    can_confirm: false,
    can_request_info: true,
    can_decide: true,
    can_override: false,
    can_attach: false,
    can_remove_attachment: false,
    attachments: [],
    actions: [],
  };
}

type WaiverRequest = ReturnType<typeof request>;

const SERIES: WaiverRequest[] = DRILL_DAYS.map((day, i) =>
  request({
    id: requestId(i),
    user: SAM,
    eventId: eventId(i),
    title: 'Company Drill',
    day,
    category: 'Work',
    batch: BATCH,
    submitted: ASKED,
  })
);

const JORDAN_REQUEST = request({
  id: 'req-jordan-1',
  user: JORDAN,
  eventId: 'evt-hose-lay',
  title: 'Hose Lay Practice',
  day: zoneDay(FIRST + 2),
  category: 'Family',
  batch: null,
  submitted: iso(zoned(TODAY, 7, 15)),
});

const state = {
  approved: false,
  approvals: [] as { url: string; body: unknown }[],
  unmocked: new Set<string>(),
};

const approvedCopy = (r: WaiverRequest): WaiverRequest => ({
  ...r,
  status: 'approved',
  decided_at: iso(MORNING),
  decided_by: TEST_USER.id,
  decided_by_name: OFFICER,
  expires_at: null,
  can_request_info: false,
  can_decide: false,
});

function pendingList(): WaiverRequest[] {
  // The server's order: the earliest session first, a series kept together.
  return state.approved ? [JORDAN_REQUEST] : [...SERIES, JORDAN_REQUEST];
}

function decidedList(): WaiverRequest[] {
  return state.approved ? SERIES.map(approvedCopy).reverse() : [];
}

/** EventResponse for one session of Company Drill. */
function drill(i: number) {
  const day = DRILL_DAYS[i] ?? TODAY;
  return {
    id: eventId(i),
    organization_id: ORG,
    title: 'Company Drill',
    description: 'Weekly company drill: hose handling, ladders and a size-up.',
    event_type: 'training',
    start_datetime: iso(zoned(day, 19, 0)),
    end_datetime: iso(zoned(day, 21, 0)),
    volunteer_setup_minutes: null,
    location_id: null,
    location: 'Station 1 Training Room',
    location_name: null,
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: true,
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'all',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 30,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(zoned(day, 18, 30)),
    check_in_closes_at: iso(zoned(day, 21, 0)),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: true,
    is_draft: false,
    is_cancelled: false,
    postponed_from_start: null,
    postponement_reason: null,
    going_count: 3,
    occupied_seats: 3,
    rsvp_count: 4,
    user_rsvp_status: 'going',
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: OFFICER,
    created_by_name: OFFICER,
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
    created_at: iso(zoned(zoneDay(-30), 9, 0)),
    updated_at: iso(zoned(zoneDay(-30), 9, 0)),
  };
}

function rsvp(i: number, user: { id: string; name: string }, status: string, excuse: string | null) {
  const at = iso(zoned(zoneDay(-2), 12, 0));
  return {
    id: `rsvp-${eventId(i)}-${user.id}`,
    event_id: eventId(i),
    user_id: user.id,
    status,
    guest_count: 0,
    notes: null,
    responded_at: at,
    updated_at: at,
    checked_in: false,
    checked_in_at: null,
    checked_out_at: null,
    user_name: user.name,
    user_email: `${user.name.split(' ')[0]?.toLowerCase() ?? 'member'}@example.com`,
    excuse_request_status: excuse,
  };
}

function roster(i: number) {
  return [
    rsvp(i, { id: TEST_USER.id, name: OFFICER }, 'going', null),
    rsvp(i, { id: 'u-casey', name: 'Casey Nguyen' }, 'going', null),
    rsvp(i, { id: 'u-taylor', name: 'Taylor Brooks' }, 'going', null),
    rsvp(i, SAM, 'not_going', state.approved ? 'approved' : 'pending'),
  ];
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  // The training event's page asks for these to describe its training details.
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));

  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(BASE.length).replace(/^\//, '');
      const method = req.method();

      if (path === 'eligibility' && method === 'GET') {
        // The officer's own answer on the drill's page: going, nothing asked.
        return json(route, {
          event_id: url.searchParams.get('event_id') ?? eventId(0),
          allowed: true,
          refusal_code: null,
          refusal: null,
          deadline: null,
          deadline_preset: 'before_start',
          session_date: null,
          cap: 2,
          cap_period: 'calendar_year',
          cap_used: 0,
          cap_remaining: 2,
          on_leave: false,
          leave_notice: null,
          categories: ['Work', 'Family', 'Medical', 'Other'],
          category_required: true,
          reason_text: 'optional',
          attachment: 'off',
          existing_request_id: null,
          existing_request_status: null,
        });
      }
      if (path === 'attention' && method === 'GET') {
        return json(route, { decides: true, pending: pendingList().length });
      }
      if (path === '' && method === 'GET') {
        const which = url.searchParams.get('state');
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 50);
        const all = which === 'decided' ? decidedList() : pendingList();
        return json(route, { items: all.slice(skip, skip + limit), total: all.length, skip, limit });
      }
      if (path === `series/${BATCH}/approve` && method === 'POST') {
        state.approvals.push({ url: url.pathname, body: req.postDataJSON() });
        state.approved = true;
        return json(route, { approved: SERIES.map(approvedCopy), left_pending: [] });
      }
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );

  await page.route(
    (url) => url.pathname.startsWith('/api/v1/events/evt-drill-'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events\//, '');
      const [id = '', ...rest] = path.split('/');
      const i = Number(id.replace('evt-drill-', '')) - 1;
      const sub = rest.join('/');
      if (req.method() !== 'GET' || !(i >= 0 && i < DRILL_DAYS.length)) return route.fallback();
      if (sub === '') return json(route, drill(i));
      if (sub === 'stats') {
        return json(route, {
          event_id: eventId(i),
          total_rsvps: 4,
          going_count: 3,
          not_going_count: 1,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (sub === 'rsvps') return json(route, roster(i));
      if (['rsvp-history', 'attachments', 'attendees', 'attendance-petitions', 'external-attendees'].includes(sub)) {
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

test('capture 8cg-excuse-whole-series', async ({ page }) => {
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
  await page.clock.setFixedTime(MORNING);
  await signIn(page, {
    permissions: ['training.view', 'training.manage', 'events.view', 'events.manage'],
  });
  await mock(page);
  await page.goto('/attendance-waivers');

  const main = page.getByRole('main');
  const waiting = main.getByRole('heading', { name: 'Waiting for a decision (4)' });
  const heading = main.getByText('Sam Member · Company Drill series · 3 sessions', { exact: true });
  const group = main
    .getByRole('listitem')
    .filter({ has: page.getByText('Sam Member · Company Drill series · 3 sessions', { exact: true }) });
  const approveAll = group.getByRole('button', { name: 'Approve all' });
  await waiting.waitFor();
  await expect(approveAll).toBeEnabled();
  await settle(page);

  await recordShots(page, '8cg-excuse-whole-series', async (shot) => {
    await shot('hook', async () => {
      const tab = main
        .getByRole('navigation', { name: 'Training sections' })
        .getByRole('link', { name: /Waiver Requests/ });
      await expect(tab).toHaveAttribute('aria-current', 'page');
      await tab.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }));
      await page.waitForTimeout(1500);
    });

    await shot('group', async () => {
      await centre(page, waiting);
      await page.waitForTimeout(600);
      await centre(page, heading);
      // Earliest session first, each its own row under the series line.
      const rows = group.getByRole('list').getByRole('link');
      await expect(rows).toHaveCount(3);
      for (const [i, day] of DRILL_DAYS.entries()) {
        const label = day.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        });
        await expect(rows.nth(i)).toContainText(`Company Drill · ${label} · Work`);
      }
      await page.waitForTimeout(1200);
    });

    await shot('own', async () => {
      const rows = group.getByRole('list').getByRole('link');
      await expect(rows.first()).toHaveAttribute('href', `/attendance-waivers/${requestId(0)}`);
      await centre(page, rows.nth(1));
      await page.waitForTimeout(1500);
      await centre(page, heading);
      await expect(main.getByRole('button', { name: /deny all/i })).toHaveCount(0);
    });

    const dialog = page.getByRole('dialog');
    await shot('confirm', async () => {
      await tap(page, approveAll);
      await expect(dialog.getByText('Approve all 3 requests?')).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Go back' })).toBeVisible();
      await expect(dialog).toContainText(
        "Each is checked as approving it alone would be: one past the department's limit, closed, or waiting on the member stays pending for a decision on its own."
      );
      await page.waitForTimeout(1200);
    });

    await shot(
      'approved',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Approve all' }));
        await expect.poll(() => state.approvals.length).toBe(1);
        expect(state.approvals[0]).toEqual({
          url: `${BASE}/series/${BATCH}/approve`,
          body: { request_ids: [requestId(0), requestId(1), requestId(2)] },
        });
        await expect(page.getByText('3 requests approved')).toBeVisible();
        await expect(main.getByRole('heading', { name: 'Waiting for a decision (1)' })).toBeVisible();
        await expect(heading).toHaveCount(0);
        await centre(page, main.getByRole('heading', { name: 'Waiting for a decision (1)' }));
        await page.waitForTimeout(1500);
      },
      async () => {
        await page.goto(`/events/${eventId(0)}`);
        await main.getByRole('heading', { name: 'Company Drill' }).first().waitFor();
        await settle(page);
      }
    );

    await shot('roster', async () => {
      const tab = main.getByRole('tab', { name: /^Attendance/ });
      await centre(page, tab);
      await tap(page, tab);
      const sam = main.getByRole('listitem').filter({ hasText: 'Sam Member' });
      await expect(sam.getByText('Excused', { exact: true })).toBeVisible();
      await expect(sam).toContainText('Not Going');
      await centre(page, sam);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.approvals).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
