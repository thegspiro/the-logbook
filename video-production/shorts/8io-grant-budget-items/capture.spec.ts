import { expect, test, type Page, type Route } from '@playwright/test';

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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8IO — "Grant Budget Items", on a phone.
 *
 * An Awarded grant with two budget lines (Equipment and Supplies), each with
 * some spending already charged to it. On the Budget tab, Add Budget Item
 * (shown only with fundraising.manage, which the endpoint requires) opens the
 * dialog; saving it blank names each required box with GrantDetailPage's own
 * messages, and nothing is sent. Training is chosen, a description and an
 * amount typed, and the POST /grants/applications/{id}/budget-items body is
 * asserted exactly: the form has Category, Description and Amount only, so
 * no federal share or local match is sent. The stand-in server does what
 * GrantBudgetItemCreate and GrantService.create_budget_item do: the category
 * must be one of the backend's codes, the description at most 500 characters,
 * the amount zero to $100,000,000; the line takes sort order 0 and remaining
 * is budgeted less spent; the grant lists its lines by (sort order, id). The
 * page re-reads the grant; the totals are the page's own sums of the lines.
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name, number and figure is invented.
 */

const ORG = 'org-1';
const APP_ID = '00000000-0000-4000-8000-000000008401';
const EQUIPMENT_ID = '00000000-0000-4000-8000-000000008411';
const SUPPLIES_ID = '00000000-0000-4000-8000-000000008412';
const NEW_LINE_ID = '00000000-0000-4000-8000-000000008413';
const PROGRAM = 'Rescue Tools Grant';
const AGENCY = 'Lakeshore Community Foundation';

const DESCRIPTION = 'Rescue tool operator class';
const AMOUNT = '6000';

/** The backend's BudgetItemCategoryLiteral. */
const CATEGORIES = [
  'equipment',
  'personnel',
  'training',
  'contractual',
  'supplies',
  'travel',
  'construction',
  'indirect',
  'other',
];
const MAX_AMOUNT = 100_000_000;

type Wire = Record<string, unknown>;

const money = (n: number) => n.toFixed(2);

function fixtures() {
  const today = zoneDay(0);
  const stamp = (offset: number) => zoned(zoneDay(offset), 9, 0).toISOString();
  const application: Wire = {
    id: APP_ID,
    organizationId: ORG,
    opportunityId: null,
    grantProgramName: PROGRAM,
    grantAgency: AGENCY,
    applicationStatus: 'awarded',
    amountRequested: '30000.00',
    amountAwarded: '30000.00',
    matchAmount: null,
    matchSource: null,
    applicationDeadline: dayKey(zoneDay(-120)),
    submittedDate: dayKey(zoneDay(-125)),
    awardDate: dayKey(zoneDay(-60)),
    grantStartDate: dayKey(zoneDay(-55)),
    grantEndDate: dayKey(zoneDay(310)),
    projectDescription: 'Hydraulic rescue tools for Engine 2, and training to use them.',
    narrativeSummary: null,
    budgetSummary: null,
    keyContacts: null,
    federalAwardId: null,
    nfirsCompliant: null,
    performancePeriodMonths: 12,
    reportingFrequency: 'annual',
    nextReportDue: null,
    finalReportDue: null,
    assignedTo: null,
    priority: 'medium',
    linkedCampaignId: null,
    notes: null,
    createdBy: TEST_USER.id,
    createdAt: stamp(-130),
    updatedAt: stamp(-60),
  };
  const line = (id: string, fields: Wire): Wire => ({
    id,
    applicationId: APP_ID,
    federalShare: null,
    localMatch: null,
    notes: null,
    sortOrder: 0,
    amountSpent: '0.00',
    amountCommitted: '0.00',
    qbAccountName: null,
    qbOffsetAccountName: null,
    functionalClass: null,
    createdAt: stamp(-60),
    updatedAt: stamp(-60),
    ...fields,
  });
  const lines = [
    line(EQUIPMENT_ID, {
      category: 'equipment',
      description: 'Hydraulic cutter and spreader',
      amountBudgeted: '18000.00',
    }),
    line(SUPPLIES_ID, { category: 'supplies', description: 'Cribbing and struts', amountBudgeted: '4000.00' }),
  ];
  const expenditure = (id: string, fields: Wire): Wire => ({
    id,
    applicationId: APP_ID,
    receiptUrl: null,
    paymentMethod: null,
    approvedBy: null,
    approvalDate: null,
    notes: null,
    createdBy: TEST_USER.id,
    financeEntityType: null,
    financeEntityId: null,
    financeDocumentNumber: null,
    financeDocumentId: null,
    invoiceNumber: null,
    source: 'manual',
    warnings: [],
    ...fields,
  });
  const expenditures = [
    expenditure('00000000-0000-4000-8000-000000008421', {
      budgetItemId: EQUIPMENT_ID,
      description: 'Hydraulic cutter, bought by the county',
      amount: '9850.00',
      expenditureDate: dayKey(zoneDay(-21)),
      vendor: 'Example Rescue Supply',
      createdAt: stamp(-21),
      updatedAt: stamp(-21),
    }),
    expenditure('00000000-0000-4000-8000-000000008422', {
      budgetItemId: SUPPLIES_ID,
      description: 'Step chocks and wedges',
      amount: '1200.00',
      expenditureDate: dayKey(zoneDay(-9)),
      vendor: 'Example Lumber Co.',
      createdAt: stamp(-9),
      updatedAt: stamp(-9),
    }),
  ];
  return { today, now: zoned(today, 10, 0), application, lines, expenditures, line };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  posts: [] as Wire[],
  otherWrites: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, f: Fixtures) {
  const lines: Wire[] = f.lines.map((l) => ({ ...l }));
  const expenditures: Wire[] = f.expenditures.map((e) => ({ ...e }));
  const at = f.now.toISOString();

  /** recompute_line_totals: spent from the line's expenditures, remaining after reservations. */
  const settleLine = (item: Wire) => {
    const spent = expenditures.filter((e) => e.budgetItemId === item.id).reduce((sum, e) => sum + Number(e.amount), 0);
    item.amountSpent = money(spent);
    item.amountRemaining = money(Number(item.amountBudgeted) - spent - Number(item.amountCommitted));
    const over = spent - Number(item.amountBudgeted);
    item.overspentBy = over > 0 ? money(over) : null;
  };
  lines.forEach(settleLine);

  const totalExpended = () => expenditures.reduce((sum, e) => sum + Number(e.amount), 0);

  /** GrantApplication.budget_items: order_by (sort_order, id). */
  const ordered = () =>
    [...lines].sort(
      (a, b) => Number(a.sortOrder) - Number(b.sortOrder) || (a.id as string).localeCompare(b.id as string)
    );

  const detail = () => {
    const over = totalExpended() - Number(f.application.amountAwarded);
    return {
      ...f.application,
      budgetItems: ordered(),
      expenditures,
      complianceTasks: [],
      grantNotes: [],
      allowedNextStatuses: ['active', 'closed'],
      totalExpended: money(totalExpended()),
      overspentBy: over > 0 ? money(over) : null,
    };
  };

  const grants = async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === `/applications/${APP_ID}` && method === 'GET') return json(route, detail());
    if (path === `/applications/${APP_ID}/budget-items` && method === 'POST') {
      const body = req.postDataJSON() as Wire;
      state.posts.push(body);
      // GrantBudgetItemCreate: a category code, a description of at most 500
      // characters, and an amount from zero to MAX_AMOUNT.
      const amount = Number(body.amountBudgeted);
      if (
        !CATEGORIES.includes(body.category as string) ||
        (typeof body.description === 'string' && body.description.length > 500) ||
        !Number.isFinite(amount) ||
        amount < 0 ||
        amount > MAX_AMOUNT
      ) {
        return json(route, { detail: [{ loc: ['body'], msg: 'Invalid budget item', type: 'value_error' }] }, 422);
      }
      // create_budget_item: sort order defaults to 0; remaining is budgeted less spent.
      const created = f.line(NEW_LINE_ID, {
        category: body.category,
        description: body.description ?? null,
        amountBudgeted: money(amount),
        federalShare: body.federalShare ?? null,
        localMatch: body.localMatch ?? null,
        notes: body.notes ?? null,
        sortOrder: body.sortOrder ?? 0,
        amountRemaining: money(amount),
        overspentBy: null,
        createdAt: at,
        updatedAt: at,
      });
      lines.push(created);
      return json(route, created, 201);
    }
    return route.fallback();
  };

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants'], module_settings: {} })
  );
  await page.route('**/api/v1/users', (route) =>
    json(route, [
      {
        id: TEST_USER.id,
        username: TEST_USER.username,
        email: TEST_USER.email,
        first_name: TEST_USER.first_name,
        last_name: TEST_USER.last_name,
        status: 'active',
      },
    ])
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route((url) => url.pathname === '/api/v1/grants' || url.pathname.startsWith('/api/v1/grants/'), grants);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8io-grant-budget-items', async ({ page }) => {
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
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });
  page.on('request', (req) => {
    const m = req.method();
    if (m === 'GET' || !req.url().includes('/api/v1/')) return;
    const path = new URL(req.url()).pathname;
    const expected =
      (m === 'POST' && path === `/api/v1/grants/applications/${APP_ID}/budget-items`) ||
      path.startsWith('/api/v1/auth/');
    if (!expected) state.otherWrites.push(`${m} ${path}`);
  });

  const f = fixtures();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'],
  });
  await mock(page, f);
  await page.goto(`/grants/applications/${APP_ID}`);

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: PROGRAM, exact: true });
  await heading.waitFor();
  await settle(page);
  // Open on the grant's name and its Awarded badge.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  const dialog = page.getByRole('dialog', { name: 'Add Budget Item' });
  const row = (text: string) => main.locator('tbody tr').filter({ hasText: text });
  const card = (label: string) =>
    main
      .locator('.card')
      .filter({ has: page.getByText(label, { exact: true }) })
      .first();
  const figure = (label: string) => card(label).locator('p').nth(1);
  const totalRow = main.locator('tfoot tr');

  await recordShots(page, '8io-grant-budget-items', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText('Awarded', { exact: true }).first()).toBeVisible();
      await page.waitForTimeout(1200);
      const tab = main.getByRole('button', { name: 'Budget', exact: true });
      await centre(page, tab);
      await tap(page, tab);
      await expect(figure('Total Budgeted')).toHaveText('$22,000.00');
      await expect(figure('Reserved')).toHaveText('$0.00');
      await expect(figure('Total Spent')).toHaveText('$11,050.00');
      await expect(figure('Remaining')).toHaveText('$10,950.00');
      await expect(main.locator('tbody tr')).toHaveCount(2);
      await page.waitForLoadState('networkidle');
      await centre(page, card('Total Budgeted'));
      await page.waitForTimeout(1500);
      await centre(page, row('Hydraulic cutter and spreader'));
    });

    await shot('blank', async () => {
      const add = main.getByRole('button', { name: 'Add Budget Item', exact: true });
      await centre(page, add);
      await tap(page, add);
      await dialog.waitFor();
      await page.waitForTimeout(700);
      const save = dialog.getByRole('button', { name: 'Add Budget Item', exact: true });
      await tap(page, save);
      await expect(dialog.getByText('Choose a category.', { exact: true })).toBeVisible();
      await expect(dialog.getByText('Describe what this line pays for.', { exact: true })).toBeVisible();
      await expect(dialog.getByText('Enter the amount budgeted.', { exact: true })).toBeVisible();
      expect(state.posts).toHaveLength(0);
      await page.waitForTimeout(400);
    });

    await shot('fill', async () => {
      const category = dialog.getByRole('combobox', { name: /^Category/ });
      await expect(category.locator('option')).toHaveText([
        'Select category...',
        'Personnel',
        'Equipment',
        'Supplies',
        'Travel',
        'Training',
        'Contractual',
        'Construction',
        'Indirect Costs',
        'Other',
      ]);
      await choose(page, category, 'training');
      await expect(category.locator('option:checked')).toHaveText('Training');
      await expect(dialog.getByText('Choose a category.', { exact: true })).toHaveCount(0);
      const description = dialog.getByRole('textbox', { name: /^Description/ });
      await tap(page, description);
      await description.pressSequentially(DESCRIPTION, { delay: 40 });
      const amount = dialog.getByRole('spinbutton', { name: /^Amount/ });
      await tap(page, amount);
      await amount.pressSequentially(AMOUNT, { delay: 80 });
      await expect(dialog.getByText('Enter the amount budgeted.', { exact: true })).toHaveCount(0);
      await page.waitForTimeout(400);
    });

    await shot('save', async () => {
      const save = dialog.getByRole('button', { name: 'Add Budget Item', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        category: 'training',
        description: DESCRIPTION,
        amountBudgeted: 6000,
      });
      await expect(page.getByText('Budget item added', { exact: true })).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(main.locator('tbody tr')).toHaveCount(3);
      // The form sends no sort order, so every line has 0 and the id decides;
      // this id sorts last. A real line's random id can put it anywhere, so
      // the narration does not say where it lands.
      await expect(main.locator('tbody tr').last()).toContainText(DESCRIPTION);
      const added = row(DESCRIPTION);
      await expect(added.locator('td[data-label="Category"]')).toHaveText('Training');
      await expect(added.locator('td[data-label="Budgeted"]')).toHaveText('$6,000.00');
      await expect(added.locator('td[data-label="Spent"]')).toHaveText('$0.00');
      await expect(added.locator('td[data-label="Remaining"]')).toHaveText('$6,000.00');
      await expect(added.locator('td[data-label="Progress"]')).toContainText('0%');
      await page.waitForLoadState('networkidle');
      await centre(page, added);
    });

    await shot('totals', async () => {
      await expect(totalRow.locator('td[data-label="Budgeted"]')).toHaveText('$28,000.00');
      await expect(totalRow.locator('td[data-label="Spent"]')).toHaveText('$11,050.00');
      await expect(totalRow.locator('td[data-label="Remaining"]')).toHaveText('$16,950.00');
      await expect(figure('Total Budgeted')).toHaveText('$28,000.00');
      await expect(figure('Total Spent')).toHaveText('$11,050.00');
      await expect(figure('Remaining')).toHaveText('$16,950.00');
      // The table's Total row first, then the four figures above the table,
      // which on a phone stack in one column.
      await centre(page, totalRow);
      await page.waitForTimeout(2200);
      await centre(page, card('Total Budgeted').locator('..'));
      await page.waitForTimeout(600);
    });
  });

  expect(state.posts).toHaveLength(1);
  expect(state.otherWrites).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
