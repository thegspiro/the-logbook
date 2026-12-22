import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8HO — "Deleting a Budget Category That's in Use Retires It", on a
 * phone, as the Treasurer (finance.view, finance.manage, finance.request).
 *
 * Finance Settings › Budget Categories: Fuel, which has a line in this
 * year's budget, is deleted. The confirmation's wording is the page's own
 * (FiscalYearSettingsPage), the DELETE is answered as the backend answers it
 * — FinanceService.delete_budget_category applies budget_category_in_use (a
 * budget line in any year, an approval chain or a budget request naming the
 * category) and deactivates instead, saying so in X-Delete-Outcome — and the
 * toast then reports the deactivation and the list marks Fuel Inactive.
 * Pancake Breakfast, which nothing names, is deleted outright the same way.
 *
 * Then the request forms' budget picker, opened in place: a new purchase
 * request is offered Station Supplies and Turnout Gear but not Fuel
 * (selectableBudgetOptions drops a line whose category is inactive), while
 * the existing draft on Fuel still lists its line, "(inactive category)".
 * /finance/budgets/options is built from the stand-in's own categories, with
 * category_active from the category's is_active, as list_budget_options does.
 *
 * Asserted: exactly two writes, DELETE /finance/budget-categories/<Fuel> and
 * DELETE /finance/budget-categories/<Pancake Breakfast>, with no body; no
 * draft is saved by the forms; no GET is left unmocked. Every name and amount
 * is invented.
 */

const json = (route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) =>
  route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });

const ORG = 'org-1';
const FUEL = 'cat-fuel';
const SUPPLIES = 'cat-station-supplies';
const GEAR = 'cat-turnout-gear';
const PANCAKE = 'cat-pancake-breakfast';
const DRAFT = 'pr-diesel-draft';

interface Category {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  ownerPositionName: string | null;
}

const state = {
  categories: [] as Category[],
  deletes: [] as { path: string; body: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  const recent = zoned(zoneDay(-3), 14, 0).toISOString();
  const fy = {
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
    createdBy: 'test-user-id',
    createdAt: stamp,
    updatedAt: stamp,
  };
  // The year's lines. Fuel's is what keeps the category in use.
  const lines = [
    { id: 'bud-fuel', categoryId: FUEL, budgeted: 18000, spent: 8920.5, encumbered: 500 },
    { id: 'bud-supplies', categoryId: SUPPLIES, budgeted: 6500, spent: 2210.75, encumbered: 0 },
    { id: 'bud-gear', categoryId: GEAR, budgeted: 42000, spent: 15600, encumbered: 3200 },
  ];
  const draft = {
    id: DRAFT,
    organizationId: ORG,
    requestNumber: `PR-${year}-0041`,
    fiscalYearId: fy.id,
    budgetId: 'bud-fuel',
    requestedBy: 'test-user-id',
    title: 'Diesel for the spring pump drills',
    description: 'Two bulk deliveries for Engine 3 and Tanker 5.',
    vendor: 'Example Fuel Supply',
    estimatedAmount: '640.00',
    status: 'draft',
    priority: 'medium',
    fundCampaignId: null,
    grantBudgetItemId: null,
    coverBudgetId: null,
    createdAt: recent,
    updatedAt: recent,
    approvalSteps: [],
  };
  return { today, fy, lines, draft, stamp };
}
type Fixtures = ReturnType<typeof fixtures>;

const categoryRow = (c: Category, stamp: string) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: c.description,
  parentCategoryId: null,
  sortOrder: c.sortOrder,
  isActive: c.isActive,
  qbAccountName: null,
  ownerPositionId: null,
  ownerPositionName: c.ownerPositionName,
  functionalClass: null,
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [],
  path: [c.name],
  inactiveThrough: null,
  createdAt: stamp,
  updatedAt: stamp,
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
      substantiationMode: 'warn',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      advanceReturnMethod: 'fixed_date',
      mileageRate: null,
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) =>
    json(route, {
      chainName: 'Purchases',
      manual: false,
      secondApproverRequired: false,
      steps: [
        {
          name: 'Treasurer approval',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Treasurer',
          autoApproved: false,
        },
      ],
    })
  );

  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fy.id, name: f.fy.name, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance/budget-categories'),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === '/api/v1/finance/budget-categories' && req.method() === 'GET') {
        return json(
          route,
          [...state.categories].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => categoryRow(c, f.stamp))
        );
      }
      const id = path.replace('/api/v1/finance/budget-categories/', '');
      const cat = state.categories.find((c) => c.id === id);
      if (req.method() === 'DELETE' && cat) {
        state.deletes.push({ path, body: req.postData() });
        // budget_category_in_use: a line in any year (approval chains and
        // budget requests are the other two; this department has none).
        if (f.lines.some((line) => line.categoryId === id)) {
          cat.isActive = false;
          return route.fulfill({ status: 204, headers: { 'X-Delete-Outcome': 'deactivated' }, body: '' });
        }
        state.categories = state.categories.filter((c) => c.id !== id);
        return route.fulfill({ status: 204, headers: { 'X-Delete-Outcome': 'deleted' }, body: '' });
      }
      return route.fallback();
    }
  );
  // list_budget_options: the category's name, what is left, and whether the
  // category (here never nested) is still active.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    const fyId = new URL(route.request().url()).searchParams.get('fiscal_year_id');
    expect(fyId).toBe(f.fy.id);
    const rows = f.lines
      .map((line) => ({ line, cat: state.categories.find((c) => c.id === line.categoryId) }))
      .filter((r): r is { line: (typeof f.lines)[number]; cat: Category } => !!r.cat)
      .sort((a, b) => a.cat.name.localeCompare(b.cat.name))
      .map(({ line, cat }) => ({
        id: line.id,
        label: cat.name,
        amountRemaining: (line.budgeted - line.spent - line.encumbered).toFixed(2),
        categoryActive: cat.isActive,
      }));
    return json(route, rows);
  });
  await page.route(`**/api/v1/finance/purchase-requests/${DRAFT}`, (route) =>
    route.request().method() === 'GET' ? json(route, f.draft) : route.fallback()
  );
}

/** Show a select's options in place, as a phone's picker lists them. */
async function openList(select: Locator, rows: number) {
  const fit = await select.evaluate((el, n) => {
    const list = el as HTMLSelectElement;
    list.size = n;
    list.style.height = 'auto';
    // A listbox row never wraps. A phone's picker would show the whole label,
    // so the type steps down until the longest one fits the box.
    const style = getComputedStyle(list);
    const room = list.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) throw new Error('no canvas');
    const widest = (px: number) => {
      ctx.font = `${style.fontWeight} ${px}px ${style.fontFamily}`;
      return Math.max(...[...list.options].map((o) => ctx.measureText(o.text).width));
    };
    let size = parseFloat(style.fontSize);
    while (widest(size) + 8 > room && size > 11) size -= 0.5;
    list.style.fontSize = `${size}px`;
    return { size, fits: widest(size) + 8 <= room, need: widest(size), have: room };
  }, rows);
  if (process.env.VIDEO_DEBUG) console.log('LIST', JSON.stringify(fit));
  expect(fit.fits).toBe(true);
}

interface TapWindow {
  __videoTap: (x: number, y: number) => void;
  __videoRelease: () => void;
}

/** The touch marker on a select, without a click: that would open the browser's own popup. */
async function press(page: Page, select: Locator) {
  const box = await select.boundingBox();
  if (!box) throw new Error('select has no bounding box');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.evaluate(([px, py]) => (window as unknown as TapWindow).__videoTap(px ?? 0, py ?? 0), [x, y]);
  await page.waitForTimeout(380);
  await page.evaluate(() => (window as unknown as TapWindow).__videoRelease());
}

async function goInApp(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

const optionTexts = (select: Locator) =>
  select.locator('option').evaluateAll((options) => options.map((o) => o.textContent ?? ''));

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ho-retire-a-category', async ({ page }) => {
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
  state.categories = [
    {
      id: FUEL,
      name: 'Fuel',
      description: 'Diesel and gasoline for the fleet',
      sortOrder: 0,
      isActive: true,
      ownerPositionName: 'Fleet Officer',
    },
    {
      id: PANCAKE,
      name: 'Pancake Breakfast',
      description: 'The spring fundraiser',
      sortOrder: 1,
      isActive: true,
      ownerPositionName: null,
    },
    {
      id: SUPPLIES,
      name: 'Station Supplies',
      description: null,
      sortOrder: 2,
      isActive: true,
      ownerPositionName: 'Station Captain',
    },
    {
      id: GEAR,
      name: 'Turnout Gear',
      description: null,
      sortOrder: 3,
      isActive: true,
      ownerPositionName: 'Quartermaster',
    },
  ];

  await prepare(page);
  await page.clock.setFixedTime(zoned(f.today, 10, 0));
  await signIn(page, { permissions: ['finance.view', 'finance.manage', 'finance.request'] });
  await mock(page, f);
  // Off camera, the two request forms once each, so the dev server has
  // built their code before the shots reach them; neither types anything.
  await page.goto('/finance/purchase-requests/new');
  await page.getByRole('heading', { name: 'New Purchase Request' }).waitFor();
  await page.goto(`/finance/purchase-requests/${DRAFT}/edit`);
  await page.getByRole('heading', { name: 'Edit Purchase Request' }).waitFor();
  await page.goto('/finance/settings');

  const main = page.getByRole('main');
  const categories = main.getByRole('heading', { name: 'Budget Categories' });
  await categories.waitFor();
  await expect(main.getByRole('button', { name: 'Delete Fuel' })).toBeVisible();
  await settle(page);

  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  // A category's name line, which carries its Inactive badge.
  const row = (name: string) => main.locator('p.font-medium').filter({ hasText: new RegExp(`^${name}`) });

  await recordShots(page, '8ho-retire-a-category', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
      await centre(page, categories);
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Delete Fuel' }));
      await dialog.waitFor();
      await settle(page);
    });

    await shot('confirm', async () => {
      await expect(dialog).toContainText(
        'Delete "Fuel"? If budget lines in any fiscal year, budget requests or approval chains use it, it is deactivated instead of deleted: they keep it, and new budget lines can\'t choose it. Otherwise it is deleted, which can\'t be undone.'
      );
      await page.waitForTimeout(2600);
      await tap(page, dialog.getByRole('button', { name: 'Delete', exact: true }));
      await expect(dialog).toBeHidden();
    });

    await shot('inactive', async () => {
      await expect(toast).toHaveText(
        "Fuel is still used by budget lines, budget requests or approval chains, so it was deactivated instead of deleted. Those keep it; new budget lines can't use it."
      );
      // A hovered toast stays up, so it is still there while the line is read.
      // By position, without waiting out the toast's entrance as hover() would.
      const box = await toast.boundingBox();
      if (!box) throw new Error('the toast has no box');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      expect(state.deletes).toEqual([{ path: `/api/v1/finance/budget-categories/${FUEL}`, body: null }]);
      await expect(row('Fuel')).toHaveText('FuelInactive');
      await page.waitForTimeout(3500);
      await page.mouse.move(5, 600);
    });

    await shot('unused', async () => {
      await expect(toast).toBeHidden({ timeout: 8000 });
      await tap(page, main.getByRole('button', { name: 'Delete Pancake Breakfast' }));
      await dialog.waitFor();
      await page.waitForTimeout(700);
      await tap(page, dialog.getByRole('button', { name: 'Delete', exact: true }));
      await expect(toast).toHaveText('Category deleted');
      await expect(row('Pancake Breakfast')).toHaveCount(0);
      expect(state.deletes[1]).toEqual({ path: `/api/v1/finance/budget-categories/${PANCAKE}`, body: null });
      await page.waitForTimeout(800);
    });

    // By id: shown as a list, the select is a listbox rather than a combobox.
    const budget = main.locator('select#pr-budgetId');
    await shot(
      'new',
      async () => {
        await goInApp(page, '/finance/purchase-requests/new');
        await main.getByRole('heading', { name: 'New Purchase Request' }).waitFor();
        await expect(main.getByRole('combobox', { name: 'Budget', exact: true })).toHaveAttribute('id', 'pr-budgetId');
        await expect(main.getByRole('combobox', { name: /^Fiscal Year/ })).toHaveValue(f.fy.id);
        await expect
          .poll(() => optionTexts(budget))
          .toEqual([
            'No budget linked',
            'Station Supplies — $4,289.25 remaining',
            'Turnout Gear — $23,200.00 remaining',
          ]);
        await centre(page, budget);
        await page.waitForTimeout(600);
        await press(page, budget);
        await openList(budget, 3);
        await page.waitForTimeout(1500);
      },
      async () => {
        // Loaded afresh, off camera: an in-app hop straight from the new form
        // keeps the same form mounted, and the draft would open with its state.
        await page.goto(`/finance/purchase-requests/${DRAFT}/edit`);
        await main.getByRole('heading', { name: 'Edit Purchase Request' }).waitFor();
        await expect(main.getByRole('textbox', { name: /^Title/ })).toHaveValue(f.draft.title);
        await expect(main.getByText('Draft saved', { exact: true })).toBeVisible();
        await settle(page);
      }
    );

    await shot('draft', async () => {
      await page.waitForTimeout(900);
      await expect(budget).toHaveValue('bud-fuel');
      await expect
        .poll(() => optionTexts(budget))
        .toEqual([
          'No budget linked',
          'Fuel — $8,579.50 remaining (inactive category)',
          'Station Supplies — $4,289.25 remaining',
          'Turnout Gear — $23,200.00 remaining',
        ]);
      await centre(page, budget);
      await page.waitForTimeout(600);
      await press(page, budget);
      await openList(budget, 4);
      // Focused, the listbox highlights the draft's own line.
      await budget.focus();
      await page.waitForTimeout(1500);
    });
  });

  // Only the two deletes: neither form saved a draft, and nothing else wrote.
  expect(state.writes).toEqual([
    `DELETE /api/v1/finance/budget-categories/${FUEL}`,
    `DELETE /api/v1/finance/budget-categories/${PANCAKE}`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
