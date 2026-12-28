import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import type {
  KnowledgeAttempt,
  KnowledgeAttemptSummary,
  KnowledgeBank,
  KnowledgeCategory,
  KnowledgeRetakeStatus,
  KnowledgeRetakeUnlock,
  KnowledgeTest,
  KnowledgeTestDetail,
} from '../../../frontend/src/types/knowledgeTest';
import { mockHubFigures } from '../../lib/adminHub';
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

/**
 * Short 8HH — "Unlocking a Retake", on a phone.
 *
 * Jordan Reyes sat Hazmat Awareness Refresher two days ago and scored 64%
 * against a 70% mark. The test has a 24-hour cooldown and Require an officer
 * unlock for retakes, so `retake_status` (backend/app/api/v1/endpoints/
 * knowledge_tests.py) answers the unlock rule first: the card reads Officer
 * unlock needed, "An officer must unlock a retake", with no button. Off
 * camera the phone becomes the training officer's (Alex Tester,
 * training.manage): the test's Settings show its Retake rules; the Grading
 * Queue, filtered to the test, lists its attempts; Unlock retake on Jordan's
 * graded attempt and Confirm unlock POST `/training/knowledge-tests/{id}/
 * retake-unlocks` with `{user_id, note: null}` (asserted). Back on Jordan's
 * phone the card offers Take again, and the start POST succeeds.
 *
 * The stand-in below follows the backend: a start is refused with 409 and
 * the reason `retake_status` gives until an unused unlock exists, the unlock
 * is spent by the attempt that needed it, and a second unlock while one is
 * unused is refused. The capture asserts that the only start request comes
 * after the unlock and succeeds. Every GET that falls through to signIn's
 * catch-all ({}) is recorded and fails the capture.
 *
 * Every name is invented. Members are at example.com.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const uuid = (n: number) => `8a4c1e70-3d2b-4f6a-9c5e-${String(n).padStart(12, '0')}`;
const ORG = uuid(1);
const TEST_ID = uuid(41);
const TEST_NAME = 'Hazmat Awareness Refresher';
const JORDAN = {
  ...TEST_USER,
  id: uuid(2),
  username: 'jreyes',
  email: 'jreyes@example.com',
  first_name: 'Jordan',
  last_name: 'Reyes',
  rank: 'firefighter',
};
const JORDAN_NAME = 'Jordan Reyes';
const SAM = { id: uuid(3), name: 'Sam Okafor' };
const OLD_ATTEMPT = uuid(51);
const NEW_ATTEMPT = uuid(54);

/** The seeded Member position's everyday grants: no training.manage. */
const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'scheduling.view',
  'documents.view',
  'locations.view',
  'forms.view',
];

interface Write {
  method: string;
  path: string;
  body: unknown;
  status: number;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hh-retake-unlock', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);

  // The capture day, read as the test runs.
  const DAY = 86_400_000;
  const at = (days: number, hour: number, minute = 0) =>
    zoned(new Date(zoneDay(0).getTime() + days * DAY), hour, minute).toISOString();
  const NOW = zoned(zoneDay(0), 10, 0);

  const REQUIREMENT = { id: uuid(13), name: 'Hazmat Awareness (annual)', passing_score: 70 };
  const BANK: KnowledgeBank = {
    id: uuid(21),
    name: 'Hazmat Recognition',
    description: 'Placards, the ERG and isolation distances.',
    active: true,
    question_count: 30,
    active_question_count: 30,
    tests: [{ id: TEST_ID, name: TEST_NAME }],
    created_at: at(-90, 10),
    updated_at: at(-30, 10),
  };
  const CATEGORIES: KnowledgeCategory[] = [
    { id: uuid(31), name: 'Recognition', description: null, active: true, question_count: 18 },
    { id: uuid(32), name: 'Isolation', description: null, active: true, question_count: 12 },
  ];
  /** A test's default: leaving it a third time submits it. */
  const LEAVE_LIMIT = 3;

  const state = {
    who: 'member' as 'member' | 'officer',
    unlocks: [] as KnowledgeRetakeUnlock[],
    started: false,
    writes: [] as Write[],
    unmocked: new Set<string>(),
  };

  const attemptSummary = (
    id: string,
    user: { id: string; name: string },
    days: number,
    score: number,
    number: number
  ): KnowledgeAttemptSummary => ({
    id,
    test_id: TEST_ID,
    user_id: user.id,
    user_name: user.name,
    status: 'submitted',
    attempt_number: number,
    started_at: at(days, 18, 5),
    expires_at: null,
    submitted_at: at(days, 18, 32),
    score,
    passed: score >= REQUIREMENT.passing_score,
    // _credit records a failed score on the requirement too: credited is
    // "the score reached the requirement", not "the requirement is met".
    credited: true,
    credit_note: null,
    reviewed_at: null,
    leave_count: 0,
    away_seconds: 0,
    leave_limit: LEAVE_LIMIT,
    ended_by_leaving: false,
  });
  const jordanFirst = attemptSummary(OLD_ATTEMPT, { id: JORDAN.id, name: JORDAN_NAME }, -2, 64, 1);
  const samFirst = attemptSummary(uuid(52), SAM, -6, 85, 1);

  const unused = () => state.unlocks.filter((u) => u.used_by_attempt_id === null).length;

  /** retake_status for Jordan: no pending attempt, then unlock, then the unlock rule. */
  const retake = (): KnowledgeRetakeStatus => {
    if (state.started) return { can_start: true, reason: null, available_at: null, needs_unlock: false };
    if (unused() > 0) return { can_start: true, reason: null, available_at: null, needs_unlock: false };
    return { can_start: false, reason: 'An officer must unlock a retake', available_at: null, needs_unlock: true };
  };

  const newAttemptSummary = (): KnowledgeAttemptSummary => ({
    id: NEW_ATTEMPT,
    test_id: TEST_ID,
    user_id: JORDAN.id,
    user_name: JORDAN_NAME,
    status: 'in_progress',
    attempt_number: 2,
    started_at: NOW.toISOString(),
    expires_at: zoned(zoneDay(0), 10, 30).toISOString(),
    submitted_at: null,
    score: null,
    passed: null,
    credited: false,
    credit_note: null,
    reviewed_at: null,
    leave_count: 0,
    away_seconds: 0,
    leave_limit: LEAVE_LIMIT,
    ended_by_leaving: false,
  });

  const testRow = (): KnowledgeTest => {
    const officer = state.who === 'officer';
    return {
      id: TEST_ID,
      name: TEST_NAME,
      description: 'Recognition, isolation and notification.',
      instructions: 'Answer every question. You have 30 minutes.',
      requirement_id: REQUIREMENT.id,
      requirement_name: REQUIREMENT.name,
      requirement_ids: [REQUIREMENT.id],
      requirements: [{ id: REQUIREMENT.id, name: REQUIREMENT.name }],
      passing_score: null,
      effective_passing_score: REQUIREMENT.passing_score,
      time_limit_minutes: 30,
      question_count: 20,
      shuffle_questions: true,
      show_correct_answers: false,
      scoring_mode: 'all_or_nothing',
      retake_fresh_draw: true,
      retake_cooldown_hours: 24,
      retake_requires_unlock: true,
      leave_limit: LEAVE_LIMIT,
      status: 'published',
      active_question_count: officer ? 30 : 20,
      attempt_count: officer ? 2 : 0,
      pending_review_count: 0,
      my_latest_attempt: officer ? null : state.started ? newAttemptSummary() : jordanFirst,
      my_retake: officer
        ? {
            can_start: true,
            reason: null,
            available_at: null,
            needs_unlock: false,
          }
        : retake(),
      created_at: at(-60, 9),
      updated_at: at(-20, 9),
    };
  };

  const detail = (): KnowledgeTestDetail => ({
    ...testRow(),
    questions: [],
    scenarios: [],
    bank_ids: [BANK.id],
    banks: [{ id: BANK.id, name: BANK.name }],
    draw_rules: [{ id: uuid(91), sort_order: 0, bank_id: BANK.id, category_id: null, question_type: null, count: 20 }],
    drawable_unit_count: 30,
  });

  const newAttempt = (): KnowledgeAttempt => ({
    ...newAttemptSummary(),
    test_name: TEST_NAME,
    instructions: 'Answer every question. You have 30 minutes.',
    passing_score: REQUIREMENT.passing_score,
    points_earned: null,
    points_possible: null,
    answers: {},
    questions: [
      {
        id: uuid(71),
        prompt: 'A placard reads 1203 on an orange panel. Where do you look it up?',
        question_type: 'single_choice',
        config: {},
        options: [
          { id: 'o1', text: 'The yellow pages of the ERG' },
          { id: 'o2', text: 'The blue pages of the ERG' },
          { id: 'o3', text: 'The green pages of the ERG' },
        ],
        points: 1,
        image_url: null,
        scenario: null,
        locked_progression: false,
        locked: false,
      },
    ],
    review: null,
    hidden_question_count: 0,
    pending_question_count: 0,
    evidence: [],
    seconds_remaining: 1800,
    open_leave_id: null,
  });

  const requirementRow = {
    id: REQUIREMENT.id,
    organization_id: ORG,
    name: REQUIREMENT.name,
    description: null,
    requirement_type: 'knowledge_test',
    source: 'department',
    registry_name: null,
    registry_code: null,
    is_editable: true,
    allows_external_credit: false,
    training_type: null,
    required_hours: null,
    required_courses: null,
    required_shifts: null,
    required_calls: null,
    required_transports: null,
    required_refusals: null,
    evaluation_excludes_lowest_rating: false,
    required_call_types: null,
    required_skills: null,
    checklist_items: null,
    passing_score: REQUIREMENT.passing_score,
    max_attempts: null,
    recency_days: null,
    frequency: 'annual',
    time_limit_days: null,
    applies_to_all: true,
    required_positions: null,
    required_roles: null,
    active: true,
    created_at: at(-120, 9),
    updated_at: at(-120, 9),
    created_by: null,
  };

  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/'))
        console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''), r.method() === 'GET' ? '' : r.postData());
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  async function mock(p: Page) {
    await p.route('**/api/v1/auth/me', (route) =>
      json(
        route,
        state.who === 'officer'
          ? { ...TEST_USER, permissions: TEST_USER.permissions }
          : { ...JORDAN, permissions: MEMBER_PERMISSIONS }
      )
    );
    await p.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
    await p.route('**/api/v1/organization/modules', (route) =>
      json(route, {
        configured: true,
        enabled_modules: ['events', 'training', 'scheduling', 'members', 'notifications'],
        module_settings: {},
      })
    );
    await p.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
    await p.route('**/api/v1/integrations/connected', (route) => json(route, []));
    await p.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
    await p.route('**/api/v1/training/waivers/requests/attention', (route) =>
      json(route, { decides: false, pending: 0 })
    );
    await p.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
      json(route, { decides: false, pending: 0 })
    );
    await p.route(
      (url) => url.pathname === '/api/v1/training/waivers/requests',
      (route) => json(route, { items: [], total: 0, skip: 0, limit: 1 })
    );
    await p.route('**/api/v1/training/programs/requirements**', (route) => json(route, [requirementRow]));
    await p.route('**/api/v1/training/knowledge-test**', async (route) => {
      const request = route.request();
      const method = request.method();
      const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1\/training/, '');
      const body: unknown = method === 'GET' || method === 'DELETE' ? null : (request.postDataJSON() as unknown);
      const reply = (out: unknown, status = 200) => {
        if (method !== 'GET') state.writes.push({ method, path, body, status });
        return json(route, out, status);
      };

      if (path === '/knowledge-test-library/banks') return reply([BANK]);
      if (path === '/knowledge-test-library/categories') return reply(CATEGORIES);
      if (path === '/knowledge-tests' && method === 'GET') return reply([testRow()]);
      if (path === '/knowledge-tests/review-queue') return reply([]);
      if (path === `/knowledge-tests/${TEST_ID}` && method === 'GET') return reply(detail());
      if (path === `/knowledge-tests/${TEST_ID}/usage`) {
        return reply({
          requirements: [{ id: REQUIREMENT.id, name: REQUIREMENT.name }],
          programs: [
            { id: uuid(81), name: 'Annual Hazmat Refresher', requirement_id: REQUIREMENT.id, via: 'requirement' },
          ],
        });
      }
      if (path === `/knowledge-tests/${TEST_ID}/attempts` && method === 'GET') {
        return reply(state.who === 'officer' ? [jordanFirst, samFirst] : [jordanFirst]);
      }
      if (path === `/knowledge-tests/${TEST_ID}/retake-unlocks` && method === 'GET')
        return reply([...state.unlocks].reverse());
      if (path === `/knowledge-tests/${TEST_ID}/retake-unlocks` && method === 'POST') {
        const { user_id: userId, note } = body as { user_id: string; note: string | null };
        if (userId !== JORDAN.id && userId !== SAM.id) return reply({ detail: 'Member not found' }, 400);
        if (state.unlocks.some((u) => u.user_id === userId && u.used_by_attempt_id === null))
          return reply({ detail: 'This member already has an unused retake unlock' }, 409);
        const unlock: KnowledgeRetakeUnlock = {
          id: uuid(61 + state.unlocks.length),
          test_id: TEST_ID,
          user_id: userId,
          user_name: userId === SAM.id ? SAM.name : `${JORDAN.first_name} ${JORDAN.last_name}`,
          unlocked_by: TEST_USER.id,
          note: note?.trim() || null,
          used_by_attempt_id: null,
          created_at: NOW.toISOString(),
        };
        state.unlocks.push(unlock);
        return reply(unlock, 201);
      }
      if (path === `/knowledge-tests/${TEST_ID}/attempts` && method === 'POST') {
        const status = retake();
        if (!status.can_start) return reply({ detail: status.reason }, 409);
        if (!state.started) {
          // The retake needed the unlock, so it spends it.
          const unlock = state.unlocks.find((u) => u.user_id === JORDAN.id && u.used_by_attempt_id === null);
          if (unlock) unlock.used_by_attempt_id = NEW_ATTEMPT;
          state.started = true;
        }
        return reply(newAttempt(), 201);
      }
      if (path === `/knowledge-tests/attempts/${NEW_ATTEMPT}` && method === 'GET') return reply(newAttempt());
      return reply({ detail: `Not mocked: ${method} ${path}` }, 404);
    });
  }

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page);
  await mockHubFigures(page, 'training');
  await page.goto('/training/knowledge-tests');

  const main = page.getByRole('main');
  const card = main.getByRole('listitem').filter({ hasText: TEST_NAME });
  await expect(card).toContainText('Officer unlock needed');
  await settle(page);

  const starts = () =>
    state.writes.filter((w) => w.method === 'POST' && w.path === `/knowledge-tests/${TEST_ID}/attempts`);
  const unlockWrites = () =>
    state.writes.filter((w) => w.method === 'POST' && w.path === `/knowledge-tests/${TEST_ID}/retake-unlocks`);

  await recordShots(page, '8hh-retake-unlock', async (shot) => {
    await shot(
      'hook',
      async () => {
        await expect(card).toContainText('Not passed');
        await expect(card).toContainText('Last result: 64%');
        await expect(card).toContainText('An officer must unlock a retake');
        await expect(card.getByRole('button')).toHaveCount(0);
        await centre(page, card.getByText('Officer unlock needed'));
      },
      async () => {
        state.who = 'officer';
        await page.goto('/training/admin?page=evaluations&tab=knowledge-tests');
        await main.getByRole('heading', { name: TEST_NAME }).waitFor();
        await settle(page);
      }
    );

    const dialog = page.getByRole('dialog', { name: 'Edit test settings' });
    await shot('rules', async () => {
      const officerCard = main.getByRole('listitem').filter({ hasText: TEST_NAME });
      await centre(page, officerCard);
      await tap(page, officerCard.getByRole('button', { name: 'Settings' }));
      await expect(dialog).toBeVisible();
      const cooldown = dialog.getByLabel('Cooldown in hours (optional)');
      await expect(cooldown).toHaveValue('24');
      await expect(dialog.getByLabel('Require an officer unlock for retakes')).toBeChecked();
      await page.waitForTimeout(500);
      await centre(page, dialog.getByLabel('Require an officer unlock for retakes'));
    });

    await shot('fresh', async () => {
      const fresh = dialog.getByLabel('Draw a fresh paper on each retake');
      await expect(fresh).toBeChecked();
      await centre(page, fresh);
      await page.waitForTimeout(800);
    });

    const sections = main.getByRole('navigation', { name: 'Knowledge test sections' });
    const history = main.getByRole('listitem').filter({ hasText: `${JORDAN_NAME} · ${TEST_NAME}` });
    await shot('queue', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Cancel' }));
      await expect(dialog).toBeHidden();
      await centre(page, sections);
      await tap(page, sections.getByRole('button', { name: 'Grading Queue' }));
      await expect(main.getByText('No attempts awaiting review.')).toBeVisible();
      const filter = main.getByLabel('Filter by test');
      await centre(page, filter);
      await choose(page, filter, TEST_ID);
      await expect(history).toContainText('Submitted');
      await expect(history).toContainText('Attempt 1');
      await expect(history).toContainText('Score: 64%');
      await centre(page, history);
    });

    const unlockDialog = page.getByRole('dialog', { name: 'Unlock retake' });
    await shot('unlock', async () => {
      await tap(page, history.getByRole('button', { name: /^Unlock retake for Jordan Reyes/ }));
      await expect(unlockDialog).toBeVisible();
      await expect(unlockDialog).toContainText(
        `Give ${JORDAN_NAME} one more attempt at ${TEST_NAME}. This lifts the cooldown and officer-unlock rule for that attempt, but does not lift attempt limits.`
      );
      await page.waitForTimeout(600);
    });

    await shot('limits', async () => {
      await page.waitForTimeout(1500);
      expect(unlockWrites()).toEqual([]);
    });

    await shot(
      'confirm',
      async () => {
        await tap(page, unlockDialog.getByRole('button', { name: 'Confirm unlock' }));
        await expect(unlockDialog).toBeHidden();
        expect(unlockWrites()).toEqual([
          {
            method: 'POST',
            path: `/knowledge-tests/${TEST_ID}/retake-unlocks`,
            body: { user_id: JORDAN.id, note: null },
            status: 201,
          },
        ]);
        const done = main.getByRole('status').filter({ hasText: 'Retake unlocked' });
        await expect(done).toHaveText(`Retake unlocked for ${JORDAN_NAME} on ${TEST_NAME}.`);
        await centre(page, done);
      },
      async () => {
        state.who = 'member';
        await page.goto('/training/knowledge-tests');
        await expect(card.getByRole('button', { name: 'Take again' })).toBeVisible();
        await settle(page);
      }
    );

    await shot('start', async () => {
      expect(starts()).toEqual([]);
      await expect(card).not.toContainText('Officer unlock needed');
      const again = card.getByRole('button', { name: 'Take again' });
      await centre(page, again);
      await page.waitForTimeout(1000);
      await tap(page, again);
      const rules = page.getByRole('dialog', {
        name: `Before you start: ${TEST_NAME}`,
      });
      await page.waitForTimeout(800);
      await tap(page, rules.getByRole('checkbox', { name: /one sitting/ }));
      await tap(page, rules.getByRole('button', { name: 'Start the test' }));
      await expect(page).toHaveURL(new RegExp(`/training/knowledge-tests/attempts/${NEW_ATTEMPT}$`));
      await expect(main.getByText('A placard reads 1203 on an orange panel.', { exact: false })).toBeVisible();
      await settle(page);
    });
  });

  // The one start came after the unlock, succeeded, and spent it.
  const posts = state.writes.filter((w) => w.method === 'POST');
  expect(posts.map((w) => [w.path, w.status])).toEqual([
    [`/knowledge-tests/${TEST_ID}/retake-unlocks`, 201],
    [`/knowledge-tests/${TEST_ID}/attempts`, 201],
  ]);
  expect(starts()[0]?.body).toBeNull();
  expect(state.unlocks.map((u) => u.used_by_attempt_id)).toEqual([NEW_ATTEMPT]);
  expect([...state.unmocked]).toEqual([]);
});
