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
 * Short 8KJ — "Adding Steps to an Approval Chain", on a phone, as the
 * Treasurer (finance.view, finance.approve, finance.configure_approvals,
 * finance.request): the route and every chain and step write need
 * finance.configure_approvals.
 *
 * Finance › Settings › Approval Chains lists the department's default
 * "Everyday Purchase Approval" and "Large Purchase Approval" (from $2,500),
 * whose one step is "Chief approval" (Position: Fire Chief). Tapping the
 * chain expands it. Add step opens ApprovalStepDialog ("Add step"): Step name
 * "Board notice"; with Step type Approval the dialog shows Approver type
 * (None) and Auto-approve under ($); switched to Notification, those go and
 * the hint says the step is marked sent on the request's approval timeline,
 * does not hold the request up and does not send an email. Add step sends it
 * as step 2 ("Step added"). Move Board notice up renumbers both steps
 * (renumberSteps: one PUT per step whose order changes). The chain's pencil
 * opens ApprovalChainEditDialog ("Edit chain": Name, Description, Active with
 * its hint); the description is rewritten and Save chain sends the three
 * fields ("Chain saved").
 *
 * The stand-in server applies ApprovalChainStepCreate / ApprovalChainStepUpdate
 * and add_chain_step / update_chain_step (_validate_step_approver skips a
 * notification step, and an update that touches no approver field),
 * ApprovalChainUpdate and update_approval_chain (name 1–200 characters, the
 * range check against the stored ends, category in the org). It answers with
 * the camelCase responses, lists chains by name as list_approval_chains does,
 * and reports approver coverage for approval steps only, as
 * get_approver_coverage does.
 *
 * Asserted: exactly four writes — the step POST, the two step PUTs and the
 * chain PUT — with exactly the bodies the page sends; the toasts; the step
 * order before and after the move; no GET is left unmocked. Every name and
 * figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const DEFAULT_ID = 'c0000000-0000-4000-8000-000000000931';
const LARGE_ID = 'c0000000-0000-4000-8000-000000000932';
const CHIEF_STEP_ID = 's0000000-0000-4000-8000-000000000943';
const NEW_STEP_ID = 's0000000-0000-4000-8000-000000000944';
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
  { id: 'u-mvalverde', username: 'mvalverde', first_name: 'Marisol', last_name: 'Valverde', status: 'active' },
  { id: 'u-tbrennick', username: 'tbrennick', first_name: 'Tobias', last_name: 'Brennick', status: 'active' },
];

const CATEGORIES = [
  { id: 'cat-apparatus', name: 'Apparatus Maintenance' },
  { id: 'cat-station-supplies', name: 'Station Supplies' },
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
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  steps: StoredStep[];
}

const state = {
  chains: [] as StoredChain[],
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  return {
    now: zoned(today, 10, 0),
    old: zoned(zoneDay(-120), 9, 0).toISOString(),
    added: zoned(today, 10, 1).toISOString(),
    edited: zoned(today, 10, 2).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** ApprovalChainStepResponse. */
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
  isActive: c.isActive,
  createdBy: TEST_USER.id,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
  steps: c.steps.map((s) => stepRow(c.id, s)),
});

/** FinanceService.get_approver_coverage: approval steps only, here all naming a position. */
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
          chainIsActive: c.isActive,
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
type Outcome = { status: number; body: unknown };

/** A request field under its snake_case name or its camelCase alias (populate_by_name). */
function field(body: Record<string, unknown>, name: string): unknown {
  const camel = name.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
  return name in body ? body[name] : body[camel];
}

/** A Decimal(ge=0, max_digits=12, decimal_places=2) field; `undefined` when absent, `null` when sent as null. */
function money(body: Record<string, unknown>, name: string, detail: Detail): string | null | undefined {
  const raw = field(body, name);
  if (raw === undefined || raw === null) return raw;
  const text = String(raw).trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text.replace(/^0+(?=\d)/, ''))) {
    detail.push({ loc: ['body', name], msg: 'Input should be a valid decimal', type: 'decimal_parsing' });
    return null;
  }
  return Number(text).toFixed(2);
}

function checkName(value: unknown, required: boolean, detail: Detail) {
  if (value === undefined && !required) return;
  if (typeof value !== 'string') {
    detail.push({ loc: ['body', 'name'], msg: 'Field required', type: 'missing' });
  } else if (value.length < 1 || value.length > 200) {
    detail.push({ loc: ['body', 'name'], msg: 'String should have between 1 and 200 characters', type: 'string' });
  }
}

/** The step schemas' enum checks and step_order bound. */
function checkStepFields(body: Record<string, unknown>, create: boolean, detail: Detail) {
  const order = field(body, 'step_order');
  if (order !== undefined || create) {
    if (typeof order !== 'number' || !Number.isInteger(order) || order < 1) {
      detail.push({ loc: ['body', 'step_order'], msg: 'Input should be greater than or equal to 1', type: 'int' });
    }
  }
  checkName(field(body, 'name'), create, detail);
  const stepType = field(body, 'step_type');
  if (stepType !== undefined && stepType !== null && !['approval', 'notification'].includes(String(stepType))) {
    detail.push({ loc: ['body', 'step_type'], msg: 'Value error, invalid step_type', type: 'value_error' });
  }
  const approverType = field(body, 'approver_type');
  if (
    approverType !== undefined &&
    approverType !== null &&
    !['position', 'permission', 'specific_user', 'email'].includes(String(approverType))
  ) {
    detail.push({ loc: ['body', 'approver_type'], msg: 'Value error, invalid approver_type', type: 'value_error' });
  }
}

/** _validate_step_approver, for the position steps this department uses. */
function approverRefusal(step: StoredStep): string | null {
  if (step.stepType === 'notification' || step.approverType === null) return null;
  const value = (step.approverValue ?? '').trim();
  if (!value) return 'Approver value is required: choose a position for this approval step.';
  if (step.approverType === 'position' && !POSITIONS.some((p) => p.slug === value.toLowerCase())) {
    return `Approver value: no position '${value}' exists in this department.`;
  }
  return null;
}

/** POST /finance/approval-chains/{id}/steps: ApprovalChainStepCreate, then add_chain_step. */
function addStep(chainId: string, body: Record<string, unknown>, f: Fixtures): Outcome {
  const detail: Detail = [];
  checkStepFields(body, true, detail);
  const auto = money(body, 'auto_approve_under', detail);
  if (detail.length > 0) return { status: 422, body: { detail } };
  const chain = state.chains.find((c) => c.id === chainId);
  if (!chain) return { status: 400, body: { detail: 'Approval chain not found' } };
  const approverValue = field(body, 'approver_value');
  const step: StoredStep = {
    id: NEW_STEP_ID,
    stepOrder: Number(field(body, 'step_order')),
    name: String(field(body, 'name')),
    stepType: String(field(body, 'step_type') ?? 'approval'),
    approverType: (field(body, 'approver_type') ?? null) as string | null,
    approverValue: typeof approverValue === 'string' ? approverValue.trim() || null : null,
    allowSelfApproval: field(body, 'allow_self_approval') === true,
    autoApproveUnder: auto ?? null,
    createdAt: f.added,
  };
  const refusal = approverRefusal(step);
  if (refusal) return { status: 400, body: { detail: refusal } };
  chain.steps.push(step);
  return { status: 201, body: stepRow(chain.id, step) };
}

/** PUT /finance/approval-chains/{id}/steps/{stepId}: ApprovalChainStepUpdate (exclude_unset), then update_chain_step. */
function updateStep(chainId: string, stepId: string, body: Record<string, unknown>): Outcome {
  const detail: Detail = [];
  checkStepFields(body, false, detail);
  const auto = money(body, 'auto_approve_under', detail);
  if (detail.length > 0) return { status: 422, body: { detail } };
  const chain = state.chains.find((c) => c.id === chainId);
  if (!chain) return { status: 400, body: { detail: 'Approval chain not found' } };
  const step = chain.steps.find((s) => s.id === stepId);
  if (!step) return { status: 400, body: { detail: 'Approval chain step not found' } };
  const next: StoredStep = { ...step };
  const order = field(body, 'step_order');
  if (order !== undefined) next.stepOrder = Number(order);
  const name = field(body, 'name');
  if (name !== undefined) next.name = String(name);
  const stepType = field(body, 'step_type');
  if (stepType !== undefined && stepType !== null) next.stepType = String(stepType);
  const approverType = field(body, 'approver_type');
  if (approverType !== undefined) next.approverType = approverType as string | null;
  const approverValue = field(body, 'approver_value');
  if (approverValue !== undefined) {
    next.approverValue = typeof approverValue === 'string' ? approverValue.trim() || null : null;
  }
  const self = field(body, 'allow_self_approval');
  if (self !== undefined) next.allowSelfApproval = self === true;
  if (auto !== undefined) next.autoApproveUnder = auto;
  // Only a write that touches the approver, or the step type, is checked.
  const touched = ['approver_type', 'approver_value', 'step_type'].some((k) => field(body, k) !== undefined);
  const refusal = touched ? approverRefusal(next) : null;
  if (refusal) return { status: 400, body: { detail: refusal } };
  Object.assign(step, next);
  return { status: 200, body: stepRow(chain.id, step) };
}

/** PUT /finance/approval-chains/{id}: ApprovalChainUpdate (exclude_unset), then update_approval_chain. */
function updateChain(chainId: string, body: Record<string, unknown>, f: Fixtures): Outcome {
  const detail: Detail = [];
  checkName(field(body, 'name'), false, detail);
  const appliesTo = field(body, 'applies_to');
  if (appliesTo !== undefined && appliesTo !== null && !APPLIES_TO.includes(String(appliesTo))) {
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
  const categoryId = field(body, 'budget_category_id');
  if (typeof categoryId === 'string' && categoryId && !CATEGORIES.some((c) => c.id === categoryId)) {
    return { status: 400, body: { detail: 'Budget category not found' } };
  }
  const chain = state.chains.find((c) => c.id === chainId);
  if (!chain) return { status: 400, body: { detail: 'Approval chain not found' } };
  const newMin = min !== undefined ? min : chain.minAmount;
  const newMax = max !== undefined ? max : chain.maxAmount;
  if (newMin !== null && newMax !== null && Number(newMin) > Number(newMax)) {
    return { status: 400, body: { detail: 'The minimum amount cannot be above the maximum amount' } };
  }
  const name = field(body, 'name');
  if (name !== undefined) chain.name = String(name);
  const description = field(body, 'description');
  if (description !== undefined) chain.description = description as string | null;
  if (appliesTo !== undefined && appliesTo !== null) chain.appliesTo = String(appliesTo);
  if (min !== undefined) chain.minAmount = min;
  if (max !== undefined) chain.maxAmount = max;
  if (categoryId !== undefined) chain.budgetCategoryId = categoryId as string | null;
  const isDefault = field(body, 'is_default');
  if (typeof isDefault === 'boolean') chain.isDefault = isDefault;
  const isActive = field(body, 'is_active');
  if (typeof isActive === 'boolean') chain.isActive = isActive;
  chain.updatedAt = f.edited;
  return { status: 200, body: chainRow(chain) };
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
      // list_approval_chains: by name (the database's case-insensitive collation), then id.
      const rows = [...state.chains].sort(
        (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)
      );
      return json(route, rows.map(chainRow));
    }
  );
  await page.route(
    (url) => /^\/api\/v1\/finance\/approval-chains\/[^/]+(\/steps(\/[^/]+)?)?$/.test(url.pathname),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const [, , , , , chainId = '', steps, stepId] = path.split('/');
      if (req.method() === 'GET') return route.fallback();
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.writes.push({ method: req.method(), path, body });
      let outcome: Outcome;
      if (req.method() === 'POST' && steps === 'steps' && !stepId) outcome = addStep(chainId, body, f);
      else if (req.method() === 'PUT' && steps === 'steps' && stepId) outcome = updateStep(chainId, stepId, body);
      else if (req.method() === 'PUT' && !steps) outcome = updateChain(chainId, body, f);
      else outcome = { status: 405, body: { detail: 'Method Not Allowed' } };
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

test('capture 8kj-chain-steps', async ({ page }) => {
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
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') sent.push(`${r.method()} ${new URL(r.url()).pathname}`);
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
  const chain = (c: Omit<StoredChain, 'createdAt' | 'updatedAt' | 'isActive' | 'budgetCategoryId' | 'maxAmount'>) => ({
    ...c,
    maxAmount: null,
    budgetCategoryId: null,
    isActive: true,
    createdAt: f.old,
    updatedAt: f.old,
  });
  const name = 'Large Purchase Approval';
  const oldDescription = 'Purchases of $2,500 or more go to the Chief.';
  const newDescription = 'Purchases of $2,500 or more: the Board is told, then the Chief decides.';
  state.chains = [
    chain({
      id: DEFAULT_ID,
      name: 'Everyday Purchase Approval',
      description: 'Every purchase request: a lieutenant first, then the Treasurer.',
      appliesTo: 'purchase_request',
      minAmount: null,
      isDefault: true,
      steps: [
        step('s0000000-0000-4000-8000-000000000941', 1, 'Lieutenant review', 'lieutenant'),
        step('s0000000-0000-4000-8000-000000000942', 2, 'Treasurer review', 'treasurer'),
      ],
    }),
    chain({
      id: LARGE_ID,
      name,
      description: oldDescription,
      appliesTo: 'purchase_request',
      minAmount: '2500.00',
      isDefault: false,
      steps: [step(CHIEF_STEP_ID, 1, 'Chief approval', 'fire_chief')],
    }),
  ];
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/settings/approval-chains');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  await main.getByRole('heading', { name: 'Approval Chains', exact: true }).waitFor();
  const toggle = main.getByRole('button', { name: new RegExp(`^${name}`) });
  await toggle.waitFor();
  await expect(toggle).toContainText('Purchase Requests');
  await expect(toggle).toContainText('Min: $2,500');
  const card = main.locator('div.card').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`) }) });
  const steps = main.getByRole('list', { name: `Steps in ${name}` });
  const rows = steps.getByRole('listitem');
  const stepDialog = page.getByRole('dialog', { name: 'Add step' });
  const chainDialog = page.getByRole('dialog', { name: 'Edit chain' });
  const notificationHint =
    'Marked as sent on the request’s approval timeline when the request reaches it, and does not hold the request up. It does not send an email.';
  const activeHint =
    'Only active chains are used for newly submitted requests. Turning a chain off does not change requests already going through it.';
  await settle(page);

  await recordShots(page, '8kj-chain-steps', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, card);
      await page.waitForTimeout(500);
      await tap(page, toggle);
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(card.getByText(oldDescription, { exact: true })).toBeVisible();
      await expect(rows).toHaveCount(1);
      await expect(rows.first().getByText('Chief approval', { exact: true })).toBeVisible();
      await expect(rows.first().getByText('Position: Fire Chief', { exact: true })).toBeVisible();
      await expect(card.getByText('1 step', { exact: true })).toBeVisible();
      await centre(page, steps);
      await page.waitForTimeout(600);
    });

    await shot('add', async () => {
      await tap(page, card.getByRole('button', { name: 'Add step', exact: true }));
      await stepDialog.waitFor();
      const stepName = stepDialog.getByLabel('Step name');
      await tap(page, stepName);
      await stepName.pressSequentially('Board notice', { delay: 60 });
      const stepType = stepDialog.getByLabel('Step type');
      await expect(stepType).toHaveValue('approval');
      await expect(
        stepDialog.getByText('The request waits here until someone approves or denies it.', { exact: true })
      ).toBeVisible();
      const approverType = stepDialog.getByLabel('Approver type');
      await expect(approverType.locator('option:checked')).toHaveText('None');
      await expect(approverType.locator('option')).toHaveText([
        'None',
        'Position',
        'Permission',
        'Specific member',
        'Email',
      ]);
      await page.waitForTimeout(500);
      const auto = stepDialog.getByLabel('Auto-approve under ($)');
      await expect(auto).toHaveValue('');
      await centre(page, auto);
      await page.waitForTimeout(900);
    });

    await shot('notify', async () => {
      const stepType = stepDialog.getByLabel('Step type');
      await centre(page, stepType);
      await page.waitForTimeout(300);
      await choose(page, stepType, 'notification');
      await expect(stepType.locator('option:checked')).toHaveText('Notification');
      await expect(stepDialog.getByText(notificationHint, { exact: true })).toBeVisible();
      await expect(stepDialog.getByLabel('Approver type')).toHaveCount(0);
      await expect(stepDialog.getByLabel('Auto-approve under ($)')).toHaveCount(0);
      await page.waitForTimeout(800);
    });

    await shot('added', async () => {
      await tap(page, stepDialog.getByRole('button', { name: 'Add step', exact: true }));
      await expect(toast.filter({ hasText: 'Step added' })).toHaveCount(1);
      await expect(stepDialog).toBeHidden();
      expect(state.writes).toEqual([
        {
          method: 'POST',
          path: `/api/v1/finance/approval-chains/${LARGE_ID}/steps`,
          body: { step_order: 2, name: 'Board notice', step_type: 'notification', allow_self_approval: false },
        },
      ]);
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(1).getByText('Board notice', { exact: true })).toBeVisible();
      await expect(rows.nth(1).getByText('Notification', { exact: true })).toBeVisible();
      await expect(card.getByText('2 steps', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Move Board notice down' })).toBeDisabled();
      await centre(page, rows.nth(1));
      await page.waitForTimeout(600);
    });

    await shot('move', async () => {
      await tap(page, main.getByRole('button', { name: 'Move Board notice up' }));
      await expect(rows.first().getByText('Board notice', { exact: true })).toBeVisible();
      await expect(rows.nth(1).getByText('Chief approval', { exact: true })).toBeVisible();
      expect(state.writes.slice(1)).toEqual([
        {
          method: 'PUT',
          path: `/api/v1/finance/approval-chains/${LARGE_ID}/steps/${NEW_STEP_ID}`,
          body: { step_order: 1 },
        },
        {
          method: 'PUT',
          path: `/api/v1/finance/approval-chains/${LARGE_ID}/steps/${CHIEF_STEP_ID}`,
          body: { step_order: 2 },
        },
      ]);
      await expect(main.getByRole('button', { name: 'Move Board notice up' })).toBeDisabled();
      await expect(main.getByRole('button', { name: 'Move Chief approval down' })).toBeDisabled();
      await centre(page, steps);
      await page.waitForTimeout(900);
    });

    await shot('edit', async () => {
      await tap(page, main.getByRole('button', { name: `Edit chain ${name}` }));
      await chainDialog.waitFor();
      await expect(chainDialog.getByLabel('Name', { exact: true })).toHaveValue(name);
      const description = chainDialog.getByLabel('Description', { exact: true });
      await expect(description).toHaveValue(oldDescription);
      const active = chainDialog.getByRole('checkbox', { name: /^Active/ });
      await expect(active).toBeChecked();
      await expect(chainDialog.getByText(activeHint, { exact: true })).toBeVisible();
      // Routing is fixed at creation: the dialog offers nothing else.
      await expect(chainDialog.getByRole('combobox')).toHaveCount(0);
      await expect(chainDialog.getByRole('checkbox')).toHaveCount(1);
      await page.waitForTimeout(500);
      await tap(page, description);
      await description.fill('');
      await description.pressSequentially(newDescription, { delay: 35 });
      await centre(page, active);
      await page.waitForTimeout(600);
    });

    await shot('saved', async () => {
      await tap(page, chainDialog.getByRole('button', { name: 'Save chain', exact: true }));
      await expect(toast.filter({ hasText: 'Chain saved' })).toHaveCount(1);
      await expect(chainDialog).toBeHidden();
      expect(state.writes.slice(3)).toEqual([
        {
          method: 'PUT',
          path: `/api/v1/finance/approval-chains/${LARGE_ID}`,
          body: { name, description: newDescription, is_active: true },
        },
      ]);
      await expect(card.getByText(newDescription, { exact: true })).toBeVisible();
      await expect(toggle).toContainText('Min: $2,500');
      await expect(toggle).not.toContainText('Inactive');
      await centre(page, card);
      await page.waitForTimeout(2000);
    });
  });

  // The step, its move and the chain's edit, and nothing else.
  expect(sent).toEqual([
    `POST /api/v1/finance/approval-chains/${LARGE_ID}/steps`,
    `PUT /api/v1/finance/approval-chains/${LARGE_ID}/steps/${NEW_STEP_ID}`,
    `PUT /api/v1/finance/approval-chains/${LARGE_ID}/steps/${CHIEF_STEP_ID}`,
    `PUT /api/v1/finance/approval-chains/${LARGE_ID}`,
  ]);
  expect(state.writes).toHaveLength(4);
  expect([...state.unmocked]).toEqual([]);
});
