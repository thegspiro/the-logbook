import { expect, type Page } from '@playwright/test';

import type { AdminHubSummary } from '../../frontend/src/types/adminHub';

import { ZONE, tap } from './recorder';

/** The button that ends an administration hub's line of figures, such as "3 need attention". */
export const attentionButton = (page: Page) =>
  page.getByRole('main').getByRole('button', { name: /^\d+ needs? attention$/ });

/** An administration hub's work list, which stays shut until `attentionButton` is pressed. */
export const attentionQueue = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Needs attention' });

/** Press the button on camera, once, and hand back the list it opens. */
export async function openAttention(page: Page) {
  const button = attentionButton(page);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await tap(page, button);
  const queue = attentionQueue(page);
  await expect(queue).toBeVisible();
  return queue;
}

type HubFigure = [key: string, label: string, value: string, context: string];

const HUB_FIGURES = {
  training: [
    ['compliance_rate', 'Compliance', '91.7%', '33 of 36 members current'],
    ['hours_this_quarter', 'Hours this quarter', '1,240', 'to date'],
    ['active_programs', 'Active programs', '3', 'open for enrollment'],
  ],
  events: [
    ['upcoming_events', 'Upcoming', '4', 'in the next 30 days'],
    ['rsvps_this_week', 'RSVPs this week', '12', '9 going'],
    ['check_ins_logged', 'Check-ins logged', '38', 'logged in the last 30 days'],
  ],
  finance: [
    ['total_budgeted', 'Total budgeted', '$186,400', 'in the active fiscal year'],
    ['total_spent', 'Total spent', '$151,220', 'in the active fiscal year'],
    ['pending_approvals', 'Pending approvals', '0', 'nothing waiting'],
  ],
} satisfies Record<string, HubFigure[]>;

/**
 * Give an administration hub its own line of figures and an empty work list,
 * for a capture whose subject is the page beneath it. The E2E fixtures answer
 * every hub with one scheduling figure, "To close out 1", which reads as a
 * mistake under any other title. Call after `signIn`.
 */
export async function mockHubFigures(page: Page, moduleKey: keyof typeof HUB_FIGURES) {
  const metrics = HUB_FIGURES[moduleKey].map(([key, label, value, context]) => ({
    key,
    label,
    value,
    context,
    fixed: false,
  }));
  const summary: AdminHubSummary = {
    moduleKey,
    generatedAt: new Date().toISOString(),
    timezone: ZONE,
    metrics: [
      ...metrics,
      { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
    ],
    attention: [],
  };
  await page.route(`**/api/v1/admin-hub/${moduleKey}/summary**`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary) })
  );
}
