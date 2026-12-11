import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 8BT — "Who Is This Approval Waiting On?".
 *
 * On a phone, as the treasurer, who is also an approvals admin: Finance →
 * Approvals. One purchase request waits on the Treasurer step, theirs to
 * decide; two wait on the Fire Chief step, badged Not assigned to you, because
 * the Chief's position is vacant. Approve as admin opens the "Approve as
 * approvals admin" dialog, which takes an override reason. Then the approval
 * chains page, where the Fire Chief step carries the coverage warning and the
 * count of requests behind it (`GET /finance/approval-chains/approver-coverage`).
 *
 * `canAct` / `requiresOverride` and the coverage report are the backend's
 * readings; these mocks only supply them.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const submitted = (daysAgo: number) => zoneDay(-daysAgo).toISOString();

const PENDING = [
  {
    stepRecordId: 'sr-scba',
    entityType: 'purchase_request',
    entityId: 'pr-scba',
    entityTitle: 'Replacement SCBA cylinders',
    entityAmount: '4180.00',
    requesterName: 'Lt. Ben Okafor',
    stepName: 'Treasurer review',
    stepOrder: 1,
    submittedAt: submitted(2),
    approverType: 'position',
    approverValue: 'treasurer',
    assigneeLabel: 'Treasurer',
    canAct: true,
    requiresOverride: false,
  },
  {
    stepRecordId: 'sr-fpw',
    entityType: 'purchase_request',
    entityId: 'pr-fpw',
    entityTitle: 'Fire Prevention Week handouts',
    entityAmount: '1240.00',
    requesterName: 'Capt. Rosa Delgado',
    stepName: 'Chief approval',
    stepOrder: 2,
    submittedAt: submitted(9),
    approverType: 'position',
    approverValue: 'fire_chief',
    assigneeLabel: 'Fire Chief',
    canAct: false,
    requiresOverride: true,
  },
  {
    stepRecordId: 'sr-hall',
    entityType: 'check_request',
    entityId: 'cr-hall',
    entityTitle: 'Hall rental deposit refund',
    entityAmount: '350.00',
    requesterName: 'FF Jamie Kowalski',
    stepName: 'Chief approval',
    stepOrder: 2,
    submittedAt: submitted(12),
    approverType: 'position',
    approverValue: 'fire_chief',
    assigneeLabel: 'Fire Chief',
    canAct: false,
    requiresOverride: true,
  },
];

const step = (id: string, chainId: string, order: number, name: string, slug: string) => ({
  id,
  chainId,
  stepOrder: order,
  name,
  stepType: 'approval',
  approverType: 'position',
  approverValue: slug,
  allowSelfApproval: false,
  required: true,
  createdAt: '2026-03-01T15:00:00Z',
});

const chain = (id: string, name: string, appliesTo: string, steps: ReturnType<typeof step>[], extra = {}) => ({
  id,
  organizationId: 'org-1',
  name,
  appliesTo,
  isDefault: false,
  isActive: true,
  createdBy: 'e2e-user-id',
  createdAt: '2026-03-01T15:00:00Z',
  updatedAt: '2026-03-01T15:00:00Z',
  steps,
  ...extra,
});

const CHAINS = [
  chain(
    'ch-purchases',
    'Purchases',
    'purchase_request',
    [
      step('st-treasurer', 'ch-purchases', 1, 'Treasurer review', 'treasurer'),
      step('st-chief', 'ch-purchases', 2, 'Chief approval', 'fire_chief'),
    ],
    { isDefault: true }
  ),
  chain('ch-checks', 'Check requests', 'check_request', [
    step('st-check-treasurer', 'ch-checks', 1, 'Treasurer review', 'treasurer'),
    step('st-check-chief', 'ch-checks', 2, 'Chief approval', 'fire_chief'),
  ]),
];

const coverageRow = (
  chainId: string,
  chainName: string,
  stepId: string,
  order: number,
  name: string,
  slug: string,
  label: string,
  waiting: number,
  ok: boolean
) => ({
  chainId,
  chainName,
  chainIsActive: true,
  stepId,
  stepName: name,
  stepOrder: order,
  approverType: 'position',
  approverValue: slug,
  assigneeLabel: label,
  eligibleActiveCount: ok ? 1 : 0,
  problem: ok ? null : 'no_active_members',
  pendingRequestCount: waiting,
});

const COVERAGE = [
  coverageRow('ch-purchases', 'Purchases', 'st-treasurer', 1, 'Treasurer review', 'treasurer', 'Treasurer', 1, true),
  coverageRow('ch-purchases', 'Purchases', 'st-chief', 2, 'Chief approval', 'fire_chief', 'Fire Chief', 1, false),
  coverageRow(
    'ch-checks',
    'Check requests',
    'st-check-treasurer',
    1,
    'Treasurer review',
    'treasurer',
    'Treasurer',
    0,
    true
  ),
  coverageRow(
    'ch-checks',
    'Check requests',
    'st-check-chief',
    2,
    'Chief approval',
    'fire_chief',
    'Fire Chief',
    1,
    false
  ),
];

let override: Record<string, unknown> | null = null;

async function mockFinance(page: Page) {
  await page.route('**/api/v1/finance/approvals/pending**', (route) =>
    json(
      route,
      PENDING.filter((row) => !(override && row.stepRecordId === 'sr-fpw'))
    )
  );
  await page.route('**/api/v1/finance/approvals/unrouted**', (route) => json(route, []));
  await page.route('**/api/v1/finance/approvals/sr-fpw/approve', (route) => {
    override = route.request().postDataJSON() as Record<string, unknown>;
    return json(route, { ok: true });
  });
  await page.route('**/api/v1/finance/approval-chains/approver-coverage**', (route) => json(route, COVERAGE));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) => json(route, CHAINS)
  );
  await page.route('**/api/v1/finance/settings', (route) =>
    json(route, {
      dualApprovalThreshold: null,
      dualApprovalThresholds: [],
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'warn',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      advanceReturnMethod: 'fixed_date',
      mileageRate: '0.70',
    })
  );
  await page.route('**/api/v1/finance/budget-categories**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) =>
      json(route, [
        { id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer' },
        { id: 'r-chief', name: 'Fire Chief', slug: 'fire_chief' },
        { id: 'r-president', name: 'President', slug: 'president' },
      ])
  );
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8bt-waiting-on', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, {
    permissions: ['finance.view', 'finance.approve', 'finance.configure_approvals', 'finance.request'],
  });
  await mockFinance(page);
  await page.goto('/finance/approvals');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog', { name: 'Approve as approvals admin' });

  await recordShots(page, '8bt-waiting-on', async (shot) => {
    await shot('hook', async () => {
      await seen(page.getByRole('link', { name: 'Replacement SCBA cylinders' })).waitFor();
      await page.waitForTimeout(1500);
      await centre(page, seen(page.getByRole('button', { name: 'Approve Replacement SCBA cylinders' })));
    });
    await shot('waiting', async () => {
      await centre(page, seen(page.getByText('Not assigned to you')));
      await page.waitForTimeout(600);
    });
    await shot('override', async () => {
      const asAdmin = seen(page.getByRole('button', { name: 'Approve as admin: Fire Prevention Week handouts' }));
      await centre(page, asAdmin);
      await tap(page, asAdmin);
      await dialog.waitFor();
      const reason = dialog.getByRole('textbox', { name: /Override reason/ });
      await reason.waitFor();
      await tap(page, reason);
      await reason.pressSequentially('Chief position vacant; handouts are needed before Fire Prevention Week.', {
        delay: 22,
      });
      await tap(page, dialog.getByRole('button', { name: 'Approve as approvals admin' }));
      await dialog.waitFor({ state: 'hidden' });
      if (!override) throw new Error('the override approval was not sent');
      await page.waitForTimeout(500);
    });
    await shot('chains', async () => {
      await goInApp(page, '/finance/settings/approval-chains');
      const purchases = seen(page.getByRole('button', { name: /^Purchases/ }));
      await purchases.waitFor();
      await centre(page, purchases);
      await page.waitForTimeout(600);
      await tap(page, purchases);
      const warning = seen(page.getByText('No active member can act on this step'));
      await warning.waitFor();
      await centre(page, warning);
    });
  });
});
