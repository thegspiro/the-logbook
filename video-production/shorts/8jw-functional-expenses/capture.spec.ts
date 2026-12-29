import { readFileSync } from 'node:fs';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8JW — "Classifying Expenses for the Annual Return", on a phone, as the
 * Treasurer (finance.view, finance.manage).
 *
 * Finance Settings › Budget Categories: the pencil beside Gear, a top-level
 * category whose Expense classification is Not set, opens CategoryModal
 * ("Edit Budget Category"); Program services is chosen and Save sends
 * PUT /finance/budget-categories/<Gear> with the dialog's whole edit payload.
 * Its subcategories Gloves and Helmets stay Not set. Then purchase request
 * PR-<year>-0058, leather work gloves for the raffle's prize table, paid this
 * month from the Gloves line: its FunctionalClassControl reads "Category:
 * Program services" (the class it now takes from Gear), and choosing
 * Fundraising sends PUT .../functional-class {functionalClass: "fundraising"};
 * the request, fetched again, offers "Use the category's class". Last, Finance
 * Reports › Functional expenses for this month (the page's default period),
 * with Office Supplies, which nothing classifies, as Unclassified and the
 * reminder above the table; Download CSV fetches the same report as a file.
 *
 * The stand-in server applies the backend's rules: FunctionalClassifier
 * (a payment's own override, else its line's category's class, else the
 * nearest ancestor's, else none), so the request's effectiveFunctionalClass
 * and the report follow the category edit; update_budget_category's checks
 * and apply_updates over the keys sent; set_purchase_request_functional_class
 * (finance.manage, the request in the org, a required functionalClass that is
 * one of the three or null; 204); FinanceReportService.functional_expenses
 * (end on or after start, at most 366 days, paid purchase requests whose
 * paid_at falls in the period on the department's calendar, summed by class
 * and by the line's own category, categories by name, the three classes always
 * listed and Unclassified only when it has something) and the endpoint's CSV
 * (Function, Budget category, Amount; a Subtotal per class; Total; amounts as
 * plain numbers; descriptive_filename).
 *
 * Asserted: exactly two writes, with exactly the bodies the screens send; the
 * dialog's options; the toasts; the control's options before and after; every
 * row of the report, its reminder and its CSV; no GET left unmocked. Every
 * name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const APPARATUS = 'cat-apparatus';
const GEAR = 'cat-gear';
const GLOVES = 'cat-gloves';
const HELMETS = 'cat-helmets';
const ACCOUNTING = 'cat-insurance-accounting';
const RAFFLE = 'cat-raffle-supplies';
const OFFICE = 'cat-office-supplies';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const PR_ID = 'a0000000-0000-4000-8000-000000000058';
const PR_BASE = `/api/v1/finance/purchase-requests/${PR_ID}`;
const REPORT_PATH = '/api/v1/finance/reports/functional-expenses';
const CLASSES = ['program', 'management_general', 'fundraising'] as const;
type FunctionalClass = (typeof CLASSES)[number];

const POSITIONS = [
  { id: 'pos-captain', name: 'Captain' },
  { id: 'pos-quartermaster', name: 'Quartermaster' },
  { id: 'pos-treasurer', name: 'Treasurer' },
];
const positionName = (id: string | null) => POSITIONS.find((p) => p.id === id)?.name ?? null;

interface Category {
  id: string;
  name: string;
  description: string | null;
  parentCategoryId: string | null;
  sortOrder: number;
  ownerPositionId: string | null;
  functionalClass: FunctionalClass | null;
  qbAccountName: string | null;
  chargeAccess: 'open' | 'restricted' | null;
  chargePositionIds: string[];
}

interface Payment {
  id: string;
  number: string;
  title: string;
  budgetId: string;
  amount: number;
  paidAt: string;
  functionalClass: FunctionalClass | null;
}

const state = {
  categories: [] as Category[],
  /** Budget id → its category, as FunctionalClassifier loads them. */
  lines: {} as Record<string, string>,
  payments: [] as Payment[],
  puts: [] as { path: string; body: unknown }[],
  queries: [] as Record<string, string>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const category = (id: string | null) => state.categories.find((c) => c.id === id);

/** FunctionalClassifier.category_class: the category's class, or the nearest ancestor's. */
function categoryClass(id: string | null): FunctionalClass | null {
  const seen = new Set<string>();
  let current = category(id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.functionalClass) return current.functionalClass;
    current = category(current.parentCategoryId);
  }
  return null;
}

/** FunctionalClassifier.resolve, for a payment with no grant line. */
const resolve = (p: Payment) => p.functionalClass ?? categoryClass(state.lines[p.budgetId] ?? null);

/** The categories' chain from the top down. */
function path(id: string): string[] {
  const names: string[] = [];
  let current = category(id);
  while (current && !names.includes(current.name)) {
    names.unshift(current.name);
    current = category(current.parentCategoryId);
  }
  return names;
}

/** FinanceService._category_row; nothing here restricts who may charge. */
function categoryRow(c: Category, stamp: string) {
  return {
    id: c.id,
    organizationId: ORG,
    name: c.name,
    description: c.description,
    parentCategoryId: c.parentCategoryId,
    sortOrder: c.sortOrder,
    isActive: true,
    qbAccountName: c.qbAccountName,
    ownerPositionId: c.ownerPositionId,
    ownerPositionName: positionName(c.ownerPositionId),
    functionalClass: c.functionalClass,
    chargeAccess: c.chargeAccess,
    effectiveChargeAccess: 'open',
    chargeAccessInheritedFrom: null,
    chargePositionIds: [...c.chargePositionIds].sort(),
    path: path(c.id),
    inactiveThrough: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

/** The calendar day in ZONE an instant falls on, as YYYY-MM-DD. */
const localDay = (instant: string) => new Date(instant).toLocaleDateString('en-CA', { timeZone: ZONE });
/** Queries in order, a repeat of the one before dropped (StrictMode runs the load twice). */
const distinct = (queries: Record<string, string>[]) =>
  queries.filter((q, i) => i === 0 || JSON.stringify(q) !== JSON.stringify(queries[i - 1]));
const cents = (n: number) => Math.round(n * 100);
const money = (c: number) => (c / 100).toFixed(2);

/** FinanceReportService.functional_expenses over the paid purchase requests. */
function functionalExpenses(start: string, end: string) {
  const sums = new Map<string, number>();
  for (const p of state.payments) {
    const day = localDay(p.paidAt);
    if (day < start || day > end) continue;
    const key = JSON.stringify([resolve(p), state.lines[p.budgetId] ?? null]);
    sums.set(key, (sums.get(key) ?? 0) + cents(p.amount));
  }
  const classes = [...CLASSES, null].flatMap((fc) => {
    const categories = [...sums.entries()]
      .map(([key, amount]) => ({ key: JSON.parse(key) as [FunctionalClass | null, string | null], amount }))
      .filter(({ key }) => key[0] === fc)
      .map(({ key, amount }) => ({
        categoryId: key[1],
        categoryName: category(key[1])?.name ?? null,
        amount,
      }))
      .sort((a, b) =>
        a.categoryName === null || b.categoryName === null
          ? Number(a.categoryName === null) - Number(b.categoryName === null)
          : a.categoryName < b.categoryName
            ? -1
            : a.categoryName > b.categoryName
              ? 1
              : 0
      );
    if (categories.length === 0 && fc === null) return [];
    return [{ functionalClass: fc, categories, total: categories.reduce((s, c) => s + c.amount, 0) }];
  });
  return {
    start,
    end,
    classes: classes.map((g) => ({
      functionalClass: g.functionalClass,
      categories: g.categories.map((c) => ({ ...c, amount: money(c.amount) })),
      total: money(g.total),
    })),
    total: money(classes.reduce((s, g) => s + g.total, 0)),
  };
}

const LABELS: Record<string, string> = {
  program: 'Program services',
  management_general: 'Management & general',
  fundraising: 'Fundraising',
  null: 'Unclassified',
};

/** The endpoint's format=csv body. */
function functionalExpensesCsv(report: ReturnType<typeof functionalExpenses>): string {
  const rows: string[][] = [['Function', 'Budget category', 'Amount']];
  for (const group of report.classes) {
    const label = LABELS[String(group.functionalClass)] ?? '';
    for (const c of group.categories) rows.push([label, c.categoryName ?? 'No budget line', c.amount]);
    rows.push([label, 'Subtotal', group.total]);
  }
  rows.push(['Total', '', report.total]);
  // Python's csv writer: CRLF line ends, no field here needs quoting.
  return rows.map((r) => `${r.join(',')}\r\n`).join('');
}

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  /** A morning this month, `back` days before today but never before the 1st. */
  const thisMonth = (back: number, hour: number) =>
    zoned(new Date(Date.UTC(year, month, Math.max(1, today.getUTCDate() - back))), hour, 0).toISOString();
  return {
    today,
    year,
    stamp,
    now: zoned(today, 10, 0),
    firstOfMonth: dayKey(new Date(Date.UTC(year, month, 1))),
    created: thisMonth(9, 8),
    approved: thisMonth(8, 9),
    ordered: thisMonth(7, 8),
    received: thisMonth(3, 8),
    paid: thisMonth(2, 9),
    thisMonth,
    fy: {
      id: `fy-${year}`,
      organizationId: ORG,
      name: `FY ${year}`,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
      status: 'active',
      isLocked: false,
      closeDue: false,
      planningStage: null,
      requestDeadline: null,
      requestsOpen: false,
      createdBy: TEST_USER.id,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** PurchaseRequestResponse for the raffle gloves, paid, as the detail endpoint builds it. */
function purchaseRequest(f: Fixtures) {
  const p = state.payments.find((x) => x.id === PR_ID);
  if (!p) throw new Error('no raffle gloves request');
  return {
    id: PR_ID,
    organizationId: ORG,
    requestNumber: p.number,
    fiscalYearId: f.fy.id,
    budgetId: p.budgetId,
    functionalClass: p.functionalClass,
    effectiveFunctionalClass: resolve(p),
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
    approveRefusal: null,
    requestedBy: 'u-mellery',
    title: p.title,
    description: 'Leather work gloves for the prize table at the spring raffle.',
    vendor: 'Example Safety Supply',
    estimatedAmount: '180.00',
    actualAmount: money(cents(p.amount)),
    paidDifference: '0.00',
    status: 'paid',
    priority: 'low',
    approvedBy: 'u-cmorrow',
    approvedAt: f.approved,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    orderedAt: f.ordered,
    receivedAt: f.received,
    paidAt: p.paidAt,
    qbExportedAt: null,
    notes: null,
    receiptUrl: null,
    receiptDocumentId: 'doc-raffle-gloves-invoice',
    receiptFileUrl: `${PR_BASE}/receipt`,
    apparatusId: null,
    facilityId: null,
    reimbursementReportId: null,
    reimbursementReportNumber: null,
    reimbursementReportStatus: null,
    createdAt: f.created,
    updatedAt: p.paidAt,
    approvalSteps: [
      {
        id: 'sr-captain-review',
        chainId: 'ch-small-purchases',
        stepId: 'st-captain-review',
        entityType: 'purchase_request',
        entityId: PR_ID,
        status: 'approved',
        assignedTo: null,
        actedBy: 'u-cmorrow',
        actedAt: f.approved,
        notes: null,
        stepName: 'Captain review',
        stepOrder: 1,
        createdAt: f.created,
        assigneeLabel: 'Captain position',
        canAct: false,
        requiresOverride: false,
      },
    ],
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
  await page.route('**/api/v1/finance/settings/budget-request-reminders', (route) =>
    json(route, { offsetsDays: [30, 7, 1], bellNotices: true, isDefault: true })
  );
  await page.route('**/api/v1/finance/settings/screening-costs', (route) =>
    json(route, { budgetCategoryId: null, budgetCategoryName: null })
  );
  await page.route('**/api/v1/finance/settings', (route) =>
    json(route, {
      dualApprovalThreshold: null,
      dualApprovalThresholds: [],
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'off',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      advanceReturnMethod: 'fixed_date',
      mileageRate: null,
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fy.id, name: f.fy.name, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  await page.route('**/api/v1/finance/position-options', (route) => json(route, POSITIONS));
  await page.route('**/api/v1/finance/station-options', (route) =>
    json(route, [{ id: 'fac-station-1', name: 'Station 1' }])
  );
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance/budget-categories'),
    (route) => {
      const req = route.request();
      const at = new URL(req.url()).pathname;
      if (at === '/api/v1/finance/budget-categories' && req.method() === 'GET') {
        return json(
          route,
          [...state.categories]
            .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
            .map((c) => categoryRow(c, f.stamp))
        );
      }
      const id = at.replace('/api/v1/finance/budget-categories/', '');
      const cat = category(id);
      if (req.method() !== 'PUT' || !cat) return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.puts.push({ path: at, body });
      // BudgetCategoryUpdate, then update_budget_category's checks.
      if ('name' in body) {
        const name = typeof body.name === 'string' ? body.name : '';
        if (name.length < 1 || name.length > 200) {
          return json(
            route,
            { detail: [{ loc: ['body', 'name'], msg: 'String should have 1 to 200 characters' }] },
            422
          );
        }
      }
      const fc = body.functionalClass;
      if (fc !== undefined && fc !== null && !(CLASSES as readonly unknown[]).includes(fc)) {
        return json(route, { detail: [{ loc: ['body', 'functional_class'], msg: 'Input should be ...' }] }, 422);
      }
      const parentId = body.parentCategoryId as string | null | undefined;
      if (parentId && !category(parentId)) return json(route, { detail: 'Invalid Parent category' }, 400);
      const ownerId = body.ownerPositionId as string | null | undefined;
      if (ownerId && !POSITIONS.some((p) => p.id === ownerId)) {
        return json(route, { detail: 'Invalid Owner position' }, 400);
      }
      const keys = [
        'name',
        'description',
        'parentCategoryId',
        'ownerPositionId',
        'functionalClass',
        'qbAccountName',
        'chargeAccess',
      ] as const;
      for (const key of keys) {
        if (key in body) (cat as unknown as Record<string, unknown>)[key] = body[key] ?? null;
      }
      const named = body.chargePositionIds as string[] | undefined;
      if (named) cat.chargePositionIds = [...new Set(named)];
      return json(route, categoryRow(cat, f.stamp));
    }
  );
  await page.route(
    (url) => url.pathname === PR_BASE,
    (route) => (route.request().method() === 'GET' ? json(route, purchaseRequest(f)) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === `${PR_BASE}/functional-class`,
    (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.puts.push({ path: new URL(req.url()).pathname, body });
      // FunctionalClassUpdate: functionalClass is required, and null or a class.
      if (!('functionalClass' in body)) {
        return json(route, { detail: [{ loc: ['body', 'functional_class'], msg: 'Field required' }] }, 422);
      }
      const fc = body.functionalClass;
      if (fc !== null && !(CLASSES as readonly unknown[]).includes(fc)) {
        return json(route, { detail: [{ loc: ['body', 'functional_class'], msg: 'Input should be ...' }] }, 422);
      }
      const p = state.payments.find((x) => x.id === PR_ID);
      if (!p) return json(route, { detail: 'Purchase request not found' }, 404);
      p.functionalClass = fc as FunctionalClass | null;
      return route.fulfill({ status: 204 });
    }
  );
  await page.route(
    (url) => url.pathname === REPORT_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const query = Object.fromEntries(new URL(req.url()).searchParams);
      state.queries.push(query);
      const { start, end, format = 'json' } = query;
      const isDay = (v: string | undefined) => v !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(v);
      if (!isDay(start) || !isDay(end) || start === undefined || end === undefined) {
        return json(route, { detail: [{ loc: ['query', 'start'], msg: 'Field required' }] }, 422);
      }
      if (!/^(json|csv)$/.test(format)) {
        return json(route, { detail: [{ loc: ['query', 'format'], msg: 'String should match pattern' }] }, 422);
      }
      if (end < start) return json(route, { detail: "The period's end must be on or after its start." }, 400);
      const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;
      if (days > 366) {
        return json(route, { detail: 'This report covers at most 366 days; choose a shorter period.' }, 400);
      }
      const report = functionalExpenses(start, end);
      if (format !== 'csv') return json(route, report);
      return route.fulfill({
        status: 200,
        contentType: 'text/csv',
        headers: { 'Content-Disposition': `attachment; filename="functional-expenses_${start}_${end}.csv"` },
        body: functionalExpensesCsv(report),
      });
    }
  );
}

const optionTexts = (select: Locator) =>
  select.locator('option').evaluateAll((options) => options.map((o) => o.textContent ?? ''));

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jw-functional-expenses', async ({ page }) => {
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
  const top = (id: string, name: string, sortOrder: number, fc: FunctionalClass | null, owner: string | null) => ({
    id,
    name,
    description: null,
    parentCategoryId: null,
    sortOrder,
    ownerPositionId: owner,
    functionalClass: fc,
    qbAccountName: null,
    chargeAccess: null,
    chargePositionIds: [],
  });
  state.categories = [
    top(APPARATUS, 'Apparatus', 0, 'program', 'pos-captain'),
    { ...top(GEAR, 'Gear', 1, null, 'pos-quartermaster'), description: 'Turnout gear, gloves and helmets' },
    { ...top(GLOVES, 'Gloves', 0, null, 'pos-quartermaster'), parentCategoryId: GEAR },
    { ...top(HELMETS, 'Helmets', 1, null, 'pos-quartermaster'), parentCategoryId: GEAR },
    top(ACCOUNTING, 'Insurance & Accounting', 2, 'management_general', 'pos-treasurer'),
    top(RAFFLE, 'Raffle Supplies', 3, 'fundraising', 'pos-treasurer'),
    top(OFFICE, 'Office Supplies', 4, null, 'pos-treasurer'),
  ];
  state.lines = {
    'bud-apparatus': APPARATUS,
    'bud-gloves': GLOVES,
    'bud-helmets': HELMETS,
    'bud-accounting': ACCOUNTING,
    'bud-raffle': RAFFLE,
    'bud-office': OFFICE,
  };
  const pr = (n: number, title: string, budgetId: string, amount: number, paidAt: string) => ({
    id: `pr-${String(n)}`,
    number: `PR-${String(f.year)}-00${String(n)}`,
    title,
    budgetId,
    amount,
    paidAt,
    functionalClass: null,
  });
  state.payments = [
    pr(44, 'Pump seal repair, Engine 2', 'bud-apparatus', 1840, f.thisMonth(15, 9)),
    pr(47, 'Structural firefighting gloves', 'bud-gloves', 720, f.thisMonth(12, 9)),
    pr(49, 'Two replacement helmets', 'bud-helmets', 1150, f.thisMonth(10, 9)),
    pr(51, 'Bookkeeping software renewal', 'bud-accounting', 360, f.thisMonth(6, 9)),
    pr(53, 'Printed raffle tickets', 'bud-raffle', 145, f.thisMonth(5, 9)),
    pr(55, 'Printer toner', 'bud-office', 96.5, f.thisMonth(4, 9)),
    { ...pr(58, 'Leather work gloves for raffle prizes', 'bud-gloves', 180, f.paid), id: PR_ID },
    // Paid last month: outside the report's period.
    pr(
      39,
      'Hose tester rental',
      'bud-apparatus',
      410,
      zoned(new Date(Date.UTC(f.year, f.today.getUTCMonth(), 0)), 9, 0).toISOString()
    ),
  ];
  const today = dayKey(f.today);

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: ['finance.view', 'finance.manage'] });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const dialog = page.getByRole('dialog', { name: 'Edit Budget Category' });
  const classField = dialog.locator('#category-functional-class');
  const prClass = main.getByRole('combobox', { name: `Expense classification for PR-${String(f.year)}-0058` });
  const reportRegion = main.getByRole('region', { name: 'Spending by budget category' });
  const reminder = main.locator('p.alert-warning');
  const downloadButton = main.getByRole('button', { name: 'Download CSV' });
  /** The report's rows as the table draws them. */
  const reportRows = () =>
    reportRegion
      .locator('tr')
      .evaluateAll((rows) =>
        rows.map((tr) => [...tr.querySelectorAll('th, td')].map((c) => (c.textContent ?? '').trim()).join(' | '))
      );
  const treeRow = (name: string) => main.locator('p.font-medium').filter({ hasText: new RegExp(`^${name}$`) });

  // Off camera, each page once, so the dev server has built its code before
  // the shots reach it.
  await page.goto(`/finance/reports?report=functional-expenses`);
  await expect(reportRegion).toBeVisible();
  await page.goto(`/finance/purchase-requests/${PR_ID}`);
  await expect(prClass).toBeVisible();
  await page.goto('/finance/settings');
  await main.getByRole('heading', { name: 'Budget Categories', exact: true }).waitFor();
  await expect(treeRow('Office Supplies')).toBeVisible();
  // The functional-expenses report read before the edit: Gear's lines unclassified.
  state.queries = [];
  await settle(page);

  await recordShots(page, '8jw-functional-expenses', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await centre(page, treeRow('Gear'));
      await page.waitForTimeout(3000);
      await tap(page, main.getByRole('button', { name: 'Edit Gear', exact: true }));
      await dialog.waitFor();
      await expect(dialog.getByRole('textbox', { name: /^Name/ })).toHaveValue('Gear');
      await settle(page);
    });

    await shot(
      'class',
      async () => {
        await expect(classField).toHaveValue('');
        expect(await optionTexts(classField)).toEqual([
          "Not set (use the parent category's)",
          'Program services',
          'Management & general',
          'Fundraising',
        ]);
        await centre(page, classField);
        await page.waitForTimeout(500);
        await choose(page, classField, 'program');
        await expect(classField.locator('option:checked')).toHaveText('Program services');
        await page.waitForTimeout(300);
        expect(state.writes).toEqual([]);
        await tap(page, dialog.getByRole('button', { name: 'Save', exact: true }));
        await expect(dialog).toBeHidden();
        await expect(toast).toHaveText('Category saved');
        expect(state.puts).toEqual([
          {
            path: `/api/v1/finance/budget-categories/${GEAR}`,
            body: {
              name: 'Gear',
              description: 'Turnout gear, gloves and helmets',
              ownerPositionId: 'pos-quartermaster',
              qbAccountName: null,
              functionalClass: 'program',
              parentCategoryId: null,
              chargeAccess: null,
              chargePositionIds: [],
            },
          },
        ]);
        expect(category(GLOVES)?.functionalClass).toBeNull();
        expect(category(HELMETS)?.functionalClass).toBeNull();
        await centre(page, treeRow('Helmets'));
        await page.waitForTimeout(400);
      },
      async () => {
        await page.goto(`/finance/purchase-requests/${PR_ID}`);
        await expect(prClass).toBeVisible();
        await page.waitForTimeout(300);
      }
    );

    await shot('payment', async () => {
      await expect(main.getByRole('heading', { name: 'Leather work gloves for raffle prizes' })).toBeVisible();
      // Gloves takes Gear's class, which was set a moment ago.
      await expect(prClass).toHaveValue('');
      expect(await optionTexts(prClass)).toEqual([
        'Category: Program services',
        'Program services',
        'Management & general',
        'Fundraising',
      ]);
      await page.waitForTimeout(2500);
      await centre(page, prClass);
      await page.waitForTimeout(2000);
    });

    await shot(
      'override',
      async () => {
        await choose(page, prClass, 'fundraising');
        await expect(toast.filter({ hasText: 'Classification saved' })).toBeVisible();
        expect(state.puts.slice(1)).toEqual([
          { path: `${PR_BASE}/functional-class`, body: { functionalClass: 'fundraising' } },
        ]);
        // Fetched again: its own class, and the way back.
        await expect(prClass).toHaveValue('fundraising');
        await expect
          .poll(() => optionTexts(prClass))
          .toEqual(["Use the category's class", 'Program services', 'Management & general', 'Fundraising']);
        await page.waitForTimeout(200);
      },
      async () => {
        await page.goto('/finance/reports?report=functional-expenses');
        await expect(reportRegion).toBeVisible();
        // The tab strip scrolls sideways on a phone; bring the chosen tab into it.
        await main
          .getByRole('tab', { name: 'Functional expenses' })
          .evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'center' }));
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(300);
      }
    );

    await shot('report', async () => {
      await expect(main.getByRole('tab', { name: 'Functional expenses' })).toHaveAttribute('aria-selected', 'true');
      expect(distinct(state.queries)).toEqual([{ start: f.firstOfMonth, end: today }]);
      expect(await reportRows()).toEqual([
        'Budget category | Amount',
        'Program services',
        'Apparatus | $1,840.00',
        'Gloves | $720.00',
        'Helmets | $1,150.00',
        'Subtotal | $3,710.00',
        'Management & general',
        'Insurance & Accounting | $360.00',
        'Subtotal | $360.00',
        'Fundraising',
        'Gloves | $180.00',
        'Raffle Supplies | $145.00',
        'Subtotal | $325.00',
        'Unclassified',
        'Office Supplies | $96.50',
        'Subtotal | $96.50',
        'Total | $4,491.50',
      ]);
      await page.waitForTimeout(1800);
      await centre(page, reportRegion.locator('th', { hasText: 'Program services' }));
      await page.waitForTimeout(2000);
      await centre(page, reportRegion.locator('th', { hasText: 'Fundraising' }));
      await page.waitForTimeout(1800);
    });

    await shot('unclassified', async () => {
      await centre(page, reportRegion.locator('th', { hasText: 'Unclassified' }));
      await page.waitForTimeout(1500);
      await expect(reminder).toHaveText(
        '$96.50 is not classified yet. Give its budget categories an expense classification in Finance ' +
          'settings, or classify the payments themselves.'
      );
      await centre(page, reminder);
      await page.waitForTimeout(1400);
      const asked = state.queries.length;
      const download = page.waitForEvent('download');
      await tap(page, downloadButton);
      const file = await download;
      expect(distinct(state.queries.slice(asked))).toEqual([{ start: f.firstOfMonth, end: today, format: 'csv' }]);
      expect(file.suggestedFilename()).toBe(`functional-expenses_${f.firstOfMonth}_${today}.csv`);
      expect(readFileSync(await file.path(), 'utf8')).toBe(
        [
          'Function,Budget category,Amount',
          'Program services,Apparatus,1840.00',
          'Program services,Gloves,720.00',
          'Program services,Helmets,1150.00',
          'Program services,Subtotal,3710.00',
          'Management & general,Insurance & Accounting,360.00',
          'Management & general,Subtotal,360.00',
          'Fundraising,Gloves,180.00',
          'Fundraising,Raffle Supplies,145.00',
          'Fundraising,Subtotal,325.00',
          'Unclassified,Office Supplies,96.50',
          'Unclassified,Subtotal,96.50',
          'Total,,4491.50',
          '',
        ].join('\r\n')
      );
      await page.waitForTimeout(500);
    });
  });

  // The category's save and the one payment's class, and nothing else.
  expect(state.writes).toEqual([`PUT /api/v1/finance/budget-categories/${GEAR}`, `PUT ${PR_BASE}/functional-class`]);
  expect(state.puts).toHaveLength(2);
  expect([...state.unmocked]).toEqual([]);
});
