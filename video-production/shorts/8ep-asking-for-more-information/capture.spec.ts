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
 * Short 8EP — "Ask Before You Decide a Waiver", on a phone: an officer who
 * decides training session waiver requests asks the member a question, and
 * the member answers it.
 *
 * The officer (the fixtures' Alex Tester, with no training.manage: a decider
 * by position) opens Training › Waiver Requests (/attendance-waivers), where
 * Riley Okafor's request to be excused from Ladder Operations Drill waits,
 * and taps it. Its page (AttendanceWaiverDecisionPage) offers Ask for more
 * information (can_request_info) above Decide. Typing the question and
 * tapping Ask the member is asserted to POST
 * /training/waivers/requests/{id}/request-info with exactly { note }. The
 * mock then answers as the server does (request_info and the response
 * builder in attendance_waiver_service.py): still pending, info_requested_at
 * set, can_request_info false, can_decide still true, the question in the
 * log. The page reads "Waiting on Riley Okafor's answer to the question
 * asked … You can still decide without it.", and lists the question under
 * Questions and answers and in its History.
 *
 * Then the member: /auth/me answers as Riley, and My Training's My Waiver
 * Requests section opens by itself (can_respond, so needsAnswer) with
 * "Alex Tester asked for more information before deciding:", the question
 * and Your answer. Send answer is asserted to POST …/respond with exactly
 * { note }; the mock clears info_requested_at, and the list shows the
 * question and the answer beneath the request.
 *
 * Nothing else is written. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture. Every name is invented.
 */

const BASE = '/api/v1/training/waivers/requests';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 9, 40);

const OFFICER = { id: TEST_USER.id, name: `${TEST_USER.first_name} ${TEST_USER.last_name}` };
const MEMBER = { id: 'u-riley-okafor', first: 'Riley', last: 'Okafor' };
const MEMBER_NAME = `${MEMBER.first} ${MEMBER.last}`;
const OFFICER_PERMISSIONS = ['events.view', 'training.view'];
const MEMBER_PERMISSIONS = ['events.view', 'training.view'];

const SESSION_DAY = zoneDay(4);
const START = zoned(SESSION_DAY, 19, 0);
// expires_at_for: the end of the seventh day after the session, local time.
const EXPIRES = zoned(zoneDay(4 + 8), 0, 0);
const SUBMITTED = zoned(zoneDay(-1), 20, 15);
const REQUEST_ID = 'twr-8ep-0001';
const EVENT_ID = 'evt-ladder-drill';
const TITLE = 'Ladder Operations Drill';

const CATEGORY = 'Work';
const REASON = 'I am on call for my job that whole week.';
const QUESTION = 'Is the on-call week fixed, or could you swap out the evening of the drill?';
const ANSWER = 'It is fixed. The rota is set a month ahead and that night is mine.';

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
function waiverRequest(detail: boolean) {
  const officer = state.viewer === 'officer';
  const open = state.askedAt !== null && state.answeredAt === null;
  return {
    id: REQUEST_ID,
    organization_id: 'org-1',
    workflow: 'training_session',
    event_id: EVENT_ID,
    event_title: TITLE,
    event_start: iso(START),
    session_date: dayKey(SESSION_DAY),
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
    can_remove_attachment: false,
    attachments: [],
    actions: actions(),
    // Sent only on a one-request response to a decider, under a capped policy.
    cap: officer && detail ? 3 : null,
    cap_period: officer && detail ? 'calendar_year' : null,
    cap_used: officer && detail ? 1 : null,
    cap_remaining: officer && detail ? 2 : null,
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
    total_records: 18,
    total_hours: 52,
    completed_courses: 18,
    year_to_date_courses: 18,
    year_to_date_hours: 52,
    year: Number(dayKey(TODAY).slice(0, 4)),
  },
  requirements_summary: { total_requirements: 3, met_requirements: 2, avg_compliance: 88 },
  certifications: [],
});

function me() {
  if (state.viewer === 'officer') return { ...TEST_USER, permissions: OFFICER_PERMISSIONS };
  return {
    ...TEST_USER,
    id: MEMBER.id,
    username: 'rokafor',
    email: 'riley.okafor@example.com',
    first_name: MEMBER.first,
    last_name: MEMBER.last,
    permissions: MEMBER_PERMISSIONS,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, me()));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/my-training**', (route) => json(route, myTraining()));
  await page.route('**/api/v1/training/cohorts/mine', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-evaluations/mine', (route) => json(route, []));

  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(BASE.length).replace(/^\//, '');
      const method = req.method();
      const officer = state.viewer === 'officer';

      if (path === 'attention' && method === 'GET') {
        // attention() still counts a request with an open question: it can be
        // decided without the answer. Only a moved session's reconfirmation
        // takes one out of the count.
        return json(route, { decides: officer, pending: officer ? 1 : 0 });
      }
      if (path === '' && method === 'GET' && officer) {
        const which = url.searchParams.get('state');
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 50);
        const all = which === 'decided' ? [] : [waiverRequest(false)];
        return json(route, { items: all.slice(skip, skip + limit), total: all.length, skip, limit });
      }
      if (path === 'mine' && method === 'GET' && !officer) return json(route, [waiverRequest(false)]);
      if (path === REQUEST_ID && method === 'GET') return json(route, waiverRequest(true));
      if (path === `${REQUEST_ID}/request-info` && method === 'POST' && officer) {
        state.askBodies.push(req.postDataJSON());
        state.askedAt = new Date(NOW.getTime() + 60_000);
        return json(route, waiverRequest(true));
      }
      if (path === `${REQUEST_ID}/respond` && method === 'POST' && !officer) {
        state.answerBodies.push(req.postDataJSON());
        state.answeredAt = new Date(NOW.getTime() + 3 * 3_600_000);
        return json(route, waiverRequest(true));
      }
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ep-asking-for-more-information', async ({ page }) => {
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
  await signIn(page, { permissions: OFFICER_PERMISSIONS });
  await mock(page);
  await page.goto('/attendance-waivers');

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

  await recordShots(page, '8ep-asking-for-more-information', async (shot) => {
    await shot('hook', async () => {
      const tab = main
        .getByRole('navigation', { name: 'Training sections' })
        .getByRole('link', { name: /Waiver Requests/ });
      await expect(tab).toHaveAttribute('aria-current', 'page');
      await expect(row).toContainText(`${TITLE} ·`);
      await page.waitForTimeout(1800);
      await tap(page, row);
      await expect(main.getByRole('heading', { name: `${MEMBER_NAME} asks to be excused` })).toBeVisible();
      await expect(main.getByText(REASON, { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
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
        // The queue's "Waiting on member" badge is not filmed: beside the
        // Pending badge it squeezes the row's text to a word a line at phone
        // width (AttendanceWaiverQueuePage's RequestRow).
        const history = main.getByRole('region', { name: 'History' });
        const asked = history.getByRole('listitem').filter({ hasText: 'Asked for more information' });
        await expect(asked).toContainText(`by ${OFFICER.name}`);
        await expect(asked).toContainText(QUESTION);
        await centre(page, main.getByRole('heading', { name: 'Questions and answers' }));
        await page.waitForTimeout(1200);
        await centre(page, asked);
        await page.waitForTimeout(1500);
      },
      async () => {
        state.viewer = 'member';
        await page.goto('/training/my-training');
        await main.getByRole('button', { name: /My Waiver Requests/ }).waitFor();
        await settle(page);
      }
    );

    const item = main.getByRole('listitem').filter({ hasText: TITLE });
    const answerBox = item.getByLabel('Your answer');
    await shot('member', async () => {
      const section = main.getByRole('button', { name: /My Waiver Requests/ });
      await expect(section).toHaveAttribute('aria-expanded', 'true');
      await expect(item.getByText(`${OFFICER.name} asked for more information before deciding:`)).toBeVisible();
      await expect(item.getByText(QUESTION, { exact: true })).toBeVisible();
      await expect(item.getByText('Pending', { exact: true })).toBeVisible();
      await centre(page, section);
      await page.waitForTimeout(800);
      await centre(page, answerBox);
      await page.waitForTimeout(600);
      await tap(page, answerBox);
      await answerBox.pressSequentially(ANSWER, { delay: 26 });
      await page.waitForTimeout(400);
    });

    await shot('answer', async () => {
      await tap(page, item.getByRole('button', { name: 'Send answer' }));
      await expect.poll(() => state.answerBodies.length).toBe(1);
      expect(state.answerBodies).toEqual([{ note: ANSWER }]);
      await expect(page.getByText('Answer sent')).toBeVisible();
      await expect(answerBox).toHaveCount(0);
      const thread = item.getByRole('list', { name: 'Questions and answers' });
      await expect(thread.getByText(QUESTION, { exact: true })).toBeVisible();
      await expect(thread.getByText(ANSWER, { exact: true })).toBeVisible();
      await centre(page, thread);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([`POST ${BASE}/${REQUEST_ID}/request-info`, `POST ${BASE}/${REQUEST_ID}/respond`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
