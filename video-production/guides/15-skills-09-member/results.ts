import type { Page } from '@playwright/test';

import { json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG, TRAUMA, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';

/**
 * A member's own skills-test results for Script 15, Chapter 7 and Short 15A:
 * an accepted result, one awaiting validation, a practice attempt and a voided
 * one, with the routes My Training reads them from. Set `state.withheld` to
 * answer as a department that shares no results. Every name is invented.
 */

export const ME = { id: 'e2e-user-id', name: 'Alex Tester' };
const MEDICAL = 'Patient Assessment — Medical';
export const VOID_REASON = 'Scored against the wrong sheet: this was the trauma assessment.';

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

export const TESTS = [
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
    examiner_id: 'u-sortiz',
    examiner_name: 'Sam Ortiz',
    status: 'voided',
    void_reason: VOID_REASON,
    voided_at: '2027-03-05T09:00:00Z',
    voided_by_name: 'Morgan Reyes',
    completed_at: '2027-03-04T15:00:00Z',
  }),
];

export const state = { withheld: false };

export async function mockTraining(page: Page) {
  // The guide and short 15a share this module, and one worker can run both.
  state.withheld = false;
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
