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
 * Short 8JX — "Who Owns a Budget Line", on a phone.
 *
 * As the Treasurer (finance.view, finance.manage, finance.request): Finance
 * Settings › Budget Categories lists Training with "Owner: No owner". Its
 * pencil opens the page's CategoryModal ("Edit Budget Category"); Owner
 * position goes from No owner to Training Officer and Save sends
 * PUT /finance/budget-categories/<Training> with the edit payload (every
 * field the dialog owns, blanks as null). The list reads "Owner: Training
 * Officer".
 *
 * Off camera the Treasurer opens Finance › Budgets on this year's active
 * budget. Both Training lines have no owner of their own, so each reports its
 * category's: "Training Officer (from category)". Apparatus reads "Fleet
 * Officer (from category)", and Public Education, whose category has no owner
 * either, reads "—" (budgetOwnerLabel). The Station 2 Training line is opened
 * and edited in BudgetFormDialog: the owner picker reads "Use the category's
 * owner" with the hint "Uses the category's owner: Training Officer", is set
 * to Captain ("This line's own owner, in place of the category's."), and Save
 * budget line sends PUT /finance/budgets/<line>. The year is active, so the
 * line's amountEditable is false and the form leaves the amount out. Back on
 * the list, that line reads "Captain" and the other still "(from category)".
 *
 * The stand-in server applies the backend's rules: resolve_owner (a line's
 * own owner, else its category's, "inherited" only when the category supplies
 * it); BudgetCategoryUpdate's name bounds and update_budget_category's parent,
 * owner and charge-position checks with exclude_unset semantics;
 * update_budget's station and owner checks and its refusal of a changed
 * amount in an active year. Both endpoints require finance.manage.
 *
 * Asserted: exactly two writes, those two PUTs, each body exactly; each
 * screen's owner wording before and after; no GET left unmocked. Every name
 * and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const APPARATUS = 'cat-apparatus';
const PUBLIC_ED = 'cat-public-education';
const TRAINING = 'cat-training';
const TURNOUT = 'cat-turnout-gear';
const TRAINING_ALL = 'b0000000-0000-4000-8000-000000000031';
const TRAINING_ST2 = 'b0000000-0000-4000-8000-000000000032';
const STATION_2 = 'fac-station-2';
const CAPTAIN = 'pos-captain';
const TRAINING_OFFICER = 'pos-training-officer';
const PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];
const BY_AMENDMENT =
  "Once a budget goes before the board, a line's amount changes only through an amendment, which another officer confirms.";

const POSITIONS = [
  { id: CAPTAIN, name: 'Captain' },
  { id: 'pos-fleet-officer', name: 'Fleet Officer' },
  { id: 'pos-quartermaster', name: 'Quartermaster' },
  { id: TRAINING_OFFICER, name: 'Training Officer' },
  { id: 'pos-treasurer', name: 'Treasurer' },
];
const STATIONS = [
  { id: 'fac-station-1', name: 'Station 1' },
  { id: STATION_2, name: 'Station 2' },
];
const positionName = (id: string | null) => POSITIONS.find((p) => p.id === id)?.name ?? null;

interface Category {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  ownerPositionId: string | null;
  functionalClass: string | null;
  qbAccountName: string | null;
  chargeAccess: 'open' | 'restricted' | null;
  chargePositionIds: string[];
}

interface Line {
  id: string;
  categoryId: string;
  budgeted: number;
  spent: number;
  encumbered: number;
  stationId: string | null;
  ownerPositionId: string | null;
  notes: string | null;
}

const state = {
  categories: [] as Category[],
  lines: [] as Line[],
  puts: [] as { path: string; body: unknown }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const category = (id: string, name: string, sortOrder: number, owner: string | null, description: string | null) => ({
  id,
  name,
  description,
  sortOrder,
  ownerPositionId: owner,
  functionalClass: 'program',
  qbAccountName: null,
  chargeAccess: null,
  chargePositionIds: [],
});

const line = (id: string, categoryId: string, budgeted: number, spent: number, encumbered = 0): Line => ({
  id,
  categoryId,
  budgeted,
  spent,
  encumbered,
  stationId: null,
  ownerPositionId: null,
  notes: null,
});

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  const fy = {
    id: `fy-${String(year)}`,
    organizationId: ORG,
    name: `FY ${String(year)}`,
    startDate: `${String(year)}-01-01`,
    endDate: `${String(year)}-12-31`,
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
  state.categories = [
    category(APPARATUS, 'Apparatus', 0, 'pos-fleet-officer', 'Fuel, repairs and inspections'),
    category(PUBLIC_ED, 'Public Education', 1, null, 'Open house and school visits'),
    category(TRAINING, 'Training', 2, null, 'Courses, instructors and certification fees'),
    category(TURNOUT, 'Turnout Gear', 3, 'pos-quartermaster', null),
  ];
  const st2 = line(TRAINING_ST2, TRAINING, 4500, 1310);
  st2.stationId = STATION_2;
  state.lines = [
    line('bud-apparatus', APPARATUS, 18000, 7420, 500),
    line('bud-public-ed', PUBLIC_ED, 2500, 640),
    line(TRAINING_ALL, TRAINING, 9000, 4120, 600),
    st2,
  ];
  return { today, stamp, fy, now: zoned(today, 10, 0) };
}
type Fixtures = ReturnType<typeof fixtures>;

/** FinanceService._category_row, for top-level categories with no rule of their own. */
const categoryRow = (c: Category, stamp: string) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: c.description,
  parentCategoryId: null,
  sortOrder: c.sortOrder,
  isActive: true,
  qbAccountName: c.qbAccountName,
  ownerPositionId: c.ownerPositionId,
  ownerPositionName: positionName(c.ownerPositionId),
  functionalClass: c.functionalClass,
  chargeAccess: c.chargeAccess,
  effectiveChargeAccess: c.chargeAccess ?? 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [...c.chargePositionIds].sort(),
  path: [c.name],
  inactiveThrough: null,
  createdAt: stamp,
  updatedAt: stamp,
});

/** finance_budget_ownership.resolve_owner. */
function resolveOwner(lineOwner: string | null, categoryOwner: string | null): [string | null, boolean] {
  if (lineOwner) return [lineOwner, false];
  if (categoryOwner) return [categoryOwner, true];
  return [null, false];
}

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures, l: Line) {
  const cat = state.categories.find((c) => c.id === l.categoryId);
  const [effective, inherited] = resolveOwner(l.ownerPositionId, cat?.ownerPositionId ?? null);
  return {
    id: l.id,
    organizationId: ORG,
    fiscalYearId: f.fy.id,
    categoryId: l.categoryId,
    amountBudgeted: l.budgeted.toFixed(2),
    amountSpent: l.spent.toFixed(2),
    amountEncumbered: l.encumbered.toFixed(2),
    notes: l.notes,
    categoryName: cat?.name ?? null,
    fiscalYearName: f.fy.name,
    fiscalYearStatus: f.fy.status,
    stationId: l.stationId,
    stationName: STATIONS.find((s) => s.id === l.stationId)?.name ?? null,
    ownerPositionId: l.ownerPositionId,
    ownerPositionName: positionName(l.ownerPositionId),
    effectiveOwnerPositionId: effective,
    effectiveOwnerPositionName: positionName(effective),
    ownerInherited: inherited,
    originalAmount: l.budgeted.toFixed(2),
    amendmentsTotal: '0.00',
    amendmentCount: 0,
    pendingAmendmentCount: 0,
    // _amount_by_amendment: an active year's amounts move only by amendment.
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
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
  await page.route('**/api/v1/finance/position-options', (route) => json(route, POSITIONS));
  await page.route('**/api/v1/finance/station-options', (route) => json(route, STATIONS));

  const catBase = '/api/v1/finance/budget-categories';
  await page.route(
    (url) => url.pathname === catBase || url.pathname.startsWith(`${catBase}/`),
    (route) => {
      const req = route.request();
      const at = new URL(req.url()).pathname;
      if (at === catBase && req.method() === 'GET') {
        return json(
          route,
          [...state.categories].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => categoryRow(c, f.stamp))
        );
      }
      const cat = state.categories.find((c) => at === `${catBase}/${c.id}`);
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
      const parentId = body.parentCategoryId as string | null | undefined;
      if (parentId && !state.categories.some((c) => c.id === parentId)) {
        return json(route, { detail: 'Invalid Parent category' }, 400);
      }
      const ownerId = body.ownerPositionId as string | null | undefined;
      if (ownerId && !POSITIONS.some((p) => p.id === ownerId)) {
        return json(route, { detail: 'Invalid Owner position' }, 400);
      }
      const named = body.chargePositionIds as string[] | undefined;
      if (named?.some((p) => !POSITIONS.some((x) => x.id === p))) {
        return json(route, { detail: 'Invalid Position' }, 400);
      }
      // apply_updates over the fields sent, an explicit null clearing.
      const keys = [
        'name',
        'description',
        'ownerPositionId',
        'functionalClass',
        'qbAccountName',
        'chargeAccess',
      ] as const;
      for (const key of keys) {
        if (key in body) (cat as unknown as Record<string, unknown>)[key] = body[key] ?? null;
      }
      if (named) cat.chargePositionIds = [...new Set(named)];
      return json(route, categoryRow(cat, f.stamp));
    }
  );

  const base = '/api/v1/finance/budgets';
  await page.route(
    (url) => url.pathname === base || url.pathname.startsWith(`${base}/`),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(base.length);
      const method = req.method();

      if (path === '' && method === 'GET') {
        expect(url.searchParams.get('fiscal_year_id')).toBe(f.fy.id);
        return json(
          route,
          state.lines.map((l) => budgetRow(f, l))
        );
      }
      const l = state.lines.find((x) => path === `/${x.id}` || path.startsWith(`/${x.id}/`));
      if (!l) return route.fallback();
      const sub = path.slice(`/${l.id}`.length);
      if (sub === '' && method === 'GET') return json(route, budgetRow(f, l));
      if (sub === '/transactions' && method === 'GET') {
        return json(route, { items: [], total: 0, limit: Number(url.searchParams.get('limit') ?? 25), offset: 0 });
      }
      if (sub === '/amendments' && method === 'GET') return json(route, []);
      if (sub !== '' || method !== 'PUT') return route.fallback();

      const body = req.postDataJSON() as {
        amountBudgeted?: string | null;
        notes?: string | null;
        stationId?: string | null;
        ownerPositionId?: string | null;
      };
      state.puts.push({ path: url.pathname, body });
      // FinanceService.update_budget.
      if (body.stationId && !STATIONS.some((s) => s.id === body.stationId)) {
        return json(route, { detail: 'Invalid Station' }, 400);
      }
      if (body.ownerPositionId && !POSITIONS.some((p) => p.id === body.ownerPositionId)) {
        return json(route, { detail: 'Invalid Owner position' }, 400);
      }
      if (body.amountBudgeted != null && Number(body.amountBudgeted) !== l.budgeted) {
        return json(route, { detail: BY_AMENDMENT }, 400);
      }
      if ('notes' in body) l.notes = body.notes ?? null;
      if ('stationId' in body) l.stationId = body.stationId ?? null;
      if ('ownerPositionId' in body) l.ownerPositionId = body.ownerPositionId ?? null;
      return json(route, budgetRow(f, l));
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jx-budget-owners', async ({ page }) => {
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
  // Off camera, the line's page and the list once, so the dev server has
  // built their code before the shots reach them.
  await page.goto(`/finance/budgets/${TRAINING_ST2}`);
  await editButton.waitFor();
  await page.goto('/finance/budgets');
  await main.getByRole('link', { name: 'Public Education', exact: true }).waitFor();
  await page.goto('/finance/settings');

  const heading = main.getByRole('heading', { name: 'Budget Categories', exact: true });
  await heading.waitFor();
  const editTraining = main.getByRole('button', { name: 'Edit Training', exact: true });
  await expect(editTraining).toBeVisible();

  // Each category's name and owner line, as the settings list draws them.
  const ownerLines = () =>
    main.locator('p.font-medium').evaluateAll((names) =>
      names
        .filter((p) => p.closest('.divide-y'))
        .map((p) => {
          const owner = [...(p.parentElement?.querySelectorAll('p') ?? [])].find((x) =>
            (x.textContent ?? '').startsWith('Owner: ')
          );
          return `${p.textContent ?? ''} | ${owner?.textContent ?? ''}`;
        })
    );
  await expect
    .poll(ownerLines)
    .toEqual([
      'Apparatus | Owner: Fleet Officer',
      'Public Education | Owner: No owner',
      'Training | Owner: No owner',
      'Turnout Gear | Owner: Quartermaster',
    ]);
  await settle(page);

  const catDialog = page.getByRole('dialog', { name: 'Edit Budget Category' });
  const catOwner = catDialog.getByRole('combobox', { name: /^Owner position/ });
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const trainingRow = main.locator('p.font-medium').filter({ hasText: /^Training$/ });

  // The Budgets list, read as each line's category, station and owner.
  const listRows = () =>
    main
      .locator('tbody tr')
      .evaluateAll((rows) =>
        rows.map((tr) =>
          ['Category', 'Station', 'Owner']
            .map((label) => tr.querySelector(`td[data-label="${label}"]`)?.textContent?.trim() ?? '')
            .join(' | ')
        )
      );
  const st2Row = main.locator('tbody tr').filter({ hasText: 'Station 2' });
  const lineDialog = page.getByRole('dialog', { name: 'Edit budget line' });
  const lineOwner = lineDialog.getByRole('combobox', { name: 'Owner position' });
  const fact = (label: string) => main.locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=../dd');

  await recordShots(page, '8jx-budget-owners', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
      await centre(page, trainingRow);
      await page.waitForTimeout(3800);
      await tap(page, editTraining);
      await catDialog.waitFor();
      await expect(catDialog.getByRole('textbox', { name: /^Name/ })).toHaveValue('Training');
      await expect(catOwner.locator('option:checked')).toHaveText('No owner');
      await settle(page);
    });

    await shot('owner', async () => {
      await centre(page, catOwner);
      await expect(
        catDialog.getByText('Budget lines in this category without an owner of their own belong to this position.', {
          exact: true,
        })
      ).toBeVisible();
      await page.waitForTimeout(500);
      await choose(page, catOwner, TRAINING_OFFICER);
      await expect(catOwner.locator('option:checked')).toHaveText('Training Officer');
      await page.waitForTimeout(1200);
      expect(state.writes).toEqual([]);
      const save = catDialog.getByRole('button', { name: 'Save', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect(catDialog).toBeHidden();
    });

    await shot(
      'saved',
      async () => {
        await expect(toast).toHaveText('Category saved');
        // Every field the dialog owns, blanks as null.
        expect(state.puts).toEqual([
          {
            path: `/api/v1/finance/budget-categories/${TRAINING}`,
            body: {
              name: 'Training',
              description: 'Courses, instructors and certification fees',
              ownerPositionId: TRAINING_OFFICER,
              qbAccountName: null,
              functionalClass: 'program',
              parentCategoryId: null,
              chargeAccess: null,
              chargePositionIds: [],
            },
          },
        ]);
        await expect
          .poll(ownerLines)
          .toEqual([
            'Apparatus | Owner: Fleet Officer',
            'Public Education | Owner: No owner',
            'Training | Owner: Training Officer',
            'Turnout Gear | Owner: Quartermaster',
          ]);
        await centre(page, trainingRow);
        await page.waitForTimeout(300);
      },
      async () => {
        await page.goto('/finance/budgets');
        await expect(main.getByRole('combobox', { name: 'Fiscal year' })).toHaveValue(f.fy.id);
        await expect
          .poll(listRows)
          .toEqual([
            'Apparatus | Department-wide | Fleet Officer (from category)',
            'Public Education | Department-wide | —',
            'Training | Department-wide | Training Officer (from category)',
            'Training | Station 2 | Training Officer (from category)',
          ]);
        await centre(page, main.locator('tbody tr').filter({ hasText: 'Public Education' }));
        await settle(page);
      }
    );

    await shot('list', async () => {
      await page.waitForTimeout(2200);
      await centre(page, main.locator('tbody tr').filter({ hasText: 'Department-wide' }).nth(2));
      await page.waitForTimeout(1300);
      await centre(page, st2Row);
      await page.waitForTimeout(300);
    });

    await shot('line', async () => {
      await tap(page, st2Row.getByRole('link', { name: 'Training', exact: true }));
      await page.waitForURL(`**/finance/budgets/${TRAINING_ST2}`);
      await expect(fact('Owner')).toHaveText('Training Officer (from category)');
      await expect(fact('Station')).toHaveText('Station 2');
      await page.waitForTimeout(900);
      await tap(page, editButton);
      await lineDialog.waitFor();
      await expect(lineOwner.locator('option:checked')).toHaveText("Use the category's owner");
      await expect(lineDialog.getByText("Uses the category's owner: Training Officer", { exact: true })).toBeVisible();
      // An active year: the amount is fixed, and so is never sent.
      await expect(lineDialog.getByRole('spinbutton', { name: 'Amount budgeted' })).toHaveAttribute('readonly', '');
      await centre(page, lineOwner);
      await page.waitForTimeout(1200);
      await choose(page, lineOwner, CAPTAIN);
      await expect(
        lineDialog.getByText("This line's own owner, in place of the category's.", { exact: true })
      ).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('result', async () => {
      const save = lineDialog.getByRole('button', { name: 'Save budget line' });
      await centre(page, save);
      await tap(page, save);
      await expect(toast).toHaveText('Budget line saved');
      await expect(lineDialog).toBeHidden();
      expect(state.puts).toHaveLength(2);
      expect(state.puts[1]).toEqual({
        path: `/api/v1/finance/budgets/${TRAINING_ST2}`,
        body: { notes: null, stationId: STATION_2, ownerPositionId: CAPTAIN },
      });
      await expect(fact('Owner')).toHaveText('Captain');
      await page.waitForTimeout(700);
      await tap(page, main.getByRole('link', { name: 'Back to Budgets' }));
      await expect
        .poll(listRows)
        .toEqual([
          'Apparatus | Department-wide | Fleet Officer (from category)',
          'Public Education | Department-wide | —',
          'Training | Department-wide | Training Officer (from category)',
          'Training | Station 2 | Captain',
        ]);
      await settle(page);
      await centre(page, st2Row);
      await page.waitForTimeout(600);
    });
  });

  // The category's save and the line's save, and nothing else.
  expect(state.writes).toEqual([
    `PUT /api/v1/finance/budget-categories/${TRAINING}`,
    `PUT /api/v1/finance/budgets/${TRAINING_ST2}`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
