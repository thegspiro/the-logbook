import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, TRAUMA, TRAUMA_ITEM, searchCandidates } from '../15-skills-01-sheet/skills';

/**
 * Skills Testing, Chapter 3 — "Running an Evaluation", on a landscape tablet.
 *
 * An ordinary member, with no training permission, opens Skills Testing,
 * picks the trauma sheet and starts an official evaluation of John Smith,
 * found by typing part of his name (the create is asserted: official, John's
 * id). On the scoring screen they pass the scene size-up, clear a mis-tapped
 * Fail by tapping it again, score the airway three of three, record a checklist the
 * candidate did none of, and time the bleeding control, leaving the step
 * without pressing Stop. The review keeps the reading, and Submit Test
 * completes the test (asserted). The stopwatch runs on the real clock, so no
 * fixed time is set. Every name and number is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const TEST_ID = 'test-js-1';

const state = {
  created: null as null | Record<string, unknown>,
  saves: [] as Record<string, unknown>[],
  completed: false,
  current: null as null | Record<string, unknown>,
};

async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice(base.length);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/templates/tpl-trauma') return json(route, TRAUMA);
      if (path.startsWith('/templates/')) return json(route, { ...TRAUMA, id: path.split('/')[2] });
      if (path === '/candidates') return json(route, searchCandidates(url.searchParams.get('q') ?? ''));
      if (path === '/tests' && request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.created = body;
        state.current = {
          id: TEST_ID,
          organization_id: 'org-demo',
          template_id: TRAUMA.id,
          template_name: TRAUMA_ITEM.name,
          candidate_id: body.candidate_id,
          candidate_name: 'John Smith',
          examiner_id: 'e2e-user-id',
          examiner_name: 'Alex Tester',
          status: 'in_progress',
          result: 'incomplete',
          is_practice: body.is_practice,
          version: 1,
          section_results: [],
          created_at: '2027-03-09T14:00:00Z',
          updated_at: '2027-03-09T14:00:00Z',
          started_at: '2027-03-09T14:00:00Z',
          template_sections: TRAUMA.sections,
          template_time_limit_seconds: 600,
          template_require_all_critical: true,
        };
        return json(route, state.current, 201);
      }
      if (path === `/tests/${TEST_ID}/complete`) {
        state.completed = true;
        state.current = {
          ...state.current,
          status: 'completed',
          result: 'pass',
          overall_score: 100,
          pending_validation: true,
          completed_at: '2027-03-09T14:12:00Z',
          version: Number(state.current?.version) + 1,
        };
        return json(route, state.current);
      }
      if (path === `/tests/${TEST_ID}` && request.method() === 'PUT') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.saves.push(body);
        state.current = { ...state.current, ...body, version: Number(state.current?.version) + 1 };
        return json(route, state.current);
      }
      if (path === `/tests/${TEST_ID}`) return json(route, state.current);
      if (path === '/tests') return json(route, { items: [], total: 0 });
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-02-running', async ({ page }) => {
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
  await signIn(page, { permissions: ['training.view'] });
  await mockTesting(page);
  await page.goto('/training/skills-testing');
  await settle(page);

  const main = page.getByRole('main');
  const card = main.getByRole('button', { name: /^Patient Assessment — Trauma/ });
  await card.waitFor();
  const search = main.getByRole('textbox', { name: 'Search candidates by name' });
  const pass = main.getByRole('button', { name: 'PASS' });
  const fail = main.getByRole('button', { name: 'FAIL' });
  const stepTimer = (verb: string) =>
    main.getByRole('button', { name: `${verb} timer for Controls major bleeding within 60 seconds` });

  await recordShots(page, '15-skills-02-running', async (shot) => {
    await shot('who', async () => {
      await centre(page, card);
    });
    await shot('anyone', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('validate', async () => {
      await page.waitForTimeout(800);
    });
    await shot('pick', async () => {
      await tap(page, card);
      await page.waitForURL('**/skills-testing/test/new**');
      await main.getByRole('heading', { name: 'Start Skill Test' }).waitFor();
      await main.getByRole('button', { name: 'Change template' }).waitFor();
      await settle(page);
    });
    await shot('official', async () => {
      const official = main.getByRole('button', { name: /^Official Evaluation/ });
      await centre(page, official);
      await tap(page, official);
      await expect(official).toHaveAttribute('aria-pressed', 'true');
    });
    await shot('self', async () => {
      const remove = main.getByRole('button', { name: 'Remove Alex Tester' });
      await centre(page, remove);
      await page.waitForTimeout(1500);
      await tap(page, remove);
      await expect(remove).toHaveCount(0);
    });
    await shot('search', async () => {
      await centre(page, search);
      await tap(page, search);
      await search.pressSequentially('smi', { delay: 150 });
      await main.getByRole('button', { name: 'Dana Smiley' }).waitFor();
    });
    await shot('more', async () => {
      await search.fill('');
      await search.pressSequentially('john s', { delay: 150 });
      await expect(main.getByRole('button', { name: 'Dana Smiley' })).toHaveCount(0);
      await tap(page, main.getByRole('button', { name: 'John Smith' }));
      await main.getByRole('button', { name: 'Remove John Smith' }).waitFor();
    });
    await shot('begin', async () => {
      await tap(page, main.getByRole('button', { name: 'Begin Evaluation' }));
      await page.waitForURL(`**/test/${TEST_ID}/active`);
      await pass.first().waitFor();
      await settle(page);
    });
    await shot('screen', async () => {
      await centre(page, main.getByText('John Smith', { exact: true }).first());
    });
    await shot('chips', async () => {
      await page.waitForTimeout(1200);
    });
    await shot('tap', async () => {
      await tap(page, pass.nth(0));
      await expect(pass.nth(0)).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(600);
      await tap(page, fail.nth(1));
      await expect(fail.nth(1)).toHaveAttribute('aria-pressed', 'true');
    });
    await shot('mistap', async () => {
      await tap(page, fail.nth(1));
      await expect(fail.nth(1)).toHaveAttribute('aria-pressed', 'false');
      await page.waitForTimeout(800);
      await tap(page, pass.nth(1));
      await expect(pass.nth(1)).toHaveAttribute('aria-pressed', 'true');
    });
    await shot('next', async () => {
      const next = main.getByRole('button', { name: 'Next' });
      await centre(page, next);
      await page.waitForTimeout(1500);
      await tap(page, next);
      await main.getByRole('heading', { name: 'Primary Survey' }).waitFor();
      await settle(page);
    });
    await shot('dash', async () => {
      await centre(page, main.getByText('—/3', { exact: true }));
    });
    await shot('score', async () => {
      const three = main.getByRole('button', { name: '3', exact: true });
      await tap(page, three);
      await expect(three).toHaveAttribute('aria-pressed', 'true');
    });
    await shot('none', async () => {
      const none = main.getByRole('button', { name: 'Candidate did none of these' });
      await centre(page, none);
      await tap(page, none);
      await main.getByRole('button', { name: 'Clear this step' }).waitFor();
    });
    await shot('clock', async () => {
      await centre(page, stepTimer('Start'));
      await tap(page, stepTimer('Start'));
      await stepTimer('Stop').waitFor();
    });
    await shot('seven', async () => {
      await page.waitForTimeout(2000);
    });
    await shot('leave', async () => {
      await tap(page, main.getByRole('button', { name: 'Prev' }));
      await main.getByRole('heading', { name: 'Scene Size-Up' }).waitFor();
      await page.waitForTimeout(1200);
      await tap(page, main.getByRole('button', { name: 'Next' }));
      await main.getByRole('heading', { name: 'Primary Survey' }).waitFor();
      await centre(page, stepTimer('Start'));
    });
    await shot('review', async () => {
      await tap(page, main.getByRole('button', { name: 'Finish & Review' }));
      await main.getByRole('heading', { name: /^Check the scorecard/ }).waitFor();
      await settle(page);
      await centre(page, main.getByText(/^Time: 0:\d\d \/ 1:00$/));
    });
    await shot('submit', async () => {
      await tap(page, main.getByRole('button', { name: 'Submit Test' }));
      const confirmation = page.getByRole('dialog', { name: 'Submit this test?' });
      await tap(page, confirmation.getByRole('button', { name: 'Submit', exact: true }));
      await expect.poll(() => state.completed).toBe(true);
      await settle(page);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(1000);
    });
  });

  expect(state.created).toMatchObject({ template_id: TRAUMA.id, candidate_id: 'u-jsmith', is_practice: false });
  expect(state.completed).toBe(true);
  const last = state.saves[state.saves.length - 1] as {
    section_results: { criteria_results: Record<string, unknown>[] }[];
  };
  const timed = last.section_results[1]?.criteria_results.find((c) => String(c.criterion_label).startsWith('Controls'));
  expect(Number(timed?.time_seconds)).toBeGreaterThan(0);
});
