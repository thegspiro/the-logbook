import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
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
 * Short 8CU — "Withdraw the Whole Series at Once", on a phone, for a member.
 *
 * The member asked in one go to be excused from three Monthly Business
 * Meetings (one series submission, `series_batch_id`). On the first meeting's
 * page the waiver card reads "You asked to be excused from this meeting on …
 * It is waiting for a decision." with Withdraw request and Withdraw all 3
 * (AttendanceWaiverCard: two or more of the series' requests that
 * `GET /meetings/waiver-requests/mine` says can still be withdrawn).
 *
 * Withdraw all 3 opens "Withdraw 3 requests?" naming the three dates, with
 * Withdraw all / Keep them. Confirming is asserted to POST
 * /meetings/waiver-requests/series/{batch}/withdraw with exactly the three
 * request ids, earliest first. An officer approved the last meeting's
 * request while the dialog was open, so the server (withdraw_series) returns
 * only the first two, and the toast reads "2 requests withdrawn. 1 had
 * already been decided, so it was left as it is." The card reloads: the
 * meeting's request is gone and Request to be excused is offered again, with
 * the deadline.
 *
 * Every GET that reaches the fixtures' catch-all (which answers `{}`) is
 * recorded and fails the capture. Every name is invented.
 */

const ORG = 'org-1';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 10, 0);
const BASE = '/api/v1/meetings/waiver-requests';
const TITLE = 'Monthly Business Meeting';

/** The first Tuesday at least five days out. */
function tuesdayFrom(from: number): number {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 2) return offset;
  }
  throw new Error('no Tuesday within a week');
}
const FIRST = tuesdayFrom(5);
const MEETING_DAYS = [FIRST, FIRST + 28, FIRST + 56].map((offset) => zoneDay(offset));
const BATCH = 'batch-alex-meetings';
const ASKED = iso(zoned(zoneDay(-3), 20, 14));

const eventId = (i: number) => `evt-meeting-${i + 1}`;
const requestId = (i: number) => `req-meeting-${i + 1}`;
const startOf = (i: number) => zoned(MEETING_DAYS[i] ?? TODAY, 19, 0);

function request(i: number) {
  const day = MEETING_DAYS[i] ?? TODAY;
  return {
    id: requestId(i),
    workflow: 'business_meeting',
    user_id: 'e2e-user-id',
    member_name: 'Alex Tester',
    event_id: eventId(i),
    series_batch_id: BATCH,
    event_title: TITLE,
    event_start: iso(startOf(i)),
    session_date: dayKey(day),
    status: 'pending',
    category: 'Work',
    reason: 'Rotating to night shift at the plant for the next three months.',
    submitted_at: ASKED,
    decided_at: null as string | null,
    decided_by: null as string | null,
    decided_by_name: null as string | null,
    chief_override: false,
    expires_at: iso(new Date(startOf(i).getTime() + 7 * 86_400_000)) as string | null,
    info_requested_at: null,
    reconfirm_requested_at: null,
    can_withdraw: true,
    can_respond: false,
    can_confirm: false,
    can_request_info: false,
    can_decide: false,
    can_override: false,
    can_attach: false,
    can_remove_attachment: false,
    attachments: [],
    actions: [],
  };
}

type WaiverRequest = ReturnType<typeof request>;
const SERIES: WaiverRequest[] = MEETING_DAYS.map((_, i) => request(i));

const withdrawnCopy = (r: WaiverRequest): WaiverRequest => ({
  ...r,
  status: 'withdrawn',
  expires_at: null,
  can_withdraw: false,
});
const approvedCopy = (r: WaiverRequest): WaiverRequest => ({
  ...r,
  status: 'approved',
  decided_at: iso(MORNING),
  decided_by: 'u-secretary',
  decided_by_name: 'Robin Ellis',
  expires_at: null,
  can_withdraw: false,
});

const state = {
  withdrawn: false,
  withdrawals: [] as { url: string; body: unknown }[],
  unmocked: new Set<string>(),
};

function mine(): WaiverRequest[] {
  if (!state.withdrawn) return SERIES;
  const [a, b, c] = SERIES;
  return [a, b]
    .filter((r): r is WaiverRequest => !!r)
    .map(withdrawnCopy)
    .concat(c ? [approvedCopy(c)] : []);
}

function eligibility(eventIdAsked: string) {
  const i = Math.max(
    0,
    SERIES.findIndex((r) => r.event_id === eventIdAsked)
  );
  const pending = !state.withdrawn;
  return {
    event_id: eventIdAsked,
    allowed: !pending,
    refusal_code: pending ? 'already_requested' : null,
    refusal: pending ? 'You have already asked to be excused from this meeting.' : null,
    deadline: iso(startOf(i)),
    deadline_preset: 'before_start',
    session_date: dayKey(MEETING_DAYS[i] ?? TODAY),
    cap: null,
    cap_period: 'calendar_year',
    cap_used: null,
    cap_remaining: null,
    on_leave: false,
    leave_notice: null,
    categories: ['Work', 'Family', 'Medical', 'Other'],
    category_required: true,
    reason_text: 'optional',
    attachment: 'off',
    existing_request_id: pending ? requestId(i) : null,
    existing_request_status: pending ? 'pending' : null,
    beyond_cap: false,
  };
}

/** EventResponse for the first meeting of the series. */
function meeting() {
  const day = MEETING_DAYS[0] ?? TODAY;
  return {
    id: eventId(0),
    organization_id: ORG,
    title: TITLE,
    description: 'Regular business meeting: committee reports, old and new business.',
    event_type: 'business_meeting',
    start_datetime: iso(startOf(0)),
    end_datetime: iso(zoned(day, 21, 0)),
    volunteer_setup_minutes: null,
    location_id: null,
    location: 'Station 1 Meeting Hall',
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
    going_count: 12,
    occupied_seats: 12,
    rsvp_count: 14,
    user_rsvp_status: 'not_going',
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: 'Robin Ellis',
    created_by_name: 'Robin Ellis',
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: null,
    can_correct_attendance_times: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_view_attendees: false,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: iso(zoned(zoneDay(-30), 9, 0)),
    updated_at: iso(zoned(zoneDay(-30), 9, 0)),
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'minutes'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/training/waivers/requests/**', (route) => json(route, { detail: 'Not found' }, 404));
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

      if (path === 'attention' && method === 'GET') return json(route, { decides: false, pending: 0 });
      if (path === 'eligibility' && method === 'GET') {
        return json(route, eligibility(url.searchParams.get('event_id') ?? eventId(0)));
      }
      if (path === 'mine' && method === 'GET') return json(route, mine());
      if (path === `series/${BATCH}/withdraw` && method === 'POST') {
        state.withdrawals.push({ url: url.pathname, body: req.postDataJSON() });
        state.withdrawn = true;
        // The last meeting's request was approved meanwhile: withdraw_series
        // skips it and returns only the two it withdrew.
        return json(
          route,
          mine().filter((r) => r.status === 'withdrawn')
        );
      }
      const one = SERIES.find((r) => path === r.id);
      if (one && method === 'GET') return json(route, mine().find((r) => r.id === one.id) ?? one);
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );

  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/events/${eventId(0)}`),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events\//, '');
      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (req.method() !== 'GET' || id !== eventId(0)) return route.fallback();
      if (sub === '') return json(route, meeting());
      if (sub === 'stats') {
        return json(route, {
          event_id: eventId(0),
          total_rsvps: 14,
          going_count: 12,
          not_going_count: 2,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (
        ['rsvps', 'rsvp-history', 'attachments', 'attendees', 'attendance-petitions', 'external-attendees'].includes(
          sub
        )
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

test('capture 8cu-withdraw-a-series', async ({ page }) => {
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
  await signIn(page, { permissions: ['events.view'] });
  await mock(page);
  await page.goto(`/events/${eventId(0)}`);

  const main = page.getByRole('main');
  const card = main.getByRole('status').filter({ hasText: 'You asked to be excused from this meeting on' });
  const withdrawAll = card.getByRole('button', { name: 'Withdraw all 3' });
  await main.getByRole('heading', { name: TITLE }).first().waitFor();
  await expect(withdrawAll).toBeVisible();
  await settle(page);

  const dates = MEETING_DAYS.map((day) =>
    day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  );

  await recordShots(page, '8cu-withdraw-a-series', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1800);
      await centre(page, card);
      await page.waitForTimeout(600);
    });

    await shot('card', async () => {
      await expect(card).toContainText('It is waiting for a decision.');
      await expect(card.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    const dialog = page.getByRole('dialog');
    await shot('confirm', async () => {
      await tap(page, withdrawAll);
      await expect(dialog.getByText('Withdraw 3 requests?')).toBeVisible();
      await expect(dialog).toContainText(
        `You will no longer be asking to be excused from ${TITLE} on ${dates[0]}, ${dates[1]} and ${dates[2]}, and each will count toward your meeting attendance. The officers get one email naming every meeting withdrawn. You can ask again for any of them before its deadline.`
      );
      await expect(dialog.getByRole('button', { name: 'Keep them' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('done', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Withdraw all' }));
      await expect.poll(() => state.withdrawals.length).toBe(1);
      expect(state.withdrawals[0]).toEqual({
        url: `${BASE}/series/${BATCH}/withdraw`,
        body: { request_ids: [requestId(0), requestId(1), requestId(2)] },
      });
      await expect(
        page.getByText('2 requests withdrawn. 1 had already been decided, so it was left as it is.')
      ).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('again', async () => {
      const ask = main.getByRole('button', { name: 'Request to be excused' });
      await expect(ask).toBeVisible();
      await expect(main.getByText(/^Ask by /)).toBeVisible();
      await expect(card).toHaveCount(0);
      await centre(page, ask);
      await page.waitForTimeout(1800);
    });
  });

  expect(state.withdrawals).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
