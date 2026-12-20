import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EN — "Can't Make Training? Ask to Be Excused", on a phone, as a
 * member who cannot manage events or decide waiver requests.
 *
 * Vehicle Extrication Drill counts toward the member's attendance
 * requirement. The training session waiver policy is on, its deadline is the
 * session's start, the cap is three a calendar year with one used, and it asks
 * for a required reason category, a required explanation and an optional
 * supporting document. So `GET /training/waivers/requests/eligibility` answers
 * allowed and the event page's AttendanceWaiverCard reads "This session counts
 * toward your attendance requirement. Can't make it? Ask to be excused.", with
 * "Ask by …" and the cap line from capSummary.
 *
 * Request to be excused opens AttendanceWaiverRequestDialog ("Ask to be
 * excused"), whose fields come from ExcuseRequestFields: Reason category,
 * Explanation (hint "Seen only by you and the officers who decide requests.")
 * and Supporting document (optional). Send request is asserted to POST
 * /training/waivers/requests with exactly { event_id, category, reason } (no
 * document chosen, so not multipart), and nothing else is written. The card
 * then reads the eligibility again, finds the pending request and shows
 * "waiting for a decision" with Withdraw request.
 *
 * My Training then lists it under My Waiver Requests (GET .../mine) as
 * Pending, with "Closes undecided on …" from the server's expires_at: the end
 * of the seventh day after the session in the department's timezone.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const ME = TEST_USER.id;
const MY_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const PERMISSIONS = ['events.view', 'training.view'];

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 20);
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

const SESSION_DAY = zoneDay(3);
const START = zoned(SESSION_DAY, 19, 0);
const END = zoned(SESSION_DAY, 21, 30);
// expires_at_for: the end of the seventh day after the session, local time.
const EXPIRES = zoned(zoneDay(3 + 8), 0, 0);
const EVENT_ID = 'evt-extrication-drill';
const REQUEST_ID = 'twr-8en-0001';
const TITLE = 'Vehicle Extrication Drill';

const CATEGORY = 'Work';
const REASON = 'Covering a night shift at my day job that evening.';

const state = {
  request: null as null | Record<string, unknown>,
  requestBodies: [] as unknown[],
  requestTypes: [] as string[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function session() {
  return {
    id: EVENT_ID,
    organization_id: 'org-1',
    title: TITLE,
    description: 'Stabilization, glass management and a roof flap on the training cars.',
    event_type: 'training',
    start_datetime: iso(START),
    end_datetime: iso(END),
    volunteer_setup_minutes: null,
    location_id: null,
    location: 'Station 2 Training Yard',
    location_name: null,
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: true,
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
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
    postponed_from_start: null,
    postponement_reason: null,
    going_count: 14,
    occupied_seats: 14,
    rsvp_count: 16,
    maybe_count: 0,
    not_going_count: 2,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: null,
    user_rsvp: null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: 'Capt. Dana Whitfield',
    created_by_name: 'Capt. Dana Whitfield',
    can_view_attendees: false,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: null,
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

/** AttendanceWaiverEligibilityResponse for this member and session. */
function eligibility() {
  const pending = state.request;
  return {
    event_id: EVENT_ID,
    allowed: !pending,
    refusal_code: pending ? 'already_requested' : null,
    refusal: pending ? 'You have already asked to be excused from this session.' : null,
    deadline: iso(START),
    deadline_preset: 'before_start',
    session_date: dayKey(SESSION_DAY),
    cap: 3,
    cap_period: 'calendar_year',
    cap_used: 1,
    cap_remaining: 2,
    on_leave: false,
    leave_notice: null,
    categories: ['Work', 'Illness or injury', 'Family', 'Travel'],
    category_required: true,
    reason_text: 'required',
    attachment: 'optional',
    attachment_max_count: 3,
    attachment_max_bytes: 10 * 1024 * 1024,
    existing_request_id: pending ? REQUEST_ID : null,
    existing_request_status: pending ? 'pending' : null,
  };
}

function waiverRequest(body: { category?: string; reason?: string }) {
  return {
    id: REQUEST_ID,
    organization_id: 'org-1',
    workflow: 'training_session',
    event_id: EVENT_ID,
    event_title: TITLE,
    event_start: iso(START),
    session_date: dayKey(SESSION_DAY),
    user_id: ME,
    member_name: MY_NAME,
    category: body.category ?? null,
    reason: body.reason ?? null,
    status: 'pending',
    submitted_at: iso(NOW),
    decided_at: null,
    decided_by: null,
    decided_by_name: null,
    chief_override: false,
    series_batch_id: null,
    expires_at: iso(EXPIRES),
    info_requested_at: null,
    reconfirm_requested_at: null,
    can_withdraw: true,
    can_confirm: false,
    can_respond: false,
    can_request_info: false,
    can_decide: false,
    can_override: false,
    can_attach: true,
    can_remove_attachment: true,
    attachments: [],
    actions: [],
  };
}

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: false,
  show_pipeline_progress: false,
  show_requirement_details: false,
  show_shift_reports: false,
  show_shift_stats: false,
  show_officer_narrative: false,
  show_performance_rating: false,
  show_areas_of_strength: false,
  show_areas_for_improvement: false,
  show_skills_observed: false,
  show_submission_history: false,
  allow_member_report_export: false,
  report_review_required: false,
  report_review_role: '',
  rating_label: '',
  rating_scale_type: '',
};

const myTraining = () => ({
  visibility: VISIBILITY,
  hours_summary: {
    total_records: 22,
    total_hours: 64,
    completed_courses: 22,
    year_to_date_courses: 22,
    year_to_date_hours: 64,
    year: Number(dayKey(TODAY).slice(0, 4)),
  },
  requirements_summary: { total_requirements: 3, met_requirements: 2, avg_compliance: 91 },
  certifications: [],
});

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/me/event-needs', (route) =>
    json(route, { dietary_restrictions: null, accessibility_needs: null })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/my-training**', (route) => json(route, myTraining()));
  await page.route('**/api/v1/training/cohorts/mine', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-evaluations/mine', (route) => json(route, []));
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/training/waivers/requests'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.replace(/^\/api\/v1\/training\/waivers\/requests/, '').replace(/^\//, '');
      const method = req.method();
      if (sub === 'attention') return json(route, { decides: false, pending: 0 });
      if (sub === 'eligibility' && method === 'GET') {
        expect(url.searchParams.get('event_id')).toBe(EVENT_ID);
        return json(route, eligibility());
      }
      if (sub === 'mine' && method === 'GET') return json(route, state.request ? [state.request] : []);
      if (sub === '' && method === 'POST') {
        state.requestTypes.push(req.headers()['content-type'] ?? '');
        const body = req.postDataJSON() as { category?: string; reason?: string };
        state.requestBodies.push(body);
        state.request = waiverRequest(body);
        return json(route, state.request, 201);
      }
      if (sub === REQUEST_ID && method === 'GET' && state.request) return json(route, state.request);
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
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
      if (sub === '' && method === 'GET') return json(route, session());
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8en-asking-to-be-excused', async ({ page }) => {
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
  const counts = main.getByText(
    "This session counts toward your attendance requirement. Can't make it? Ask to be excused.",
    { exact: true }
  );
  const capLine = `You have used 1 of 3 waivers for ${dayKey(SESSION_DAY).slice(0, 4)} (2 left).`;
  const askButton = main.getByRole('button', { name: 'Request to be excused' });
  const dialog = page.getByRole('dialog', { name: 'Ask to be excused' });
  const category = dialog.getByLabel('Reason category');
  const explanation = dialog.getByLabel('Explanation');

  await recordShots(page, '8en-asking-to-be-excused', async (shot) => {
    await shot('hook', async () => {
      await expect(counts).toBeVisible();
      await expect(main.getByText(/^Ask by .+\.$/)).toBeVisible();
      await expect(main.getByText(capLine, { exact: true })).toBeVisible();
      await page.waitForTimeout(700);
      await centre(page, counts);
      await page.waitForTimeout(1200);
    });

    await shot('dialog', async () => {
      await tap(page, askButton);
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(`${capLine} Only approved requests count.`)).toBeVisible();
      await expect(category).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('fill', async () => {
      await choose(page, category, CATEGORY);
      await page.waitForTimeout(400);
      await tap(page, explanation);
      await explanation.pressSequentially(REASON, { delay: 28 });
      await expect(dialog.getByText('Seen only by you and the officers who decide requests.')).toBeVisible();
      const doc = dialog.getByText('Supporting document (optional)');
      await expect(doc).toBeVisible();
      await centre(page, doc);
      await page.waitForTimeout(800);
    });

    await shot('send', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Send request' }));
      await expect.poll(() => state.requestBodies.length).toBe(1);
      expect(state.requestBodies).toEqual([{ event_id: EVENT_ID, category: CATEGORY, reason: REASON }]);
      expect(state.requestTypes[0]).toContain('application/json');
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Request sent')).toBeVisible();
    });

    await shot(
      'decides',
      async () => {
        const waiting = main.getByText(
          /You asked to be excused from this session on .+ It is waiting for a decision\./
        );
        await expect(waiting).toBeVisible();
        const withdraw = main.getByRole('button', { name: 'Withdraw request' });
        await expect(withdraw).toBeVisible();
        await centre(page, waiting);
        await page.waitForTimeout(1500);
      },
      async () => {
        await page.goto('/training/my-training');
        await main.getByRole('button', { name: /My Waiver Requests/ }).waitFor();
        await settle(page);
      }
    );

    await shot('mine', async () => {
      const section = main.getByRole('button', { name: /My Waiver Requests/ });
      await centre(page, section);
      await tap(page, section);
      const row = main.getByRole('listitem').filter({ hasText: TITLE });
      await expect(row.getByText('Pending', { exact: true })).toBeVisible();
      await expect(row).toContainText(CATEGORY);
      await expect(row.getByText(/^Closes undecided on .+/)).toBeVisible();
      await centre(page, row);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(['POST /api/v1/training/waivers/requests']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
