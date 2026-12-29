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
 * Short 8IS — "Creating an Approval Chain", on a phone, as the Treasurer
 * (finance.view, finance.approve, finance.configure_approvals,
 * finance.request): the route and every chain write need
 * finance.configure_approvals.
 *
 * Finance › Settings › Approval Chains lists the department's default
 * purchase chain, "Everyday Purchase Approval" (Lieutenant review, then
 * Treasurer review). New Chain opens the page's own "New Approval Chain"
 * form: Name and Description are typed, Applies To stays Purchase Requests,
 * Budget Category stays "Any category", Min Amount ($) is 2500 and Max Amount
 * ($) is left blank, under the range hint. Create Chain sends the chain; the
 * toast "Approval chain created", and the store appends the card "Large
 * Purchase Approval" — "Purchase Requests | Min: $2,500", "0 steps". Expanded
 * it reads "No steps yet. Requests routed to this chain get no approval
 * steps." Add step opens ApprovalStepDialog ("Add step"): Step name "Chief
 * approval", Step type Approval, Approver type Position, Position "Fire
 * Chief"; Add step sends it as step 1, the toast "Step added", and the
 * re-read list shows "Position: Fire Chief". Dual approval is off, so the
 * Chief's step is the whole route for those requests.
 *
 * The stand-in server applies ApprovalChainCreate (name 1–200 characters,
 * applies_to one of the four types, amounts ≥ 0 with two decimals, minimum
 * not above maximum) and create_approval_chain (category in the org), and
 * ApprovalChainStepCreate plus add_chain_step's _validate_step_approver (a
 * position step needs an existing position slug). It answers 201 with the
 * camelCase ApprovalChainResponse / ApprovalChainStepResponse, lists chains
 * by name as list_approval_chains does, and reports approver coverage as
 * get_approver_coverage does for position steps.
 *
 * Asserted: exactly two writes — POST /finance/approval-chains and POST
 * /finance/approval-chains/{id}/steps — with exactly the bodies the page
 * sends; the toasts; the card's summary before and after the step; no GET is
 * left unmocked. Every name and figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const EXISTING_ID = 'c0000000-0000-4000-8000-000000000901';
const NEW_ID = 'c0000000-0000-4000-8000-000000000902';
const NEW_STEP_ID = 's0000000-0000-4000-8000-000000000921';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.approve', 'finance.configure_approvals', 'finance.request'];
const APPLIES_TO = ['purchase_request', 'expense_report', 'check_request', 'reimbursement_request'];

/** Positions in the department, and how many active members hold each. */
const POSITIONS = [
  { id: 'r-lieutenant', name: 'Lieutenant', slug: 'lieutenant', activeHolders: 2 },
  { id: 'r-captain', name: 'Captain', slug: 'captain', activeHolders: 1 },
  { id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer', activeHolders: 1 },
  { id: 'r-chief', name: 'Fire Chief', slug: 'fire_chief', activeHolders: 1 },
];

const MEMBERS = [
  { id: TEST_USER.id, username: TEST_USER.username, first_name: 'Alex', last_name: 'Tester', status: 'active' },
  { id: 'u-pnakamura', username: 'pnakamura', first_name: 'Priya', last_name: 'Nakamura', status: 'active' },
  { id: 'u-ocalloway', username: 'ocalloway', first_name: 'Owen', last_name: 'Calloway', status: 'active' },
];

const CATEGORIES = [
  { id: 'cat-apparatus', name: 'Apparatus Maintenance' },
  { id: 'cat-station-supplies', name: 'Station Supplies' },
  { id: 'cat-turnout-gear', name: 'Turnout Gear' },
];

interface StoredStep {
  id: string;
  stepOrder: number;
  name: string;
  stepType: string;
  approverType: string | null;
  approverValue: string | null;
  allowSelfApproval: boolean;
  autoApproveUnder: string | null;
  createdAt: string;
}

interface StoredChain {
  id: string;
  name: string;
  description: string | null;
  appliesTo: string;
  minAmount: string | null;
  maxAmount: string | null;
  budgetCategoryId: string | null;
  isDefault: boolean;
  createdAt: string;
  steps: StoredStep[];
}

const state = {
  chains: [] as StoredChain[],
  posts: [] as { path: string; body: unknown }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  return {
    now: zoned(today, 10, 0),
    old: zoned(zoneDay(-200), 9, 0).toISOString(),
    created: zoned(today, 10, 1).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const stepRow = (chainId: string, s: StoredStep) => ({
  id: s.id,
  chainId,
  stepOrder: s.stepOrder,
  name: s.name,
  stepType: s.stepType,
  approverType: s.approverType,
  approverValue: s.approverValue,
  notificationEmails: null,
  emailTemplateId: null,
  allowSelfApproval: s.allowSelfApproval,
  autoApproveUnder: s.autoApproveUnder,
  required: true,
  createdAt: s.createdAt,
});

/** ApprovalChainResponse. */
const chainRow = (c: StoredChain) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: c.description,
  appliesTo: c.appliesTo,
  minAmount: c.minAmount,
  maxAmount: c.maxAmount,
  budgetCategoryId: c.budgetCategoryId,
  isDefault: c.isDefault,
  isActive: true,
  createdBy: TEST_USER.id,
  createdAt: c.createdAt,
  updatedAt: c.createdAt,
  steps: c.steps.map((s) => stepRow(c.id, s)),
});

/** FinanceService.get_approver_coverage, for position steps. */
function coverage() {
  return state.chains.flatMap((c) =>
    c.steps
      .filter((s) => s.stepType === 'approval')
      .map((s) => {
        const position = POSITIONS.find((p) => p.slug === s.approverValue);
        const eligible = position?.activeHolders ?? 0;
        const problem = !s.approverValue ? 'no_value' : !position ? 'not_found' : eligible ? null : 'no_active_members';
        return {
          chainId: c.id,
          chainName: c.name,
          chainIsActive: true,
          stepId: s.id,
          stepName: s.name,
          stepOrder: s.stepOrder,
          approverType: s.approverType,
          approverValue: s.approverValue,
          assigneeLabel: position?.name ?? s.approverValue ?? 'Any finance approver',
          eligibleActiveCount: eligible,
          problem,
          pendingRequestCount: 0,
        };
      })
  );
}

/** FinanceSettingsResponse: the cards above the chains only read it. Dual approval is off. */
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

type Detail = { loc: string[]; msg: string; type: string }[];

/** A Decimal(ge=0, max_digits=12, decimal_places=2) field, as pydantic reads it; `undefined` when absent or null. */
function money(body: Record<string, unknown>, field: string, detail: Detail): string | null | undefined {
  const camel = field.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
  const raw = body[field] ?? body[camel];
  if (raw === undefined || raw === null) return undefined;
  const text = String(raw).trim();
  // Twelve digits, two of them after the point: at most ten before it.
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text.replace(/^0+(?=\d)/, ''))) {
    detail.push({ loc: ['body', field], msg: 'Input should be a valid decimal', type: 'decimal_parsing' });
    return null;
  }
  return Number(text).toFixed(2);
}

/** POST /finance/approval-chains: ApprovalChainCreate, then create_approval_chain. */
function createChain(f: Fixtures, body: Record<string, unknown>): { status: number; body: unknown } {
  const detail: Detail = [];
  const name = body.name;
  if (typeof name !== 'string') detail.push({ loc: ['body', 'name'], msg: 'Field required', type: 'missing' });
  else if (name.length < 1 || name.length > 200) {
    detail.push({
      loc: ['body', 'name'],
      msg: 'String should have between 1 and 200 characters',
      type: 'string_too_short',
    });
  }
  const appliesTo = body.applies_to ?? body.appliesTo;
  if (typeof appliesTo !== 'string' || !APPLIES_TO.includes(appliesTo)) {
    detail.push({ loc: ['body', 'applies_to'], msg: 'Value error, invalid applies_to', type: 'value_error' });
  }
  const min = money(body, 'min_amount', detail);
  const max = money(body, 'max_amount', detail);
  if (detail.length === 0 && min && max && Number(min) > Number(max)) {
    detail.push({
      loc: ['body'],
      msg: 'Value error, The minimum amount cannot be above the maximum amount',
      type: 'value_error',
    });
  }
  if (detail.length > 0) return { status: 422, body: { detail } };
  const categoryId = (body.budget_category_id ?? body.budgetCategoryId ?? null) as string | null;
  if (categoryId && !CATEGORIES.some((c) => c.id === categoryId)) {
    return { status: 400, body: { detail: 'Budget category not found' } };
  }
  const chain: StoredChain = {
    id: NEW_ID,
    name: String(name),
    description: typeof body.description === 'string' ? body.description : null,
    appliesTo: String(appliesTo),
    minAmount: min ?? null,
    maxAmount: max ?? null,
    budgetCategoryId: categoryId,
    isDefault: body.is_default === true || body.isDefault === true,
    createdAt: f.created,
    steps: [],
  };
  state.chains.push(chain);
  return { status: 201, body: chainRow(chain) };
}

/** POST /finance/approval-chains/{id}/steps: ApprovalChainStepCreate, then add_chain_step. */
function addStep(chainId: string, body: Record<string, unknown>): { status: number; body: unknown } {
  const chain = state.chains.find((c) => c.id === chainId);
  if (!chain) return { status: 400, body: { detail: 'Approval chain not found' } };
  const detail: Detail = [];
  const order = body.step_order ?? body.stepOrder;
  if (typeof order !== 'number' || !Number.isInteger(order) || order < 1) {
    detail.push({ loc: ['body', 'step_order'], msg: 'Field required', type: 'missing' });
  }
  const name = body.name;
  if (typeof name !== 'string' || name.length < 1 || name.length > 200) {
    detail.push({ loc: ['body', 'name'], msg: 'String should have between 1 and 200 characters', type: 'string' });
  }
  const stepType = String(body.step_type ?? body.stepType ?? 'approval');
  if (!['approval', 'notification'].includes(stepType)) {
    detail.push({ loc: ['body', 'step_type'], msg: 'Value error, invalid step_type', type: 'value_error' });
  }
  const approverType = (body.approver_type ?? body.approverType ?? null) as string | null;
  if (approverType !== null && !['position', 'permission', 'specific_user', 'email'].includes(approverType)) {
    detail.push({ loc: ['body', 'approver_type'], msg: 'Value error, invalid approver_type', type: 'value_error' });
  }
  const auto = money(body, 'auto_approve_under', detail);
  if (detail.length > 0) return { status: 422, body: { detail } };
  const value = String(body.approver_value ?? body.approverValue ?? '').trim();
  if (stepType === 'approval' && approverType === 'position') {
    if (!value) {
      return {
        status: 400,
        body: { detail: 'Approver value is required: choose a position for this approval step.' },
      };
    }
    if (!POSITIONS.some((p) => p.slug === value.toLowerCase())) {
      return { status: 400, body: { detail: `Approver value: no position '${value}' exists in this department.` } };
    }
  }
  const step: StoredStep = {
    id: NEW_STEP_ID,
    stepOrder: Number(order),
    name: String(name),
    stepType,
    approverType,
    approverValue: value || null,
    allowSelfApproval: body.allow_self_approval === true || body.allowSelfApproval === true,
    autoApproveUnder: auto ?? null,
    createdAt: zoned(zoneDay(0), 10, 2).toISOString(),
  };
  chain.steps.push(step);
  return { status: 201, body: stepRow(chain.id, step) };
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
      const req = route.request();
      if (req.method() === 'GET') {
        // list_approval_chains: by name (the database's case-insensitive collation), then id.
        const rows = [...state.chains].sort(
          (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)
        );
        return json(route, rows.map(chainRow));
      }
      if (req.method() !== 'POST') return route.fallback();
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.posts.push({ path: new URL(req.url()).pathname, body });
      const outcome = createChain(f, body);
      return json(route, outcome.body, outcome.status);
    }
  );
  await page.route(
    (url) => /^\/api\/v1\/finance\/approval-chains\/[^/]+\/steps$/.test(url.pathname),
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const path = new URL(req.url()).pathname;
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.posts.push({ path, body });
      const outcome = addStep(path.split('/')[5] ?? '', body);
      return json(route, outcome.body, outcome.status);
    }
  );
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
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8is-approval-chain', async ({ page }) => {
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
  const step = (id: string, order: number, name: string, slug: string): StoredStep => ({
    id,
    stepOrder: order,
    name,
    stepType: 'approval',
    approverType: 'position',
    approverValue: slug,
    allowSelfApproval: false,
    autoApproveUnder: null,
    createdAt: f.old,
  });
  state.chains = [
    {
      id: EXISTING_ID,
      name: 'Everyday Purchase Approval',
      description: 'Every purchase request: a lieutenant first, then the Treasurer.',
      appliesTo: 'purchase_request',
      minAmount: null,
      maxAmount: null,
      budgetCategoryId: null,
      isDefault: true,
      createdAt: f.old,
      steps: [
        step('s0000000-0000-4000-8000-000000000911', 1, 'Lieutenant review', 'lieutenant'),
        step('s0000000-0000-4000-8000-000000000912', 2, 'Treasurer review', 'treasurer'),
      ],
    },
  ];
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/settings/approval-chains');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  await main.getByRole('heading', { name: 'Approval Chains', exact: true }).waitFor();
  const existingToggle = main.getByRole('button', { name: /^Everyday Purchase Approval/ });
  await existingToggle.waitFor();
  await expect(existingToggle).toContainText('Default');
  await settle(page);

  const name = 'Large Purchase Approval';
  const description = 'Purchases of $2,500 or more go to the Chief.';
  const formHeading = main.getByRole('heading', { name: 'New Approval Chain', exact: true });
  const nameBox = main.getByLabel('Name *');
  const descriptionBox = main.getByLabel('Description', { exact: true });
  const appliesTo = main.getByLabel('Applies To *');
  const category = main.getByLabel('Budget Category (optional)');
  const minBox = main.getByLabel('Min Amount ($)');
  const maxBox = main.getByLabel('Max Amount ($)');
  const rangeHint = main.getByText(
    'Both ends are included. An amount that fits two chains goes to the one with the higher minimum.',
    { exact: true }
  );
  const defaultBox = main.getByRole('checkbox', {
    name: 'Default chain (preferred when no more specific chain matches)',
  });
  const newToggle = main.getByRole('button', { name: new RegExp(`^${name}`) });
  const newCard = main.locator('div.card').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`) }) });
  const dialog = page.getByRole('dialog', { name: 'Add step' });

  await recordShots(page, '8is-approval-chain', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2200);
      await tap(page, main.getByRole('button', { name: 'New Chain', exact: true }));
      await formHeading.waitFor();
      await centre(page, formHeading);
      await page.waitForTimeout(400);
    });

    await shot('name', async () => {
      await tap(page, nameBox);
      await nameBox.pressSequentially(name, { delay: 60 });
      await page.waitForTimeout(300);
      await tap(page, descriptionBox);
      await descriptionBox.pressSequentially(description, { delay: 45 });
      await page.waitForTimeout(300);
      await expect(appliesTo).toHaveValue('purchase_request');
      await expect(appliesTo.locator('option:checked')).toHaveText('Purchase Requests');
      await expect(category.locator('option:checked')).toHaveText('Any category');
      await expect(category.locator('option')).toHaveText([
        'Any category',
        'Apparatus Maintenance',
        'Station Supplies',
        'Turnout Gear',
      ]);
      await centre(page, appliesTo);
      await page.waitForTimeout(600);
    });

    await shot('range', async () => {
      await tap(page, minBox);
      await minBox.pressSequentially('2500', { delay: 90 });
      await expect(maxBox).toHaveValue('');
      await expect(maxBox).toHaveAttribute('placeholder', 'No limit');
      await expect(defaultBox).not.toBeChecked();
      await centre(page, rangeHint);
      await page.waitForTimeout(800);
    });

    await shot('create', async () => {
      await tap(page, main.getByRole('button', { name: 'Create Chain', exact: true }));
      await expect(toast).toHaveText('Approval chain created');
      await expect(formHeading).toBeHidden();
      expect(state.posts).toEqual([
        {
          path: '/api/v1/finance/approval-chains',
          body: {
            name,
            description,
            applies_to: 'purchase_request',
            min_amount: '2500',
            is_default: false,
          },
        },
      ]);
      await expect(newToggle).toContainText('Purchase Requests');
      await expect(newToggle).toContainText('Min: $2,500');
      await expect(newToggle).not.toContainText('Max:');
      await expect(newToggle).not.toContainText('Default');
      await expect(newCard.getByText('0 steps', { exact: true })).toBeVisible();
      await centre(page, newCard);
      await page.waitForTimeout(800);
    });

    await shot('step', async () => {
      await tap(page, newToggle);
      await expect(newToggle).toHaveAttribute('aria-expanded', 'true');
      await expect(newCard.getByText(description, { exact: true })).toBeVisible();
      await expect(
        newCard.getByText('No steps yet. Requests routed to this chain get no approval steps.', { exact: true })
      ).toBeVisible();
      await page.waitForTimeout(700);
      await tap(page, newCard.getByRole('button', { name: 'Add step', exact: true }));
      await dialog.waitFor();
      const stepName = dialog.getByLabel('Step name');
      await tap(page, stepName);
      await stepName.pressSequentially('Chief approval', { delay: 60 });
      await expect(dialog.getByLabel('Step type')).toHaveValue('approval');
      await page.waitForTimeout(400);
      await choose(page, dialog.getByLabel('Approver type'), 'position');
      const position = dialog.getByLabel('Position', { exact: true });
      await position.waitFor();
      await page.waitForTimeout(500);
      await choose(page, position, 'fire_chief');
      await expect(position.locator('option:checked')).toHaveText('Fire Chief');
      await expect(dialog.getByLabel('Auto-approve under ($)')).toHaveValue('');
      await page.waitForTimeout(600);
    });

    await shot('added', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Add step', exact: true }));
      await expect(toast.filter({ hasText: 'Step added' })).toHaveCount(1);
      await expect(dialog).toBeHidden();
      expect(state.posts).toHaveLength(2);
      expect(state.posts[1]).toEqual({
        path: `/api/v1/finance/approval-chains/${NEW_ID}/steps`,
        body: {
          step_order: 1,
          name: 'Chief approval',
          step_type: 'approval',
          approver_type: 'position',
          approver_value: 'fire_chief',
          allow_self_approval: false,
        },
      });
      const steps = main.getByRole('list', { name: `Steps in ${name}` });
      const row = steps.getByRole('listitem');
      await expect(row).toHaveCount(1);
      await expect(row.getByText('Chief approval', { exact: true })).toBeVisible();
      await expect(row.getByText('Approval', { exact: true })).toBeVisible();
      await expect(row.getByText('Position: Fire Chief', { exact: true })).toBeVisible();
      await expect(row.getByText('No active member can act on this step')).toHaveCount(0);
      await expect(newCard.getByText('1 step', { exact: true })).toBeVisible();
      // The list re-read by name keeps the existing chain first.
      await expect(main.locator('button[aria-expanded] h3')).toHaveText(['Everyday Purchase Approval', name]);
      await centre(page, row);
      await page.waitForTimeout(2200);
    });
  });

  // The chain and its one step, and nothing else.
  expect(state.writes).toEqual([
    'POST /api/v1/finance/approval-chains',
    `POST /api/v1/finance/approval-chains/${NEW_ID}/steps`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
