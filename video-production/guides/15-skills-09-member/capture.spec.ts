import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG, TRAUMA, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';

/**
 * Skills Testing, Chapter 7 — "What the Member Sees", on a landscape tablet.
 *
 * Alex Tester, an ordinary member, opens Skills Tests on My Training: an
 * accepted result, a practice attempt, a voided result and one awaiting
 * validation (its row shows no outcome; asserted). The accepted result's
 * breakdown flags Scene Size-Up as contributing no points, which is how a
 * failed step sits beside 100% (asserted). The voided one shows its reason
 * (asserted). With the department withholding results, the list is empty and
 * says so without claiming anything is held back. Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const ME = { id: 'e2e-user-id', name: 'Alex Tester' };
const MEDICAL = 'Patient Assessment — Medical';
const VOID_REASON = 'Scored against the wrong sheet: this was the trauma assessment.';

const sectionResults = [
  {
    section_id: 'section-0',
    section_name: 'Scene Size-Up',
    criteria_results: [
      { criterion_id: 'criterion-0-0', passed: true },
      { criterion_id: 'criterion-0-1', passed: false },
    ],
  },
  {
    section_id: 'section-1',
    section_name: 'Primary Survey',
    criteria_results: [
      { criterion_id: 'criterion-1-0', passed: true, score: 3 },
      { criterion_id: 'criterion-1-1', passed: true, checklist_completed: [true, true, true] },
      { criterion_id: 'criterion-1-2', passed: true, time_seconds: 41 },
    ],
  },
];

const breakdown = {
  method: 'points',
  score_pass_fail_criteria: false,
  earned: 3,
  available: 3,
  deducted: 0,
  deductions: [],
  percentage: 100,
  passing_percentage: 70,
  meets_threshold: true,
  require_all_critical: true,
  critical_failures: [],
  sections: [
    {
      section_id: 'section-0',
      section_name: 'Scene Size-Up',
      counts_toward_score: false,
      passed: 1,
      failed: 1,
      not_scored: 0,
      statements: 0,
    },
    {
      section_id: 'section-1',
      section_name: 'Primary Survey',
      counts_toward_score: true,
      earned: 3,
      available: 3,
      passed: 2,
      failed: 0,
      not_scored: 0,
      statements: 0,
    },
  ],
};

function test_(id: string, extra: Record<string, unknown>) {
  return {
    id,
    organization_id: 'org-demo',
    template_id: TRAUMA.id,
    template_name: TRAUMA_ITEM.name,
    candidate_id: ME.id,
    candidate_name: ME.name,
    examiner_id: 'u-dsmiley',
    examiner_name: 'Dana Smiley',
    status: 'completed',
    result: 'pass',
    is_practice: false,
    version: 5,
    section_results: sectionResults,
    overall_score: 100,
    elapsed_seconds: 512,
    pending_validation: false,
    created_at: '2027-03-09T14:00:00Z',
    updated_at: '2027-03-09T14:12:00Z',
    started_at: '2027-03-09T14:00:00Z',
    completed_at: '2027-03-09T14:12:00Z',
    validated_at: '2027-03-09T16:00:00Z',
    template_sections: TRAUMA.sections,
    template_time_limit_seconds: 600,
    template_require_all_critical: true,
    score_breakdown: breakdown,
    effective_result_disclosure: 'full',
    effective_result_release: 'on_completion',
    ...extra,
  };
}

const TESTS = [
  test_('t-official', {}),
  test_('t-pending', {
    examiner_id: 'u-jsmall',
    examiner_name: 'Jordan Small',
    result: 'incomplete',
    overall_score: null,
    score_breakdown: null,
    pending_validation: true,
    validated_at: null,
    completed_at: '2027-03-12T19:30:00Z',
  }),
  test_('t-practice', {
    examiner_id: 'u-ksmithers',
    examiner_name: 'Kara Smithers',
    is_practice: true,
    validated_at: null,
    completed_at: '2027-03-06T18:10:00Z',
  }),
  test_('t-voided', {
    template_id: 'tpl-medical',
    template_name: MEDICAL,
    status: 'voided',
    void_reason: VOID_REASON,
    voided_at: '2027-03-05T09:00:00Z',
    voided_by_name: 'Morgan Reyes',
    completed_at: '2027-03-04T15:00:00Z',
  }),
];

const state = { withheld: false };

async function mockTraining(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { visibility: {}, requirements_detail: [], training_records: [] })
  );
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const path = new URL(route.request().url()).pathname.slice(base.length);
      if (path === '/tests') {
        const items = state.withheld ? [] : TESTS;
        return json(route, { items, total: items.length });
      }
      const found = TESTS.find((t) => path === `/tests/${t.id}`);
      if (found) return json(route, found);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-09-member', async ({ page }) => {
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
  await mockTraining(page);

  const main = page.getByRole('main');
  const section = main.getByRole('button', { name: /^Skills Tests/ });
  const row = (examiner: string) => main.getByRole('button', { name: new RegExp(`Examiner: ${examiner}`) });
  const openList = async () => {
    await page.goto('/training/my-training');
    await section.waitFor();
    await tap(page, section);
    await settle(page);
  };
  await offCamera(openList);

  await recordShots(page, '15-skills-09-member', async (shot) => {
    await shot('other', async () => {
      await row('Dana Smiley').waitFor();
      await centre(page, section);
    });
    await shot('list', async () => {
      await expect(row('Kara Smithers')).toContainText('Practice');
      await expect(row('Dana Smiley').filter({ hasText: 'Voided' })).toContainText('Withdrawn');
      await page.waitForTimeout(800);
    });
    await shot('open', async () => {
      await tap(page, row('Dana Smiley').filter({ hasNotText: 'Voided' }));
      await page.waitForURL('**/my-skill-tests/t-official');
      await main.getByText('How this score was calculated').waitFor();
      await settle(page);
    });
    await shot('working', async () => {
      await centre(page, main.getByText('How this score was calculated'));
    });
    await shot('flag', async () => {
      const flag = main.getByText(/holds no steps carrying points/);
      await expect(flag).toContainText('Scene Size-Up');
      await centre(page, flag);
    });
    await shot('why', async () => {
      await centre(page, main.getByText('1 passed · 1 failed'));
    });
    await shot('optin', async () => {
      await page.waitForTimeout(800);
    });
    await shot('small', async () => {
      await page.waitForTimeout(800);
    });
    await shot('voided', async () => {
      await offCamera(openList);
      await tap(page, row('Dana Smiley').filter({ hasText: 'Voided' }));
      await page.waitForURL('**/my-skill-tests/t-voided');
      await main.getByText(`Reason: ${VOID_REASON}`).waitFor();
      await settle(page);
    });
    await shot('pending', async () => {
      await offCamera(openList);
      const pending = row('Jordan Small');
      await expect(pending).toContainText('Awaiting validation');
      await expect(pending).toContainText('Under review');
      await expect(pending).not.toContainText(/Passed|Failed|%/);
      await centre(page, pending);
    });
    await shot('honest', async () => {
      await page.waitForTimeout(800);
    });
    await shot('withheld', async () => {
      state.withheld = true;
      await offCamera(openList);
      await centre(page, main.getByText(/No skills-test results to show/));
    });
    await shot('silence', async () => {
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(600);
    });
  });
});
