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
 * Short 8IB — "Recording Outside Spending on a Grant", on a phone.
 *
 * An Awarded grant with two budget lines and one expenditure Finance already
 * recorded (a paid purchase request, Source "Finance" with its number). On the
 * Expenditures tab, Record Expenditure (shown only with finance.manage, which
 * the endpoint requires) opens the dialog; saving it blank names each
 * required box with GrantDetailPage's own messages, and nothing is sent. The
 * Description, Amount and Date are filled, then the optional Vendor and
 * Invoice / PO Number, and the Equipment line is chosen under Budget Item.
 * The POST /grants/applications/{id}/expenditures body is asserted exactly.
 * The stand-in server does what GrantService.create_expenditure and
 * recompute_line_totals do: the budget item must belong to the grant, the row
 * is stored as a manual one, the line's spent is the sum of its expenditures
 * and remaining is budgeted less spent less reserved; it returns the
 * spending_warnings (none here, the line and the award are not exceeded).
 * The page re-reads the grant, the new row reads "Recorded outside Finance",
 * and the Budget tab's Equipment line shows the new spent figure.
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name, number and figure is invented.
 */

const ORG = 'org-1';
const APP_ID = '00000000-0000-4000-8000-000000008301';
const EQUIPMENT_ID = '00000000-0000-4000-8000-000000008311';
const TRAINING_ID = '00000000-0000-4000-8000-000000008312';
const FINANCE_EXP_ID = '00000000-0000-4000-8000-000000008321';
const NEW_EXP_ID = '00000000-0000-4000-8000-000000008322';
const PROGRAM = 'Rescue Tools Grant';
const AGENCY = 'Lakeshore Community Foundation';

const DESCRIPTION = 'Hydraulic cutter, bought by the county';
const AMOUNT = '9850.00';
const VENDOR = 'Example Rescue Supply';
const INVOICE = 'INV-0417';

type Wire = Record<string, unknown>;

const money = (n: number) => n.toFixed(2);
/** Python's `f"{x:,.2f}"`, as spending_warnings prints a figure. */
const grouped = (n: number) =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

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
    amountRequested: '24000.00',
    amountAwarded: '24000.00',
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
  const line = (id: string, sortOrder: number, fields: Wire): Wire => ({
    id,
    applicationId: APP_ID,
    federalShare: null,
    localMatch: null,
    notes: null,
    sortOrder,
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
    line(EQUIPMENT_ID, 0, {
      category: 'equipment',
      description: 'Hydraulic cutter and spreader',
      amountBudgeted: '18000.00',
    }),
    line(TRAINING_ID, 1, {
      category: 'training',
      description: 'Rescue tool operator class',
      amountBudgeted: '6000.00',
    }),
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
    warnings: [],
    ...fields,
  });
  // Paid through Finance: grant_charges wrote it, read-only on the grant.
  const fromFinance = expenditure(FINANCE_EXP_ID, {
    budgetItemId: TRAINING_ID,
    description: 'Operator class, two seats',
    amount: '2400.00',
    expenditureDate: dayKey(zoneDay(-20)),
    vendor: 'Example Training Institute',
    invoiceNumber: null,
    source: 'finance',
    financeEntityType: 'purchase_request',
    financeEntityId: 'pr-demo-0042',
    financeDocumentId: 'pr-demo-0042',
    financeDocumentNumber: 'PR-2026-0042',
    createdAt: stamp(-20),
    updatedAt: stamp(-20),
  });
  return {
    today,
    spentOn: zoneDay(-3),
    now: zoned(today, 10, 0),
    application,
    lines,
    expenditures: [fromFinance],
    expenditure,
  };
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

  /** spending_warnings, after a write charged to `lineId`. */
  const warnings = (lineId: string | null): string[] => {
    const out: string[] = [];
    const over = totalExpended() - Number(f.application.amountAwarded);
    if (over > 0) {
      out.push(
        `Spending on this grant is now $${grouped(over)} over the $${grouped(Number(f.application.amountAwarded))} awarded.`
      );
    }
    for (const item of lines) {
      if (lineId !== null && item.id !== lineId) continue;
      if (item.overspentBy) {
        out.push(
          `Budget line “${item.description as string}” is $${grouped(Number(item.overspentBy))} over its $${grouped(Number(item.amountBudgeted))} budget.`
        );
      }
    }
    return out;
  };

  const detail = () => {
    const over = totalExpended() - Number(f.application.amountAwarded);
    return {
      ...f.application,
      budgetItems: lines,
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
    if (path === `/applications/${APP_ID}/expenditures` && method === 'POST') {
      const body = req.postDataJSON() as Wire;
      state.posts.push(body);
      const lineId = (body.budgetItemId as string | null | undefined) ?? null;
      // create_expenditure: a budget item must be one of this grant's lines.
      if (lineId && !lines.some((l) => l.id === lineId)) {
        return json(route, { detail: 'Budget item not found' }, 400);
      }
      const created = f.expenditure(NEW_EXP_ID, {
        budgetItemId: lineId,
        description: body.description,
        amount: money(Number(body.amount)),
        expenditureDate: body.expenditureDate,
        vendor: body.vendor ?? null,
        invoiceNumber: body.invoiceNumber ?? null,
        // Hand entry is always manual.
        source: 'manual',
        createdAt: at,
        updatedAt: at,
      });
      expenditures.push(created);
      const touched = lines.find((l) => l.id === lineId);
      if (touched) {
        settleLine(touched);
        touched.updatedAt = at;
      }
      return json(route, { ...created, warnings: warnings(lineId) }, 201);
    }
    return route.fallback();
  };

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants', 'finance'], module_settings: {} })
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

test('capture 8ib-grant-expenditure', async ({ page }) => {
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
      (m === 'POST' && path === `/api/v1/grants/applications/${APP_ID}/expenditures`) ||
      path.startsWith('/api/v1/auth/');
    if (!expected) state.otherWrites.push(`${m} ${path}`);
  });

  const f = fixtures();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage', 'finance.view', 'finance.manage'],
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

  const dialog = page.getByRole('dialog', { name: 'Record Expenditure' });
  const row = (text: string) => main.locator('tbody tr').filter({ hasText: text });

  await recordShots(page, '8ib-grant-expenditure', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText('Awarded', { exact: true }).first()).toBeVisible();
      await page.waitForTimeout(1200);
      const tab = main.getByRole('button', { name: 'Expenditures', exact: true });
      await centre(page, tab);
      await tap(page, tab);
      await main.getByRole('heading', { name: 'Expenditures', exact: true }).waitFor();
      const paid = row('Operator class, two seats');
      await expect(paid).toContainText('Finance');
      await expect(paid.getByRole('link', { name: 'PR-2026-0042' })).toBeVisible();
      // A Finance row is changed only through its Finance document.
      await expect(paid.getByRole('button')).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      await centre(page, main.getByRole('heading', { name: 'Expenditures', exact: true }));
      await page.waitForTimeout(1500);
      await centre(page, paid.locator('td[data-label="Source"]'));
    });

    await shot('blank', async () => {
      await tap(page, main.getByRole('button', { name: 'Record Expenditure', exact: true }));
      await dialog.waitFor();
      await page.waitForTimeout(700);
      const save = dialog.getByRole('button', { name: 'Record Expenditure', exact: true });
      await tap(page, save);
      await expect(dialog.getByText('Describe the expenditure.', { exact: true })).toBeVisible();
      await expect(dialog.getByText('Enter the amount spent.', { exact: true })).toBeVisible();
      await expect(dialog.getByText('Enter the date of the expenditure.', { exact: true })).toBeVisible();
      expect(state.posts).toHaveLength(0);
      await page.waitForTimeout(400);
    });

    await shot('fill', async () => {
      const description = dialog.getByRole('textbox', { name: /^Description/ });
      await tap(page, description);
      await description.pressSequentially(DESCRIPTION, { delay: 40 });
      const amount = dialog.getByRole('spinbutton', { name: /^Amount/ });
      await tap(page, amount);
      await amount.pressSequentially(AMOUNT, { delay: 60 });
      const date = dialog.getByLabel(/^Date/);
      await centre(page, date);
      await date.fill(dayKey(f.spentOn));
      await expect(dialog.getByText('Enter the date of the expenditure.', { exact: true })).toHaveCount(0);
      await page.waitForTimeout(400);
    });

    await shot('optional', async () => {
      const vendor = dialog.getByRole('textbox', { name: /^Vendor/ });
      await centre(page, vendor);
      await expect(dialog.getByText('Vendor (optional)')).toBeVisible();
      await tap(page, vendor);
      await vendor.pressSequentially(VENDOR, { delay: 40 });
      const invoice = dialog.getByRole('textbox', { name: /^Invoice \/ PO Number/ });
      await tap(page, invoice);
      await invoice.pressSequentially(INVOICE, { delay: 60 });
      const item = dialog.getByRole('combobox', { name: /^Budget Item/ });
      await centre(page, item);
      await expect(item.locator('option')).toHaveText([
        'None',
        'Equipment - Hydraulic cutter and spreader',
        'Training - Rescue tool operator class',
      ]);
      await choose(page, item, EQUIPMENT_ID);
      await expect(item.locator('option:checked')).toHaveText('Equipment - Hydraulic cutter and spreader');
      await page.waitForTimeout(400);
    });

    await shot('save', async () => {
      const save = dialog.getByRole('button', { name: 'Record Expenditure', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        description: DESCRIPTION,
        amount: 9850,
        expenditureDate: dayKey(f.spentOn),
        vendor: VENDOR,
        invoiceNumber: INVOICE,
        budgetItemId: EQUIPMENT_ID,
      });
      await expect(page.getByText('Expenditure recorded', { exact: true })).toBeVisible();
      await expect(dialog).toBeHidden();
      const added = row(DESCRIPTION);
      await expect(added).toContainText('$9,850.00');
      await expect(added).toContainText(VENDOR);
      await expect(added).toContainText('Equipment');
      await expect(added).toContainText('Recorded outside Finance');
      await expect(added.getByRole('button', { name: `Edit expenditure ${DESCRIPTION}` })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await centre(page, added);
    });

    await shot('budget', async () => {
      const tab = main.getByRole('button', { name: 'Budget', exact: true });
      await centre(page, tab);
      await tap(page, tab);
      const equipment = row('Hydraulic cutter and spreader');
      await equipment.waitFor();
      await expect(equipment.locator('td[data-label="Spent"]')).toHaveText('$9,850.00');
      await expect(equipment.locator('td[data-label="Remaining"]')).toHaveText('$8,150.00');
      await expect(main.getByText('Total Spent', { exact: true })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await centre(page, equipment.locator('td[data-label="Spent"]'));
      await page.waitForTimeout(600);
    });
  });

  expect(state.posts).toHaveLength(1);
  expect(state.otherWrites).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
  // The new spending is within the line and the award: no overspend banner.
  await expect(page.getByText(/^Spending on this grant is/)).toHaveCount(0);
});
