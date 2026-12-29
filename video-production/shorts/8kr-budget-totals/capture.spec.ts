import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8KR — "Reading the Budgets Page", on a phone.
 *
 * A finance viewer (finance.view, finance.request; no finance.manage) opens
 * Finance › Budgets. BudgetsPage picks the active fiscal year, then shows four
 * summary cards (Total Budgeted, Total Spent, Encumbered, Remaining, in whole
 * dollars) summed from the lines on screen, the Spent / Encumbered / Remaining
 * legend, and the lines, which on a phone reflow into cards. Each line has a
 * "% used" bar: spent plus encumbered over budgeted, 0 when nothing is
 * budgeted, "Near limit" past 90% and "Over budget" past 100%. Lines are
 * grouped by groupBudgetsByCategoryTree under their top-level category, a
 * sub-category's line indented beneath it, and a group that holds sub-lines
 * closes with a "<category> total" row. The Total row at the foot and the
 * cards sum the same lines, so choosing a station narrows both.
 *
 * The page sums the lines itself rather than reading
 * GET /finance/budgets/summary; the stand-in serves that endpoint too, built
 * as FinanceService.get_budget_summary builds it, and the capture asserts the
 * cards agree with it for the whole year. Each line is a BudgetResponse as
 * FinanceService._budget_row builds it (no amendments, nothing planned).
 *
 * The page only reads, so the assertion on writes is that there are none.
 * Asserted too: no GET is left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const PERMISSIONS = ['finance.view', 'finance.request', 'events.view', 'training.view'];

const STATIONS = {
  one: { id: 'fac-station-1', name: 'Station 1' },
  two: { id: 'fac-station-2', name: 'Station 2' },
};

const QM = { id: 'pos-qm', name: 'Quartermaster' };
const TRAINING = { id: 'pos-training', name: 'Training Officer' };

interface Category {
  id: string;
  name: string;
  parent: string | null;
  sortOrder: number;
  owner: { id: string; name: string } | null;
}

const CATEGORIES: Category[] = [
  { id: 'cat-fuel', name: 'Fuel', parent: null, sortOrder: 0, owner: { id: 'pos-fleet', name: 'Fleet Officer' } },
  {
    id: 'cat-quartermaster',
    name: 'Quartermaster',
    parent: null,
    sortOrder: 1,
    owner: QM,
  },
  { id: 'cat-boots', name: 'Station Boots', parent: 'cat-quartermaster', sortOrder: 0, owner: QM },
  { id: 'cat-brass', name: 'Officer Brass', parent: 'cat-quartermaster', sortOrder: 1, owner: QM },
  {
    id: 'cat-training',
    name: 'Training',
    parent: null,
    sortOrder: 2,
    owner: TRAINING,
  },
  { id: 'cat-course-fees', name: 'Course Fees', parent: 'cat-training', sortOrder: 0, owner: TRAINING },
  { id: 'cat-travel', name: 'Travel', parent: 'cat-training', sortOrder: 1, owner: TRAINING },
  { id: 'cat-public-ed', name: 'Public Education', parent: null, sortOrder: 3, owner: null },
];

interface Line {
  id: string;
  categoryId: string;
  station: { id: string; name: string } | null;
  budgeted: number;
  spent: number;
  encumbered: number;
}

// UUID-shaped, as the backend's are. The backend lists by id, and the page
// keeps that order among lines of one category.
const LINES: Line[] = [
  {
    id: 'b0000000-0000-4000-8000-000000000051',
    categoryId: 'cat-fuel',
    station: null,
    budgeted: 18000,
    spent: 15420.6,
    encumbered: 940,
  },
  {
    id: 'b0000000-0000-4000-8000-000000000052',
    categoryId: 'cat-quartermaster',
    station: null,
    budgeted: 6000,
    spent: 2310,
    encumbered: 450,
  },
  {
    id: 'b0000000-0000-4000-8000-000000000053',
    categoryId: 'cat-boots',
    station: null,
    budgeted: 4500,
    spent: 1980,
    encumbered: 0,
  },
  {
    id: 'b0000000-0000-4000-8000-000000000054',
    categoryId: 'cat-brass',
    station: null,
    budgeted: 1200,
    spent: 315.4,
    encumbered: 120,
  },
  {
    id: 'b0000000-0000-4000-8000-000000000055',
    categoryId: 'cat-course-fees',
    station: STATIONS.one,
    budgeted: 5000,
    spent: 1850,
    encumbered: 600,
  },
  {
    id: 'b0000000-0000-4000-8000-000000000056',
    categoryId: 'cat-course-fees',
    station: STATIONS.two,
    budgeted: 3000,
    spent: 900,
    encumbered: 0,
  },
  {
    id: 'b0000000-0000-4000-8000-000000000057',
    categoryId: 'cat-travel',
    station: null,
    budgeted: 2500,
    spent: 1120.75,
    encumbered: 380,
  },
  // Kept on the books with nothing in it until the grant decision.
  {
    id: 'b0000000-0000-4000-8000-000000000058',
    categoryId: 'cat-public-ed',
    station: null,
    budgeted: 0,
    spent: 0,
    encumbered: 0,
  },
];

const state = {
  writes: [] as string[],
  unmocked: new Set<string>(),
  budgetQueries: [] as Record<string, string>[],
};

const money = (n: number) => n.toFixed(2);
const cents = (n: number) => Math.round(n * 100);
const whole = (n: number) => `${n < 0 ? '-' : ''}$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;

/** FinanceService.get_budget_summary over the stand-in lines, to the cent. */
function budgetSummary(lines: Line[]) {
  const totalBudgeted = lines.reduce((s, l) => s + cents(l.budgeted), 0);
  const totalSpent = lines.reduce((s, l) => s + cents(l.spent), 0);
  const totalEncumbered = lines.reduce((s, l) => s + cents(l.encumbered), 0);
  const totalRemaining = totalBudgeted - totalSpent - totalEncumbered;
  const percentUsed = totalBudgeted > 0 ? ((totalSpent + totalEncumbered) / totalBudgeted) * 100 : 0;
  return {
    totalBudgeted: totalBudgeted / 100,
    totalSpent: totalSpent / 100,
    totalEncumbered: totalEncumbered / 100,
    totalRemaining: totalRemaining / 100,
    percentUsed: Math.round(percentUsed * 100) / 100,
    categoryBreakdown: [],
  };
}

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const y = String(year);
  const last = String(year - 1);
  const at = (offset: number, hour: number, minute = 0) => zoned(zoneDay(offset), hour, minute);
  const stamp = at(-200, 9).toISOString();
  const fiscalYear = (id: string, name: string, start: string, end: string, status: string, isLocked: boolean) => ({
    id,
    organizationId: ORG,
    name,
    startDate: start,
    endDate: end,
    status,
    isLocked,
    closeDue: false,
    planningStage: null,
    requestDeadline: null,
    requestsOpen: false,
    createdBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
  });
  // The closed year first, so the page has to look for the active one.
  const years = [
    fiscalYear(`fy-${last}`, `FY ${last}`, `${last}-01-01`, `${last}-12-31`, 'closed', true),
    fiscalYear(`fy-${y}`, `FY ${y}`, `${y}-01-01`, `${y}-12-31`, 'active', false),
  ];
  return { today, year, stamp, years, fy: years[1] ?? years[0], now: at(0, 10) };
}
type Fixtures = ReturnType<typeof fixtures>;

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures, line: Line) {
  const cat = CATEGORIES.find((c) => c.id === line.categoryId);
  return {
    id: line.id,
    organizationId: ORG,
    fiscalYearId: f.fy?.id,
    categoryId: line.categoryId,
    amountBudgeted: money(line.budgeted),
    amountSpent: money(line.spent),
    amountEncumbered: money(line.encumbered),
    notes: null,
    categoryName: cat?.name ?? null,
    fiscalYearName: f.fy?.name,
    fiscalYearStatus: f.fy?.status,
    stationId: line.station?.id ?? null,
    stationName: line.station?.name ?? null,
    ownerPositionId: null,
    ownerPositionName: null,
    // resolve_owner: no line has an owner of its own, so each takes its category's.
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

const pathOf = (c: Category): string[] => {
  const parent = CATEGORIES.find((p) => p.id === c.parent);
  return parent ? [...pathOf(parent), c.name] : [c.name];
};

const categoryRow = (f: Fixtures, c: Category) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: null,
  parentCategoryId: c.parent,
  sortOrder: c.sortOrder,
  isActive: true,
  qbAccountName: null,
  ownerPositionId: c.owner?.id ?? null,
  ownerPositionName: c.owner?.name ?? null,
  functionalClass: null,
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [],
  path: pathOf(c),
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
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, f.years));
  await page.route('**/api/v1/finance/budget-categories', (route) =>
    json(
      route,
      CATEGORIES.map((c) => categoryRow(f, c))
    )
  );

  const base = '/api/v1/finance/budgets';
  await page.route(
    (url) => url.pathname === base || url.pathname.startsWith(`${base}/`),
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const url = new URL(req.url());
      const params = Object.fromEntries(url.searchParams.entries());
      const yearId = url.searchParams.get('fiscal_year_id');
      const inYear = yearId === f.fy?.id ? LINES : [];
      if (url.pathname === base) {
        state.budgetQueries.push(params);
        const stationId = url.searchParams.get('station_id');
        const categoryId = url.searchParams.get('category_id');
        const rows = inYear
          .filter((l) => !stationId || l.station?.id === stationId)
          .filter((l) => !categoryId || l.categoryId === categoryId)
          // ORDER BY Budget.id
          .sort((a, b) => (a.id < b.id ? -1 : 1));
        return json(
          route,
          rows.map((l) => budgetRow(f, l))
        );
      }
      if (url.pathname === `${base}/summary`) {
        if (!yearId) return json(route, { detail: [{ loc: ['query', 'fiscal_year_id'], msg: 'Field required' }] }, 422);
        const s = budgetSummary(inYear);
        return json(route, {
          totalBudgeted: money(s.totalBudgeted),
          totalSpent: money(s.totalSpent),
          totalEncumbered: money(s.totalEncumbered),
          totalRemaining: money(s.totalRemaining),
          percentUsed: s.percentUsed,
          categoryBreakdown: [],
        });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kr-budget-totals', async ({ page }) => {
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
  const fy = f.fy;
  if (!fy) throw new Error('no fiscal year');
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, f);

  const main = page.getByRole('main');
  await page.goto('/finance/budgets');
  const yearSelect = main.getByRole('combobox', { name: 'Fiscal year' });
  const stationSelect = main.getByRole('combobox', { name: 'Station' });
  await main.getByRole('link', { name: 'Fuel', exact: true }).waitFor();
  await settle(page);

  // The whole year, as the backend's summary endpoint reports it.
  const year = budgetSummary(LINES);
  expect(year).toEqual({
    totalBudgeted: 40200,
    totalSpent: 23896.75,
    totalEncumbered: 2490,
    totalRemaining: 13813.25,
    percentUsed: 65.64,
    categoryBreakdown: [],
  });
  const served = (await page.evaluate(
    async (id) => (await fetch(`/api/v1/finance/budgets/summary?fiscal_year_id=${id}`)).json(),
    fy.id
  )) as Record<string, unknown>;
  expect(served).toEqual({
    totalBudgeted: '40200.00',
    totalSpent: '23896.75',
    totalEncumbered: '2490.00',
    totalRemaining: '13813.25',
    percentUsed: 65.64,
    categoryBreakdown: [],
  });

  const stat = (label: string) =>
    main
      .locator('p', { hasText: new RegExp(`^${label}$`) })
      .first()
      .locator('xpath=following-sibling::p[1]');
  const table = main.getByRole('table');
  const bodyRows = table.locator('tbody > tr');
  const lineRow = (name: string) => bodyRows.filter({ has: page.getByRole('link', { name, exact: true }) });
  const cell = (row: ReturnType<typeof lineRow>, label: string) => row.locator(`td[data-label="${label}"]`);
  const subtotal = (name: string) => bodyRows.filter({ has: page.getByRole('rowheader', { name: `${name} total` }) });
  const foot = table.locator('tfoot > tr');

  const expectCards = async (s: ReturnType<typeof budgetSummary>) => {
    await expect(stat('Total Budgeted')).toHaveText(whole(s.totalBudgeted));
    await expect(stat('Total Spent')).toHaveText(whole(s.totalSpent));
    await expect(stat('Encumbered')).toHaveText(whole(s.totalEncumbered));
    await expect(stat('Remaining')).toHaveText(whole(s.totalRemaining));
    await expect(cell(foot, 'Budgeted')).toHaveText(whole(s.totalBudgeted));
    await expect(cell(foot, 'Spent')).toHaveText(whole(s.totalSpent));
    await expect(cell(foot, 'Encumbered')).toHaveText(whole(s.totalEncumbered));
    await expect(cell(foot, 'Remaining')).toHaveText(whole(s.totalRemaining));
  };

  await recordShots(page, '8kr-budget-totals', async (shot) => {
    await shot('hook', async () => {
      // The active year, though the closed one is listed first.
      await expect(yearSelect).toHaveValue(fy.id);
      await expect(yearSelect.locator('option:checked')).toHaveText(`FY ${String(f.year)} (Active)`);
      await expect(main.getByRole('heading', { name: 'Budgets', exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Add budget line' })).toHaveCount(0);
      await page.waitForTimeout(1500);
    });

    await shot('totals', async () => {
      await expectCards(year);
      await centre(page, stat('Total Spent'));
      await expect(stat('Total Budgeted')).toBeInViewport();
      await expect(stat('Remaining')).toBeInViewport();
      await page.waitForTimeout(1000);
    });

    await shot('remaining', async () => {
      // $40,200 − $23,896.75 − $2,490
      expect(year.totalRemaining).toBe(year.totalBudgeted - year.totalSpent - year.totalEncumbered);
      await centre(page, stat('Remaining'));
      await page.waitForTimeout(1000);
    });

    await shot('used', async () => {
      const fuel = lineRow('Fuel');
      await expect(cell(fuel, 'Station')).toHaveText('Department-wide');
      await expect(cell(fuel, 'Owner')).toHaveText('Fleet Officer (from category)');
      await expect(cell(fuel, 'Budgeted')).toHaveText('$18,000');
      await expect(cell(fuel, 'Spent')).toHaveText('$15,421');
      await expect(cell(fuel, 'Encumbered')).toHaveText('$940');
      await expect(cell(fuel, 'Remaining')).toHaveText('$1,639');
      // (15,420.60 + 940) / 18,000 = 90.9%
      await expect(cell(fuel, '% Used')).toContainText('91% used');
      await expect(cell(fuel, '% Used')).toContainText('Near limit');
      // Spent alone would be 86%, which is not past 90.
      await expect(cell(lineRow('Quartermaster'), '% Used')).toHaveText('46% used');
      await centre(page, cell(fuel, 'Encumbered'));
      await page.waitForTimeout(1500);
      await centre(page, cell(fuel, '% Used'));
      await page.waitForTimeout(1000);
    });

    await shot('zero', async () => {
      const publicEd = lineRow('Public Education');
      await expect(cell(publicEd, 'Budgeted')).toHaveText('$0');
      await expect(cell(publicEd, 'Remaining')).toHaveText('$0');
      await expect(cell(publicEd, '% Used')).toHaveText('0% used');
      await expect(cell(publicEd, 'Owner')).toHaveText('—');
      await centre(page, cell(publicEd, '% Used'));
      await page.waitForTimeout(1200);
    });

    await shot('groups', async () => {
      // Tree order: Fuel; Quartermaster and its two sub-lines; Training's
      // sub-lines (no line of its own); Public Education. Groups with sub-lines
      // close with a total; Fuel and Public Education do not.
      const order = await bodyRows.evaluateAll((trs) =>
        trs.map((tr) => (tr.querySelector('a')?.textContent ?? tr.querySelector('th')?.textContent ?? '').trim())
      );
      expect(order).toEqual([
        'Fuel',
        'Quartermaster',
        'Station Boots',
        'Officer Brass',
        'Quartermaster total',
        'Course Fees',
        'Course Fees',
        'Travel',
        'Training total',
        'Public Education',
      ]);
      const qm = subtotal('Quartermaster');
      await expect(cell(qm, 'Budgeted')).toHaveText('$11,700');
      await expect(cell(qm, 'Spent')).toHaveText('$4,605');
      await expect(cell(qm, 'Encumbered')).toHaveText('$570');
      await expect(cell(qm, 'Remaining')).toHaveText('$6,525');
      const tr = subtotal('Training');
      await expect(cell(tr, 'Budgeted')).toHaveText('$10,500');
      await expect(cell(tr, 'Spent')).toHaveText('$3,871');
      await expect(cell(tr, 'Encumbered')).toHaveText('$980');
      await expect(cell(tr, 'Remaining')).toHaveText('$5,649');
      await expect(subtotal('Fuel')).toHaveCount(0);
      await expect(subtotal('Public Education')).toHaveCount(0);
      await centre(page, lineRow('Quartermaster'));
      await page.waitForTimeout(1200);
      await centre(page, lineRow('Officer Brass'));
      await page.waitForTimeout(1200);
      await centre(page, qm);
      await page.waitForTimeout(1200);
    });

    await shot('station', async () => {
      await centre(page, foot);
      await expectCards(year);
      await page.waitForTimeout(1500);
      await choose(page, stationSelect, STATIONS.two.id);
      await expect(bodyRows).toHaveCount(2);
      const two = budgetSummary(LINES.filter((l) => l.station?.id === STATIONS.two.id));
      await expectCards(two);
      await expect(stat('Total Budgeted')).toHaveText('$3,000');
      await expect(stat('Remaining')).toHaveText('$2,100');
      await expect(cell(lineRow('Course Fees'), 'Station')).toHaveText('Station 2');
      await expect(subtotal('Training')).toHaveCount(1);
      await centre(page, stat('Total Spent'));
      await settle(page);
      await page.waitForTimeout(1500);
    });
  });

  // Picking a station filters on the page: the lines are read once, for the year.
  expect(state.budgetQueries).toEqual([{ fiscal_year_id: fy.id, limit: '1000' }]);
  // The page only reads: nothing is written.
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
