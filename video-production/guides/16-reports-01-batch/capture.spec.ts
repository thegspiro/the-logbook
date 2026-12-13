import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Officer Part 2, Chapter 4 — "Batch Review of Shift Reports", on a
 * landscape tablet.
 *
 * Five reports from a weekend wait in the Review Queue. The officer ticks two,
 * adds a comment and flags them (the batch request is asserted: those two ids,
 * flagged, with the comment), selects the remaining three and approves them
 * (asserted), then opens Flagged, where the two wait with the comment. Every
 * name and number is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const COMMENT = 'Calls on these two do not match the run log. Please check with me.';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

function report(id: string, trainee: string, officer: string, age: number, label: string, calls: number) {
  return {
    id,
    organization_id: 'org-demo',
    shift_date: daysAgo(age).slice(0, 10),
    trainee_id: `u-${id}`,
    officer_id: `o-${officer.split(' ')[0]?.toLowerCase()}`,
    trainee_name: trainee,
    officer_name: officer,
    shift_label: label,
    hours_on_shift: 12,
    calls_responded: calls,
    performance_rating: 4,
    review_status: 'pending_review',
    trainee_acknowledged: false,
    created_at: daysAgo(age),
    updated_at: daysAgo(age),
  };
}

const state = {
  reports: [
    report('r1', 'Kara Smithers', 'Dana Smiley', 4, 'E-1 — Engine 1', 3),
    report('r2', 'John Smith', 'Dana Smiley', 4, 'E-1 — Engine 1', 9),
    report('r3', 'Riley Park', 'Sam Ortiz', 3, 'L-2 — Ladder 2', 2),
    report('r4', 'Avery Brooks', 'Sam Ortiz', 3, 'L-2 — Ladder 2', 11),
    report('r5', 'Jordan Small', 'Morgan Reyes', 2, 'M-3 — Medic 3', 5),
  ] as (ReturnType<typeof report> & { reviewer_notes?: string })[],
  batches: [] as Record<string, unknown>[],
};

async function mock(page: Page) {
  const by = (status: string) => state.reports.filter((r) => r.review_status === status);
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { report_review_required: true, rating_scale_type: 'stars' })
  );
  await page.route('**/api/v1/training/shift-reports/my-reports**', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-reports/by-officer**', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-reports/officer-analytics**', (route) => json(route, null));
  await page.route('**/api/v1/training/shift-reports/drafts**', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-reports/pending-review**', (route) => json(route, by('pending_review')));
  await page.route('**/api/v1/training/shift-reports/flagged**', (route) => json(route, by('flagged')));
  await page.route('**/api/v1/training/shift-reports/batch-review', async (route) => {
    const body = route.request().postDataJSON() as {
      report_ids: string[];
      review_status: string;
      reviewer_notes?: string;
    };
    state.batches.push(body);
    for (const r of state.reports) {
      if (body.report_ids.includes(r.id)) {
        r.review_status = body.review_status;
        if (body.reviewer_notes) r.reviewer_notes = body.reviewer_notes;
      }
    }
    return json(route, { reviewed: body.report_ids.length, failed: 0 });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-reports-01-batch', async ({ page }) => {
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
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await page.goto('/scheduling?tab=shift-reports&view=pending-review');

  const main = page.getByRole('main');
  const summary = main.getByText(/^Pending Review — 5 reports/);
  await summary.waitFor({ timeout: 15_000 });
  await settle(page);
  const box = (who: string) => main.getByRole('checkbox', { name: new RegExp(`^Select the report on ${who}, `) });
  const comment = main.getByPlaceholder(/Add a comment for all selected reports/);

  await recordShots(page, '16-reports-01-batch', async (shot) => {
    await shot('pile', async () => {
      await centre(page, main.getByRole('button', { name: 'Review Queue' }));
    });
    await shot('summary', async () => {
      await centre(page, summary);
    });
    await shot('pick', async () => {
      await tap(page, box('John Smith'));
      await tap(page, box('Avery Brooks'));
      await main.getByText('2 selected').waitFor();
    });
    await shot('flag', async () => {
      await centre(page, comment);
      await tap(page, comment);
      await comment.pressSequentially(COMMENT, { delay: 20 });
      await tap(page, main.getByRole('button', { name: 'Flag Selected' }));
      await expect.poll(() => state.batches.length).toBe(1);
      expect(state.batches[0]).toEqual({ report_ids: ['r2', 'r4'], review_status: 'flagged', reviewer_notes: COMMENT });
      await main.getByText(/^Pending Review — 3 reports/).waitFor();
    });
    await shot('all', async () => {
      const all = main.getByRole('checkbox', { name: /^Select all \(3\)/ });
      await centre(page, all);
      await tap(page, all);
      await tap(page, main.getByRole('button', { name: 'Approve Selected' }));
      await expect.poll(() => state.batches.length).toBe(2);
      expect(state.batches[1]).toMatchObject({ report_ids: ['r1', 'r3', 'r5'], review_status: 'approved' });
      await main.getByText('All reports have been reviewed.').waitFor();
    });
    await shot('flagged', async () => {
      await tap(page, main.getByRole('button', { name: 'Flagged' }));
      await main.getByText(/^Flagged Reports — 2 reports/).waitFor();
      await settle(page);
      await tap(page, main.getByRole('button', { name: /John Smith/ }).first());
      await centre(page, main.getByText(COMMENT).first());
    });
  });
});
