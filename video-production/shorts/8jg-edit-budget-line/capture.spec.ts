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
 * Short 8JG — "Editing a Budget Line", on a phone.
 *
 * The Treasurer (finance.view, finance.manage) opens Finance › Budgets, picks
 * next year's draft (still taking requests) in the page's Fiscal year picker
 * and opens its Hose and Nozzles line, which carries $4,800 committed by an
 * approved purchase request. Edit opens BudgetFormDialog in edit mode: the
 * fiscal year and category are shown, not offered ("Set when the line was
 * added."), and the amount is editable because the line's amountEditable is
 * true (_amount_by_amendment is false for a draft taking requests). The
 * amount goes from 12000 to 13500, the station from Department-wide to
 * Station 2, the owner from the category's (Quartermaster) to the Battalion
 * Chief; Save budget line sends every field the form owns, blanks as null,
 * and the page re-reads the line. Edited again to 4000, below the $4,800
 * committed, FinanceService.update_budget raises BudgetLimitExceededError
 * (409 "Insufficient available budget"); the toast shows it and the dialog
 * stays open. Off camera the Treasurer goes to this year's active line, where
 * Edit shows the amount read-only with the by-amendment hint.
 *
 * The stand-in server applies update_budget's rules: station and owner
 * position must be the department's; a changed amount is refused in a locked
 * year, and where amounts move only by amendment; an amount below spent plus
 * encumbered is refused whether or not it changed; then the payload's set
 * fields are applied, an explicit null clearing.
 *
 * Asserted: exactly two writes, both PUTs of the line, each body exactly;
 * none in the active year; no GET is left unmocked. Every name, number and
 * amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

const ORG = 'org-1';
const NEXT_LINE = 'b0000000-0000-4000-8000-000000000027';
const NOW_LINE = 'b0000000-0000-4000-8000-000000000026';
const HOSE = 'cat-hose-nozzles';
const STATION_2 = 'fac-station-2';
const BATTALION_CHIEF = 'pos-battalion-chief';
const PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];
const MAX_BUDGET = 9999999999.99;
const LOCKED_AMOUNT = 'This fiscal year is locked. Budget amounts can no longer be changed or amended.';
const BY_AMENDMENT =
  "Once a budget goes before the board, a line's amount changes only through an amendment, which another officer confirms.";
const AMEND_HINT =
  'This budget has gone before the board. Change the amount with an amendment, which another officer confirms.';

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
  { id: BATTALION_CHIEF, name: 'Battalion Chief' },
  { id: 'pos-fleet-officer', name: 'Fleet Officer' },
  { id: 'pos-quartermaster', name: 'Quartermaster' },
  { id: 'pos-treasurer', name: 'Treasurer' },
];
const STATIONS = [
  { id: 'fac-station-1', name: 'Station 1' },
  { id: STATION_2, name: 'Station 2' },
];

const state = {
  lines: [] as Line[],
  puts: [] as { path: string; body: string | null }[],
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
    { id: 'cat-fuel', name: 'Fuel', owner: 'pos-fleet-officer' },
    { id: HOSE, name: 'Hose and Nozzles', owner: 'pos-quartermaster' },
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
    line(NOW_LINE, current.id, HOSE, 11000, 6200, 900),
    line('bud-fuel-next', next.id, 'cat-fuel', 19000),
    // An approved purchase request for next year already holds $4,800.
    line(NEXT_LINE, next.id, HOSE, 12000, 0, 4800),
  ];
  return {
    today,
    years: [past, current, next],
    current,
    next,
    categories,
    stamp,
    ordered: zoned(zoneDay(-9), 14, 20).toISOString(),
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
  isActive: true,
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

/** What moved the line's totals (list_budget_transactions): the approved order behind next year's $4,800. */
function transactions(f: Fixtures, line: Line) {
  if (line.id !== NEXT_LINE) return [];
  return [
    {
      id: 'pr-0000-0118',
      kind: 'purchase_request',
      entityId: 'pr-0000-0118',
      number: 'PR-2026-0118',
      description: 'Six lengths of attack hose, delivered in January',
      counterparty: 'Example Hose Supply Co.',
      requesterName: 'Morgan Ellery',
      status: 'approved',
      amount: '4800.00',
      effect: 'encumbered',
      occurredAt: f.ordered,
    },
  ];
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
    (url) => url.pathname === base || url.pathname.startsWith(`${base}/`),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(base.length);
      const method = req.method();

      if (path === '' && method === 'GET') {
        const yearId = url.searchParams.get('fiscal_year_id');
        return json(
          route,
          state.lines.filter((l) => l.yearId === yearId).map((l) => budgetRow(f, l))
        );
      }
      const line = state.lines.find((l) => path === `/${l.id}` || path.startsWith(`/${l.id}/`));
      if (!line) return route.fallback();
      const sub = path.slice(`/${line.id}`.length);

      if (sub === '' && method === 'GET') return json(route, budgetRow(f, line));
      if (sub === '/transactions' && method === 'GET') {
        const items = transactions(f, line);
        return json(route, {
          items,
          total: items.length,
          limit: Number(url.searchParams.get('limit') ?? 25),
          offset: 0,
        });
      }
      if (sub === '/amendments' && method === 'GET') return json(route, []);
      if (sub !== '' || method !== 'PUT') return route.fallback();

      state.puts.push({ path: url.pathname, body: req.postData() });
      // BudgetUpdate (exclude_unset), then FinanceService.update_budget.
      const body = req.postDataJSON() as {
        amountBudgeted?: string | null;
        notes?: string | null;
        stationId?: string | null;
        ownerPositionId?: string | null;
      };
      const amount = body.amountBudgeted == null ? null : Number(body.amountBudgeted);
      if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > MAX_BUDGET)) {
        return json(
          route,
          { detail: [{ loc: ['body', 'amount_budgeted'], msg: 'Input should be greater than or equal to 0' }] },
          422
        );
      }
      if (body.stationId && !STATIONS.some((s) => s.id === body.stationId)) {
        return json(route, { detail: 'Invalid Station' }, 400);
      }
      if (body.ownerPositionId && !POSITIONS.some((p) => p.id === body.ownerPositionId)) {
        return json(route, { detail: 'Invalid Owner position' }, 400);
      }
      if (amount !== null) {
        const year = f.years.find((y) => y.id === line.yearId);
        if (amount !== line.budgeted && year) {
          if (year.isLocked) return json(route, { detail: LOCKED_AMOUNT }, 400);
          if (byAmendment(year)) return json(route, { detail: BY_AMENDMENT }, 400);
        }
        // BudgetLimitExceededError, which the endpoint answers with 409.
        if (amount < line.spent + line.encumbered) {
          return json(route, { detail: 'Insufficient available budget' }, 409);
        }
        line.budgeted = Math.round(amount * 100) / 100;
      }
      if ('notes' in body) line.notes = body.notes ?? null;
      if ('stationId' in body) line.stationId = body.stationId ?? null;
      if ('ownerPositionId' in body) line.ownerPositionId = body.ownerPositionId ?? null;
      return json(route, budgetRow(f, line));
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jg-edit-budget-line', async ({ page }) => {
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
  const editButton = main.getByRole('button', { name: 'Edit', exact: true });
  // Off camera, the line's page once, so the dev server has built its code
  // before the shots reach it.
  await page.goto(`/finance/budgets/${NEXT_LINE}`);
  await editButton.waitFor();
  await page.goto('/finance/budgets');

  const pageYear = main.getByRole('combobox', { name: 'Fiscal year' });
  const lineLink = main.getByRole('link', { name: 'Hose and Nozzles', exact: true });
  await lineLink.waitFor();
  await expect(pageYear).toHaveValue(f.current.id);
  await settle(page);

  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const errorToast = page.locator('[data-rht-toaster] [role="alert"]');
  const amount = dialog.getByRole('spinbutton', { name: 'Amount budgeted' });
  const station = dialog.getByRole('combobox', { name: 'Station' });
  const owner = dialog.getByRole('combobox', { name: 'Owner position' });
  const save = dialog.getByRole('button', { name: 'Save budget line' });
  const stat = (label: string) =>
    main
      .locator('p', { hasText: new RegExp(`^${label}$`) })
      .first()
      .locator('xpath=following-sibling::p[1]');
  const fact = (label: string) => main.locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=../dd');

  await recordShots(page, '8jg-edit-budget-line', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(400);
      await centre(page, pageYear);
      await page.waitForTimeout(600);
      await choose(page, pageYear, f.next.id);
      await expect(main.getByRole('link', { name: 'Fuel', exact: true })).toBeVisible();
      await settle(page);
      await centre(page, lineLink);
      await page.waitForTimeout(400);
      await tap(page, lineLink);
      await page.waitForURL(`**/finance/budgets/${NEXT_LINE}`);
      await expect(main.getByRole('heading', { name: 'Hose and Nozzles' })).toBeVisible();
      await expect(stat('Committed')).toHaveText('$4,800');
      await expect(stat('Remaining')).toHaveText('$7,200');
      await expect(fact('Owner')).toHaveText('Quartermaster (from category)');
      await settle(page);
    });

    await shot('edit', async () => {
      await page.waitForTimeout(500);
      await tap(page, editButton);
      await dialog.waitFor();
      await expect(dialog.getByRole('heading', { name: 'Edit budget line' })).toBeVisible();
      await expect(dialog.getByText(`${f.next.name} · Hose and Nozzles`, { exact: true })).toBeVisible();
      await expect(dialog.getByText('Set when the line was added.', { exact: true })).toBeVisible();
      // The year and category are fixed: no picker for either.
      await expect(dialog.getByRole('combobox', { name: 'Fiscal year' })).toHaveCount(0);
      await expect(dialog.getByRole('combobox', { name: 'Category' })).toHaveCount(0);
      await expect(amount).toHaveValue('12000');
      await expect(amount).not.toHaveAttribute('readonly', /.*/);
      await expect(station.locator('option:checked')).toHaveText('Department-wide');
      await expect(owner.locator('option:checked')).toHaveText("Use the category's owner");
      await expect(dialog.getByText("Uses the category's owner: Quartermaster", { exact: true })).toBeVisible();
      await centre(page, amount);
      await settle(page);
    });

    await shot('change', async () => {
      await tap(page, amount);
      await amount.fill('');
      await amount.pressSequentially('13500', { delay: 70 });
      await page.waitForTimeout(400);
      await centre(page, station);
      await choose(page, station, STATION_2);
      await page.waitForTimeout(500);
      await centre(page, owner);
      await choose(page, owner, BATTALION_CHIEF);
      await expect(
        dialog.getByText("This line's own owner, in place of the category's.", { exact: true })
      ).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('save', async () => {
      await centre(page, save);
      await tap(page, save);
      await expect(toast).toHaveText('Budget line saved');
      await expect(dialog).toBeHidden();
      expect(state.puts).toHaveLength(1);
      expect(state.puts[0]?.path).toBe(`/api/v1/finance/budgets/${NEXT_LINE}`);
      // Every field the form owns, the empty notes as null.
      expect(JSON.parse(state.puts[0]?.body ?? 'null')).toEqual({
        amountBudgeted: '13500.00',
        notes: null,
        stationId: STATION_2,
        ownerPositionId: BATTALION_CHIEF,
      });
      await expect(stat('Budgeted')).toHaveText('$13,500');
      await expect(stat('Remaining')).toHaveText('$8,700');
      await expect(fact('Station')).toHaveText('Station 2');
      await expect(fact('Owner')).toHaveText('Battalion Chief');
      await centre(page, main.getByRole('heading', { name: 'Hose and Nozzles' }));
      await settle(page);
    });

    await shot(
      'refuse',
      async () => {
        await page.waitForTimeout(300);
        await tap(page, editButton);
        await dialog.waitFor();
        await expect(amount).toHaveValue('13500');
        await centre(page, amount);
        await tap(page, amount);
        await amount.fill('');
        await amount.pressSequentially('4000', { delay: 60 });
        await page.waitForTimeout(200);
        await centre(page, save);
        await tap(page, save);
        await expect(errorToast).toHaveText('Insufficient available budget');
        expect(state.puts).toHaveLength(2);
        expect(state.puts[1]?.path).toBe(`/api/v1/finance/budgets/${NEXT_LINE}`);
        expect(JSON.parse(state.puts[1]?.body ?? 'null')).toEqual({
          amountBudgeted: '4000.00',
          notes: null,
          stationId: STATION_2,
          ownerPositionId: BATTALION_CHIEF,
        });
        // Still open, still holding what was typed.
        await expect(dialog.getByRole('heading', { name: 'Edit budget line' })).toBeVisible();
        await expect(amount).toHaveValue('4000');
        await centre(page, amount);
        await page.waitForTimeout(300);
      },
      async () => {
        // Nothing was saved; the line kept $13,500.
        expect(state.lines.find((l) => l.id === NEXT_LINE)?.budgeted).toBe(13500);
        // Cancel throws the typed amount away, after asking; then back to the
        // list, which opens on the active year again, and this year's line.
        await page.getByRole('button', { name: 'Close this notice' }).click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await page.getByRole('button', { name: 'Discard changes' }).click();
        await expect(dialog).toHaveCount(0);
        await main.getByRole('link', { name: 'Back to Budgets' }).click();
        await expect(pageYear).toHaveValue(f.current.id);
        await expect(main.getByRole('link', { name: 'Fuel', exact: true })).toBeVisible();
        await lineLink.click();
        await page.waitForURL(`**/finance/budgets/${NOW_LINE}`);
        await editButton.waitFor();
        await expect(main.getByRole('heading', { name: 'Hose and Nozzles' })).toBeVisible();
        await expect(stat('Budgeted')).toHaveText('$11,000');
        await expect(errorToast).toHaveCount(0);
      }
    );

    await shot('active', async () => {
      await page.waitForTimeout(400);
      await tap(page, editButton);
      await dialog.waitFor();
      await expect(dialog.getByText(`${f.current.name} · Hose and Nozzles`, { exact: true })).toBeVisible();
      await expect(amount).toHaveValue('11000');
      await expect(amount).toHaveAttribute('readonly', '');
      await expect(dialog.getByText(AMEND_HINT, { exact: true })).toBeVisible();
      await centre(page, amount);
      await page.waitForTimeout(2500);
    });
  });

  // The two edits of next year's line, and nothing else.
  expect(state.writes).toEqual([
    `PUT /api/v1/finance/budgets/${NEXT_LINE}`,
    `PUT /api/v1/finance/budgets/${NEXT_LINE}`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
