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
 * Short 8IG — "Creating a Budget Line", on a phone.
 *
 * The Treasurer (finance.view, finance.manage) opens Finance › Budgets, which
 * shows this year's active budget, and taps Add budget line
 * (BudgetFormDialog). The Fiscal year picker starts on the year the page is
 * showing and offers only the draft and active years (a closed year is left
 * out, asserted). In an active year a new line must start at zero
 * (_amount_by_amendment), so next year's draft, still taking requests, is
 * chosen instead. Category Fire Prevention; the station stays
 * Department-wide; the owner hint reads "Uses the category's owner: Fire
 * Marshal" until the Public Education Officer is picked, when it reads "This
 * line's own owner, in place of the category's." Amount budgeted 9500, then
 * Add budget line: the toast "Budget line added", and the list switches to
 * the new line's year (BudgetsPage.handleSaved) and shows Fire Prevention
 * with $9,500 budgeted and $9,500 remaining.
 *
 * The stand-in server applies FinanceService.create_budget's rules: the
 * fiscal year, category, station and owner position must be the
 * department's; a closed year is refused; a year whose amounts move only by
 * amendment (active, closed, locked, or a draft at board review or adopted)
 * takes a new line only at zero; an inactive category is refused; the
 * amount is zero or more within Numeric(12, 2). There is no rule against a
 * second line on the same category and year, so none is shown.
 *
 * Asserted: exactly one write, the POST of the line with its body field for
 * field; no GET is left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

const ORG = 'org-1';
const NEW_LINE = 'b0000000-0000-4000-8000-000000000019';
const PREVENTION = 'cat-fire-prevention';
const PUB_ED = 'pos-public-education';
const PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];
const MAX_BUDGET = 9999999999.99;
const CLOSED_YEAR = 'This fiscal year is closed. Budget lines can only be added to a draft or active fiscal year.';
const NEW_LINE_AT_ZERO =
  'This budget has gone before the board, so a new line starts at zero. Add it, then record an amendment for its amount, which another officer confirms.';

interface Line {
  id: string;
  yearId: string;
  categoryId: string;
  budgeted: number;
  spent: number;
  encumbered: number;
  stationId: string | null;
  ownerPositionId: string | null;
  notes: string | null;
}

const POSITIONS = [
  { id: 'pos-fire-marshal', name: 'Fire Marshal' },
  { id: 'pos-fleet-officer', name: 'Fleet Officer' },
  { id: PUB_ED, name: 'Public Education Officer' },
  { id: 'pos-quartermaster', name: 'Quartermaster' },
  { id: 'pos-treasurer', name: 'Treasurer' },
];
const STATIONS = [
  { id: 'fac-station-1', name: 'Station 1' },
  { id: 'fac-station-2', name: 'Station 2' },
];

const state = {
  lines: [] as Line[],
  posts: [] as { path: string; body: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  const fy = (y: number, status: 'draft' | 'active' | 'closed', extra: Record<string, unknown> = {}) => ({
    id: `fy-${String(y)}`,
    organizationId: ORG,
    name: `FY ${String(y)}`,
    startDate: `${String(y)}-01-01`,
    endDate: `${String(y)}-12-31`,
    status,
    isLocked: status === 'closed',
    closeDue: false,
    planningStage: null,
    requestDeadline: null,
    requestsOpen: false,
    createdBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
    ...extra,
  });
  const past = fy(year - 1, 'closed');
  const current = fy(year, 'active');
  // Next year's budget, still taking requests from line owners.
  const next = fy(year + 1, 'draft', {
    planningStage: 'requests',
    requestsOpen: true,
  });
  const categories = [
    { id: PREVENTION, name: 'Fire Prevention', owner: 'pos-fire-marshal', active: true },
    { id: 'cat-fuel', name: 'Fuel', owner: 'pos-fleet-officer', active: true },
    { id: 'cat-turnout-gear', name: 'Turnout Gear', owner: 'pos-quartermaster', active: true },
    // Retired: not offered for a new line.
    { id: 'cat-dress-uniforms', name: 'Dress Uniforms', owner: null, active: false },
  ];
  const line = (id: string, yearId: string, categoryId: string, budgeted: number, spent = 0, encumbered = 0): Line => ({
    id,
    yearId,
    categoryId,
    budgeted,
    spent,
    encumbered,
    stationId: null,
    ownerPositionId: null,
    notes: null,
  });
  state.lines = [
    line('bud-fuel-now', current.id, 'cat-fuel', 18000, 8920.5, 500),
    line('bud-gear-now', current.id, 'cat-turnout-gear', 42000, 15600, 3200),
    line('bud-fuel-next', next.id, 'cat-fuel', 19000),
  ];
  return {
    today,
    years: [past, current, next],
    current,
    next,
    categories,
    stamp,
    now: zoned(today, 10, 0),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const money = (n: number) => n.toFixed(2);
const positionName = (id: string | null) => POSITIONS.find((p) => p.id === id)?.name ?? null;

/** Whether a year's amounts now move only by a confirmed amendment (_amount_by_amendment). */
function byAmendment(year: Fixtures['years'][number]): boolean {
  if (year.isLocked) return true;
  if (year.status === 'active' || year.status === 'closed') return true;
  return year.planningStage === 'board_review' || year.planningStage === 'adopted';
}

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures, line: Line) {
  const cat = f.categories.find((c) => c.id === line.categoryId);
  const year = f.years.find((y) => y.id === line.yearId);
  const own = positionName(line.ownerPositionId);
  return {
    id: line.id,
    organizationId: ORG,
    fiscalYearId: line.yearId,
    categoryId: line.categoryId,
    amountBudgeted: money(line.budgeted),
    amountSpent: money(line.spent),
    amountEncumbered: money(line.encumbered),
    notes: line.notes,
    categoryName: cat?.name ?? null,
    fiscalYearName: year?.name ?? null,
    fiscalYearStatus: year?.status ?? null,
    stationId: line.stationId,
    stationName: STATIONS.find((s) => s.id === line.stationId)?.name ?? null,
    ownerPositionId: line.ownerPositionId,
    ownerPositionName: own,
    effectiveOwnerPositionId: line.ownerPositionId ?? cat?.owner ?? null,
    effectiveOwnerPositionName: own ?? positionName(cat?.owner ?? null),
    ownerInherited: !line.ownerPositionId && Boolean(cat?.owner),
    originalAmount: money(line.budgeted),
    amendmentsTotal: '0.00',
    amendmentCount: 0,
    pendingAmendmentCount: 0,
    amountEditable: year ? !byAmendment(year) : false,
    amountPlanned: '0.00',
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

const categoryRow = (f: Fixtures, c: Fixtures['categories'][number], i: number) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: null,
  parentCategoryId: null,
  sortOrder: i,
  isActive: c.active,
  qbAccountName: null,
  ownerPositionId: c.owner,
  ownerPositionName: positionName(c.owner),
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
    json(route, {
      configured: true,
      enabled_modules: ['events', 'training', 'finance'],
      module_settings: {},
    })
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
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, f.years));
  await page.route('**/api/v1/finance/budget-categories', (route) =>
    json(
      route,
      f.categories.map((c, i) => categoryRow(f, c, i))
    )
  );
  await page.route('**/api/v1/finance/position-options', (route) => json(route, POSITIONS));
  await page.route('**/api/v1/finance/station-options', (route) => json(route, STATIONS));

  const base = '/api/v1/finance/budgets';
  await page.route(
    (url) => url.pathname === base,
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'GET') {
        const yearId = url.searchParams.get('fiscal_year_id');
        return json(
          route,
          state.lines.filter((l) => l.yearId === yearId).map((l) => budgetRow(f, l))
        );
      }
      if (req.method() !== 'POST') return route.fallback();
      state.posts.push({ path: url.pathname, body: req.postData() });
      // BudgetCreate, then FinanceService.create_budget.
      const body = req.postDataJSON() as {
        fiscalYearId: string;
        categoryId: string;
        amountBudgeted: string;
        notes?: string;
        stationId?: string;
        ownerPositionId?: string;
      };
      const amount = Number(body.amountBudgeted);
      if (!Number.isFinite(amount) || amount < 0 || amount > MAX_BUDGET) {
        return json(
          route,
          { detail: [{ loc: ['body', 'amount_budgeted'], msg: 'Input should be greater than or equal to 0' }] },
          422
        );
      }
      const year = f.years.find((y) => y.id === body.fiscalYearId);
      const category = f.categories.find((c) => c.id === body.categoryId);
      if (!category) return json(route, { detail: 'Budget category not found' }, 400);
      if (!year) return json(route, { detail: 'Fiscal year not found' }, 400);
      if (body.stationId && !STATIONS.some((s) => s.id === body.stationId)) {
        return json(route, { detail: 'Invalid Station' }, 400);
      }
      if (body.ownerPositionId && !POSITIONS.some((p) => p.id === body.ownerPositionId)) {
        return json(route, { detail: 'Invalid Owner position' }, 400);
      }
      if (year.status === 'closed') return json(route, { detail: CLOSED_YEAR }, 400);
      if (byAmendment(year) && amount !== 0) return json(route, { detail: NEW_LINE_AT_ZERO }, 400);
      if (!category.active) {
        return json(route, { detail: 'This budget category is inactive. Choose an active category.' }, 400);
      }
      const created: Line = {
        id: NEW_LINE,
        yearId: year.id,
        categoryId: category.id,
        budgeted: Math.round(amount * 100) / 100,
        spent: 0,
        encumbered: 0,
        stationId: body.stationId ?? null,
        ownerPositionId: body.ownerPositionId ?? null,
        notes: body.notes ?? null,
      };
      state.lines.push(created);
      return json(route, budgetRow(f, created), 201);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ig-create-budget', async ({ page }) => {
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
  await page.goto('/finance/budgets');

  const main = page.getByRole('main');
  const add = main.getByRole('button', { name: 'Add budget line' });
  const pageYear = main.getByRole('combobox', { name: 'Fiscal year' });
  await add.waitFor();
  await expect(main.getByRole('link', { name: 'Turnout Gear', exact: true })).toBeVisible();
  await expect(pageYear).toHaveValue(f.current.id);
  await settle(page);

  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const year = dialog.getByRole('combobox', { name: 'Fiscal year' });
  const category = dialog.getByRole('combobox', { name: 'Category' });
  const station = dialog.getByRole('combobox', { name: 'Station' });
  const owner = dialog.getByRole('combobox', { name: 'Owner position' });
  const amount = dialog.getByRole('spinbutton', { name: 'Amount budgeted' });

  await recordShots(page, '8ig-create-budget', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await centre(page, add);
      await tap(page, add);
      await dialog.waitFor();
      await expect(dialog.getByRole('heading', { name: 'Add budget line' })).toBeVisible();
      await settle(page);
    });

    await shot('year', async () => {
      // Starts on the year the list is showing; the closed year is not offered.
      await expect(year).toHaveValue(f.current.id);
      await expect(year.locator('option')).toHaveText([
        'Choose a fiscal year',
        `${f.current.name} (Active)`,
        `${f.next.name} (Draft)`,
      ]);
      await centre(page, year);
      await page.waitForTimeout(1500);
      await choose(page, year, f.next.id);
      await expect(year.locator('option:checked')).toHaveText(`${f.next.name} (Draft)`);
      await page.waitForTimeout(600);
    });

    await shot('category', async () => {
      // Active categories only, in the tree's order.
      await expect(category.locator('option')).toHaveText([
        'Choose a category',
        'Fire Prevention',
        'Fuel',
        'Turnout Gear',
      ]);
      await choose(page, category, PREVENTION);
      await expect(station.locator('option:checked')).toHaveText('Department-wide');
      await expect(owner.locator('option:checked')).toHaveText("Use the category's owner");
      await expect(dialog.getByText("Uses the category's owner: Fire Marshal", { exact: true })).toBeVisible();
      await page.waitForTimeout(1300);
      await centre(page, amount);
      await page.waitForTimeout(1200);
    });

    await shot('amount', async () => {
      await centre(page, amount);
      await tap(page, amount);
      await amount.pressSequentially('9500', { delay: 60 });
      await page.waitForTimeout(400);
      await centre(page, owner);
      await choose(page, owner, PUB_ED);
      await expect(
        dialog.getByText("This line's own owner, in place of the category's.", { exact: true })
      ).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('save', async () => {
      const submit = dialog.getByRole('button', { name: 'Add budget line' });
      await centre(page, submit);
      await tap(page, submit);
      await expect(toast).toHaveText('Budget line added');
      await expect(dialog).toBeHidden();
      expect(state.posts).toHaveLength(1);
      expect(state.posts[0]?.path).toBe('/api/v1/finance/budgets');
      expect(JSON.parse(state.posts[0]?.body ?? 'null')).toEqual({
        fiscalYearId: f.next.id,
        categoryId: PREVENTION,
        amountBudgeted: '9500.00',
        ownerPositionId: PUB_ED,
      });
      await expect(pageYear).toHaveValue(f.next.id);
      await main.getByRole('link', { name: 'Fire Prevention', exact: true }).waitFor();
      await settle(page);
    });

    await shot('list', async () => {
      const row = main
        .getByRole('row')
        .filter({ has: page.getByRole('link', { name: 'Fire Prevention', exact: true }) });
      const cell = (label: string) => row.locator(`td[data-label="${label}"]`);
      await expect(cell('Station')).toHaveText('Department-wide');
      await expect(cell('Owner')).toHaveText('Public Education Officer');
      await expect(cell('Budgeted')).toHaveText('$9,500');
      await expect(cell('Spent')).toHaveText('$0');
      await expect(cell('Encumbered')).toHaveText('$0');
      await expect(cell('Remaining')).toHaveText('$9,500');
      await expect(main.getByRole('link', { name: 'Fuel', exact: true })).toBeVisible();
      await expect(main.getByRole('link', { name: 'Turnout Gear', exact: true })).toHaveCount(0);
      await centre(page, cell('Budgeted'));
      await page.waitForTimeout(2500);
    });
  });

  // The new line, and nothing else.
  expect(state.writes).toEqual(['POST /api/v1/finance/budgets']);
  expect([...state.unmocked]).toEqual([]);
});
