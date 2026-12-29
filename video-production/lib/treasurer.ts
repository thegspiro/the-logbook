import { expect, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../frontend/src/e2e/helpers';
import type {
  AdvanceDetail,
  ApprovalChain,
  ApprovalStepRecord,
  Budget,
  BudgetAmendment,
  BudgetCategory,
  BudgetRequest,
  BudgetSummary,
  CheckRequest,
  ExpenseReport,
  FinanceSettings,
  FiscalYear,
  FiscalYearOption,
  MemberDues,
  PendingApproval,
  PurchaseRequest,
  QuickBooksConnection,
  UnroutedApproval,
} from '../../frontend/src/modules/finance/types';
import type { AdminAttentionItem, AdminHubSummary } from '../../frontend/src/types/adminHub';
import { ZONE, centre, prepare, settle, tap } from './recorder';

/**
 * The invented department behind the Treasurer guide (series 17).
 *
 * Fourteen episodes film the same department at different points in its year,
 * so the people, the budget and the reads every finance screen makes live here
 * and each capture adds only what its own scene does. The rows are typed with
 * the app's own wire types (`frontend/src/modules/finance/types`, camelCase
 * with money as strings, as `backend/app/schemas/finance.py` serializes), so
 * a field the API renames fails the type check rather than rendering blank.
 *
 * Every person, vendor, amount and check number is invented.
 */

export const SCREEN = { width: 1180, height: 820 };

const ORG = 'org-oakville';

// --- People ------------------------------------------------------------------

export type Person = typeof TEST_USER & { full_name: string };

const person = (id: string, first: string, last: string, permissions: string[]): Person => ({
  ...TEST_USER,
  id,
  username: `${first[0] ?? ''}${last}`.toLowerCase(),
  email: `${first}.${last}@example.com`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  permissions,
});

/** `DEFAULT_POSITIONS["treasurer"]` in backend/app/core/permissions.py. No `settings.manage`, which Episode 4 shows. */
const TREASURER_PERMISSIONS = [
  'users.view',
  'users.view_contact',
  'members.view',
  'positions.view',
  'organization.view',
  'storefront.view',
  'storefront.order',
  'settings.view',
  'legal.propose',
  'fundraising.view',
  'fundraising.manage',
  'finance.view',
  'finance.manage',
  'finance.approve',
  'finance.configure_approvals',
  'facilities.view',
  'facilities.view_sensitive',
  'meetings.view',
  'documents.view',
  'documents.manage',
  'reports.view',
  'reports.manage',
  'audit.view',
  'notifications.view',
];

/** What every member holds beside a position of their own (`DEFAULT_POSITIONS["member"]`). */
const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'training.view',
  'scheduling.view',
  'inventory.view',
  'meetings.view',
  'events.view',
  'documents.view',
  'finance.request',
];

/** The president and chief approve spending, and the department has given them the budget-review step. */
const OFFICER_PERMISSIONS = [...MEMBER_PERMISSIONS, 'finance.view', 'finance.approve', 'finance.budget_review'];

export const TREASURER = person('u-treasurer', 'Dana', 'Whitfield', TREASURER_PERMISSIONS);
export const PRESIDENT = person('u-president', 'Marcus', 'Reed', OFFICER_PERMISSIONS);
export const CHIEF = person('u-chief', 'Helen', 'Ortiz', OFFICER_PERMISSIONS);
export const TRAINING_OFFICER = person('u-training', 'Riya', 'Patel', MEMBER_PERMISSIONS);
export const JORDAN = person('u-jordan', 'Jordan', 'Lee', MEMBER_PERMISSIONS);
export const TAYLOR = person('u-taylor', 'Taylor', 'Brooks', MEMBER_PERMISSIONS);
export const SAM = person('u-sam', 'Sam', 'Keller', MEMBER_PERMISSIONS);
export const CASEY = person('u-casey', 'Casey', 'Nguyen', MEMBER_PERMISSIONS);

export const nameOf = (p: Person): string => `${p.first_name} ${p.last_name}`;

export const POSITIONS = [
  { id: 'pos-chief', name: 'Fire Chief' },
  { id: 'pos-president', name: 'President' },
  { id: 'pos-quartermaster', name: 'Quartermaster' },
  { id: 'pos-training', name: 'Training Officer' },
  { id: 'pos-treasurer', name: 'Treasurer' },
];
const positionName = (id: string | null | undefined) => POSITIONS.find((p) => p.id === id)?.name ?? null;

export const STATIONS = [
  { id: 'st-1', name: 'Station 1' },
  { id: 'st-2', name: 'Station 2' },
];

// --- Money -------------------------------------------------------------------

export const usd = (n: number): string => n.toFixed(2);
const sum = (rows: { [k: string]: unknown }[], key: string) => rows.reduce((t, r) => t + Number(r[key] ?? 0), 0);

// --- Fiscal years --------------------------------------------------------------

const stamp = (at = '2026-01-02T16:00:00Z') => ({
  organizationId: ORG,
  createdBy: TREASURER.id,
  createdAt: at,
  updatedAt: at,
});

export const FY26 = 'fy-2026';
export const FY27 = 'fy-2027';

export const fiscalYear = (year: number, fields: Partial<FiscalYear> = {}): FiscalYear => ({
  id: `fy-${String(year)}`,
  name: `FY ${String(year)}`,
  startDate: `${String(year)}-01-01`,
  endDate: `${String(year)}-12-31`,
  status: 'draft',
  isLocked: false,
  ...stamp(),
  ...fields,
});

const yearOption = (fy: FiscalYear): FiscalYearOption => ({
  id: fy.id,
  name: fy.name,
  status: fy.status,
  requestDeadline: fy.requestDeadline ?? null,
  requestsOpen: fy.requestsOpen ?? false,
  planningStage: fy.planningStage ?? null,
});

// --- Categories and budget lines -------------------------------------------------

export const category = (id: string, name: string, fields: Partial<BudgetCategory> = {}): BudgetCategory => ({
  id,
  name,
  sortOrder: 0,
  isActive: true,
  functionalClass: 'program',
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargePositionIds: [],
  path: [name],
  ...(fields.ownerPositionId ? { ownerPositionName: positionName(fields.ownerPositionId) } : {}),
  ...stamp(),
  ...fields,
});

// Shaped like the API's ids: the breadcrumb skips such a segment, and prints any other as a crumb.
export const LINE_APPARATUS = '8d45c6d7-193a-45eb-86e7-f8091a2b3c4d';
export const LINE_GEAR = '9e56d7e8-2a4b-46fc-97f8-091a2b3c4d5e';

const CATEGORIES = (): BudgetCategory[] =>
  [
    category('cat-apparatus', 'Apparatus Repairs', {
      ownerPositionId: 'pos-chief',
    }),
    category('cat-fuel', 'Fuel'),
    category('cat-fundraising', 'Fundraising Costs', {
      functionalClass: 'fundraising',
    }),
    category('cat-insurance', 'Insurance', {
      functionalClass: 'management_general',
    }),
    category('cat-station', 'Station Supplies', {
      ownerPositionId: 'pos-quartermaster',
    }),
    category('cat-training', 'Training', { ownerPositionId: 'pos-training' }),
    category('cat-gear', 'Turnout Gear', {
      ownerPositionId: 'pos-quartermaster',
    }),
    category('cat-utilities', 'Utilities', {
      functionalClass: 'management_general',
    }),
  ].map((c, i) => ({ ...c, sortOrder: i }));

/** Dollars budgeted, spent and encumbered on one line. */
export const budgetLine = (
  dept: Department,
  id: string,
  categoryId: string,
  budgeted: number,
  spent = 0,
  encumbered = 0,
  fields: Partial<Budget> = {}
): Budget => {
  const cat = dept.categories.find((c) => c.id === categoryId);
  const year = dept.years.find((y) => y.id === (fields.fiscalYearId ?? FY26));
  const owner = fields.ownerPositionId ?? cat?.ownerPositionId ?? null;
  return {
    id,
    fiscalYearId: year?.id ?? FY26,
    fiscalYearName: year?.name ?? null,
    fiscalYearStatus: year?.status ?? null,
    categoryId,
    categoryName: cat?.name ?? null,
    amountBudgeted: usd(budgeted),
    amountSpent: usd(spent),
    amountEncumbered: usd(encumbered),
    originalAmount: usd(budgeted),
    amendmentsTotal: '0.00',
    amendmentCount: 0,
    pendingAmendmentCount: 0,
    amountEditable: year?.status === 'draft',
    amountPlanned: '0.00',
    stationId: null,
    stationName: STATIONS.find((s) => s.id === fields.stationId)?.name ?? null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: owner,
    effectiveOwnerPositionName: positionName(owner),
    ownerInherited: !fields.ownerPositionId && Boolean(cat?.ownerPositionId),
    ...stamp(),
    ...fields,
  };
};

export const remaining = (b: Budget): number =>
  Number(b.amountBudgeted) - Number(b.amountSpent) - Number(b.amountEncumbered);

// --- Requests --------------------------------------------------------------------

export const step = (
  entityType: ApprovalStepRecord['entityType'],
  entityId: string,
  stepOrder: number,
  stepName: string,
  assigneeLabel: string,
  fields: Partial<ApprovalStepRecord> = {}
): ApprovalStepRecord => ({
  id: `${entityId}-step-${String(stepOrder)}`,
  chainId: 'chain-purchases',
  stepId: `chain-purchases-${String(stepOrder)}`,
  entityType,
  entityId,
  status: 'approved',
  stepName,
  stepOrder,
  assigneeLabel,
  canAct: false,
  requiresOverride: false,
  createdAt: '2026-10-01T15:00:00Z',
  ...fields,
});

export const purchase = (
  id: string,
  requestNumber: string,
  title: string,
  vendor: string,
  amount: number,
  fields: Partial<PurchaseRequest> = {}
): PurchaseRequest => ({
  id,
  requestNumber,
  fiscalYearId: FY26,
  budgetId: 'line-station',
  requestedBy: JORDAN.id,
  title,
  vendor,
  estimatedAmount: usd(amount),
  status: 'approved',
  priority: 'medium',
  functionalClass: null,
  effectiveFunctionalClass: 'program',
  approvalSteps: [],
  ...stamp('2026-10-01T15:00:00Z'),
  ...fields,
});

export const check = (
  id: string,
  requestNumber: string,
  payeeName: string,
  purpose: string,
  amount: number,
  fields: Partial<CheckRequest> = {}
): CheckRequest => ({
  id,
  requestNumber,
  requestedBy: TAYLOR.id,
  fiscalYearId: FY26,
  budgetId: 'line-utilities',
  payeeName,
  purpose,
  amount: usd(amount),
  status: 'approved',
  receiptRequired: true,
  functionalClass: null,
  effectiveFunctionalClass: 'management_general',
  approvalSteps: [],
  ...stamp('2026-10-05T15:00:00Z'),
  ...fields,
});

export const expense = (
  id: string,
  reportNumber: string,
  title: string,
  submittedBy: string,
  lines: {
    description: string;
    amount: number;
    type: ExpenseReport['lineItems'][number]['expenseType'];
    on: string;
    merchant?: string;
    label?: string;
  }[],
  fields: Partial<ExpenseReport> = {}
): ExpenseReport => ({
  id,
  reportNumber,
  submittedBy,
  fiscalYearId: FY26,
  title,
  totalAmount: usd(lines.reduce((t, l) => t + l.amount, 0)),
  status: 'approved',
  submittedAt: '2026-10-08T15:00:00Z',
  lineItems: lines.map((l, i) => ({
    id: `${id}-item-${String(i + 1)}`,
    expenseReportId: id,
    budgetId: 'line-station',
    budgetLabel: l.label ?? 'Station Supplies',
    description: l.description,
    amount: usd(l.amount),
    dateIncurred: l.on,
    expenseType: l.type,
    ...(l.merchant ? { merchant: l.merchant } : {}),
    receiptDocumentId: `${id}-doc-${String(i + 1)}`,
    receiptFileUrl: `/api/v1/finance/expense-reports/${id}/items/${id}-item-${String(i + 1)}/receipt`,
    functionalClass: null,
    effectiveFunctionalClass: 'program' as const,
    createdAt: '2026-10-08T15:00:00Z',
  })),
  approvalSteps: [],
  ...stamp('2026-10-08T15:00:00Z'),
  ...fields,
});

export const pendingRow = (
  entityType: PendingApproval['entityType'],
  entityId: string,
  entityTitle: string,
  amount: number,
  requesterName: string,
  fields: Partial<PendingApproval> = {}
): PendingApproval => ({
  stepRecordId: `${entityId}-step-1`,
  entityType,
  entityId,
  entityTitle,
  entityAmount: usd(amount),
  requesterName,
  stepName: 'Treasurer review',
  stepOrder: 1,
  submittedAt: '2026-10-12T15:00:00Z',
  approverType: 'position',
  assigneeLabel: 'Treasurer',
  canAct: true,
  requiresOverride: false,
  grantWarnings: [],
  ...fields,
});

// --- The department ----------------------------------------------------------------

/** What the reads below answer from. A capture edits it as its scene changes things. */
export interface Department {
  years: FiscalYear[];
  categories: BudgetCategory[];
  budgets: Budget[];
  amendments: BudgetAmendment[];
  purchases: PurchaseRequest[];
  checks: CheckRequest[];
  expenses: ExpenseReport[];
  advances: AdvanceDetail[];
  pending: PendingApproval[];
  unrouted: UnroutedApproval[];
  chains: ApprovalChain[];
  dues: MemberDues[];
  /** What the officers asked for next year, read by the hub's queue. */
  budgetRequests: BudgetRequest[];
  settings: FinanceSettings;
}

/**
 * Oakville in the middle of October 2026: nine budget lines, the apparatus one
 * down to its last $400, and no requests. FY 2026 is the active year.
 */
export function oakville(): Department {
  const dept: Department = {
    years: [
      fiscalYear(2026, {
        status: 'active',
        adoptedOn: '2025-12-04',
        adoptionReference: 'Motion 12-5, December minutes',
      }),
    ],
    categories: CATEGORIES(),
    budgets: [],
    amendments: [],
    purchases: [],
    checks: [],
    expenses: [],
    advances: [],
    pending: [],
    unrouted: [],
    chains: [],
    dues: [],
    budgetRequests: [],
    settings: {
      dualApprovalThreshold: '5000.00',
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'warn',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      advanceReturnMethod: 'fixed_date',
      mileageRate: '0.6700',
    },
  };
  dept.budgets = [
    budgetLine(dept, LINE_APPARATUS, 'cat-apparatus', 36000, 35600),
    budgetLine(dept, 'line-fuel', 'cat-fuel', 18000, 13642.18),
    budgetLine(dept, 'line-fundraising', 'cat-fundraising', 4500, 2875.5),
    budgetLine(dept, 'line-insurance', 'cat-insurance', 28400, 21300, 7100),
    budgetLine(dept, 'line-station', 'cat-station', 9000, 6210.45, 640),
    budgetLine(dept, 'line-station-2', 'cat-station', 3000, 1120, 0, {
      stationId: 'st-2',
    }),
    budgetLine(dept, 'line-training', 'cat-training', 22500, 14180, 1900),
    budgetLine(dept, LINE_GEAR, 'cat-gear', 64000, 41350, 8400),
    budgetLine(dept, 'line-utilities', 'cat-utilities', 21600, 17234.9),
  ];
  return dept;
}

/** Put each line's own amendments into its totals, so every report agrees with the log. */
export const applyAmendments = (dept: Department): void => {
  for (const line of dept.budgets) {
    const made = dept.amendments.filter((a) => a.budgetId === line.id && a.status === 'confirmed');
    const net = made.reduce((t, a) => t + Number(a.amount), 0);
    Object.assign(line, {
      originalAmount: usd(Number(line.amountBudgeted) - net),
      amendmentsTotal: usd(net),
      amendmentCount: made.length,
    });
  }
};

export const budgetSummary = (budgets: Budget[]): BudgetSummary => {
  const total = sum(budgets as never[], 'amountBudgeted');
  const spent = sum(budgets as never[], 'amountSpent');
  const encumbered = sum(budgets as never[], 'amountEncumbered');
  return {
    totalBudgeted: usd(total),
    totalSpent: usd(spent),
    totalEncumbered: usd(encumbered),
    totalRemaining: usd(total - spent - encumbered),
    percentUsed: total > 0 ? Math.round(((spent + encumbered) / total) * 1000) / 10 : 0,
    categoryBreakdown: [],
  };
};

// --- The Finance Administration header -----------------------------------------------

const DAY = 86_400_000;
const plural = (n: number, noun: string) => `${String(n)} ${noun}${n === 1 ? '' : 's'}`;
const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const waitingFor = (days: number | null) =>
  days === null ? '' : days === 0 ? 'all opened today' : `oldest waiting ${plural(days, 'day')}`;

/** Whole days since the earliest of `stamps`, or null when there are none. */
const oldestAge = (stamps: (string | null | undefined)[], today: string): number | null => {
  const times = stamps.filter((s): s is string => Boolean(s)).map((s) => Date.parse(s.slice(0, 10)));
  return times.length ? Math.max(0, Math.round((Date.parse(today.slice(0, 10)) - Math.min(...times)) / DAY)) : null;
};

/**
 * `GET /admin-hub/finance/summary`: the metrics row and the attention queue
 * every officer page draws, worked out from the same rows the page beneath it
 * lists, in the words of backend/app/services/admin_hub_service.py.
 */
export function hubSummary(dept: Department, today: string): AdminHubSummary {
  const year = dept.years.find((y) => y.status === 'active');
  const totals = budgetSummary(dept.budgets.filter((b) => b.fiscalYearId === year?.id));
  const budgeted = Number(totals.totalBudgeted);
  const spent = Number(totals.totalSpent);

  // An approvals admin, as the Treasurer position is, sees every waiting step,
  // so the queue and the department-wide figure are the same count.
  const awaiting = new Map<string, string | null | undefined>();
  for (const row of [...dept.purchases, ...dept.checks]) {
    if (row.status === 'pending_approval') awaiting.set(row.id, row.createdAt);
  }
  for (const row of dept.expenses) {
    if (row.status === 'pending_approval') awaiting.set(row.id, row.submittedAt);
  }
  for (const row of [...dept.pending, ...dept.unrouted]) awaiting.set(row.entityId, row.submittedAt);
  const amendments = dept.amendments.filter((a) => a.status === 'pending');
  const asking = dept.budgetRequests.filter((r) => {
    const target = dept.years.find((y) => y.id === r.fiscalYearId);
    const deciding = !target?.planningStage || target.planningStage === 'requests';
    return r.status === 'submitted' && target?.status === 'draft' && !target.isLocked && deciding;
  });
  const late = dept.dues.filter((d) => d.status === 'overdue' || (d.status === 'pending' && d.dueDate < today));
  const owing = new Set(late.map((d) => d.userId)).size;
  const owed = late.reduce((t, d) => t + Number(d.amountDue) - Number(d.amountPaid), 0);

  const item = (
    key: string,
    count: number,
    age: number | null,
    title: string,
    detail: string,
    actionLabel: string,
    href: string
  ): AdminAttentionItem => ({
    key,
    title,
    detail: [waitingFor(age), detail].filter(Boolean).join(' · '),
    actionLabel,
    href,
    severity: 'warning',
    count,
    oldestAgeDays: age,
  });
  const attention = [
    item(
      'finance_pending_approvals',
      awaiting.size,
      oldestAge([...awaiting.values()], today),
      `${plural(awaiting.size, 'request')} awaiting approval`,
      'purchases, expenses, checks and reimbursements',
      'Review approvals',
      '/finance/approvals'
    ),
    item(
      'finance_amendments_pending',
      amendments.length,
      oldestAge(
        amendments.map((a) => a.createdAt),
        today
      ),
      `${plural(amendments.length, 'budget amendment')} awaiting confirmation`,
      "the line's budget does not change until confirmed",
      'Confirm amendments',
      '/finance/budget-amendments'
    ),
    item(
      'finance_budget_requests_submitted',
      asking.length,
      oldestAge(
        asking.map((r) => r.submittedAt),
        today
      ),
      `${plural(asking.length, 'budget request')} awaiting a decision`,
      'line owners asking for next year',
      'Review requests',
      '/finance/budget-requests/review'
    ),
    item(
      'finance_dues_overdue',
      owing,
      null,
      `${plural(owing, 'member')} overdue on dues`,
      `${dollars(owed)} overdue`,
      'Open dues',
      '/finance/dues'
    ),
  ].filter((i) => i.count > 0);

  const ages = attention.map((a) => a.oldestAgeDays ?? 0).filter((days) => days > 0);
  const queueContext = ages.length ? waitingFor(Math.max(...ages)) : plural(attention.length, 'exception');
  const inYear = (context: string) => (year ? `${year.name} · ${context}` : 'no active fiscal year');
  const share = budgeted > 0 ? Math.round((spent / budgeted) * 100) : 0;
  const metric = (key: string, label: string, value: string, context: string) => ({
    key,
    label,
    value,
    context,
    fixed: key === 'needs_attention',
  });
  return {
    moduleKey: 'finance',
    generatedAt: today,
    timezone: ZONE,
    metrics: [
      metric('total_budgeted', 'Total budgeted', dollars(budgeted), inYear('all lines')),
      metric('total_spent', 'Total spent', dollars(spent), inYear(`${String(share)}% of budgeted`)),
      metric(
        'pending_approvals',
        'Pending approvals',
        String(awaiting.size),
        awaiting.size ? waitingFor(oldestAge([...awaiting.values()], today)) : 'nothing waiting'
      ),
      metric(
        'needs_attention',
        'Needs attention',
        String(attention.length),
        attention.length ? queueContext : 'nothing waiting'
      ),
    ],
    attention,
  };
}

const DISCONNECTED: QuickBooksConnection = {
  configured: false,
  status: 'disconnected',
  environmentMismatch: false,
  counts: { queued: 0, retrying: 0, posted: 0, failed: 0, superseded: 0 },
};

// --- The API -----------------------------------------------------------------------

export interface Call {
  /** The `:name` segments of the pattern that matched. */
  params: Record<string, string>;
  query: URLSearchParams;
  /** The JSON body, or an empty object for a request without one. */
  body: Record<string, unknown>;
}

/** A refusal, worded as `HTTPException(detail=...)` words it. */
export class Refusal {
  constructor(
    readonly status: number,
    readonly detail: string
  ) {}
}

export type Handlers = Record<string, (call: Call) => unknown>;

const found = <T>(row: T | undefined): T | Refusal => row ?? new Refusal(404, 'Not found');

const matchPath = (pattern: string, path: string): Record<string, string> | null => {
  const want = pattern.split('/');
  const have = path.split('/');
  if (want.length !== have.length) return null;
  const params: Record<string, string> = {};
  for (const [i, segment] of want.entries()) {
    const value = decodeURIComponent(have[i] ?? '');
    if (segment.startsWith(':')) params[segment.slice(1)] = value;
    else if (segment !== value) return null;
  }
  return params;
};

/**
 * Serve `handlers`, keyed `"GET budgets/:id"` under `/api/v1/<prefix>/`. A
 * later call wins over an earlier one, and a path no handler names falls
 * through to it.
 */
export async function serve(page: Page, prefix: string, handlers: Handlers): Promise<void> {
  // A literal segment beats a parameter, so `budgets/options` is not read as a budget's id.
  const ordered = Object.entries(handlers).sort(
    ([a], [b]) => (a.match(/:/g)?.length ?? 0) - (b.match(/:/g)?.length ?? 0)
  );
  await page.route(`**/api/v1/${prefix}/**`, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice(`/api/v1/${prefix}/`.length);
    for (const [key, handler] of ordered) {
      const [method = '', pattern = ''] = key.split(' ');
      const params = method === req.method() ? matchPath(pattern, path) : null;
      if (!params) continue;
      // Only JSON is read: a receipt or a chart of accounts arrives as a form.
      const isJson = (req.headers()['content-type'] ?? '').includes('json');
      const body = isJson ? ((req.postDataJSON() ?? {}) as Record<string, unknown>) : {};
      const answer = handler({ params, query: url.searchParams, body });
      if (answer instanceof Refusal) {
        return route.fulfill({
          status: answer.status,
          json: { detail: answer.detail },
        });
      }
      return route.fulfill({ status: 200, json: answer ?? null });
    }
    return route.fallback();
  });
}

const reads = (dept: Department): Handlers => ({
  'GET fiscal-years': () => dept.years,
  'GET fiscal-years/options': () => dept.years.map(yearOption),
  'GET fiscal-years/:id': ({ params }) => found(dept.years.find((y) => y.id === params.id)),
  'GET budget-categories': () => dept.categories,
  'GET charge-access': () => ({
    categories: dept.categories,
    positions: POSITIONS,
  }),
  'GET position-options': () => POSITIONS,
  'GET station-options': () => STATIONS,
  'GET budgets': ({ query }) => {
    const year = query.get('fiscal_year_id') ?? query.get('fiscalYearId');
    return dept.budgets.filter((b) => !year || b.fiscalYearId === year);
  },
  'GET budgets/options': ({ query }) => {
    const year = query.get('fiscal_year_id') ?? query.get('fiscalYearId');
    return dept.budgets
      .filter((b) => !year || b.fiscalYearId === year)
      .map((b) => ({
        id: b.id,
        label: [b.categoryName, b.stationName].filter(Boolean).join(' — '),
        amountRemaining: usd(remaining(b)),
        categoryActive: true,
      }));
  },
  'GET budgets/summary': () => budgetSummary(dept.budgets.filter((b) => b.fiscalYearStatus === 'active')),
  'GET budgets/:id': ({ params }) => found(dept.budgets.find((b) => b.id === params.id)),
  'GET budgets/:id/amendments': ({ params }) => dept.amendments.filter((a) => a.budgetId === params.id),
  'GET budgets/:id/transactions': () => ({
    items: [],
    total: 0,
    limit: 25,
    offset: 0,
  }),
  'GET my-budgets': () => [],
  'GET my-budgets/summary': () => ({ ownsAny: false, plansNextYear: false }),
  'GET budget-amendments/pending': () => [],
  'GET budget-requests': () => [],
  'GET approval-chains': () => dept.chains,
  'GET approval-chains/approver-coverage': () => [],
  'GET approvals/pending': () => dept.pending,
  'GET approvals/unrouted': () => dept.unrouted,
  'GET cover-approvals/pending': () => [],
  'GET cover-lines': () => [],
  'GET funds': () => [],
  'GET grant-lines': () => [],
  'GET grant-accounts': () => [],
  'GET settings': () => dept.settings,
  'GET settings/screening-costs': () => ({
    budgetCategoryId: null,
    budgetCategoryName: null,
  }),
  'GET settings/budget-request-reminders': () => ({
    offsetsDays: [14, 3],
    bellNotices: true,
    isDefault: true,
  }),
  'GET purchase-requests': () => dept.purchases,
  'GET purchase-requests/:id': ({ params }) => found(dept.purchases.find((r) => r.id === params.id)),
  'GET check-requests': () => dept.checks,
  'GET check-requests/:id': ({ params }) => found(dept.checks.find((r) => r.id === params.id)),
  'GET expense-reports': () => dept.expenses,
  'GET expense-reports/:id': ({ params }) => found(dept.expenses.find((r) => r.id === params.id)),
  'GET advances': ({ query }) =>
    query.get('mine') === 'true' ? dept.advances.filter((a) => a.memberId === who.id) : dept.advances,
  'GET advances/:id': ({ params }) => found(dept.advances.find((a) => a.id === params.id)),
  'GET reimbursement-types': () => [],
  'GET reimbursement-requests': () => [],
  'GET quickbooks/connection': () => DISCONNECTED,
  'GET quickbooks/postings': () => [],
  'GET my-dues': () => [],
  'GET dashboard': () => {
    // A request on the approvals list counts even where a guide never opens its own page.
    const open = (entityType: PendingApproval['entityType'], rows: { id: string; status: string }[]) =>
      new Set([
        ...rows.filter((r) => r.status === 'submitted' || r.status === 'pending_approval').map((r) => r.id),
        ...dept.pending.filter((p) => p.entityType === entityType).map((p) => p.entityId),
      ]).size;
    const purchases = open('purchase_request', dept.purchases);
    const expenses = open('expense_report', dept.expenses);
    const checks = open('check_request', dept.checks);
    return {
      budgetHealth: budgetSummary(dept.budgets.filter((b) => b.fiscalYearStatus === 'active')),
      pendingApprovalsCount: purchases + expenses + checks,
      pendingPurchaseRequests: purchases,
      pendingExpenseReports: expenses,
      pendingCheckRequests: checks,
      pendingReimbursementRequests: 0,
      duesCollectionRate: 88,
      recentTransactions: [],
    };
  },
});

let who: Person = TREASURER;

/** Who the next page load is signed in as. Call it off camera, then `page.goto`. */
export function signedInAs(p: Person): void {
  who = p;
}

/**
 * Open the app as the Treasurer on the given day of the department's year.
 *
 * The browser's clock is fixed at `today` (its timers still run), so a due
 * date is as far off on camera as the script says whatever day the video is
 * rendered. A finance path no handler covers is refused rather than answered
 * from the E2E suite's own fixtures, whose people and amounts are not these.
 */
export async function openFinance(page: Page, dept: Department, today: string, extra: Handlers = {}): Promise<void> {
  signedInAs(TREASURER);
  await page.clock.setFixedTime(new Date(today));
  await prepare(page);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: who }));
  await page.route('**/api/v1/finance/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    process.stderr.write(`treasurer guide: no answer for ${req.method()} ${path}\n`);
    return route.fulfill({
      status: 501,
      json: { detail: `Not filmed: ${req.method()} ${path}` },
    });
  });
  await serve(page, 'finance', reads(dept));
  await serve(page, 'finance', extra);
  await serve(page, 'admin-hub', { 'GET finance/summary': () => hubSummary(dept, today) });
}

/** A one-page PDF to attach on camera, so no real document is ever uploaded. */
export const pdf = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'),
});

/** What every capture passes to `test.use`, beside the recorder's own scale. */
export const VIEW = { viewport: SCREEN, timezoneId: ZONE };

/**
 * Draw a ring around something the narration names, without pressing it. The
 * ring follows no scrolling, so call it once the target is where it will stay.
 */
export async function ring(page: Page, target: Locator, ms = 1800): Promise<void> {
  await target.waitFor({ state: 'visible', timeout: 8000 });
  // A smooth scroll can still be running, and the ring stays where it is drawn.
  let box = await target.boundingBox();
  for (let still = 0; still < 2;) {
    await page.waitForTimeout(100);
    const now = await target.boundingBox();
    still = now && box && now.x === box.x && now.y === box.y ? still + 1 : 0;
    box = now;
  }
  if (!box) throw new Error('nothing to ring: the target has no bounding box');
  await page.evaluate(
    ({ x, y, width, height, hold }) => {
      const d = document.createElement('div');
      d.style.cssText =
        `position:fixed;left:${String(x - 6)}px;top:${String(y - 6)}px;width:${String(width + 12)}px;` +
        `height:${String(height + 12)}px;border:4px solid #f59e0b;border-radius:12px;z-index:2147483646;` +
        'pointer-events:none;box-sizing:border-box;opacity:0;transition:opacity .25s ease-out';
      document.body.appendChild(d);
      requestAnimationFrame(() => (d.style.opacity = '1'));
      setTimeout(() => (d.style.opacity = '0'), hold);
      setTimeout(() => d.remove(), hold + 300);
    },
    { ...box, hold: ms }
  );
  await page.waitForTimeout(ms + 300);
}

/** Tap a field and type into it, replacing whatever it held. */
export async function type(page: Page, field: Locator, text: string, delay = 30): Promise<void> {
  await tap(page, field);
  await field.fill('');
  await field.pressSequentially(text, { delay });
}

/** Tap a date field and set its day; typing into one goes segment by segment, which films badly. */
export async function pickDate(page: Page, field: Locator, day: string): Promise<void> {
  await tap(page, field);
  await field.fill(day);
  await page.waitForTimeout(300);
}

/**
 * Load a page and wait until `ready` is showing and nothing is moving.
 *
 * An officer page draws the Finance Administration header above its own
 * content and fills this screen with it, so by default the page is left
 * scrolled to the strip that names it. Pass `'header'` to start at the top.
 */
export async function open(page: Page, path: string, ready: Locator, from: 'page' | 'header' = 'page'): Promise<void> {
  await page.goto(path);
  await expect(ready).toBeVisible({ timeout: 15_000 });
  await settle(page);
  const strip = page.getByRole('navigation', { name: / pages$/ });
  if (from === 'header' || (await strip.count()) === 0) return;
  await strip.evaluate((el) => {
    el.style.scrollMarginTop = '24px';
    el.scrollIntoView({ block: 'start' });
  });
  await settle(page);
}

type Area = 'Overview' | 'Budgets' | 'Approvals' | 'Dues' | 'Reports' | 'Settings';

/** An area card in the Finance Administration header. */
export const areaCard = (page: Page, area: Area): Locator =>
  page.getByRole('tablist', { name: 'Finance admin areas' }).getByRole('tab', { name: new RegExp(`^${area}`) });

/** Press an area card in the header, then one of the area's pages. */
export async function goTo(page: Page, area: Area, name?: string): Promise<void> {
  await tap(page, areaCard(page, area));
  await expect(areaCard(page, area)).toHaveAttribute('aria-selected', 'true');
  await page.waitForTimeout(500);
  if (!name) return;
  const link = page.getByRole('navigation', { name: `${area} pages` }).getByRole('link', { name, exact: true });
  await tap(page, link);
  await expect(link).toHaveAttribute('aria-current', 'page');
  await centre(page, link);
}
