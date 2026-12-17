import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG, storedTemplate } from '../../guides/15-skills-01-sheet/skills';
import scba from './scba.json';

/**
 * Short for Script 15's August 14 insert — a failed step can deduct points
 * without failing the test, while critical steps and the passing mark still
 * decide.
 *
 * scba.json is the backend's own arithmetic: its sections, results, scores and
 * breakdowns were produced by `build_score_breakdown` and
 * `calculate_test_result` (app/services/skills_testing_service.py) for a
 * breathing-apparatus sheet with one deduct-mode step. Both results score
 * 80% against a 70% passing mark; the first loses a point to the deduct step
 * and passes, the second misses a critical step and fails.
 *
 * On a phone, a member opens each result. The deduction line, the arithmetic
 * and the passing mark are asserted on the first; the verdict and the named
 * critical step on the second. Every name is invented.
 */

const ME = { id: 'e2e-user-id', name: 'Alex Tester' };
const NAME = 'SCBA Donning';
const LIMIT = 300;
const SCBA = storedTemplate(
  'tpl-scba',
  {
    name: NAME,
    category: 'Fire',
    time_limit_seconds: LIMIT,
    passing_percentage: 70,
    require_all_critical: true,
    visibility: 'all_members',
    sections: scba.sections,
  },
  'published'
);

type Outcome = keyof typeof scba.tests;

function result(key: Outcome, examiner: [string, string], day: string) {
  const t = scba.tests[key];
  return {
    id: `t-${key}`,
    organization_id: 'org-demo',
    template_id: SCBA.id,
    template_name: NAME,
    candidate_id: ME.id,
    candidate_name: ME.name,
    examiner_id: examiner[0],
    examiner_name: examiner[1],
    status: 'completed',
    result: t.result,
    is_practice: false,
    version: 3,
    section_results: t.section_results,
    overall_score: t.overall_score,
    elapsed_seconds: 214,
    pending_validation: false,
    created_at: `${day}T14:00:00Z`,
    updated_at: `${day}T14:06:00Z`,
    started_at: `${day}T14:00:00Z`,
    completed_at: `${day}T14:04:00Z`,
    validated_at: `${day}T16:00:00Z`,
    template_sections: SCBA.sections,
    template_time_limit_seconds: LIMIT,
    template_require_all_critical: true,
    score_breakdown: t.score_breakdown,
    effective_result_disclosure: 'full',
    effective_result_release: 'on_completion',
  };
}

const TESTS = [
  result('deducted', ['u-dsmiley', 'Dana Smiley'], '2027-03-09'),
  result('critical', ['u-jsmall', 'Jordan Small'], '2027-03-02'),
];

async function mockTests(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    (route) => {
      const path = new URL(route.request().url()).pathname.slice(base.length);
      if (path === '/tests') return json(route, { items: TESTS, total: TESTS.length });
      const found = TESTS.find((t) => path === `/tests/${t.id}`);
      if (found) return json(route, found);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15k-deduct-not-fail', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: ['training.view'] });
  await mockTests(page);

  const main = page.getByRole('main');
  const open = async (id: string) => {
    await page.goto(`/training/my-skill-tests/${id}`);
    await main.getByText('How this score was calculated').waitFor();
    await settle(page);
  };
  await open('t-deducted');

  await recordShots(page, '15k-deduct-not-fail', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText('Passed', { exact: false }).first()).toBeVisible();
      await page.waitForTimeout(800);
    });
    await shot('deduct', async () => {
      const line = main.getByText('One failed step deducted points');
      await expect(main.getByText('Connects the regulator only when entering').last()).toBeVisible();
      await centre(page, line);
    });
    await shot(
      'score',
      async () => {
        const sum = main.locator('p').filter({ hasText: /5 of 5 points/ });
        await expect(sum).toContainText('deducted');
        await expect(sum).toContainText('80');
        await expect(main.getByText(/Passing mark is 70% — met/)).toBeVisible();
        await centre(page, sum);
      },
      async () => {
        await open('t-critical');
      }
    );
    await shot('critical', async () => {
      const banner = main.getByText('Critical step not met');
      await expect(main.getByText('Failed', { exact: false }).first()).toBeVisible();
      await expect(main.getByText('Dons facepiece and checks the seal').first()).toBeVisible();
      await centre(page, banner);
    });
    await shot('outro', async () => {
      await centre(page, main.getByText('How this score was calculated'));
      await page.waitForTimeout(600);
    });
  });
});
