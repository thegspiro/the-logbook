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
 * Short 8DQ — "Can't Make the Meeting? Ask in the RSVP", on a phone, as a
 * member who cannot manage events or decide waiver requests.
 *
 * The Monthly Business Meeting counts toward meeting attendance. The meeting
 * waiver policy is on, its deadline is the meeting's start, the cap is three
 * a calendar year with one used, and it asks for a required reason category
 * and a required explanation. So `GET /meetings/waiver-requests/eligibility`
 * answers allowed, and the page's AttendanceWaiverCard offers "Request to be
 * excused". RSVP Now opens EventRSVPModal; Not Going shows its "Ask to be
 * excused" section (useRSVPForm's askToBeExcused starts true), the cap line
 * from capSummary and ExcuseRequestFields. Meeting requests take no documents
 * (MEETING_WAIVER_WORKFLOW.takesDocuments is false), so no file field shows.
 *
 * Submit RSVP is asserted to POST /events/{id}/rsvp with the body
 * handleSubmit builds for a decline (status, guest_count 0, notes null, no
 * needs fields) and then POST /meetings/waiver-requests with { event_id,
 * category, reason }, in that order and nothing else. The card then reads the
 * eligibility again, finds the pending request and shows "waiting for a
 * decision". Reopening the form and choosing Going shows the warning
 * (withdrawsPendingRequest); the form is cancelled, so nothing more is sent.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const ME = TEST_USER.id;
const PERMISSIONS = ['events.view', 'meetings.view'];

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 20);
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

const MEETING_DAY = zoneDay(9);
const START = zoned(MEETING_DAY, 19, 30);
const END = zoned(MEETING_DAY, 21, 0);
const EVENT_ID = 'evt-business-meeting';
const REQUEST_ID = 'mwr-8dq-0001';

const CATEGORY = 'Work';
const REASON = 'Covering a night shift at my day job that evening.';

const state = {
  rsvp: null as null | { status: string; notes: string | null },
  request: null as null | Record<string, unknown>,
  rsvpBodies: [] as unknown[],
  requestBodies: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function meeting() {
  const declined = state.rsvp?.status === 'not_going';
  return {
    id: EVENT_ID,
    organization_id: 'org-1',
    title: 'Monthly Business Meeting',
    description: 'Officer reports, the apparatus committee update and new business.',
    event_type: 'business_meeting',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_id: null,
    location: 'Station 1 Conference Room',
    location_name: 'Station 1 Conference Room',
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: true,
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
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
    going_count: 21,
    occupied_seats: 21,
    rsvp_count: declined ? 25 : 24,
    maybe_count: 0,
    not_going_count: declined ? 4 : 3,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: state.rsvp?.status ?? null,
    user_rsvp: state.rsvp ? { status: state.rsvp.status, guest_count: 0, notes: state.rsvp.notes } : null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: 'Lt. Robin Hale',
    created_by_name: 'Lt. Robin Hale',
    can_view_attendees: false,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_correct_attendance_times: false,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

/** AttendanceWaiverEligibilityResponse for this member and meeting. */
function eligibility() {
  const pending = state.request;
  return {
    event_id: EVENT_ID,
    allowed: !pending,
    refusal_code: pending ? 'already_requested' : null,
    refusal: pending ? 'You have already asked to be excused from this meeting.' : null,
    deadline: iso(START),
    deadline_preset: 'before_start',
    session_date: iso(MEETING_DAY).slice(0, 10),
    cap: 3,
    cap_period: 'calendar_year',
    cap_used: 1,
    cap_remaining: 2,
    on_leave: false,
    leave_notice: null,
    categories: ['Work', 'Illness or injury', 'Family', 'Travel'],
    category_required: true,
    reason_text: 'required',
    attachment: 'off',
    attachment_max_count: 0,
    attachment_max_bytes: 0,
    existing_request_id: pending ? REQUEST_ID : null,
    existing_request_status: pending ? 'pending' : null,
  };
}

function waiverRequest(body: { category?: string; reason?: string }) {
  return {
    id: REQUEST_ID,
    organization_id: 'org-1',
    workflow: 'business_meeting',
    event_id: EVENT_ID,
    event_title: 'Monthly Business Meeting',
    event_start: iso(START),
    session_date: iso(MEETING_DAY).slice(0, 10),
    user_id: ME,
    member_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
    category: body.category ?? null,
    reason: body.reason ?? null,
    status: 'pending',
    submitted_at: iso(NOW),
    decided_at: null,
    decided_by_name: null,
    chief_override: false,
    series_batch_id: null,
    can_withdraw: true,
    can_confirm: false,
    can_respond: false,
    can_attach: false,
    can_remove_attachment: false,
    attachments: [],
    actions: [],
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'minutes', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/me/event-needs', (route) =>
    json(route, { dietary_restrictions: null, accessibility_needs: null })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/meetings/waiver-requests'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.replace(/^\/api\/v1\/meetings\/waiver-requests/, '').replace(/^\//, '');
      const method = req.method();
      if (sub === 'attention') return json(route, { decides: false, pending: 0 });
      if (sub === 'eligibility' && method === 'GET') {
        expect(url.searchParams.get('event_id')).toBe(EVENT_ID);
        return json(route, eligibility());
      }
      if (sub === '' && method === 'POST') {
        const body = req.postDataJSON() as { category?: string; reason?: string };
        state.requestBodies.push(body);
        state.request = waiverRequest(body);
        return json(route, state.request, 201);
      }
      if (sub === REQUEST_ID && method === 'GET' && state.request) return json(route, state.request);
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();
      if (url.pathname === '/api/v1/events') return json(route, []);
      const [id = '', ...rest] = url.pathname.replace(/^\/api\/v1\/events\//, '').split('/');
      if (id !== EVENT_ID) return route.fallback();
      const sub = rest.join('/');
      if (sub === '' && method === 'GET') return json(route, meeting());
      if (sub === 'rsvp' && method === 'POST') {
        const body = req.postDataJSON() as { status: string; notes: string | null };
        state.rsvpBodies.push(body);
        state.rsvp = { status: body.status, notes: body.notes };
        return json(route, {
          id: 'rsvp-8dq',
          event_id: EVENT_ID,
          user_id: ME,
          status: body.status,
          guest_count: 0,
          notes: body.notes,
          responded_at: iso(NOW),
          updated_at: iso(NOW),
          checked_in: false,
        });
      }
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dq-decline-a-meeting', async ({ page }) => {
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
  await page.goto(`/events/${EVENT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const counts = main.getByText('This meeting counts toward your meeting attendance.', { exact: false });
  const dialog = page.getByRole('dialog', { name: 'RSVP for Monthly Business Meeting' });
  const section = dialog.getByRole('region', { name: 'Ask to be excused' });
  const ask = section.getByRole('checkbox', { name: 'Ask to be excused from this meeting' });
  const category = section.getByLabel('Reason category');
  const explanation = section.getByLabel('Explanation');

  await recordShots(page, '8dq-decline-a-meeting', async (shot) => {
    await shot('hook', async () => {
      await expect(counts).toBeVisible();
      await expect(main.getByRole('button', { name: 'Request to be excused' })).toBeVisible();
      await page.waitForTimeout(700);
      await centre(page, counts);
      await page.waitForTimeout(1200);
    });

    await shot('decline', async () => {
      await tap(page, main.getByRole('button', { name: 'RSVP Now' }));
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(500);
      await tap(page, dialog.getByRole('radio', { name: 'Not Going' }));
      await expect(section).toBeVisible();
    });

    await shot('section', async () => {
      await expect(ask).toBeChecked();
      const cap = section.getByText(
        `You have used 1 of 3 waivers for ${iso(MEETING_DAY).slice(0, 4)} (2 left). Only approved requests count.`
      );
      await expect(cap).toBeVisible();
      await expect(
        section.getByText(/Not going does not excuse you: this meeting counts toward your attendance/)
      ).toBeVisible();
      // No documents with a meeting request.
      await expect(section.locator('input[type="file"]')).toHaveCount(0);
      await centre(page, cap);
      await page.waitForTimeout(1500);
    });

    await shot('reason', async () => {
      await choose(page, category, CATEGORY);
      await page.waitForTimeout(400);
      await tap(page, explanation);
      await explanation.pressSequentially(REASON, { delay: 28 });
      await expect(section.getByText('Seen only by you and the officers who decide requests.')).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('submit', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Submit RSVP' }));
      await expect.poll(() => state.requestBodies.length).toBe(1);
      expect(state.rsvpBodies).toEqual([{ status: 'not_going', guest_count: 0, notes: null }]);
      expect(state.requestBodies).toEqual([{ event_id: EVENT_ID, category: CATEGORY, reason: REASON }]);
      await expect(dialog).toBeHidden();
    });

    await shot('waiting', async () => {
      const waiting = main.getByText(/You asked to be excused from this meeting on .+ It is waiting for a decision\./);
      await expect(waiting).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Your RSVP' })).toBeVisible();
      await centre(page, waiting);
      await page.waitForTimeout(1500);
    });

    await shot('going', async () => {
      await tap(page, main.getByRole('button', { name: 'Update RSVP' }));
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('radio', { name: 'Not Going' })).toBeChecked();
      await page.waitForTimeout(500);
      await tap(page, dialog.getByRole('radio', { name: 'Going', exact: true }));
      const warning = dialog.getByText('Your request to be excused from this meeting will be withdrawn when you save.');
      await expect(warning).toBeVisible();
      await expect(section).toBeHidden();
      await centre(page, warning);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([`POST /api/v1/events/${EVENT_ID}/rsvp`, 'POST /api/v1/meetings/waiver-requests']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
