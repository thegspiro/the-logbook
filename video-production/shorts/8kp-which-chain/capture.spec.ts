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
 * Short 8KP — "Which Approval Chain a Request Uses", on a phone, as the
 * Treasurer (finance.view, finance.approve, finance.configure_approvals,
 * finance.request).
 *
 * Finance › Settings › Approval Chains lists four chains: Everyday Purchases
 * (purchase requests, the default), Expense Report Approval (expense
 * reports, the default), Large Purchases (purchase requests from $2,500) and
 * Training Purchases (purchase requests in the Training budget category,
 * which the card shows only through its description: the chain card has no
 * category label). Training Purchases is opened to show it.
 *
 * Then a new purchase request: a title, $300 and the Supplies line,
 * and the form's Who will approve this panel names Everyday Purchases; $3,200
 * turns it to Large Purchases; the Training line turns it to Training
 * Purchases. The draft the form saves as it goes is never submitted.
 *
 * Everything the panel shows is the stand-in's answer to
 * GET /finance/approval-chains/route-preview, which applies the backend's
 * own rules: FinanceService._request_chain (the budget line's category, for
 * a purchase request), resolve_approval_chain (active chains of the
 * request's own type only), pick_approval_chain (both ends of a range
 * included, a chain for another category skipped, category +4, range +2,
 * default +1, the higher minimum on a tie, chains taken in id order),
 * describe_route (a step auto-approves under its auto_approve_under; no
 * threshold here, so no second approver) and describe_assignee ("<position
 * name> position").
 *
 * Asserted: the chain cards' summaries; the panel's text word for word at
 * each stage; the preview asked with the amount and line on the form;
 * exactly four writes, the draft's autosave: POST /finance/purchase-requests
 * with the create payload, then PUT /finance/purchase-requests/<id> with the
 * update payload after each change of line or amount; no submit; no GET left
 * unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are.
const PR_ID = 'c0000000-0000-4000-8000-000000000071';
const TITLE = 'Rescue rope kits';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.approve', 'finance.configure_approvals', 'finance.request'];
const APPLIES_TO = ['purchase_request', 'expense_report', 'check_request', 'reimbursement_request'];
const SUPPLIES_LINE = 'bud-supplies';
const TRAINING_LINE = 'bud-training';

/** Positions in the department, and how many active members hold each. */
const POSITIONS = [
  { id: 'r-lieutenant', name: 'Lieutenant', slug: 'lieutenant', activeHolders: 2 },
  { id: 'r-training', name: 'Training Officer', slug: 'training_officer', activeHolders: 1 },
  { id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer', activeHolders: 1 },
  { id: 'r-chief', name: 'Fire Chief', slug: 'fire_chief', activeHolders: 1 },
];

const MEMBERS = [
  { id: TEST_USER.id, username: TEST_USER.username, first_name: 'Alex', last_name: 'Tester', status: 'active' },
  { id: 'u-pnakamura', username: 'pnakamura', first_name: 'Priya', last_name: 'Nakamura', status: 'active' },
];

const CATEGORIES = [
  { id: 'cat-apparatus', name: 'Apparatus Maintenance' },
  { id: 'cat-supplies', name: 'Supplies' },
  { id: 'cat-training', name: 'Training' },
];

/** The year's lines: the category each belongs to, and what is left on it. */
const LINES = [
  { id: 'bud-apparatus', categoryId: 'cat-apparatus', label: 'Apparatus Maintenance', remaining: '8000.00' },
  { id: SUPPLIES_LINE, categoryId: 'cat-supplies', label: 'Supplies', remaining: '4200.00' },
  { id: TRAINING_LINE, categoryId: 'cat-training', label: 'Training', remaining: '6500.00' },
];

interface Step {
  id: string;
  stepOrder: number;
  name: string;
  approverValue: string;
  autoApproveUnder: string | null;
}
interface Chain {
  id: string;
  name: string;
  description: string;
  appliesTo: string;
  isActive: boolean;
  isDefault: boolean;
  minAmount: string | null;
  maxAmount: string | null;
  budgetCategoryId: string | null;
  steps: Step[];
}

const step = (id: string, name: string, approverValue: string): Step => ({
  id,
  stepOrder: 1,
  name,
  approverValue,
  autoApproveUnder: null,
});

const CHAINS: Chain[] = [
  {
    id: 'c0000000-0000-4000-8000-000000000761',
    name: 'Everyday Purchases',
    description: 'Any purchase no other chain covers.',
    appliesTo: 'purchase_request',
    isActive: true,
    isDefault: true,
    minAmount: null,
    maxAmount: null,
    budgetCategoryId: null,
    steps: [step('s0000000-0000-4000-8000-000000000771', 'Lieutenant review', 'lieutenant')],
  },
  {
    id: 'c0000000-0000-4000-8000-000000000762',
    name: 'Large Purchases',
    description: 'Purchases of $2,500 or more.',
    appliesTo: 'purchase_request',
    isActive: true,
    isDefault: false,
    minAmount: '2500.00',
    maxAmount: null,
    budgetCategoryId: null,
    steps: [step('s0000000-0000-4000-8000-000000000772', 'Chief approval', 'fire_chief')],
  },
  {
    id: 'c0000000-0000-4000-8000-000000000763',
    name: 'Training Purchases',
    description: 'Purchases charged to the Training budget category, at any amount.',
    appliesTo: 'purchase_request',
    isActive: true,
    isDefault: false,
    minAmount: null,
    maxAmount: null,
    budgetCategoryId: 'cat-training',
    steps: [step('s0000000-0000-4000-8000-000000000773', 'Training officer review', 'training_officer')],
  },
  // Another request type's chain: never a candidate for a purchase request.
  {
    id: 'c0000000-0000-4000-8000-000000000764',
    name: 'Expense Report Approval',
    description: 'Every expense report.',
    appliesTo: 'expense_report',
    isActive: true,
    isDefault: true,
    minAmount: null,
    maxAmount: null,
    budgetCategoryId: null,
    steps: [step('s0000000-0000-4000-8000-000000000774', 'Treasurer review', 'treasurer')],
  },
];

/** Whole cents, so the comparisons below are exact as Decimal's are. */
const cents = (amount: string | number) => Math.round(Number(amount) * 100);

/** pick_approval_chain. */
function pickChain(chains: Chain[], amount: string, categoryId: string | null): Chain | null {
  let best: Chain | null = null;
  let bestKey: [number, number] = [-1, 0];
  for (const chain of [...chains].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    let score = 0;
    if (chain.minAmount !== null && cents(amount) < cents(chain.minAmount)) continue;
    if (chain.maxAmount !== null && cents(amount) > cents(chain.maxAmount)) continue;
    if (chain.budgetCategoryId && chain.budgetCategoryId === categoryId) score += 4;
    else if (chain.budgetCategoryId) continue;
    if (chain.minAmount !== null || chain.maxAmount !== null) score += 2;
    if (chain.isDefault) score += 1;
    const key: [number, number] = [score, chain.minAmount === null ? 0 : cents(chain.minAmount)];
    if (key[0] > bestKey[0] || (key[0] === bestKey[0] && key[1] > bestKey[1])) {
      bestKey = key;
      best = chain;
    }
  }
  return best;
}

/** preview_request_route: _request_chain, resolve_approval_chain, describe_route. */
function routePreview(entityType: string, amount: string, budgetId: string | null) {
  // A purchase or check request is matched on its line's category.
  const categoryId =
    budgetId && entityType !== 'expense_report' ? (LINES.find((l) => l.id === budgetId)?.categoryId ?? null) : null;
  const candidates = CHAINS.filter((c) => c.isActive && c.appliesTo === entityType);
  const chain = candidates.length ? pickChain(candidates, amount, categoryId) : null;
  // threshold_for is None: dual approval is off in this department.
  const route = {
    chainName: null as string | null,
    manual: true,
    steps: [] as unknown[],
    secondApproverRequired: false,
  };
  if (!chain || chain.steps.length === 0) return route;
  const steps = [...chain.steps]
    .sort((a, b) => a.stepOrder - b.stepOrder || a.id.localeCompare(b.id))
    .map((s) => ({
      name: s.name,
      stepOrder: s.stepOrder,
      stepType: 'approval',
      // describe_assignee, for a position step.
      assigneeLabel: `${POSITIONS.find((p) => p.slug === s.approverValue)?.name ?? s.approverValue} position`,
      autoApproved: s.autoApproveUnder !== null && cents(amount) < cents(s.autoApproveUnder),
    }));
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
  return {
    year,
    now: zoned(today, 10, 0),
    old: zoned(zoneDay(-120), 9, 0).toISOString(),
    fyId: `fy-${year}`,
    fyName: `FY ${year}`,
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** ApprovalChainResponse. */
const chainRow = (f: Fixtures, c: Chain) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: c.description,
  appliesTo: c.appliesTo,
  minAmount: c.minAmount,
  maxAmount: c.maxAmount,
  budgetCategoryId: c.budgetCategoryId,
  isDefault: c.isDefault,
  isActive: c.isActive,
  createdBy: TEST_USER.id,
  createdAt: f.old,
  updatedAt: f.old,
  steps: c.steps.map((s) => ({
    id: s.id,
    chainId: c.id,
    stepOrder: s.stepOrder,
    name: s.name,
    stepType: 'approval',
    approverType: 'position',
    approverValue: s.approverValue,
    notificationEmails: null,
    emailTemplateId: null,
    allowSelfApproval: false,
    autoApproveUnder: s.autoApproveUnder,
    required: true,
    createdAt: f.old,
  })),
});

/** FinanceService.get_approver_coverage: every step names a position someone holds. */
const coverage = () =>
  CHAINS.flatMap((c) =>
    c.steps.map((s) => {
      const position = POSITIONS.find((p) => p.slug === s.approverValue);
      return {
        chainId: c.id,
        chainName: c.name,
        chainIsActive: c.isActive,
        stepId: s.id,
        stepName: s.name,
        stepOrder: s.stepOrder,
        approverType: 'position',
        approverValue: s.approverValue,
        assigneeLabel: position?.name ?? s.approverValue,
        eligibleActiveCount: position?.activeHolders ?? 0,
        problem: position?.activeHolders ? null : 'no_active_members',
        pendingRequestCount: 0,
      };
    })
  );

/** FinanceSettingsResponse. Dual approval is off. */
const SETTINGS = {
  dualApprovalThreshold: null,
  dualApprovalThresholds: APPLIES_TO.map((entityType) => ({ entityType, threshold: null, followsDefault: true })),
  secondApproverPosition: null,
  secondApproverPositionName: null,
  substantiationMode: 'off',
  substantiationDays: 60,
  fundOverspendMode: 'warn',
  mileageRate: null,
  advanceReturnMethod: 'fixed_date',
};

const categoryRow = (f: Fixtures, c: (typeof CATEGORIES)[number], i: number) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: null,
  parentCategoryId: null,
  sortOrder: i,
  isActive: true,
  qbAccountName: null,
  ownerPositionId: null,
  ownerPositionName: null,
  functionalClass: null,
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [],
  path: [c.name],
  inactiveThrough: null,
  createdAt: f.old,
  updatedAt: f.old,
});

/** PurchaseRequestResponse for the draft, from what the form last sent. */
function draftResponse(f: Fixtures, sent: Record<string, unknown>) {
  const stamp = f.now.toISOString();
  return {
    id: PR_ID,
    organizationId: ORG,
    requestNumber: `PR-${f.year}-0071`,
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
  await page.route('**/api/v1/finance/settings', (route) => json(route, SETTINGS));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/budget-categories',
    (route) =>
      json(
        route,
        CATEGORIES.map((c, i) => categoryRow(f, c, i))
      )
  );
  await page.route('**/api/v1/finance/approval-chains/approver-coverage**', (route) => json(route, coverage()));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      // list_approval_chains: by name, then id.
      const rows = [...CHAINS].sort(
        (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)
      );
      return json(
        route,
        rows.map((c) => chainRow(f, c))
      );
    }
  );
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const entityType = params.get('entity_type') ?? '';
    const amount = params.get('amount') ?? '';
    const budgetId = params.get('budget_id');
    state.previews.push(`${entityType} ${amount} ${budgetId ?? '-'}`);
    return json(route, routePreview(entityType, amount, budgetId));
  });
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) =>
      json(
        route,
        POSITIONS.map(({ id, name, slug }) => ({ id, name, slug }))
      )
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles/permissions',
    (route) => json(route, [{ name: 'finance.approve' }, { name: 'finance.manage' }])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, MEMBERS)
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fyId, name: f.fyName, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  // list_budget_options for a finance.view holder: each line's label and what is left.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('fiscal_year_id')).toBe(f.fyId);
    return json(
      route,
      LINES.map((l) => ({ id: l.id, label: l.label, amountRemaining: l.remaining, categoryActive: true }))
    );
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

test('capture 8kp-which-chain', async ({ page }) => {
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
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/settings/approval-chains');

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Approval Chains', exact: true }).waitFor();
  const toggle = (name: string) => main.getByRole('button', { name: new RegExp(`^${name}`) });
  const card = (name: string) =>
    main.locator('div.card').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`) }) });
  for (const name of ['Everyday Purchases', 'Expense Report Approval', 'Large Purchases', 'Training Purchases']) {
    await toggle(name).waitFor();
  }
  // The cards, in name order, and what each header says.
  await expect(main.locator('div.card h3')).toHaveText([
    'Everyday Purchases',
    'Expense Report Approval',
    'Large Purchases',
    'Training Purchases',
  ]);
  await expect(toggle('Everyday Purchases')).toHaveText('Everyday PurchasesPurchase RequestsDefault');
  await expect(toggle('Expense Report Approval')).toHaveText('Expense Report ApprovalExpense ReportsDefault');
  await expect(toggle('Large Purchases')).toHaveText('Large PurchasesPurchase Requests|Min: $2,500');
  await expect(toggle('Training Purchases')).toHaveText('Training PurchasesPurchase Requests');
  // No step is flagged: everyone named holds a position someone has.
  await expect(main.getByText(/approval steps? ha(s|ve) no one who can act/)).toHaveCount(0);
  // The list from the first frame, past the settings cards above it:
  // Everyday Purchases above this card and Large Purchases below, three of four.
  await centre(page, card('Expense Report Approval'));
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
  const panelText = (chain: string, stepName: string, position: string) =>
    'Who will approve this' + chain + `${stepName} — waits on ${position} position`;

  await recordShots(page, '8kp-which-chain', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('scope', async () => {
      await centre(page, card('Large Purchases'));
      await page.waitForTimeout(1200);
      await tap(page, toggle('Training Purchases'));
      await expect(toggle('Training Purchases')).toHaveAttribute('aria-expanded', 'true');
      const training = card('Training Purchases');
      await expect(
        training.getByText('Purchases charged to the Training budget category, at any amount.', { exact: true })
      ).toBeVisible();
      await expect(training.getByText('Training officer review', { exact: true })).toBeVisible();
      await expect(training.getByText('Position: Training Officer', { exact: true })).toBeVisible();
      await centre(page, training);
      await page.waitForTimeout(500);
    });

    await shot(
      'type',
      async () => {
        await centre(page, card('Expense Report Approval'));
        await page.waitForTimeout(800);
      },
      async () => {
        await page.goto('/finance/purchase-requests/new');
        await main.getByRole('heading', { name: 'New Purchase Request' }).waitFor();
        await expect(main.getByRole('combobox', { name: /^Fiscal Year/ })).toHaveValue(f.fyId);
        await expect
          .poll(() =>
            main
              .getByRole('combobox', { name: 'Budget', exact: true })
              .locator('option')
              .evaluateAll((os) => os.map((o) => o.textContent ?? ''))
          )
          .toEqual([
            'No budget linked',
            'Apparatus Maintenance — $8,000.00 remaining',
            'Supplies — $4,200.00 remaining',
            'Training — $6,500.00 remaining',
          ]);
        await settle(page);
      }
    );

    const title = main.getByRole('textbox', { name: /^Title/ });
    const amount = main.getByRole('spinbutton', { name: /^Estimated Amount/ });
    const budget = main.getByRole('combobox', { name: 'Budget', exact: true });
    const panel = main.getByRole('region', { name: 'Who will approve this' });

    await shot('small', async () => {
      await tap(page, title);
      await title.pressSequentially(TITLE, { delay: 30 });
      await expect(title).toHaveValue(TITLE);
      await centre(page, amount);
      await tap(page, amount);
      // The box starts at 0 (the form's default); typing after it reads 0300.
      await expect(amount).toHaveValue('0');
      await amount.press('ControlOrMeta+a');
      await amount.pressSequentially('300', { delay: 90 });
      await expect(amount).toHaveValue('300');
      await page.waitForTimeout(300);
      await amount.blur();
      // The autosave's create, once title, year and amount are all there.
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        title: TITLE,
        estimatedAmount: '300.00',
        priority: 'medium',
        fiscalYearId: f.fyId,
      });
      await centre(page, budget);
      await choose(page, budget, SUPPLIES_LINE);
      await expect(panel).toHaveText(panelText('Everyday Purchases', 'Lieutenant review', 'Lieutenant'));
      await centre(page, panel);
      expect(state.previews.at(-1)).toBe(`purchase_request 300.00 ${SUPPLIES_LINE}`);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual(updateBody('300.00', SUPPLIES_LINE));
    });

    await shot('large', async () => {
      await centre(page, amount);
      await tap(page, amount);
      await amount.press('ControlOrMeta+a');
      await amount.pressSequentially('3200', { delay: 100 });
      await expect(amount).toHaveValue('3200');
      await expect(panel).toHaveText(panelText('Large Purchases', 'Chief approval', 'Fire Chief'));
      // Long enough to read the figure before the screen moves to the panel,
      // which is too far below the amount to frame both on a phone.
      await page.waitForTimeout(600);
      await amount.blur();
      await centre(page, panel);
      expect(state.previews.at(-1)).toBe(`purchase_request 3200.00 ${SUPPLIES_LINE}`);
      await expect.poll(() => state.puts.length).toBe(2);
      expect(state.puts[1]).toEqual(updateBody('3200.00', SUPPLIES_LINE));
    });

    await shot('category', async () => {
      await centre(page, budget);
      await page.waitForTimeout(400);
      await choose(page, budget, TRAINING_LINE);
      await expect(panel).toHaveText(panelText('Training Purchases', 'Training officer review', 'Training Officer'));
      await centre(page, panel);
      expect(state.previews.at(-1)).toBe(`purchase_request 3200.00 ${TRAINING_LINE}`);
      await expect.poll(() => state.puts.length).toBe(3);
      expect(state.puts[2]).toEqual(updateBody('3200.00', TRAINING_LINE));
      await expect(main.getByText('Draft saved at 10:00 AM', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Save draft' })).toBeVisible();
    });
  });

  // The rules the panel followed, checked on the stand-in directly: an
  // amount on a range's edge is in it, and a request with no line skips the
  // category chain.
  expect(routePreview('purchase_request', '2500.00', SUPPLIES_LINE).chainName).toBe('Large Purchases');
  expect(routePreview('purchase_request', '2499.99', SUPPLIES_LINE).chainName).toBe('Everyday Purchases');
  expect(routePreview('purchase_request', '300.00', null).chainName).toBe('Everyday Purchases');
  expect(routePreview('purchase_request', '300.00', TRAINING_LINE).chainName).toBe('Training Purchases');
  expect(routePreview('expense_report', '3200.00', TRAINING_LINE).chainName).toBe('Expense Report Approval');
  expect(routePreview('check_request', '3200.00', SUPPLIES_LINE).manual).toBe(true);

  // Only the draft's autosave wrote; nothing was submitted.
  expect(state.writes).toEqual([
    'POST /api/v1/finance/purchase-requests',
    `PUT /api/v1/finance/purchase-requests/${PR_ID}`,
    `PUT /api/v1/finance/purchase-requests/${PR_ID}`,
    `PUT /api/v1/finance/purchase-requests/${PR_ID}`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
