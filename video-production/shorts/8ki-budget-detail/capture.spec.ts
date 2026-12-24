import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8KI — "Reading a Budget Line's Transactions", on a phone.
 *
 * A finance viewer (finance.view, finance.request; no finance.manage) opens
 * Finance › Budgets and taps this year's EMS Supplies line. BudgetDetailPage
 * shows the category, Station and Owner, the four figures (Budgeted, Spent,
 * Committed, Remaining, in whole dollars) and the "% used" bar, then
 * BudgetTransactionList's **Transaction History**: the rows of
 * GET /finance/budgets/{id}/transactions, newest first, each with its kind
 * and number, an effect badge (Spent, Committed, or Reversed for a voided
 * check, its amount struck through), and date · vendor or payee · requester ·
 * status. Purchase and check request numbers are links for a finance viewer
 * (seesAllRequests); expense reports are not (finance.manage only).
 *
 * The stand-in server keeps the department's records and applies
 * FinanceService.list_budget_transactions to them: a purchase request
 * approved, ordered or received is encumbered at its estimate and dated by
 * its approval, a paid one spent at its actual amount (else the estimate)
 * and dated by its payment; an issued check is spent and a voided one is
 * listed with effect "none", both dated by the check date; an expense
 * report's line items charged to this line (the item's budget, not the
 * report's) are encumbered once the report is approved with its commitment
 * recorded, and spent once it is paid. Drafts, submitted, denied and pending
 * records, and an item charged to another line, are not listed. The line's
 * spent and encumbered totals are what _mutate_budget accumulated from the
 * same records (a voided check's spend taken back), so the rows add up to
 * them: asserted on the screen, row by row, and against the figures.
 *
 * The page only reads, so the assertion on writes is that there are none.
 * Asserted too: no GET is left unmocked. Every name, number and amount is
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const EMS_LINE = 'b0000000-0000-4000-8000-000000000041';
const FUEL_LINE = 'b0000000-0000-4000-8000-000000000042';
const SUPPLIES_LINE = 'b0000000-0000-4000-8000-000000000043';
const PERMISSIONS = ['finance.view', 'finance.request', 'events.view', 'training.view'];

const CATEGORIES = [
  { id: 'cat-ems-supplies', name: 'EMS Supplies', owner: { id: 'pos-ems-coordinator', name: 'EMS Coordinator' } },
  { id: 'cat-fuel', name: 'Fuel', owner: { id: 'pos-fleet-officer', name: 'Fleet Officer' } },
  { id: 'cat-station-supplies', name: 'Station Supplies', owner: null },
];

const state = {
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const money = (n: number) => n.toFixed(2);
const cents = (n: number) => Math.round(n * 100);

type PrStatus = 'draft' | 'pending' | 'approved' | 'ordered' | 'received' | 'paid' | 'denied' | 'cancelled';
type CkStatus = 'draft' | 'pending' | 'approved' | 'issued' | 'voided' | 'denied' | 'cancelled';
type ErStatus = 'draft' | 'submitted' | 'pending' | 'approved' | 'paid' | 'denied' | 'cancelled';

interface Purchase {
  id: string;
  budgetId: string;
  number: string;
  title: string;
  vendor: string;
  requester: string;
  status: PrStatus;
  estimated: number;
  actual: number | null;
  created: Date;
  approved: Date | null;
  paid: Date | null;
}
interface Check {
  id: string;
  budgetId: string;
  number: string;
  memo: string | null;
  purpose: string;
  payee: string;
  requester: string;
  status: CkStatus;
  amount: number;
  checkDate: Date | null;
  updated: Date;
}
interface Report {
  id: string;
  number: string;
  submitter: string;
  status: ErStatus;
  approved: Date | null;
  committed: Date | null;
  paid: Date | null;
  items: { id: string; budgetId: string; description: string; merchant: string; amount: number }[];
}

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const y = String(year);
  const at = (offset: number, hour: number, minute = 0) => zoned(zoneDay(offset), hour, minute);
  const stamp = at(-200, 9).toISOString();
  const fy = {
    id: `fy-${y}`,
    organizationId: ORG,
    name: `FY ${y}`,
    startDate: `${y}-01-01`,
    endDate: `${y}-12-31`,
    status: 'active',
    isLocked: false,
    closeDue: false,
    planningStage: null,
    requestDeadline: null,
    requestsOpen: false,
    createdBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const purchases: Purchase[] = [
    {
      id: 'pr-0152',
      budgetId: EMS_LINE,
      number: `PR-${y}-0152`,
      title: 'AED pads, adult and pediatric',
      vendor: 'Example Medical Supply Co.',
      requester: 'Morgan Ellery',
      status: 'ordered',
      estimated: 1240,
      actual: null,
      created: at(-6, 9, 15),
      approved: at(-3, 14, 30),
      paid: null,
    },
    {
      id: 'pr-0117',
      budgetId: EMS_LINE,
      number: `PR-${y}-0117`,
      title: 'Oxygen cylinder refills',
      vendor: 'Example Medical Gas Co.',
      requester: 'Jamie Ortega',
      status: 'paid',
      estimated: 2400,
      actual: 2310.5,
      created: at(-45, 10),
      approved: at(-42, 16),
      paid: at(-30, 11),
    },
    // Never counted against the line, so never listed.
    {
      id: 'pr-0160',
      budgetId: EMS_LINE,
      number: `PR-${y}-0160`,
      title: 'Vacuum splint kits',
      vendor: 'Example Medical Supply Co.',
      requester: 'Morgan Ellery',
      status: 'draft',
      estimated: 300,
      actual: null,
      created: at(-1, 8),
      approved: null,
      paid: null,
    },
    {
      id: 'pr-0149',
      budgetId: EMS_LINE,
      number: `PR-${y}-0149`,
      title: 'Powered stair chair',
      vendor: 'Example Rescue Equipment',
      requester: 'Jamie Ortega',
      status: 'denied',
      estimated: 2900,
      actual: null,
      created: at(-12, 13),
      approved: null,
      paid: null,
    },
  ];
  const checks: Check[] = [
    {
      id: 'ck-0034',
      budgetId: EMS_LINE,
      number: `CK-${y}-0034`,
      memo: null,
      purpose: 'Recertification class deposit',
      payee: 'Example CPR Training LLC',
      requester: 'Morgan Ellery',
      status: 'voided',
      amount: 350,
      checkDate: at(-9, 10),
      updated: at(-7, 15),
    },
    {
      id: 'ck-0029',
      budgetId: EMS_LINE,
      number: `CK-${y}-0029`,
      memo: 'CPR instructor fee',
      purpose: 'Instructor for the November CPR night',
      payee: 'Example CPR Training LLC',
      requester: 'Morgan Ellery',
      status: 'issued',
      amount: 425,
      checkDate: at(-16, 11),
      updated: at(-16, 11),
    },
    {
      id: 'ck-0036',
      budgetId: EMS_LINE,
      number: `CK-${y}-0036`,
      memo: null,
      purpose: 'Glucometer calibration',
      payee: 'Example Biomedical Services',
      requester: 'Jamie Ortega',
      status: 'pending',
      amount: 200,
      checkDate: null,
      updated: at(-2, 9),
    },
  ];
  const reports: Report[] = [
    {
      id: 'er-0031',
      number: `ER-${y}-0031`,
      submitter: 'Casey Lindqvist',
      status: 'approved',
      approved: at(-5, 17),
      committed: at(-5, 17),
      paid: null,
      items: [
        {
          id: 'eli-0031-1',
          budgetId: EMS_LINE,
          description: 'Trauma shears and tourniquets',
          merchant: 'Example Outfitters',
          amount: 186.4,
        },
        // Charged to another line on the same report: listed there, not here.
        {
          id: 'eli-0031-2',
          budgetId: SUPPLIES_LINE,
          description: 'Coffee for the CPR night',
          merchant: 'Example Grocery',
          amount: 23.1,
        },
      ],
    },
    {
      id: 'er-0026',
      number: `ER-${y}-0026`,
      submitter: 'Casey Lindqvist',
      status: 'paid',
      approved: at(-25, 12),
      committed: at(-25, 12),
      paid: at(-21, 10),
      items: [
        {
          id: 'eli-0026-1',
          budgetId: EMS_LINE,
          description: 'Oral glucose gel',
          merchant: 'Example Pharmacy',
          amount: 64.2,
        },
        {
          id: 'eli-0026-2',
          budgetId: EMS_LINE,
          description: 'Exam gloves, two cases',
          merchant: 'Example Medical Supply Co.',
          amount: 118.75,
        },
      ],
    },
    {
      id: 'er-0033',
      number: `ER-${y}-0033`,
      submitter: 'Jamie Ortega',
      status: 'submitted',
      approved: null,
      committed: null,
      paid: null,
      items: [
        {
          id: 'eli-0033-1',
          budgetId: EMS_LINE,
          description: 'Bite blocks',
          merchant: 'Example Pharmacy',
          amount: 41.6,
        },
      ],
    },
  ];
  return { today, year, stamp, fy, purchases, checks, reports, now: at(0, 10) };
}
type Fixtures = ReturnType<typeof fixtures>;

interface Movement {
  id: string;
  kind: 'purchase_request' | 'check_request' | 'expense_report';
  entityId: string;
  number: string;
  description: string | null;
  counterparty: string | null;
  requesterName: string | null;
  status: string;
  amount: number;
  effect: 'spent' | 'encumbered' | 'none';
  occurredAt: Date;
}

/** FinanceService.list_budget_transactions over the stand-in records, newest first. */
function movements(f: Fixtures, budgetId: string): Movement[] {
  const rows: Movement[] = [];
  for (const pr of f.purchases) {
    if (pr.budgetId !== budgetId || !['approved', 'ordered', 'received', 'paid'].includes(pr.status)) continue;
    const paid = pr.status === 'paid';
    rows.push({
      id: pr.id,
      kind: 'purchase_request',
      entityId: pr.id,
      number: pr.number,
      description: pr.title,
      counterparty: pr.vendor,
      requesterName: pr.requester,
      status: pr.status,
      amount: paid ? (pr.actual ?? pr.estimated) : pr.estimated,
      effect: paid ? 'spent' : 'encumbered',
      occurredAt: (paid ? pr.paid : (pr.approved ?? pr.created)) ?? pr.created,
    });
  }
  for (const ck of f.checks) {
    if (ck.budgetId !== budgetId || !['issued', 'voided'].includes(ck.status)) continue;
    rows.push({
      id: ck.id,
      kind: 'check_request',
      entityId: ck.id,
      number: ck.number,
      description: ck.memo ?? ck.purpose,
      counterparty: ck.payee,
      requesterName: ck.requester,
      status: ck.status,
      amount: ck.amount,
      effect: ck.status === 'issued' ? 'spent' : 'none',
      occurredAt: ck.checkDate ?? ck.updated,
    });
  }
  for (const er of f.reports) {
    const paid = er.status === 'paid';
    if (!paid && !(er.status === 'approved' && er.committed)) continue;
    for (const item of er.items) {
      if (item.budgetId !== budgetId) continue;
      rows.push({
        id: item.id,
        kind: 'expense_report',
        entityId: er.id,
        number: er.number,
        description: item.description,
        counterparty: item.merchant,
        requesterName: er.submitter,
        status: er.status,
        amount: item.amount,
        effect: paid ? 'spent' : 'encumbered',
        occurredAt: (paid ? er.paid : er.approved) ?? f.now,
      });
    }
  }
  // ORDER BY occurred_at DESC, row_id DESC
  return rows.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime() || (a.id < b.id ? 1 : -1));
}

interface Line {
  id: string;
  categoryId: string;
  budgeted: number;
  // The other lines' totals stand on their own; this one's come from its records.
  spent?: number;
  encumbered?: number;
}

const LINES: Line[] = [
  { id: EMS_LINE, categoryId: 'cat-ems-supplies', budgeted: 9000 },
  { id: FUEL_LINE, categoryId: 'cat-fuel', budgeted: 18000, spent: 11240.6, encumbered: 900 },
  { id: SUPPLIES_LINE, categoryId: 'cat-station-supplies', budgeted: 4000, spent: 1985.3, encumbered: 23.1 },
];

/**
 * The line's stored totals: what _mutate_budget accumulated as each record
 * was approved, paid, issued or voided. A paid purchase request's estimate was
 * released and its actual amount spent; a voided check's spend was taken back.
 */
function totals(f: Fixtures, line: Line) {
  if (line.id !== EMS_LINE) return { spent: line.spent ?? 0, encumbered: line.encumbered ?? 0 };
  let spent = 0;
  let encumbered = 0;
  for (const m of movements(f, line.id)) {
    if (m.effect === 'spent') spent += cents(m.amount);
    if (m.effect === 'encumbered') encumbered += cents(m.amount);
  }
  return { spent: spent / 100, encumbered: encumbered / 100 };
}

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures, line: Line) {
  const cat = CATEGORIES.find((c) => c.id === line.categoryId);
  const t = totals(f, line);
  return {
    id: line.id,
    organizationId: ORG,
    fiscalYearId: f.fy.id,
    categoryId: line.categoryId,
    amountBudgeted: money(line.budgeted),
    amountSpent: money(t.spent),
    amountEncumbered: money(t.encumbered),
    notes: line.id === EMS_LINE ? 'Medical consumables, oxygen and CPR training.' : null,
    categoryName: cat?.name ?? null,
    fiscalYearName: f.fy.name,
    fiscalYearStatus: f.fy.status,
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: cat?.owner?.id ?? null,
    effectiveOwnerPositionName: cat?.owner?.name ?? null,
    ownerInherited: Boolean(cat?.owner),
    originalAmount: money(line.budgeted),
    amendmentsTotal: '0.00',
    amendmentCount: 0,
    pendingAmendmentCount: 0,
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: 'u-treasurer',
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

const categoryRow = (f: Fixtures, c: (typeof CATEGORIES)[number], i: number) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: null,
  parentCategoryId: null,
  sortOrder: i,
  isActive: true,
  qbAccountName: null,
  ownerPositionId: c.owner?.id ?? null,
  ownerPositionName: c.owner?.name ?? null,
  functionalClass: null,
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [],
  path: [c.name],
  inactiveThrough: null,
  createdAt: f.stamp,
  updatedAt: f.stamp,
});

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
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route('**/api/v1/finance/budget-categories', (route) =>
    json(
      route,
      CATEGORIES.map((c, i) => categoryRow(f, c, i))
    )
  );

  const base = '/api/v1/finance/budgets';
  await page.route(
    (url) => url.pathname === base || url.pathname.startsWith(`${base}/`),
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const url = new URL(req.url());
      const path = url.pathname.slice(base.length);
      if (path === '') {
        const yearId = url.searchParams.get('fiscal_year_id');
        return json(route, yearId === f.fy.id ? LINES.map((l) => budgetRow(f, l)) : []);
      }
      const line = LINES.find((l) => path === `/${l.id}` || path.startsWith(`/${l.id}/`));
      if (!line) return json(route, { detail: 'Budget not found' }, 404);
      const sub = path.slice(`/${line.id}`.length);
      if (sub === '') return json(route, budgetRow(f, line));
      if (sub === '/amendments') return json(route, []);
      if (sub === '/transactions') {
        const limit = Number(url.searchParams.get('limit') ?? 25);
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const all = movements(f, line.id);
        return json(route, {
          items: all.slice(offset, offset + limit).map((m) => ({
            ...m,
            amount: money(m.amount),
            occurredAt: m.occurredAt.toISOString(),
          })),
          total: all.length,
          limit,
          offset,
        });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ki-budget-detail', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, f);

  const main = page.getByRole('main');
  // Off camera, the line's page once, so the dev server has built its code
  // before the shots reach it.
  await page.goto(`/finance/budgets/${EMS_LINE}`);
  await main.getByRole('heading', { name: 'Transaction History' }).waitFor();
  await page.goto('/finance/budgets');

  const lineLink = main.getByRole('link', { name: 'EMS Supplies', exact: true });
  await lineLink.waitFor();
  await settle(page);

  const stat = (label: string) =>
    main
      .locator('p', { hasText: new RegExp(`^${label}$`) })
      .first()
      .locator('xpath=following-sibling::p[1]');
  const fact = (label: string) => main.locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=../dd');
  const history = main.getByRole('list', { name: 'Transactions' });
  const rows = history.getByRole('listitem');
  const row = (description: string) => rows.filter({ hasText: description });
  const badge = (description: string) => row(description).locator('span.rounded-full');

  // What the screen should add up to, from the stand-in's own records.
  const all = movements(f, EMS_LINE);
  const sum = (effect: Movement['effect']) =>
    all.filter((m) => m.effect === effect).reduce((s, m) => s + cents(m.amount), 0) / 100;
  const t = totals(f, LINES[0] ?? { id: EMS_LINE, categoryId: '', budgeted: 0 });
  expect(sum('spent')).toBe(2918.45);
  expect(sum('encumbered')).toBe(1426.4);
  expect(t).toEqual({ spent: 2918.45, encumbered: 1426.4 });

  await recordShots(page, '8ki-budget-detail', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1600);
      await centre(page, lineLink);
      await page.waitForTimeout(900);
      await tap(page, lineLink);
      await page.waitForURL(`**/finance/budgets/${EMS_LINE}`);
      await expect(main.getByRole('heading', { name: 'EMS Supplies', exact: true, level: 2 })).toBeVisible();
      await settle(page);
    });

    await shot('figures', async () => {
      await expect(fact('Station')).toHaveText('Department-wide');
      await expect(fact('Owner')).toHaveText('EMS Coordinator (from category)');
      await expect(stat('Budgeted')).toHaveText('$9,000');
      await expect(stat('Spent')).toHaveText('$2,918');
      await expect(stat('Committed')).toHaveText('$1,426');
      await expect(stat('Remaining')).toHaveText('$4,655');
      // (2,918.45 + 1,426.40) / 9,000
      await expect(main.getByText('48.3% used', { exact: true })).toBeVisible();
      // A finance viewer, not a manager: nothing to change here.
      for (const name of ['Add amendment', 'Edit']) {
        await expect(main.getByRole('button', { name, exact: true })).toHaveCount(0);
      }
      await centre(page, stat('Spent'));
      await expect(main.getByRole('heading', { name: 'EMS Supplies', exact: true, level: 2 })).toBeInViewport();
      await expect(main.getByText('48.3% used', { exact: true })).toBeInViewport();
      await page.waitForTimeout(1200);
    });

    await shot('committed', async () => {
      await expect(rows).toHaveCount(7);
      await expect(rows.nth(0)).toContainText(`Purchase request PR-${String(f.year)}-0152`);
      await expect(badge('AED pads')).toHaveText('Committed');
      await expect(row('AED pads')).toContainText('$1,240.00');
      await expect(row('AED pads')).toContainText('Example Medical Supply Co. · Requested by Morgan Ellery · Ordered');
      await expect(rows.nth(1)).toContainText(`Expense report ER-${String(f.year)}-0031`);
      await expect(badge('Trauma shears')).toHaveText('Committed');
      await expect(row('Trauma shears')).toContainText('$186.40');
      await expect(row('Trauma shears')).toContainText('Requested by Casey Lindqvist · Approved');
      // The coffee on the same report is another line's.
      await expect(row('Coffee')).toHaveCount(0);
      await centre(page, main.getByRole('heading', { name: 'Transaction History' }));
      await page.waitForTimeout(1500);
      await centre(page, rows.nth(1));
      await page.waitForTimeout(1200);
    });

    await shot('reversed', async () => {
      const voided = row('Recertification class deposit');
      await expect(rows.nth(2)).toContainText(`Check request CK-${String(f.year)}-0034`);
      await expect(badge('Recertification class deposit')).toHaveText('Reversed');
      await expect(voided.locator('span.line-through')).toHaveText('$350.00');
      await expect(voided).toContainText('Voided');
      await centre(page, voided);
      await page.waitForTimeout(1500);
    });

    await shot('spent', async () => {
      await expect(rows.nth(3)).toContainText(`Check request CK-${String(f.year)}-0029`);
      await expect(badge('CPR instructor fee')).toHaveText('Spent');
      await expect(row('CPR instructor fee')).toContainText('$425.00');
      await expect(row('CPR instructor fee')).toContainText('Issued');
      for (const [description, amount] of [
        ['Exam gloves', '$118.75'],
        ['Oral glucose gel', '$64.20'],
      ] as const) {
        await expect(row(description)).toContainText(`Expense report ER-${String(f.year)}-0026`);
        await expect(badge(description)).toHaveText('Spent');
        await expect(row(description)).toContainText(amount);
        await expect(row(description)).toContainText('Paid');
      }
      // Paid at its actual amount, not the $2,400.00 estimate.
      await expect(rows.nth(6)).toContainText(`Purchase request PR-${String(f.year)}-0117`);
      await expect(badge('Oxygen cylinder refills')).toHaveText('Spent');
      await expect(row('Oxygen cylinder refills')).toContainText('$2,310.50');
      await expect(row('Oxygen cylinder refills')).not.toContainText('$2,400.00');
      // Drafts, denied, submitted and pending records never moved the line.
      for (const description of ['Vacuum splint', 'stair chair', 'Glucometer', 'Bite blocks']) {
        await expect(row(description)).toHaveCount(0);
      }
      // A finance viewer opens any purchase or check request, but not others' expense reports.
      await expect(history.getByRole('link')).toHaveText([
        `PR-${String(f.year)}-0152`,
        `CK-${String(f.year)}-0034`,
        `CK-${String(f.year)}-0029`,
        `PR-${String(f.year)}-0117`,
      ]);
      await centre(page, row('CPR instructor fee'));
      await page.waitForTimeout(1300);
      await centre(page, row('Oral glucose gel'));
      await page.waitForTimeout(1300);
      await centre(page, row('Oxygen cylinder refills'));
      await page.waitForTimeout(1200);
    });

    await shot('sums', async () => {
      // Every row's badge and amount, as the screen shows them, add up to the figures above.
      const shown = await rows.evaluateAll((items) =>
        items.map((li) => ({
          effect: li.querySelector('span.rounded-full')?.textContent ?? '',
          amount: Number((li.querySelector('span.font-semibold')?.textContent ?? '').replace(/[$,]/g, '')),
        }))
      );
      const add = (effect: string) =>
        shown.filter((s) => s.effect === effect).reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100;
      expect(add('Spent')).toBe(2918.45);
      expect(add('Committed')).toBe(1426.4);
      expect(shown.filter((s) => s.effect === 'Reversed')).toHaveLength(1);
      await centre(page, stat('Spent'));
      await expect(stat('Spent')).toBeInViewport();
      await expect(stat('Committed')).toBeInViewport();
      await settle(page);
      await page.waitForTimeout(1500);
    });
  });

  // The page only reads: nothing is written.
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
