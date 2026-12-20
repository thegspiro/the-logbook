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
 * Short 8FX — "Ask Before You Excuse a Meeting", on a phone: whoever decides
 * a member's request to be excused from a business meeting asks the member a
 * question, and the member answers it on the meeting's page.
 *
 * The officer (the fixtures' Alex Tester, with only events.view: a decider as
 * the Secretary, not by a permission) opens Governance › Waiver Requests
 * (/meetings/waiver-requests, offered because `GET .../attention` says
 * `decides`), where Morgan Vale's request to be excused from the Monthly
 * Business Meeting waits, and taps it. Its page (AttendanceWaiverDecisionPage
 * with MEETING_WAIVER_WORKFLOW) offers Ask for more information
 * (can_request_info) above Decide. Typing the question and tapping Ask the
 * member is asserted to POST /meetings/waiver-requests/{id}/request-info with
 * exactly { note }. The mock then answers as the server does (request_info
 * and the response builder in attendance_waiver_service.py): still pending,
 * info_requested_at set, can_request_info false, can_decide still true, the
 * question in the log. The page reads "Waiting on Morgan Vale's answer to the
 * question asked … You can still decide without it." The section strip leads
 * back to the list, where the row carries Waiting on member and the waiting
 * count stays 1 (`attention` counts a request with an open question: it can
 * still be decided).
 *
 * Then the member: /auth/me answers as Morgan, who opens the meeting's page,
 * where the notice links (member_answer_url: a meeting has no list like My
 * Training's). The waiver card reads "You asked to be excused from this
 * meeting on … It is waiting for a decision." with "Alex Tester asked for
 * more information before deciding:", the question and Your answer. Send
 * answer is asserted to POST …/respond with exactly { note }; the mock clears
 * info_requested_at and the card, reloaded, shows the pending request alone.
 *
 * Nothing else is written. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture. Every name is invented.
 */

const ORG = 'org-1';
const BASE = '/api/v1/meetings/waiver-requests';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 9, 40);

const OFFICER = { id: TEST_USER.id, name: `${TEST_USER.first_name} ${TEST_USER.last_name}` };
const MEMBER = { id: 'u-morgan-vale', first: 'Morgan', last: 'Vale' };
const MEMBER_NAME = `${MEMBER.first} ${MEMBER.last}`;
const PERMISSIONS = ['events.view'];

/** The first Tuesday at least five days out. */
function tuesdayFrom(from: number): number {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 2) return offset;
  }
  throw new Error('no Tuesday within a week');
}
const MEETING_OFFSET = tuesdayFrom(5);
const MEETING_DAY = zoneDay(MEETING_OFFSET);
const START = zoned(MEETING_DAY, 19, 0);
const END = zoned(MEETING_DAY, 21, 0);
// expires_at_for: the end of the seventh day after the meeting, local time.
const EXPIRES = zoned(zoneDay(MEETING_OFFSET + 8), 0, 0);
const SUBMITTED = zoned(zoneDay(-1), 20, 15);
const REQUEST_ID = 'mwr-8fx-0001';
const EVENT_ID = 'evt-business-meeting';
const TITLE = 'Monthly Business Meeting';

const CATEGORY = 'Family';
const REASON = 'Family commitment out of town that evening.';
const QUESTION = 'Is there any chance you could join for the budget vote at seven thirty?';
const ANSWER = 'Not this time. I am driving back that night and will not reach the hall until ten.';

const state = {
  viewer: 'officer' as 'officer' | 'member',
  askedAt: null as Date | null,
  answeredAt: null as Date | null,
  askBodies: [] as unknown[],
  answerBodies: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function actions() {
  const log = [
    {
      id: 'act-1',
      action: 'submitted',
      actor_id: MEMBER.id,
      actor_name: MEMBER_NAME,
      note: null as string | null,
      created_at: iso(SUBMITTED),
    },
  ];
  if (state.askedAt) {
    log.push({
      id: 'act-2',
      action: 'info_requested',
      actor_id: OFFICER.id,
      actor_name: OFFICER.name,
      note: QUESTION,
      created_at: iso(state.askedAt),
    });
  }
  if (state.answeredAt) {
    log.push({
      id: 'act-3',
      action: 'member_responded',
      actor_id: MEMBER.id,
      actor_name: MEMBER_NAME,
      note: ANSWER,
      created_at: iso(state.answeredAt),
    });
  }
  return log;
}

/** AttendanceWaiverRequestResponse, as the response builder words it for the viewer. */
function waiverRequest() {
  const officer = state.viewer === 'officer';
  const open = state.askedAt !== null && state.answeredAt === null;
  return {
    id: REQUEST_ID,
    organization_id: ORG,
    workflow: 'business_meeting',
    event_id: EVENT_ID,
    event_title: TITLE,
    event_start: iso(START),
    session_date: dayKey(MEETING_DAY),
    user_id: MEMBER.id,
    member_name: MEMBER_NAME,
    series_batch_id: null,
    category: CATEGORY,
    reason: REASON,
    status: 'pending',
    submitted_at: iso(SUBMITTED),
    decided_at: null,
    decided_by: null,
    decided_by_name: null,
    chief_override: false,
    expires_at: iso(EXPIRES),
    info_requested_at: open && state.askedAt ? iso(state.askedAt) : null,
    reconfirm_requested_at: null,
    can_withdraw: !officer,
    can_confirm: false,
    can_respond: !officer && open,
    can_request_info: officer && !open,
    can_decide: officer,
    can_override: false,
    can_attach: false,
    attachments_removed_count: 0,
    attachments_removed_at: null,
    can_remove_attachment: false,
    attachments: [],
    actions: actions(),
    // The meeting policy here sets no limit, so no usage is sent.
    cap: null,
    cap_period: null,
    cap_used: null,
    cap_remaining: null,
  };
}

function eligibility() {
  return {
    event_id: EVENT_ID,
    allowed: false,
    refusal_code: 'already_requested',
    refusal: 'You have already asked to be excused from this business meeting.',
    deadline: iso(START),
    deadline_preset: 'before_start',
    session_date: dayKey(MEETING_DAY),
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
    existing_request_id: REQUEST_ID,
    existing_request_status: 'pending',
    beyond_cap: false,
  };
}

/** EventResponse for the meeting, as the member sees it. */
function meeting() {
  return {
    id: EVENT_ID,
    organization_id: ORG,
    title: TITLE,
    description: 'Regular business meeting: committee reports, the budget vote, new business.',
    event_type: 'business_meeting',
    start_datetime: iso(START),
    end_datetime: iso(END),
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
    check_in_opens_at: iso(zoned(MEETING_DAY, 18, 30)),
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
    user_rsvp_status: 'not_going',
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: OFFICER.name,
    created_by_name: OFFICER.name,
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

function me() {
  if (state.viewer === 'officer') return { ...TEST_USER, permissions: PERMISSIONS };
  return {
    ...TEST_USER,
    id: MEMBER.id,
    username: 'mvale',
    email: 'morgan.vale@example.com',
    first_name: MEMBER.first,
    last_name: MEMBER.last,
    permissions: PERMISSIONS,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, me()));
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
      const officer = state.viewer === 'officer';

      if (path === 'attention' && method === 'GET') {
        // attention() counts every pending request the viewer may decide,
        // an open question included: it can still be decided.
        return json(route, { decides: officer, pending: officer ? 1 : 0 });
      }
      if (path === '' && method === 'GET' && officer) {
        const which = url.searchParams.get('state');
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 50);
        const all = which === 'decided' ? [] : [waiverRequest()];
        return json(route, { items: all.slice(skip, skip + limit), total: all.length, skip, limit });
      }
      if (path === 'eligibility' && method === 'GET' && !officer) return json(route, eligibility());
      if (path === REQUEST_ID && method === 'GET') return json(route, waiverRequest());
      if (path === `${REQUEST_ID}/request-info` && method === 'POST' && officer) {
        state.askBodies.push(req.postDataJSON());
        state.askedAt = new Date(NOW.getTime() + 60_000);
        return json(route, waiverRequest());
      }
      if (path === `${REQUEST_ID}/respond` && method === 'POST' && !officer) {
        state.answerBodies.push(req.postDataJSON());
        state.answeredAt = new Date(NOW.getTime() + 3 * 3_600_000);
        return json(route, waiverRequest());
      }
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );

  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/events/${EVENT_ID}`),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events\//, '');
      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (req.method() !== 'GET' || id !== EVENT_ID) return route.fallback();
      if (sub === '') return json(route, meeting());
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT_ID,
          total_rsvps: 16,
          going_count: 14,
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

test('capture 8fx-meeting-waiver-more-info', async ({ page }) => {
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
  await page.goto('/meetings/waiver-requests');

  const main = page.getByRole('main');
  const waitingHeading = main.getByRole('heading', { name: 'Waiting for a decision (1)' });
  const row = main.getByRole('link').filter({ hasText: MEMBER_NAME });
  await waitingHeading.waitFor();
  await settle(page);

  const askForm = main.locator('form').filter({ has: page.getByRole('heading', { name: 'Ask for more information' }) });
  const questionBox = askForm.getByLabel('Your question');
  const waitingNotice = main.getByText(
    new RegExp(`^Waiting on ${MEMBER_NAME}'s answer to the question asked .+\\. You can still decide without it\\.$`)
  );

  await recordShots(page, '8fx-meeting-waiver-more-info', async (shot) => {
    await shot('hook', async () => {
      const tab = main
        .getByRole('navigation', { name: 'Governance sections' })
        .getByRole('link', { name: /Waiver Requests/ });
      await expect(tab).toHaveAttribute('aria-current', 'page');
      await expect(main.getByText('Members asking to be excused from a business meeting')).toBeVisible();
      await expect(row).toContainText(`${TITLE} ·`);
      await expect(row).toContainText(CATEGORY);
      await page.waitForTimeout(2000);
      await tap(page, row);
      await expect(main.getByRole('heading', { name: `${MEMBER_NAME} asks to be excused` })).toBeVisible();
      await expect(main.getByText('Meeting', { exact: true })).toBeVisible();
      await expect(main.getByText(REASON, { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('ask', async () => {
      await expect(main.getByRole('heading', { name: 'Decide' })).toBeVisible();
      await centre(page, askForm);
      await expect(
        askForm.getByText(
          'The request stays pending. The member is told there is a question, by email and in the app, and the question itself is shown only here and to them.'
        )
      ).toBeVisible();
      await tap(page, questionBox);
      await questionBox.pressSequentially(QUESTION, { delay: 26 });
      await page.waitForTimeout(500);
    });

    await shot('sent', async () => {
      await tap(page, askForm.getByRole('button', { name: 'Ask the member' }));
      await expect.poll(() => state.askBodies.length).toBe(1);
      expect(state.askBodies).toEqual([{ note: QUESTION }]);
      await expect(page.getByText('Question sent to the member')).toBeVisible();
      await expect(waitingNotice).toBeVisible();
      await expect(askForm).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Decide' })).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Questions and answers' })).toBeVisible();
      await centre(page, waitingNotice);
      await page.waitForTimeout(1500);
    });

    await shot(
      'queue',
      async () => {
        await tap(
          page,
          main.getByRole('navigation', { name: 'Governance sections' }).getByRole('link', { name: /Waiver Requests/ })
        );
        await waitingHeading.waitFor();
        await expect(row.getByText('Waiting on member', { exact: true })).toBeVisible();
        await expect(row.getByText('Pending', { exact: true })).toBeVisible();
        await centre(page, row);
        await page.waitForTimeout(1500);
      },
      async () => {
        state.viewer = 'member';
        await page.goto(`/events/${EVENT_ID}`);
        await main.getByRole('heading', { name: TITLE }).first().waitFor();
        await settle(page);
      }
    );

    const card = main.getByRole('status').filter({ hasText: 'You asked to be excused from this meeting on' });
    const answerBox = card.getByLabel('Your answer');
    await shot('member', async () => {
      await expect(card).toContainText('It is waiting for a decision.');
      await expect(card.getByText(`${OFFICER.name} asked for more information before deciding:`)).toBeVisible();
      await expect(card.getByText(QUESTION, { exact: true })).toBeVisible();
      await centre(page, card);
      await page.waitForTimeout(1500);
      await centre(page, answerBox);
      await tap(page, answerBox);
      await answerBox.pressSequentially(ANSWER, { delay: 24 });
      await page.waitForTimeout(400);
    });

    await shot('answer', async () => {
      await tap(page, card.getByRole('button', { name: 'Send answer' }));
      await expect.poll(() => state.answerBodies.length).toBe(1);
      expect(state.answerBodies).toEqual([{ note: ANSWER }]);
      await expect(page.getByText('Answer sent')).toBeVisible();
      await expect(answerBox).toHaveCount(0);
      await expect(card).toContainText('It is waiting for a decision.');
      await expect(card.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
      await centre(page, card);
      await page.waitForTimeout(1800);
    });
  });

  expect(state.writes).toEqual([`POST ${BASE}/${REQUEST_ID}/request-info`, `POST ${BASE}/${REQUEST_ID}/respond`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
