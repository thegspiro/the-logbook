import type { Page } from '@playwright/test';

import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';
import { listRow, queue, type Test } from '../15-skills-03-validate/queue';

/**
 * Test Records with one row of each kind, for Script 15, Chapter 6 and Short
 * 15B: a practice attempt, an accepted official result and an unfinished
 * test, with what each delete, void and cancel request carried. Every name is
 * invented.
 */

export const RECORDS_URL = '/training/admin?page=skills-testing&tab=tests';
export const REASON = 'Scored against the wrong sheet: this was the medical assessment.';

const [john, kara, self] = queue();
export const accepted: Test = Object.assign(john ?? ({} as Test), {
  pending_validation: false,
  validated_at: '2027-03-10T16:20:00Z',
  validated_by_name: 'Alex Tester',
});
export const practice: Test = Object.assign(kara ?? ({} as Test), {
  id: 't-practice',
  is_practice: true,
  pending_validation: false,
});
export const unfinished: Test = Object.assign(self ?? ({} as Test), {
  id: 't-unfinished',
  candidate_id: 'u-jsmall',
  candidate_name: 'Jordan Small',
  examiner_id: 'u-dsmiley',
  examiner_name: 'Dana Smiley',
  status: 'in_progress',
  result: 'incomplete',
  overall_score: null,
  completed_at: null,
  pending_validation: false,
});

export const state = {
  deleted: [] as string[],
  voided: [] as unknown[],
  cancelled: [] as unknown[],
};

export async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/tests') {
        const rows = [practice, accepted, unfinished].filter((t) => !state.deleted.includes(t.id));
        return json(route, { items: rows.map(listRow), total: rows.length });
      }
      if (path === `/tests/${practice.id}` && request.method() === 'DELETE') {
        state.deleted.push(practice.id);
        return route.fulfill({ status: 204, body: '' });
      }
      if (path === `/tests/${accepted.id}/void`) {
        state.voided.push(request.postDataJSON());
        return json(route, { ...accepted, status: 'voided', voided_at: '2027-03-11T09:00:00Z' });
      }
      if (path === `/tests/${unfinished.id}/cancel`) {
        state.cancelled.push(request.postDataJSON());
        return json(route, { ...unfinished, status: 'cancelled' });
      }
      return json(route, []);
    }
  );
}
