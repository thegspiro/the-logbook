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
 * Short 8JK — "Who Can Charge a Category's Lines", on a phone.
 *
 * As the Treasurer (finance.view, finance.manage, finance.request): Finance
 * Settings › Budget Categories, the pencil beside Officer brass (a
 * sub-category of Quartermaster) opens the page's CategoryModal, titled
 * "Edit Budget Category". Its Who can charge these lines (ChargeAccessFields)
 * reads "Same as the parent category", with the hint that Quartermaster is
 * open; it is set to "Only the owner and the positions chosen below", Captain
 * is ticked under Also allow these positions, and Save sends
 * PUT /finance/budget-categories/<Officer brass> with the edit payload. The
 * list, fetched again, reports Officer brass restricted and Uniform shirts
 * open.
 *
 * Then, off camera, a member who holds finance.request and the Firefighter
 * position only opens a new purchase request: the Budget picker, opened in
 * place, offers Quartermaster › Uniform shirts, Station Supplies and
 * Training, and not Quartermaster › Officer brass.
 *
 * The stand-in applies the backend's own rules: CategoryTree.rule (the
 * nearest category in the chain that sets a rule; named positions only for a
 * restricted one; answerable = every owner from the category to the top) and
 * ChargeRule.allows (adding the line's own owner) for list_budget_options,
 * with no charger for finance.manage (_requester_scope) and amounts only for
 * finance.view / finance.manage or the line's owner; _category_row for the
 * category responses (effective rule, inherited-from name, named positions,
 * path); update_budget_category's checks (name 1-200 characters, parent,
 * owner and every named position in the org, no cycle) with
 * exclude_unset semantics.
 *
 * Asserted: exactly one write, that PUT, with exactly the body the dialog
 * sends; the toast; each row's charge summary before and after; the picker's
 * options for both people; no GET left unmocked. Every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const QM = 'cat-quartermaster';
const SHIRTS = 'cat-uniform-shirts';
const BRASS = 'cat-officer-brass';
const SUPPLIES = 'cat-station-supplies';
const TRAINING = 'cat-training';

const POSITIONS = [
  { id: 'pos-captain', name: 'Captain' },
  { id: 'pos-firefighter', name: 'Firefighter' },
  { id: 'pos-lieutenant', name: 'Lieutenant' },
  { id: 'pos-quartermaster', name: 'Quartermaster' },
  { id: 'pos-training-officer', name: 'Training Officer' },
  { id: 'pos-treasurer', name: 'Treasurer' },
];
const positionName = (id: string | null) => POSITIONS.find((p) => p.id === id)?.name ?? null;

interface Person {
  id: string;
  first_name: string;
  last_name: string;
  username: string;
  email: string;
  permissions: string[];
  positionIds: string[];
}

const TREASURER: Person = {
  id: TEST_USER.id,
  first_name: 'Dana',
  last_name: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
  permissions: ['finance.view', 'finance.manage', 'finance.request'],
  positionIds: ['pos-treasurer'],
};
const FIREFIGHTER: Person = {
  id: 'user-jordan-reyes',
  first_name: 'Jordan',
  last_name: 'Reyes',
  username: 'jreyes',
  email: 'jordan.reyes@example.com',
  permissions: ['finance.request'],
  positionIds: ['pos-firefighter'],
};

interface Category {
  id: string;
  name: string;
  description: string | null;
  parentCategoryId: string | null;
  sortOrder: number;
  ownerPositionId: string | null;
  functionalClass: string | null;
  qbAccountName: string | null;
  chargeAccess: 'open' | 'restricted' | null;
  chargePositionIds: string[];
}

const state = {
  person: TREASURER,
  categories: [] as Category[],
  puts: [] as { path: string; body: unknown }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** CategoryTree.chain: the category and its ancestors, nearest first. */
function chain(id: string | null): Category[] {
  const found: Category[] = [];
  let current = state.categories.find((c) => c.id === id);
  while (current && !found.includes(current)) {
    found.push(current);
    const parentId = current.parentCategoryId;
    current = state.categories.find((c) => c.id === parentId);
  }
  return found;
}

/** CategoryTree.rule. */
function rule(id: string) {
  const nodes = chain(id);
  const answerable = nodes.map((n) => n.ownerPositionId).filter((p): p is string => !!p);
  for (const node of nodes) {
    if (node.chargeAccess) {
      return {
        access: node.chargeAccess,
        source: node,
        named: node.chargeAccess === 'restricted' ? node.chargePositionIds : [],
        answerable,
      };
    }
  }
  return { access: 'open' as const, source: null, named: [] as string[], answerable };
}

/** ChargeRule.allows. */
function allows(id: string, held: string[], lineOwner: string | null) {
  const r = rule(id);
  if (r.access === 'open') return true;
  const allowed = new Set([...r.named, ...r.answerable, ...(lineOwner ? [lineOwner] : [])]);
  return held.some((p) => allowed.has(p));
}

const path = (id: string) =>
  chain(id)
    .reverse()
    .map((c) => c.name);

/** FinanceService._category_row. */
function categoryRow(c: Category, stamp: string) {
  const r = rule(c.id);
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
    effectiveChargeAccess: r.access,
    chargeAccessInheritedFrom: r.source && r.source.id !== c.id ? r.source.name : null,
    chargePositionIds: [...c.chargePositionIds].sort(),
    path: path(c.id),
    inactiveThrough: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

function fixtures() {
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
    createdBy: TREASURER.id,
    createdAt: stamp,
    updatedAt: stamp,
  };
  // The year's lines; none names an owner of its own, so each answers to its
  // category's.
  const lines = [
    { id: 'bud-shirts', categoryId: SHIRTS, owner: null, budgeted: 3000, spent: 840, encumbered: 0 },
    { id: 'bud-brass', categoryId: BRASS, owner: null, budgeted: 1200, spent: 310, encumbered: 0 },
    { id: 'bud-supplies', categoryId: SUPPLIES, owner: null, budgeted: 6500, spent: 2210.75, encumbered: 0 },
    { id: 'bud-training', categoryId: TRAINING, owner: null, budgeted: 9000, spent: 4120, encumbered: 600 },
  ];
  return { today, year, stamp, fy, lines };
}
type Fixtures = ReturnType<typeof fixtures>;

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
  // Whoever is signed in at the moment; the switch is a reload.
  await page.route('**/api/v1/auth/me', (route) => {
    const { positionIds: _held, ...user } = state.person;
    return json(route, { ...TEST_USER, ...user });
  });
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
      const cat = state.categories.find((c) => c.id === id);
      if (req.method() !== 'PUT' || !cat) return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.puts.push({ path: at, body });
      // update_budget_category requires finance.manage.
      if (!state.person.permissions.includes('finance.manage')) return json(route, { detail: 'Forbidden' }, 403);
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
      if (parentId && (parentId === id || chain(parentId).some((c) => c.id === id))) {
        return json(route, { detail: 'A category cannot be placed under one of its own sub-categories' }, 400);
      }
      // apply_updates over the fields sent; an omitted list leaves the named
      // positions alone.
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
      if (named) cat.chargePositionIds = [...new Set(named)];
      return json(route, categoryRow(cat, f.stamp));
    }
  );
  // list_budget_options: no charger for finance.manage, the restricted lines
  // the caller may not charge left out otherwise, labelled by category path.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('fiscal_year_id')).toBe(f.fy.id);
    const who = state.person;
    const exempt = who.permissions.includes('finance.manage');
    const seesAmounts = exempt || who.permissions.includes('finance.view');
    const rows = f.lines
      .filter((line) => exempt || allows(line.categoryId, who.positionIds, line.owner))
      .sort((a, b) =>
        path(a.categoryId).join('\u0000').toLowerCase().localeCompare(path(b.categoryId).join('\u0000').toLowerCase())
      )
      .map((line) => ({
        id: line.id,
        label: path(line.categoryId).join(' › '),
        // This member owns none of the lines, so sees no figure.
        amountRemaining: seesAmounts ? (line.budgeted - line.spent - line.encumbered).toFixed(2) : null,
        categoryActive: true,
      }));
    return json(route, rows);
  });
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) =>
    json(route, { chainName: null, manual: true, secondApproverRequired: false, steps: [] })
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
    return { size, fits: widest(size) + 8 <= room };
  }, rows);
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

const optionTexts = (select: Locator) =>
  select.locator('option').evaluateAll((options) => options.map((o) => o.textContent ?? ''));

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jk-restrict-category-lines', async ({ page }) => {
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
      id: QM,
      name: 'Quartermaster',
      description: 'Uniforms, boots and insignia',
      parentCategoryId: null,
      sortOrder: 0,
      ownerPositionId: 'pos-quartermaster',
      functionalClass: 'program',
      qbAccountName: null,
      chargeAccess: null,
      chargePositionIds: [],
    },
    {
      id: SHIRTS,
      name: 'Uniform shirts',
      description: null,
      parentCategoryId: QM,
      sortOrder: 0,
      ownerPositionId: 'pos-quartermaster',
      functionalClass: null,
      qbAccountName: null,
      chargeAccess: null,
      chargePositionIds: [],
    },
    {
      id: BRASS,
      name: 'Officer brass',
      description: 'Collar brass and badges for officers',
      parentCategoryId: QM,
      sortOrder: 1,
      ownerPositionId: 'pos-quartermaster',
      functionalClass: null,
      qbAccountName: null,
      chargeAccess: null,
      chargePositionIds: [],
    },
    {
      id: SUPPLIES,
      name: 'Station Supplies',
      description: null,
      parentCategoryId: null,
      sortOrder: 1,
      ownerPositionId: 'pos-lieutenant',
      functionalClass: 'program',
      qbAccountName: null,
      chargeAccess: null,
      chargePositionIds: [],
    },
    {
      id: TRAINING,
      name: 'Training',
      description: null,
      parentCategoryId: null,
      sortOrder: 2,
      ownerPositionId: 'pos-training-officer',
      functionalClass: 'program',
      qbAccountName: null,
      chargeAccess: null,
      chargePositionIds: [],
    },
  ];

  await prepare(page);
  await page.clock.setFixedTime(zoned(f.today, 10, 0));
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);
  // Off camera, the request form once, so the dev server has built its code
  // before the shots reach it; nothing is typed.
  await page.goto('/finance/purchase-requests/new');
  await page.getByRole('heading', { name: 'New Purchase Request' }).waitFor();
  await page.goto('/finance/settings');

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Budget Categories', exact: true });
  await heading.waitFor();
  const editBrass = main.getByRole('button', { name: 'Edit Officer brass', exact: true });
  await expect(editBrass).toBeVisible();

  // Each category's name, indent and charge summary, as the list draws them.
  const treeRows = () =>
    main.locator('p.font-medium').evaluateAll((lines) =>
      lines
        .filter((p) => p.closest('.divide-y'))
        .map((p) => {
          const box = p.parentElement as HTMLElement;
          const all = box.querySelectorAll('p');
          return `${box.style.paddingLeft || '0rem'} ${p.textContent ?? ''} | ${all[all.length - 1]?.textContent ?? ''}`;
        })
    );
  await expect
    .poll(treeRows)
    .toEqual([
      '0rem Quartermaster | Anyone can charge',
      '1.25rem Uniform shirts | Anyone can charge',
      '1.25rem Officer brass | Anyone can charge',
      '0rem Station Supplies | Anyone can charge',
      '0rem Training | Anyone can charge',
    ]);
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Edit Budget Category' });
  const access = dialog.getByRole('combobox', { name: /^Who can charge these lines/ });
  const positions = dialog.getByRole('group', { name: 'Also allow these positions' });
  const captain = positions.getByRole('checkbox', { name: 'Captain', exact: true });
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const brassRow = main.locator('p.font-medium').filter({ hasText: /^Officer brass$/ });

  await recordShots(page, '8jk-restrict-category-lines', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
      await centre(page, brassRow);
      await page.waitForTimeout(2500);
      await tap(page, editBrass);
      await dialog.waitFor();
      await expect(dialog.getByRole('textbox', { name: /^Name/ })).toHaveValue('Officer brass');
      await settle(page);
    });

    await shot('access', async () => {
      await expect(access).toHaveValue('');
      await expect
        .poll(() => optionTexts(access))
        .toEqual([
          'Same as the parent category',
          'Anyone who submits requests',
          'Only the owner and the positions chosen below',
        ]);
      await expect(
        dialog.getByText('Quartermaster is open to anyone who submits requests, so these lines are too.', {
          exact: true,
        })
      ).toBeVisible();
      await expect(positions).toHaveCount(0);
      await centre(page, access);
      await page.waitForTimeout(3800);
      await choose(page, access, 'restricted');
      await expect(access.locator('option:checked')).toHaveText('Only the owner and the positions chosen below');
      await expect(
        dialog.getByText(
          'Restricted lines are hidden from everyone else on purchase, check and expense requests. The owner of this category, or of one above it, can always charge them.',
          { exact: true }
        )
      ).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('positions', async () => {
      await expect(positions.getByRole('checkbox')).toHaveCount(POSITIONS.length);
      for (const box of await positions.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
      await centre(page, positions);
      await page.waitForTimeout(1800);
      await tap(page, captain);
      await expect(captain).toBeChecked();
      await page.waitForTimeout(700);
      expect(state.writes).toEqual([]);
      await tap(page, dialog.getByRole('button', { name: 'Save', exact: true }));
      await expect(dialog).toBeHidden();
    });

    const budget = main.locator('select#pr-budgetId');
    await shot(
      'saved',
      async () => {
        await expect(toast).toHaveText('Category saved');
        expect(state.puts).toEqual([
          {
            path: `/api/v1/finance/budget-categories/${BRASS}`,
            body: {
              name: 'Officer brass',
              description: 'Collar brass and badges for officers',
              ownerPositionId: 'pos-quartermaster',
              qbAccountName: null,
              functionalClass: null,
              parentCategoryId: QM,
              chargeAccess: 'restricted',
              chargePositionIds: ['pos-captain'],
            },
          },
        ]);
        await expect
          .poll(treeRows)
          .toEqual([
            '0rem Quartermaster | Anyone can charge',
            '1.25rem Uniform shirts | Anyone can charge',
            '1.25rem Officer brass | Restricted to the owner and chosen positions',
            '0rem Station Supplies | Anyone can charge',
            '0rem Training | Anyone can charge',
          ]);
        await centre(page, brassRow);
        await page.waitForTimeout(1500);
      },
      async () => {
        // Another person's phone: a reload signed in as the firefighter.
        state.person = FIREFIGHTER;
        await page.goto('/finance/purchase-requests/new');
        await main.getByRole('heading', { name: 'New Purchase Request' }).waitFor();
        await expect(main.getByRole('combobox', { name: 'Budget', exact: true })).toHaveAttribute('id', 'pr-budgetId');
        await expect(main.getByRole('combobox', { name: /^Fiscal Year/ })).toHaveValue(f.fy.id);
        await expect
          .poll(() => optionTexts(budget))
          .toEqual(['No budget linked', 'Quartermaster › Uniform shirts', 'Station Supplies', 'Training']);
        await settle(page);
      }
    );

    await shot('member', async () => {
      await page.waitForTimeout(1200);
      await centre(page, budget);
      await page.waitForTimeout(800);
      await press(page, budget);
      await openList(budget, 4);
      await page.waitForTimeout(1500);
    });

    await shot('refused', async () => {
      await expect(budget).toHaveValue('');
      await page.waitForTimeout(1500);
    });
  });

  // Only the category's save wrote; the form saved no draft.
  expect(state.writes).toEqual([`PUT /api/v1/finance/budget-categories/${BRASS}`]);
  expect([...state.unmocked]).toEqual([]);
});
