/**
 * The applicant card scrolls between its header and its footer, and nowhere
 * else.
 *
 * The state of each stage is spelled out for screen readers in an absolutely
 * positioned `sr-only` label. With no positioned ancestor inside the scrolling
 * middle, those labels were laid out against the whole panel and made the panel
 * scroll as well, past its own end: the name left the top of the card and the
 * buttons rose, leaving a blank area below them.
 */

import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

const STAGES = ['Application', 'Welcome Email', 'Business Meeting', 'Paperwork', 'Interview', 'Sign-Off', 'Vote'];

const steps = STAGES.map((name, i) => ({
  id: `step-${i}`,
  pipeline_id: 'pipeline-1',
  name,
  description: null,
  step_type: 'manual_approval',
  is_first_step: i === 0,
  is_final_step: i === STAGES.length - 1,
  sort_order: i,
  required: true,
  config: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}));

const pipeline = {
  id: 'pipeline-1',
  organization_id: 'org-1',
  name: 'New Member Pipeline',
  is_template: false,
  is_default: true,
  is_active: true,
  conversion_config: {},
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  steps,
  step_count: steps.length,
  prospect_count: 1,
};

const prospect = {
  id: 'prospect-1',
  first_name: 'Maya',
  last_name: 'Brooks',
  email: 'maya.brooks@example.org',
  status: 'active',
  pipeline_id: 'pipeline-1',
  pipeline_name: pipeline.name,
  current_step_id: 'step-6',
  current_step_name: 'Vote',
  desired_membership_type: 'regular',
  created_at: '2026-03-14T15:30:00Z',
  updated_at: '2026-04-22T18:45:00Z',
  my_roles: [],
  step_progress: steps.map((step, i) => ({
    id: `progress-${i}`,
    prospect_id: 'prospect-1',
    step_id: step.id,
    status: i < STAGES.length - 1 ? 'completed' : 'in_progress',
    completed_at: i < STAGES.length - 1 ? '2026-04-01T12:00:00Z' : null,
    created_at: '2026-03-14T15:30:00Z',
    updated_at: '2026-04-01T12:00:00Z',
    step,
  })),
};

async function openCard(page: Page) {
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'prospective_members.view', 'prospective_members.manage'],
  });
  await page.route('**/api/v1/prospective-members/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/pipelines/pipeline-1')) return void route.fulfill(json(pipeline));
    if (path.endsWith('/pipelines')) return void route.fulfill(json([pipeline]));
    if (path.endsWith('/prospects/prospect-1')) return void route.fulfill(json(prospect));
    if (path.endsWith('/prospects'))
      return void route.fulfill(json({ items: [prospect], total: 1, limit: 25, offset: 0 }));
    if (path.endsWith('/stats')) return void route.fulfill(json({ pipeline_id: 'pipeline-1', by_step: [] }));
    return void route.fulfill(json([]));
  });
  await page.goto('/prospective-members');
  await page.getByText('Maya Brooks').first().click();
}

// Short enough that the stage list starts below the fold, which is what puts
// its labels past the end of the panel.
test('only the middle of the applicant card scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openCard(page);
  const card = page.getByRole('dialog');
  await expect(card.getByText('Stage History')).toBeAttached();
  await expect(card.getByText('7 stages completed', { exact: false })).toBeAttached();

  const overflow = await card.getByRole('heading', { name: 'Maya Brooks' }).evaluate((heading) => {
    const panel = heading.closest('.modal-panel-scroll');
    if (!panel) throw new Error('The applicant card has no scroll panel');
    return panel.scrollHeight - panel.clientHeight;
  });
  expect(overflow).toBe(0);
});
