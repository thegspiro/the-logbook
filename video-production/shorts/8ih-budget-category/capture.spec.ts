import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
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
 * Short 8IH — "Creating a Budget Category", on a phone, as the Treasurer
 * (finance.view, finance.manage).
 *
 * Finance Settings › Budget Categories › New Category opens the page's
 * CategoryModal (FiscalYearSettingsPage), titled "Create Budget Category".
 * The name is typed, Apparatus is chosen as the parent, and the owner, still
 * blank, fills in with the parent's (the modal copies a new sub-line's
 * parent owner when none is picked); it is then changed to the Engine
 * Captain, the expense classification set to Program services, and Create
 * sends POST /finance/budget-categories. The stand-in answers it as
 * create_budget_category does — a 1-200 character name, a parent and an
 * owner position that must be the department's own ("Invalid Parent
 * category" / "Invalid Owner position" otherwise), the row returned with its
 * owner's name, its path and the charge rule inherited from above (open, as
 * nothing above it sets one) — and the list, fetched again, draws the new
 * category beneath Apparatus with its owner.
 *
 * Asserted: exactly one write, that POST, with exactly the body the form
 * sends for these choices (no description, QuickBooks account or charge
 * rule, all left blank); the toast; the tree's order and indentation; no GET
 * is left unmocked. Every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const APPARATUS = 'cat-apparatus';
const NEW_ID = 'cat-hose-and-nozzles';
const NAME = 'Hose and Nozzles';

const POSITIONS = [
  { id: 'pos-engine-captain', name: 'Engine Captain' },
  { id: 'pos-fleet-officer', name: 'Fleet Officer' },
  { id: 'pos-quartermaster', name: 'Quartermaster' },
  { id: 'pos-training-officer', name: 'Training Officer' },
];
const positionName = (id: string | null) => POSITIONS.find((p) => p.id === id)?.name ?? null;

interface Category {
  id: string;
  name: string;
  description: string | null;
  parentCategoryId: string | null;
  sortOrder: number;
  ownerPositionId: string | null;
  functionalClass: string | null;
  qbAccountName: string | null;
}

const state = {
  categories: [] as Category[],
  posts: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** Names from the top-level category down, as CategoryTree.path reports them. */
function pathOf(c: Category): string[] {
  const names: string[] = [];
  let current: Category | undefined = c;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    const parentId: string | null = current.parentCategoryId;
    current = state.categories.find((p) => p.id === parentId);
  }
  return names;
}

const categoryRow = (c: Category, stamp: string) => ({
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
  // Nothing in this department sets a charge rule, so every line is open
  // and none is inherited from a named category (CategoryTree.rule).
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [],
  path: pathOf(c),
  inactiveThrough: null,
  createdAt: stamp,
  updatedAt: stamp,
});

async function mock(page: Page, stamp: string, fy: Record<string, unknown>) {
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
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [fy]));
  await page.route('**/api/v1/finance/position-options', (route) => json(route, POSITIONS));
  await page.route('**/api/v1/finance/station-options', (route) =>
    json(route, [{ id: 'fac-station-1', name: 'Station 1' }])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/budget-categories',
    async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        return json(
          route,
          [...state.categories]
            .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
            .map((c) => categoryRow(c, stamp))
        );
      }
      if (req.method() !== 'POST') return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.posts.push(body);
      // BudgetCategoryCreate, then create_budget_category's checks.
      const name = typeof body.name === 'string' ? body.name : '';
      if (name.length < 1 || name.length > 200) {
        return json(route, { detail: [{ loc: ['body', 'name'], msg: 'String should have 1 to 200 characters' }] }, 422);
      }
      const parentId = (body.parentCategoryId as string | undefined) ?? null;
      if (parentId && !state.categories.some((c) => c.id === parentId)) {
        return json(route, { detail: 'Invalid Parent category' }, 400);
      }
      const ownerId = (body.ownerPositionId as string | undefined) ?? null;
      if (ownerId && !POSITIONS.some((p) => p.id === ownerId)) {
        return json(route, { detail: 'Invalid Owner position' }, 400);
      }
      const created: Category = {
        id: NEW_ID,
        name,
        description: (body.description as string | undefined) ?? null,
        parentCategoryId: parentId,
        sortOrder: (body.sortOrder as number | undefined) ?? 0,
        ownerPositionId: ownerId,
        functionalClass: (body.functionalClass as string | undefined) ?? null,
        qbAccountName: (body.qbAccountName as string | undefined) ?? null,
      };
      state.categories.push(created);
      return json(route, categoryRow(created, stamp), 201);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ih-budget-category', async ({ page }) => {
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

  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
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
  state.categories = [
    {
      id: APPARATUS,
      name: 'Apparatus',
      description: 'Repairs and upkeep of the engines and tanker',
      parentCategoryId: null,
      sortOrder: 0,
      ownerPositionId: 'pos-fleet-officer',
      functionalClass: 'program',
      qbAccountName: null,
    },
    {
      id: 'cat-fuel',
      name: 'Fuel',
      description: null,
      parentCategoryId: APPARATUS,
      sortOrder: 0,
      ownerPositionId: 'pos-fleet-officer',
      functionalClass: null,
      qbAccountName: null,
    },
    {
      id: 'cat-training',
      name: 'Training',
      description: null,
      parentCategoryId: null,
      sortOrder: 1,
      ownerPositionId: 'pos-training-officer',
      functionalClass: 'program',
      qbAccountName: null,
    },
    {
      id: 'cat-turnout-gear',
      name: 'Turnout Gear',
      description: null,
      parentCategoryId: null,
      sortOrder: 2,
      ownerPositionId: 'pos-quartermaster',
      functionalClass: 'program',
      qbAccountName: null,
    },
  ];

  await prepare(page);
  await page.clock.setFixedTime(zoned(today, 10, 0));
  await signIn(page, { permissions: ['finance.view', 'finance.manage'] });
  await mock(page, stamp, fy);
  await page.goto('/finance/settings');

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Budget Categories' });
  await heading.waitFor();
  const newCategory = main.getByRole('button', { name: 'New Category' });
  await expect(newCategory).toBeVisible();
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Create Budget Category' });
  const nameBox = dialog.getByRole('textbox', { name: /^Name/ });
  const parent = dialog.getByRole('combobox', { name: /^Parent category/ });
  const owner = dialog.getByRole('combobox', { name: /^Owner position/ });
  const functional = dialog.getByRole('combobox', { name: /^Expense classification/ });
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  // Each category's name line, in the order the tree draws them, with its indent.
  const treeRows = () =>
    main.locator('p.font-medium').evaluateAll((lines) =>
      lines
        .filter((p) => p.closest('.divide-y'))
        .map((p) => {
          const box = p.parentElement as HTMLElement;
          const owner = box.querySelectorAll('p')[box.querySelectorAll('p').length - 2]?.textContent ?? '';
          return `${box.style.paddingLeft || '0rem'} ${p.textContent ?? ''} | ${owner}`;
        })
    );

  await expect
    .poll(treeRows)
    .toEqual([
      '0rem Apparatus | Owner: Fleet Officer',
      '1.25rem Fuel | Owner: Fleet Officer',
      '0rem Training | Owner: Training Officer',
      '0rem Turnout Gear | Owner: Quartermaster',
    ]);

  await recordShots(page, '8ih-budget-category', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
      await centre(page, heading);
      await page.waitForTimeout(1200);
      await tap(page, newCategory);
      await dialog.waitFor();
      await settle(page);
    });

    await shot('name', async () => {
      await expect(nameBox).toHaveValue('');
      await expect(owner).toHaveValue('');
      await expect
        .poll(() => parent.locator('option').evaluateAll((o) => o.map((x) => x.textContent ?? '')))
        .toEqual(['None (a top-level category)', 'Apparatus', '\u00a0\u00a0Fuel', 'Training', 'Turnout Gear']);
      await tap(page, nameBox);
      await nameBox.pressSequentially(NAME, { delay: 60 });
      await page.waitForTimeout(500);
      await choose(page, parent, APPARATUS);
      await expect(parent).toHaveValue(APPARATUS);
      await page.waitForTimeout(600);
    });

    await shot('owner', async () => {
      // Copied from the parent, because no owner had been picked.
      await expect(owner).toHaveValue('pos-fleet-officer');
      await centre(page, owner);
      await page.waitForTimeout(1800);
      await choose(page, owner, 'pos-engine-captain');
      await expect(owner).toHaveValue('pos-engine-captain');
      await page.waitForTimeout(600);
    });

    await shot('class', async () => {
      await expect(functional).toHaveValue('');
      await expect(functional.locator('option:checked')).toHaveText("Not set (use the parent category's)");
      await choose(page, functional, 'program');
      await expect(functional.locator('option:checked')).toHaveText('Program services');
      // Create is tapped as the line reaches "Then tap Create".
      await page.waitForTimeout(3800);
      expect(state.writes).toEqual([]);
      await tap(page, dialog.getByRole('button', { name: 'Create', exact: true }));
      await expect(dialog).toBeHidden();
    });

    await shot('tree', async () => {
      await expect(toast).toHaveText('Category created');
      expect(state.posts).toEqual([
        {
          name: NAME,
          ownerPositionId: 'pos-engine-captain',
          functionalClass: 'program',
          parentCategoryId: APPARATUS,
        },
      ]);
      await expect
        .poll(treeRows)
        .toEqual([
          '0rem Apparatus | Owner: Fleet Officer',
          '1.25rem Fuel | Owner: Fleet Officer',
          `1.25rem ${NAME} | Owner: Engine Captain`,
          '0rem Training | Owner: Training Officer',
          '0rem Turnout Gear | Owner: Quartermaster',
        ]);
      await centre(page, main.locator('p.font-medium').filter({ hasText: NAME }));
      await page.waitForTimeout(1500);
    });
  });

  // Only the create: nothing else wrote.
  expect(state.writes).toEqual(['POST /api/v1/finance/budget-categories']);
  expect([...state.unmocked]).toEqual([]);
});
