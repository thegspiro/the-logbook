import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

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
 * Short 8IY — "Setting Up a Reimbursement Type", on a phone, as the Treasurer
 * (finance.view, finance.manage, finance.request): the page and every type
 * write need finance.manage, and its two pickers read the budget categories
 * and approval chains, which need finance.view.
 *
 * Finance › Reimbursement Types (ReimbursementTypesSettingsPage) lists the
 * department's one type, "EMT school". Add type opens ReimbursementTypeDialog
 * ("Add a reimbursement type"): Name "Rescue course", What it covers typed,
 * Offered to members left ticked, Budget category "Training & Certification",
 * Approval chain left on Default; cost lines Tuition (Required) and Books;
 * completion questions "Passed the course" (Yes or no, required) and
 * "Certificate date" (Date, required, Proof); Completion deadline (days) 60;
 * and a payout plan of Enrollment, 50%, Once approved, The vendor, then
 * Certification, 50%, Once completion is verified, The member. Add type sends
 * it; the toast "Request type added", and the re-read list shows the new
 * card: Paid from Training & Certification, Approved by Default chain, Costs
 * Tuition, Books, 0 requests filed. This is the type 8IX's member claims
 * against.
 *
 * The stand-in server applies ReimbursementTypeCreate
 * (backend/app/schemas/reimbursement_request.py: unknown fields refused,
 * labels stripped and non-blank, unique ignoring case, shares above 0 and at
 * most 100 with two decimals adding up to exactly 100, a window of 1–730
 * days, blank description to null) and create_type / _validate_type_refs /
 * _name_taken in reimbursement_request_service.py (the category and the chain
 * must be the department's, the chain one for reimbursement requests, the
 * name not taken ignoring case). It answers 201 with the camelCase
 * ReimbursementTypeResponse holding the stored shapes _type_values writes
 * (snake_case rows, shares as "50.00", gates that are off left out), and
 * lists types by name as list_types does, with request_counts.
 *
 * Asserted: exactly one write, POST /finance/reimbursement-types, with
 * exactly the body the dialog sends; the dialog's defaults; the toast; the new
 * card; no GET is left unmocked. Every name and figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const NEW_ID = 'rt000000-0000-4000-8000-000000000802';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];

const CATEGORIES = [
  { id: 'cat-station-supplies', name: 'Station Supplies' },
  { id: 'cat-training', name: 'Training & Certification' },
  { id: 'cat-turnout-gear', name: 'Turnout Gear' },
];

/** The department's chains: only the reimbursement one may be picked for a type. */
const CHAINS = [
  { id: 'c0000000-0000-4000-8000-000000000811', name: 'Everyday Purchase Approval', appliesTo: 'purchase_request' },
  {
    id: 'c0000000-0000-4000-8000-000000000812',
    name: 'Training Officer Review',
    appliesTo: 'reimbursement_request',
  },
];

interface StoredType {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  budgetCategoryId: string | null;
  approvalChainId: string | null;
  costLines: Record<string, unknown>[];
  preferredVendors: string[];
  documents: Record<string, unknown>[];
  gates: Record<string, unknown>;
  completionQuestions: Record<string, unknown>[];
  payoutStages: Record<string, unknown>[];
  completionWindowDays: number | null;
  requestCount: number;
  createdAt: string;
}

const state = {
  types: [] as StoredType[],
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

/** ApprovalChainResponse; the steps do not matter to this page. */
const chainRow = (f: Fixtures, c: (typeof CHAINS)[number]) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: null,
  appliesTo: c.appliesTo,
  minAmount: null,
  maxAmount: null,
  budgetCategoryId: null,
  isDefault: true,
  isActive: true,
  createdBy: TEST_USER.id,
  createdAt: f.old,
  updatedAt: f.old,
  steps: [],
});

/** ReimbursementTypeResponse, through _type_response. */
const typeRow = (t: StoredType) => ({
  id: t.id,
  name: t.name,
  description: t.description,
  isActive: t.isActive,
  budgetCategoryId: t.budgetCategoryId,
  budgetCategoryName: CATEGORIES.find((c) => c.id === t.budgetCategoryId)?.name ?? null,
  approvalChainId: t.approvalChainId,
  approvalChainName: CHAINS.find((c) => c.id === t.approvalChainId)?.name ?? null,
  costLines: t.costLines,
  preferredVendors: t.preferredVendors,
  documents: t.documents,
  gates: t.gates,
  completionQuestions: t.completionQuestions,
  payoutStages: t.payoutStages,
  completionWindowDays: t.completionWindowDays,
  requestCount: t.requestCount,
  createdAt: t.createdAt,
  updatedAt: t.createdAt,
});

type Detail = { loc: (string | number)[]; msg: string; type: string }[];
type Body = Record<string, unknown>;

const snake = (key: string) => key.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);

/**
 * A model under _REQUEST_CONFIG (alias_generator=to_camel, populate_by_name,
 * extra="forbid"): each field read by either spelling, anything else refused.
 */
function fields(raw: unknown, allowed: string[], loc: (string | number)[], detail: Detail): Body | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    detail.push({ loc, msg: 'Input should be a valid dictionary', type: 'model_type' });
    return null;
  }
  const out: Body = {};
  for (const [key, value] of Object.entries(raw as Body)) {
    const name = snake(key);
    if (!allowed.includes(name)) {
      detail.push({ loc: [...loc, key], msg: 'Extra inputs are not permitted', type: 'extra_forbidden' });
      continue;
    }
    out[name] = value;
  }
  return out;
}

/** _clean_label with the field's max_length (checked before the strip, as pydantic does). */
function label(raw: unknown, max: number, loc: (string | number)[], detail: Detail): string | null {
  if (typeof raw !== 'string') {
    detail.push({ loc, msg: 'Field required', type: 'missing' });
    return null;
  }
  if (raw.length > max) {
    detail.push({ loc, msg: `String should have at most ${String(max)} characters`, type: 'string_too_long' });
    return null;
  }
  const value = raw.trim();
  if (!value) {
    detail.push({ loc, msg: 'Value error, A label cannot be blank', type: 'value_error' });
    return null;
  }
  return value;
}

function bool(raw: unknown, fallback: boolean, loc: (string | number)[], detail: Detail): boolean {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'boolean') {
    detail.push({ loc, msg: 'Input should be a valid boolean', type: 'bool_type' });
    return fallback;
  }
  return raw;
}

function oneOf(raw: unknown, allowed: string[], fallback: string | null, loc: (string | number)[], detail: Detail) {
  if (raw === undefined && fallback !== null) return fallback;
  if (typeof raw !== 'string' || !allowed.includes(raw)) {
    detail.push({ loc, msg: `Input should be ${allowed.map((a) => `'${a}'`).join(' or ')}`, type: 'literal_error' });
    return fallback ?? '';
  }
  return raw;
}

/** The _unique validators: a label listed twice, ignoring case. */
function unique(labels: string[], what: string, loc: string, detail: Detail) {
  const seen = new Set<string>();
  for (const l of labels) {
    if (seen.has(l.toLowerCase())) {
      detail.push({ loc: ['body', loc], msg: `Value error, ${what} '${l}' is listed twice`, type: 'value_error' });
      return;
    }
    seen.add(l.toLowerCase());
  }
}

function list(raw: unknown, max: number, loc: string, detail: Detail): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    detail.push({ loc: ['body', loc], msg: 'Input should be a valid list', type: 'list_type' });
    return [];
  }
  if (raw.length > max) {
    detail.push({ loc: ['body', loc], msg: `List should have at most ${String(max)} items`, type: 'too_long' });
  }
  return raw;
}

/** A Decimal(gt=0, le=100, decimal_places=2) share, as "50.00". */
function share(raw: unknown, loc: (string | number)[], detail: Detail): string | null {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+(\.\d{1,2})?$/.test(text) || Number(text) <= 0 || Number(text) > 100) {
    detail.push({ loc, msg: 'Input should be greater than 0 and at most 100', type: 'decimal' });
    return null;
  }
  return Number(text).toFixed(2);
}

const GATES = [
  'allowed_statuses',
  'min_membership_months',
  'max_per_request',
  'max_per_member_per_year',
  'max_requests_per_year',
];

/** POST /finance/reimbursement-types: ReimbursementTypeCreate, then create_type. */
function createType(f: Fixtures, raw: unknown): { status: number; body: unknown } {
  const detail: Detail = [];
  const body = fields(
    raw,
    [
      'name',
      'is_active',
      'description',
      'budget_category_id',
      'approval_chain_id',
      'cost_lines',
      'preferred_vendors',
      'documents',
      'gates',
      'completion_questions',
      'payout_stages',
      'completion_window_days',
    ],
    ['body'],
    detail
  );
  if (!body) return { status: 422, body: { detail } };

  const name = label(body.name, 200, ['body', 'name'], detail);
  const isActive = bool(body.is_active, true, ['body', 'is_active'], detail);
  const text = (key: string, max?: number): string | null => {
    const value = body[key];
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') {
      detail.push({ loc: ['body', key], msg: 'Input should be a valid string', type: 'string_type' });
      return null;
    }
    if (max !== undefined && value.length > max) {
      detail.push({ loc: ['body', key], msg: `String should have at most ${String(max)} characters`, type: 'x' });
    }
    return value.trim() || null;
  };
  const description = text('description', 5000);
  const categoryId = text('budget_category_id');
  const chainId = text('approval_chain_id');

  const costLines = list(body.cost_lines, 20, 'cost_lines', detail).map((row, i) => {
    const loc = ['body', 'cost_lines', i];
    const r = fields(row, ['label', 'required'], loc, detail) ?? {};
    return {
      label: label(r.label, 100, [...loc, 'label'], detail) ?? '',
      required: bool(r.required, false, loc, detail),
    };
  });
  unique(
    costLines.map((l) => l.label),
    'Cost line',
    'cost_lines',
    detail
  );

  const vendorsRaw = list(body.preferred_vendors, 50, 'preferred_vendors', detail);
  const vendors = vendorsRaw.map((v, i) =>
    (label(v, Infinity, ['body', 'preferred_vendors', i], detail) ?? '').slice(0, 300)
  );
  unique(vendors, 'Vendor', 'preferred_vendors', detail);

  const documents = list(body.documents, 20, 'documents', detail).map((row, i) => {
    const loc = ['body', 'documents', i];
    const r = fields(row, ['label', 'required', 'non_preferred_only'], loc, detail) ?? {};
    return {
      label: label(r.label, 200, [...loc, 'label'], detail) ?? '',
      required: bool(r.required, true, loc, detail),
      non_preferred_only: bool(r.non_preferred_only, false, loc, detail),
    };
  });
  unique(
    documents.map((d) => d.label),
    'Document',
    'documents',
    detail
  );

  const questions = list(body.completion_questions, 20, 'completion_questions', detail).map((row, i) => {
    const loc = ['body', 'completion_questions', i];
    const r = fields(row, ['label', 'kind', 'required', 'proof_required'], loc, detail) ?? {};
    return {
      label: label(r.label, 200, [...loc, 'label'], detail) ?? '',
      kind: oneOf(r.kind, ['yes_no', 'number', 'date'], null, [...loc, 'kind'], detail),
      required: bool(r.required, true, loc, detail),
      proof_required: bool(r.proof_required, false, loc, detail),
    };
  });
  unique(
    questions.map((q) => q.label),
    'Question',
    'completion_questions',
    detail
  );

  const stages = list(body.payout_stages, 10, 'payout_stages', detail).map((row, i) => {
    const loc = ['body', 'payout_stages', i];
    const r = fields(row, ['label', 'share', 'after', 'payee'], loc, detail) ?? {};
    return {
      label: label(r.label, 200, [...loc, 'label'], detail) ?? '',
      share: share(r.share, [...loc, 'share'], detail) ?? '0.00',
      after: oneOf(r.after, ['approval', 'completion'], 'completion', [...loc, 'after'], detail),
      payee: oneOf(r.payee, ['member', 'vendor', 'either'], 'either', [...loc, 'payee'], detail),
    };
  });
  if (stages.length > 0) {
    unique(
      stages.map((s) => s.label),
      'Payout stage',
      'payout_stages',
      detail
    );
    const hundredths = stages.reduce((sum, s) => sum + Math.round(Number(s.share) * 100), 0);
    if (hundredths !== 10000) {
      detail.push({
        loc: ['body', 'payout_stages'],
        msg: `Value error, The payout stages' shares add up to ${(hundredths / 100).toFixed(2)}%; they must add up to 100%`,
        type: 'value_error',
      });
    }
  }

  // TypeGates.stored(): gates that are off (null) left out.
  const gates: Body = {};
  if (body.gates !== undefined && body.gates !== null) {
    const g = fields(body.gates, GATES, ['body', 'gates'], detail) ?? {};
    for (const [key, value] of Object.entries(g)) {
      if (value !== null) gates[key] = value;
    }
  }

  const window = body.completion_window_days;
  if (
    window !== undefined &&
    window !== null &&
    (!Number.isInteger(window) || Number(window) < 1 || Number(window) > 730)
  ) {
    detail.push({ loc: ['body', 'completion_window_days'], msg: 'Input should be from 1 to 730', type: 'int' });
  }
  if (detail.length > 0) return { status: 422, body: { detail } };

  // _validate_type_refs, then _name_taken.
  if (categoryId && !CATEGORIES.some((c) => c.id === categoryId)) {
    return { status: 400, body: { detail: 'Budget category not found' } };
  }
  if (chainId) {
    const chain = CHAINS.find((c) => c.id === chainId);
    if (!chain) return { status: 400, body: { detail: 'Approval chain not found' } };
    if (chain.appliesTo !== 'reimbursement_request') {
      return { status: 400, body: { detail: 'Choose an approval chain set up for reimbursement requests' } };
    }
  }
  if (state.types.some((t) => t.name.toLowerCase() === String(name).toLowerCase())) {
    return { status: 400, body: { detail: 'A request type with this name already exists' } };
  }
  const created: StoredType = {
    id: NEW_ID,
    name: String(name),
    description,
    isActive,
    budgetCategoryId: categoryId,
    approvalChainId: chainId,
    costLines,
    preferredVendors: vendors,
    documents,
    gates,
    completionQuestions: questions,
    payoutStages: stages,
    completionWindowDays: window === undefined || window === null ? null : Number(window),
    requestCount: 0,
    createdAt: f.created,
  };
  state.types.push(created);
  return { status: 201, body: typeRow(created) };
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
  await page.route(
    (url) => url.pathname === '/api/v1/finance/budget-categories',
    (route) =>
      json(
        route,
        CATEGORIES.map((c, i) => categoryRow(f, c, i))
      )
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return json(
        route,
        CHAINS.map((c) => chainRow(f, c))
      );
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/reimbursement-types',
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        // list_types for a finance.manage holder asking for the inactive ones too: by name, then id.
        expect(new URL(req.url()).searchParams.get('includeInactive')).toBe('true');
        const rows = [...state.types].sort(
          (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)
        );
        return json(route, rows.map(typeRow));
      }
      if (req.method() !== 'POST') return route.fallback();
      const body = req.postDataJSON() as unknown;
      state.posts.push({ path: new URL(req.url()).pathname, body });
      const outcome = createType(f, body);
      return json(route, outcome.body, outcome.status);
    }
  );
}

/** The row a dialog control sits in, for its Required / Proof ticks. */
const rowOf = (control: Locator) => control.locator('xpath=..');

/**
 * Focus a box in the dialog's scrolling body, brought to the middle of the
 * screen. A plain focus() scrolls only as far as the box itself, which leaves
 * the controls in its row under the dialog's sticky footer, where choose()
 * would mark a select the viewer cannot see.
 */
async function focusCentred(page: Page, box: Locator): Promise<void> {
  await box.evaluate((el) => {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (el as HTMLElement).focus({ preventScroll: true });
  });
  await page.waitForTimeout(300);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8iy-reimbursement-type', async ({ page }) => {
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
  state.types = [
    {
      id: 'rt000000-0000-4000-8000-000000000801',
      name: 'EMT school',
      description: 'EMT basic tuition at an approved school.',
      isActive: true,
      budgetCategoryId: 'cat-training',
      approvalChainId: null,
      costLines: [
        { label: 'Tuition', required: true },
        { label: 'Books', required: false },
      ],
      preferredVendors: ['Oakville Community College'],
      documents: [{ label: 'Course syllabus', required: true, non_preferred_only: false }],
      gates: { max_per_request: { value: '1500.00', mode: 'block' } },
      completionQuestions: [{ label: 'Passed the course', kind: 'yes_no', required: true, proof_required: false }],
      payoutStages: [],
      completionWindowDays: 90,
      requestCount: 3,
      createdAt: f.old,
    },
  ];
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/settings/reimbursement-types');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const cards = main.getByRole('list', { name: 'Reimbursement types' });
  await main.getByRole('heading', { name: 'Reimbursement Types', exact: true }).waitFor();
  await expect(cards.getByRole('heading', { level: 2 })).toHaveText(['EMT school']);
  const addType = main.getByRole('button', { name: 'Add type', exact: true });
  await expect(addType).toBeEnabled();
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Add a reimbursement type' });
  const nameBox = dialog.getByRole('textbox', { name: 'Name', exact: true });
  const covers = dialog.getByRole('textbox', { name: 'What it covers', exact: true });
  const category = dialog.getByRole('combobox', { name: 'Budget category', exact: true });
  const chain = dialog.getByRole('combobox', { name: 'Approval chain', exact: true });
  const offered = dialog.getByRole('checkbox', { name: 'Offered to members' });
  const line = (n: number) => dialog.getByRole('textbox', { name: `Cost line ${String(n)}`, exact: true });
  const question = (n: number) => dialog.getByRole('textbox', { name: `Question ${String(n)}`, exact: true });
  const kind = (n: number) => dialog.getByRole('combobox', { name: `Answer for question ${String(n)}`, exact: true });
  const stage = (n: number) => dialog.getByRole('textbox', { name: `Stage ${String(n)}`, exact: true });
  const stageShare = (n: number) =>
    dialog.getByRole('textbox', { name: `Share of the total for stage ${String(n)}, in percent`, exact: true });
  const stageAfter = (n: number) =>
    dialog.getByRole('combobox', { name: `When stage ${String(n)} is paid`, exact: true });
  const stagePayee = (n: number) => dialog.getByRole('combobox', { name: `Who stage ${String(n)} pays`, exact: true });
  const deadline = dialog.getByRole('textbox', { name: 'Completion deadline (days)', exact: true });
  const description = 'Rescue technician courses, such as swift water or rope rescue.';

  await recordShots(page, '8iy-reimbursement-type', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2200);
      await tap(page, addType);
      await nameBox.waitFor();
      await expect(offered).toBeChecked();
      await expect(chain.locator('option')).toHaveText(['Default', 'Training Officer Review']);
      await page.waitForTimeout(400);
    });

    await shot('name', async () => {
      await tap(page, nameBox);
      await nameBox.pressSequentially('Rescue course', { delay: 40 });
      await tap(page, covers);
      await covers.pressSequentially(description, { delay: 12 });
      await expect(category.locator('option')).toHaveText([
        'None',
        'Station Supplies',
        'Training & Certification',
        'Turnout Gear',
      ]);
      await choose(page, category, 'cat-training');
      await expect(category.locator('option:checked')).toHaveText('Training & Certification');
      await expect(chain.locator('option:checked')).toHaveText('Default');
    });

    await shot('costs', async () => {
      const addLine = dialog.getByRole('button', { name: 'Add a cost line', exact: true });
      // A new row's box is typed into straight away: the tap on the Add
      // button is what the viewer follows, and a second marker on the empty
      // box beneath it only slows the shot.
      await tap(page, addLine);
      await focusCentred(page, line(1));
      await line(1).pressSequentially('Tuition', { delay: 35 });
      await tap(page, rowOf(line(1)).getByRole('checkbox', { name: 'Required' }));
      await expect(rowOf(line(1)).getByRole('checkbox', { name: 'Required' })).toBeChecked();
      await tap(page, addLine);
      await focusCentred(page, line(2));
      await line(2).pressSequentially('Books', { delay: 35 });
      await expect(rowOf(line(2)).getByRole('checkbox', { name: 'Required' })).not.toBeChecked();
    });

    await shot('questions', async () => {
      const addQuestion = dialog.getByRole('button', { name: 'Add a question', exact: true });
      await tap(page, addQuestion);
      await focusCentred(page, question(1));
      await question(1).pressSequentially('Passed the course', { delay: 25 });
      await expect(kind(1).locator('option:checked')).toHaveText('Yes or no');
      await expect(rowOf(question(1)).getByRole('checkbox', { name: 'Required' })).toBeChecked();
      await expect(rowOf(question(1)).getByRole('checkbox', { name: 'Proof' })).not.toBeChecked();
      await tap(page, addQuestion);
      await focusCentred(page, question(2));
      await question(2).pressSequentially('Certificate date', { delay: 25 });
      await choose(page, kind(2), 'date');
      await expect(kind(2).locator('option:checked')).toHaveText('Date');
      await tap(page, rowOf(question(2)).getByRole('checkbox', { name: 'Proof' }));
      await expect(rowOf(question(2)).getByRole('checkbox', { name: 'Proof' })).toBeChecked();
    });

    await shot('deadline', async () => {
      await tap(page, deadline);
      await deadline.pressSequentially('60', { delay: 90 });
      await centre(page, deadline);
      await page.waitForTimeout(600);
    });

    await shot('payout', async () => {
      const addStage = dialog.getByRole('button', { name: 'Add a stage', exact: true });
      await tap(page, addStage);
      // The first stage starts at the whole: 100%, once completion is verified, either payee.
      await expect(stageShare(1)).toHaveValue('100');
      await expect(stageAfter(1).locator('option:checked')).toHaveText('Once completion is verified');
      await expect(stagePayee(1).locator('option:checked')).toHaveText('Member or vendor');
      await focusCentred(page, stage(1));
      await stage(1).pressSequentially('Enrollment', { delay: 30 });
      await stageShare(1).focus();
      await stageShare(1).selectText();
      await stageShare(1).pressSequentially('50', { delay: 60 });
      await choose(page, stageAfter(1), 'approval');
      await choose(page, stagePayee(1), 'vendor');
      await tap(page, addStage);
      await expect(stageShare(2)).toHaveValue('');
      await focusCentred(page, stage(2));
      await stage(2).pressSequentially('Certification', { delay: 30 });
      await focusCentred(page, stageShare(2));
      await stageShare(2).pressSequentially('50', { delay: 60 });
      await expect(stageAfter(2).locator('option:checked')).toHaveText('Once completion is verified');
      await choose(page, stagePayee(2), 'member');
    });

    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Add type', exact: true }));
      await expect(toast).toHaveText('Request type added');
      await expect(dialog).toBeHidden();
      expect(state.posts).toEqual([
        {
          path: '/api/v1/finance/reimbursement-types',
          body: {
            name: 'Rescue course',
            description,
            isActive: true,
            budgetCategoryId: 'cat-training',
            approvalChainId: null,
            costLines: [
              { label: 'Tuition', required: true },
              { label: 'Books', required: false },
            ],
            preferredVendors: [],
            documents: [],
            gates: {
              allowedStatuses: null,
              minMembershipMonths: null,
              maxPerRequest: null,
              maxPerMemberPerYear: null,
              maxRequestsPerYear: null,
            },
            completionQuestions: [
              { label: 'Passed the course', kind: 'yes_no', required: true, proofRequired: false },
              { label: 'Certificate date', kind: 'date', required: true, proofRequired: true },
            ],
            payoutStages: [
              { label: 'Enrollment', share: '50.00', after: 'approval', payee: 'vendor' },
              { label: 'Certification', share: '50.00', after: 'completion', payee: 'member' },
            ],
            completionWindowDays: 60,
          },
        },
      ]);
      await expect(cards.getByRole('heading', { level: 2 })).toHaveText(['EMT school', 'Rescue course']);
      const card = cards.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Rescue course' }) });
      await expect(card).toContainText(description);
      await expect(card).toContainText('Paid from: Training & Certification');
      await expect(card).toContainText('Approved by: Default chain');
      await expect(card).toContainText('Costs: Tuition, Books');
      await expect(card).toContainText('0 requests filed');
      await expect(card.getByRole('button', { name: 'Delete Rescue course' })).toBeVisible();
      await centre(page, card);
      await page.waitForTimeout(800);
    });
  });

  expect(state.writes).toEqual(['POST /api/v1/finance/reimbursement-types']);
  expect([...state.unmocked]).toEqual([]);
});
