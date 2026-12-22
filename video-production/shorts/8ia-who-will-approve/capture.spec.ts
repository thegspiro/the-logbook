import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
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
 * Short 8IA — "Who Will Approve This", on a phone, as a member who holds
 * finance.request only.
 *
 * Finance › New Purchase Request: a title is typed, then $3,200. The form's
 * Who will approve this panel (ApprovalRoutePreview) shows the department's
 * Standard Purchases chain, its one step waiting on the Fire Chief position,
 * and that at this amount a second, different approver is needed. The
 * Equipment budget line is chosen and the panel changes to Equipment
 * Purchases: Captain Approval approved automatically at this amount, Chief
 * Approval waiting on the Fire Chief position, and Treasurer Notification,
 * notified with nothing to approve. The amount is then changed to $350, which
 * no chain covers, and the panel says a finance approver decides it by hand.
 * The draft the form saves as it goes is never submitted.
 *
 * Everything the panel shows is the stand-in's answer to
 * GET /finance/approval-chains/route-preview, which applies the backend's
 * own rules: FinanceService._request_chain (the budget line's category, for
 * a purchase request), resolve_approval_chain (active chains of this type
 * only), pick_approval_chain (inclusive range, category +4, range +2,
 * default +1, the higher minimum on a tie), describe_route (auto-approved
 * when amount < auto_approve_under on an approval step; a notification step
 * waits on nobody; second_approver_required when amount >= threshold_for)
 * and describe_assignee ("<position name> position").
 *
 * Asserted: the panel's text at each stage word for word; the preview asked
 * with the amount and budget line on the form; exactly three writes, the
 * draft's autosave: POST /finance/purchase-requests with the create payload,
 * then PUT /finance/purchase-requests/<id> with the update payload after the
 * line is chosen and after the amount changes; no submit; no GET left
 * unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are.
const PR_ID = 'c0000000-0000-4000-8000-000000000031';
const TITLE = 'Four fog nozzles for Engine 2';
const THRESHOLD = 2500;
const EQUIPMENT_LINE = 'bud-equipment';

interface Step {
  name: string;
  stepOrder: number;
  stepType: 'approval' | 'notification';
  approverType: 'position';
  approverValue: string;
  autoApproveUnder: number | null;
}
interface Chain {
  id: string;
  name: string;
  appliesTo: string;
  isActive: boolean;
  isDefault: boolean;
  minAmount: number | null;
  maxAmount: number | null;
  budgetCategoryId: string | null;
  steps: Step[];
}

const POSITIONS: Record<string, string> = { captain: 'Captain', fire_chief: 'Fire Chief', treasurer: 'Treasurer' };

const CHAINS: Chain[] = [
  {
    id: 'ch-equipment',
    name: 'Equipment Purchases',
    appliesTo: 'purchase_request',
    isActive: true,
    isDefault: false,
    minAmount: 500,
    maxAmount: null,
    budgetCategoryId: 'cat-equipment',
    steps: [
      {
        name: 'Captain Approval',
        stepOrder: 1,
        stepType: 'approval',
        approverType: 'position',
        approverValue: 'captain',
        autoApproveUnder: 5000,
      },
      {
        name: 'Chief Approval',
        stepOrder: 2,
        stepType: 'approval',
        approverType: 'position',
        approverValue: 'fire_chief',
        autoApproveUnder: null,
      },
      {
        name: 'Treasurer Notification',
        stepOrder: 3,
        stepType: 'notification',
        approverType: 'position',
        approverValue: 'treasurer',
        autoApproveUnder: null,
      },
    ],
  },
  {
    id: 'ch-standard',
    name: 'Standard Purchases',
    appliesTo: 'purchase_request',
    isActive: true,
    isDefault: true,
    minAmount: 500,
    maxAmount: null,
    budgetCategoryId: null,
    steps: [
      {
        name: 'Chief Approval',
        stepOrder: 1,
        stepType: 'approval',
        approverType: 'position',
        approverValue: 'fire_chief',
        autoApproveUnder: null,
      },
    ],
  },
  // Another request type's chain: never a candidate for a purchase request.
  {
    id: 'ch-checks',
    name: 'Check Requests',
    appliesTo: 'check_request',
    isActive: true,
    isDefault: true,
    minAmount: null,
    maxAmount: null,
    budgetCategoryId: null,
    steps: [
      {
        name: 'Treasurer Approval',
        stepOrder: 1,
        stepType: 'approval',
        approverType: 'position',
        approverValue: 'treasurer',
        autoApproveUnder: null,
      },
    ],
  },
];

/** The year's lines, and the category each belongs to. */
const LINES = [
  { id: EQUIPMENT_LINE, label: 'Equipment', categoryId: 'cat-equipment' },
  { id: 'bud-supplies', label: 'Station Supplies', categoryId: 'cat-supplies' },
  { id: 'bud-training', label: 'Training', categoryId: 'cat-training' },
];

/** Whole cents, so the comparisons below are exact as Decimal's are. */
const cents = (amount: number) => Math.round(amount * 100);

/** pick_approval_chain. */
function pickChain(chains: Chain[], amount: number, categoryId: string | null): Chain | null {
  let best: Chain | null = null;
  let bestKey: [number, number] = [-1, 0];
  for (const chain of [...chains].sort((a, b) => a.id.localeCompare(b.id))) {
    let score = 0;
    if (chain.minAmount !== null && cents(amount) < cents(chain.minAmount)) continue;
    if (chain.maxAmount !== null && cents(amount) > cents(chain.maxAmount)) continue;
    if (chain.budgetCategoryId && chain.budgetCategoryId === categoryId) score += 4;
    else if (chain.budgetCategoryId) continue;
    if (chain.minAmount !== null || chain.maxAmount !== null) score += 2;
    if (chain.isDefault) score += 1;
    const key: [number, number] = [score, chain.minAmount ?? 0];
    if (key[0] > bestKey[0] || (key[0] === bestKey[0] && key[1] > bestKey[1])) {
      bestKey = key;
      best = chain;
    }
  }
  return best;
}

/** preview_request_route: _request_chain, resolve_approval_chain, describe_route. */
function routePreview(entityType: string, amount: number, budgetId: string | null) {
  // A purchase or check request is matched on its line's category.
  const categoryId =
    budgetId && entityType !== 'expense_report' ? (LINES.find((l) => l.id === budgetId)?.categoryId ?? null) : null;
  const candidates = CHAINS.filter((c) => c.isActive && c.appliesTo === entityType);
  const chain = candidates.length ? pickChain(candidates, amount, categoryId) : null;
  const route = {
    chainName: null as string | null,
    manual: true,
    steps: [] as unknown[],
    secondApproverRequired: cents(amount) >= cents(THRESHOLD),
  };
  if (!chain || chain.steps.length === 0) return route;
  const steps = [...chain.steps]
    .sort((a, b) => a.stepOrder - b.stepOrder)
    .map((step) => {
      const approval = step.stepType === 'approval';
      return {
        name: step.name,
        stepOrder: step.stepOrder,
        stepType: step.stepType,
        // describe_assignee, for a position step.
        assigneeLabel: approval ? `${POSITIONS[step.approverValue] ?? step.approverValue} position` : null,
        autoApproved: approval && step.autoApproveUnder !== null && cents(amount) < cents(step.autoApproveUnder),
      };
    });
  return { ...route, chainName: chain.name, manual: false, steps };
}

const state = {
  previews: [] as string[],
  posts: [] as unknown[],
  puts: [] as unknown[],
  draft: null as Record<string, unknown> | null,
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return { year, now: zoned(today, 10, 0), fyId: `fy-${year}`, fyName: `FY ${year}` };
}
type Fixtures = ReturnType<typeof fixtures>;

/** PurchaseRequestResponse for the draft, from what the form last sent. */
function draftResponse(f: Fixtures, sent: Record<string, unknown>) {
  const stamp = f.now.toISOString();
  return {
    id: PR_ID,
    organizationId: ORG,
    requestNumber: `PR-${f.year}-0063`,
    fiscalYearId: f.fyId,
    budgetId: null,
    functionalClass: null,
    effectiveFunctionalClass: null,
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    fundShortfall: null,
    grantWarnings: [],
    coverBudgetId: null,
    coverBudgetName: null,
    grantPortion: null,
    coverPortion: null,
    coverApproval: null,
    requestedBy: TEST_USER.id,
    description: null,
    vendor: null,
    actualAmount: null,
    paidDifference: null,
    status: 'draft',
    approvedBy: null,
    approvedAt: null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    orderedAt: null,
    receivedAt: null,
    paidAt: null,
    qbExportedAt: null,
    notes: null,
    receiptUrl: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    apparatusId: null,
    facilityId: null,
    reimbursementReportId: null,
    reimbursementReportNumber: null,
    reimbursementReportStatus: null,
    createdAt: stamp,
    updatedAt: stamp,
    approvalSteps: [],
    ...(state.draft ?? {}),
    ...sent,
  };
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance request that no route
  // below answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training', 'finance'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/finance/settings', (route) =>
    json(route, {
      dualApprovalThreshold: String(THRESHOLD),
      dualApprovalThresholds: ['purchase_request', 'check_request', 'expense_report', 'reimbursement_request'].map(
        (entityType) => ({ entityType, threshold: String(THRESHOLD), followsDefault: true })
      ),
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'off',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      mileageRate: null,
      advanceReturnMethod: 'fixed_date',
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fyId, name: f.fyName, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  // list_budget_options for a member without finance.view who owns none of
  // the lines: a label each, and no amount left.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('fiscal_year_id')).toBe(f.fyId);
    return json(
      route,
      LINES.map((l) => ({ id: l.id, label: l.label, amountRemaining: null, categoryActive: true }))
    );
  });
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const entityType = params.get('entity_type') ?? '';
    const amount = params.get('amount') ?? '';
    const budgetId = params.get('budget_id');
    state.previews.push(`${entityType} ${amount} ${budgetId ?? '-'}`);
    return json(route, routePreview(entityType, Number(amount), budgetId));
  });
  await page.route(
    (url) => url.pathname === '/api/v1/finance/purchase-requests',
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.posts.push(body);
      state.draft = draftResponse(f, body);
      return json(route, state.draft, 201);
    }
  );
  await page.route(
    (url) => url.pathname === `/api/v1/finance/purchase-requests/${PR_ID}`,
    (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.puts.push(body);
      state.draft = draftResponse(f, body);
      return json(route, state.draft);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ia-who-will-approve', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: ['finance.request'] });
  await mock(page, f);
  await page.goto('/finance/purchase-requests/new');

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'New Purchase Request' }).waitFor();
  const title = main.getByRole('textbox', { name: /^Title/ });
  const amount = main.getByRole('spinbutton', { name: /^Estimated Amount/ });
  const budget = main.getByRole('combobox', { name: 'Budget', exact: true });
  const panel = main.getByRole('region', { name: 'Who will approve this' });
  await expect(main.getByRole('combobox', { name: /^Fiscal Year/ })).toHaveValue(f.fyId);
  await expect
    .poll(() => budget.locator('option').evaluateAll((os) => os.map((o) => o.textContent ?? '')))
    .toEqual(['No budget linked', 'Equipment', 'Station Supplies', 'Training']);
  await settle(page);

  const updateBody = (estimatedAmount: string, budgetId: string | null) => ({
    title: TITLE,
    estimatedAmount,
    priority: 'medium',
    fiscalYearId: f.fyId,
    description: null,
    vendor: null,
    budgetId,
    fundCampaignId: null,
    grantBudgetItemId: null,
    coverBudgetId: null,
  });

  await recordShots(page, '8ia-who-will-approve', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(900);
      await tap(page, title);
      await title.pressSequentially(TITLE, { delay: 45 });
      await expect(title).toHaveValue(TITLE);
      await expect(panel).toHaveCount(0);
    });

    await shot('amount', async () => {
      await centre(page, amount);
      await tap(page, amount);
      // The box starts at 0 (the form's default); typing after it reads 03200.
      await expect(amount).toHaveValue('0');
      await amount.press('ControlOrMeta+a');
      await amount.pressSequentially('3200', { delay: 90 });
      await expect(amount).toHaveValue('3200');
      await expect(panel).toHaveText(
        'Who will approve this' +
          'Standard Purchases' +
          'Chief Approval — waits on Fire Chief position' +
          'At this amount it also needs a second, different approver.'
      );
      // Long enough to read the figure before the screen moves to the panel,
      // which is too far below the amount to frame both on a phone.
      await page.waitForTimeout(700);
      await amount.blur();
      await centre(page, panel);
      // The autosave's create, once title, year and amount are all there.
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        title: TITLE,
        estimatedAmount: '3200.00',
        priority: 'medium',
        fiscalYearId: f.fyId,
      });
      expect(state.previews.at(-1)).toBe('purchase_request 3200.00 -');
    });

    await shot('budget', async () => {
      await centre(page, budget);
      await page.waitForTimeout(500);
      await choose(page, budget, EQUIPMENT_LINE);
      await expect(panel).toContainText('Equipment Purchases');
      await centre(page, panel);
      expect(state.previews.at(-1)).toBe(`purchase_request 3200.00 ${EQUIPMENT_LINE}`);
    });

    await shot('steps', async () => {
      await expect(panel).toHaveText(
        'Who will approve this' +
          'Equipment Purchases' +
          'Captain Approval — approved automatically at this amount' +
          'Chief Approval — waits on Fire Chief position' +
          'Treasurer Notification — notified, nothing to approve' +
          'At this amount it also needs a second, different approver.'
      );
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual(updateBody('3200.00', EQUIPMENT_LINE));
      await page.waitForTimeout(600);
    });

    await shot('smaller', async () => {
      await centre(page, amount);
      await tap(page, amount);
      await amount.press('ControlOrMeta+a');
      await amount.pressSequentially('350', { delay: 110 });
      await expect(amount).toHaveValue('350');
      await expect(panel).toHaveText(
        'Who will approve this' + 'No approval chain applies, so a finance approver decides it by hand.'
      );
      // Long enough to read the figure before the screen moves to the panel,
      // which is too far below the amount to frame both on a phone.
      await page.waitForTimeout(700);
      await amount.blur();
      await centre(page, panel);
      expect(state.previews.at(-1)).toBe(`purchase_request 350.00 ${EQUIPMENT_LINE}`);
      await expect.poll(() => state.puts.length).toBe(2);
      expect(state.puts[1]).toEqual(updateBody('350.00', EQUIPMENT_LINE));
    });

    await shot('draft', async () => {
      const saved = main.getByText('Draft saved at 10:00 AM', { exact: true });
      await centre(page, saved);
      await expect(main.getByRole('button', { name: 'Save draft' })).toBeVisible();
      await page.waitForTimeout(800);
    });
  });

  // Only the draft's autosave wrote; nothing was submitted.
  expect(state.writes).toEqual([
    'POST /api/v1/finance/purchase-requests',
    `PUT /api/v1/finance/purchase-requests/${PR_ID}`,
    `PUT /api/v1/finance/purchase-requests/${PR_ID}`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
