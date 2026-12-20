import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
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
 * Short 8FK — "Excused, Then the Drill Moved", on a phone, as a member who
 * cannot manage events or decide waiver requests.
 *
 * The member's request to be excused from Search and Rescue Drill, a
 * Wednesday-evening training session, was approved. This morning the
 * organizer postponed it to Saturday morning (`EventService.postpone_event`,
 * with a reason). A postponement never keeps a decision (owner decision
 * 2026-11-30), so `reconfirm_for_rescheduled_events` put the request back to
 * pending with its decision cleared, took the new title, start and date, and
 * set `reconfirm_requested_at`; the response then carries `can_confirm` and
 * `can_withdraw`, and no decider can approve or deny it
 * (`_refuse_while_reconfirming`).
 *
 * The event page shows the **Postponed** badge and "Postponed from … — …",
 * and AttendanceWaiverCard reads "This session moved to …. Do you still need
 * to be excused?" with Confirm and Withdraw. Confirm is asserted to POST
 * /training/waivers/requests/{id}/confirm with no body, and nothing else is
 * written. The toast reads "Confirmed; your request is back with the
 * officers" and the card reloads to "… It is waiting for a decision."
 *
 * My Training's My Waiver Requests then lists it as Pending, dated the new
 * session day, with "Closes undecided on …" from the server's expires_at:
 * `expires_at_for` with the reconfirmation cleared, the end of the seventh
 * day after the new session in the department's timezone.
 *
 * The notice and the email are narrated, not shown. Every GET the signIn
 * fixtures' catch-all answers with `{}` is recorded and fails the capture.
 * Every name is invented.
 */

const ME = TEST_USER.id;
const MY_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const PERMISSIONS = ['events.view', 'training.view'];

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 20);
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

/** The first Wednesday at least two days out; the drill moves to the Saturday after. */
function wednesdayFrom(from: number): number {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 3) return offset;
  }
  throw new Error('no Wednesday within a week');
}
const OLD_OFFSET = wednesdayFrom(2);
const NEW_OFFSET = OLD_OFFSET + 3;
const OLD_DAY = zoneDay(OLD_OFFSET);
const NEW_DAY = zoneDay(NEW_OFFSET);
const OLD_START = zoned(OLD_DAY, 19, 0);
const NEW_START = zoned(NEW_DAY, 9, 0);
const NEW_END = zoned(NEW_DAY, 11, 30);
const POSTPONED_AT = zoned(TODAY, 8, 45);
const ASKED = zoned(zoneDay(-4), 20, 10);
// expires_at_for once confirmed: the end of the seventh day after the new session.
const EXPIRES = zoned(zoneDay(NEW_OFFSET + 8), 0, 0);

const EVENT_ID = 'evt-search-rescue-drill';
const REQUEST_ID = 'twr-8fk-0001';
const TITLE = 'Search and Rescue Drill';
const REASON_FOR_MOVE = 'The training tower is booked for a county class.';
const CATEGORY = 'Work';

const state = {
  confirmed: false,
  confirms: [] as { path: string; body: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function session() {
  return {
    id: EVENT_ID,
    organization_id: 'org-1',
    title: TITLE,
    description: 'Primary and secondary search in the smoke house, then a victim drag down the stairs.',
    event_type: 'training',
    start_datetime: iso(NEW_START),
    end_datetime: iso(NEW_END),
    volunteer_setup_minutes: null,
    location_id: null,
    location: 'Station 3 Training Tower',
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
    check_in_opens_at: iso(new Date(NEW_START.getTime() - 30 * 60_000)),
    check_in_closes_at: iso(NEW_END),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    postponed_from_start: iso(OLD_START),
    postponed_at: iso(POSTPONED_AT),
    postponement_reason: REASON_FOR_MOVE,
    going_count: 11,
    occupied_seats: 11,
    rsvp_count: 13,
    maybe_count: 0,
    not_going_count: 2,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: 'not_going',
    user_rsvp: null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: 'Capt. Morgan Reyes',
    created_by_name: 'Capt. Morgan Reyes',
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
    updated_at: iso(POSTPONED_AT),
  };
}

/** AttendanceWaiverEligibilityResponse: the member already has a live request. */
function eligibility() {
  return {
    event_id: EVENT_ID,
    allowed: false,
    refusal_code: 'already_requested',
    refusal: 'You have already asked to be excused from this session.',
    deadline: iso(NEW_START),
    deadline_preset: 'before_start',
    session_date: dayKey(NEW_DAY),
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
    existing_request_id: REQUEST_ID,
    existing_request_status: 'pending',
  };
}

/**
 * The request as reconfirm_for_rescheduled_events left it (pending, decision
 * cleared, waiting on the member), then as confirm leaves it.
 */
function waiverRequest() {
  const waiting = !state.confirmed;
  // expires_at_for: while waiting, also never sooner than seven days after the notice.
  const expires = waiting ? new Date(Math.max(EXPIRES.getTime(), POSTPONED_AT.getTime() + 7 * 86_400_000)) : EXPIRES;
  return {
    id: REQUEST_ID,
    organization_id: 'org-1',
    workflow: 'training_session',
    event_id: EVENT_ID,
    event_title: TITLE,
    event_start: iso(NEW_START),
    session_date: dayKey(NEW_DAY),
    user_id: ME,
    member_name: MY_NAME,
    category: CATEGORY,
    reason: 'Covering an overnight shift at my day job.',
    status: 'pending',
    submitted_at: iso(ASKED),
    decided_at: null,
    decided_by: null,
    decided_by_name: null,
    chief_override: false,
    series_batch_id: null,
    expires_at: iso(expires),
    info_requested_at: null,
    reconfirm_requested_at: waiting ? iso(POSTPONED_AT) : null,
    can_withdraw: true,
    can_confirm: waiting,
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
    total_records: 19,
    total_hours: 58,
    completed_courses: 19,
    year_to_date_courses: 19,
    year_to_date_hours: 58,
    year: Number(dayKey(TODAY).slice(0, 4)),
  },
  requirements_summary: { total_requirements: 3, met_requirements: 2, avg_compliance: 88 },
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
      if (sub === 'mine' && method === 'GET') return json(route, [waiverRequest()]);
      if (sub === REQUEST_ID && method === 'GET') return json(route, waiverRequest());
      if (sub === `${REQUEST_ID}/confirm` && method === 'POST') {
        state.confirms.push({ path: url.pathname, body: req.postData() });
        state.confirmed = true;
        return json(route, waiverRequest());
      }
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

test('capture 8fk-moving-an-excused-event', async ({ page }) => {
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

  if (NEW_DAY.getUTCDay() !== 6) throw new Error('the new date must be a Saturday, as narrated');

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(`/events/${EVENT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const postponedFrom = main.getByText(/^Postponed from .+ — The training tower is booked for a county class\.$/);
  const card = main.getByRole('status').filter({ hasText: 'Do you still need to be excused?' });
  const confirmButton = card.getByRole('button', { name: 'Confirm', exact: true });
  const withdrawButton = card.getByRole('button', { name: 'Withdraw', exact: true });

  await recordShots(page, '8fk-moving-an-excused-event', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: TITLE }).first()).toBeVisible();
      await expect(main.getByText('Postponed', { exact: true })).toBeVisible();
      await expect(postponedFrom).toBeVisible();
      await page.waitForTimeout(2600);
      await centre(page, postponedFrom);
      await page.waitForTimeout(1500);
    });

    await shot('card', async () => {
      await expect(card).toContainText(/^This session moved to .+\. Do you still need to be excused\?/);
      await centre(page, card);
      await page.waitForTimeout(1500);
    });

    await shot('until', async () => {
      await expect(confirmButton).toBeVisible();
      await expect(withdrawButton).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot(
      'confirm',
      async () => {
        await tap(page, confirmButton);
        await expect.poll(() => state.confirms.length).toBe(1);
        expect(state.confirms[0]).toEqual({
          path: `/api/v1/training/waivers/requests/${REQUEST_ID}/confirm`,
          body: null,
        });
        await expect(page.getByText('Confirmed; your request is back with the officers')).toBeVisible();
        const waiting = main.getByText(
          /You asked to be excused from this session on .+ It is waiting for a decision\./
        );
        await expect(waiting).toBeVisible();
        await expect(card).toHaveCount(0);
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
      await expect(row).not.toContainText('Do you still need to be excused?');
      await centre(page, row);
      await page.waitForTimeout(1800);
    });
  });

  expect(state.writes).toEqual([`POST /api/v1/training/waivers/requests/${REQUEST_ID}/confirm`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
