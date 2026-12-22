import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8II — "Issuing a Check", on a phone, as the Treasurer (finance.view,
 * finance.manage).
 *
 * The Hose and Nozzles budget line reads $1,250 spent, from one earlier
 * check. Check request CK-<year>-0031, $640.00 to Example Hose Testing Co.,
 * raised by Dana Whitlock and charged to that line, is Approved with its
 * invoice on file. CheckRequestDetailPage offers Issue Check (finance.manage
 * and Approved; enabled because the receipt is attached); its PromptDialog
 * "Issue check" takes the Check number, and Issue check sends
 * POST /finance/check-requests/{id}/issue?check_number=2117 with no body.
 * The page is fetched again and reads Issued, with Check Number and Check
 * Date; the budget line, opened again, reads $1,890 spent and lists the check
 * at the top of its Transaction History.
 *
 * The stand-in server applies the endpoint and FinanceService.issue_check:
 * the check number 1 to 50 characters and not blank (Query min_length,
 * max_length, pattern \S — a 422 otherwise); assert_different_person refuses
 * the requester; only an Approved request; the receipt on file
 * (ReceiptRequiredError's message); the line's spent plus committed within
 * its budget (409 "Insufficient available budget"); then status issued, the
 * number, the check date now, and the amount added to the line's spent.
 * Approval encumbered nothing (a check request holds no budget line), so
 * Committed stays $0. list_budget_transactions lists an issued check as
 * "spent", described by its memo else its purpose, dated by its check date.
 *
 * Asserted: exactly one write, that POST, with the query
 * {check_number: "2117"} and no body, made by the Treasurer; the toast; the
 * figures before and after; no GET is left unmocked. Every name and amount
 * is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const CR_ID = 'c0000000-0000-4000-8000-000000000031';
const LINE = 'b0000000-0000-4000-8000-000000000012';
const CATEGORY = 'cat-hose-and-nozzles';
const REQUESTER = { id: 'u-dwhitlock', name: 'Dana Whitlock' };
const PAYEE = 'Example Hose Testing Co.';
const AMOUNT = 640;
const BUDGETED = 4000;
const CHECK_NUMBER = '2117';
const ISSUE_PATH = `/api/v1/finance/check-requests/${CR_ID}/issue`;

const money = (n: number) => n.toFixed(2);

const state = {
  who: TEST_USER.id as string,
  status: 'approved',
  checkNumber: null as string | null,
  checkDate: null as string | null,
  spent: 1250,
  posts: [] as { path: string; query: Record<string, string>; body: string | null; who: string }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  return {
    year,
    now: zoned(today, 10, 0),
    stamp,
    created: zoned(zoneDay(-6), 14, 10).toISOString(),
    approved: zoned(zoneDay(-1), 16, 45).toISOString(),
    earlierCheck: zoned(zoneDay(-41), 11, 0).toISOString(),
    fy: {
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
      createdBy: TEST_USER.id,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** CheckRequestResponse, as the detail and issue endpoints build it. */
function checkRequest(f: Fixtures) {
  return {
    id: CR_ID,
    organizationId: ORG,
    requestNumber: `CK-${f.year}-0031`,
    requestedBy: REQUESTER.id,
    fiscalYearId: f.fy.id,
    budgetId: LINE,
    functionalClass: null,
    effectiveFunctionalClass: 'program',
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    fundShortfall: null,
    grantWarnings: [],
    coverBudgetId: null,
    coverBudgetName: null,
    grantPortion: null,
    coverPortion: null,
    coverApproval: null,
    isAdvance: false,
    raisedBy: null,
    payeeName: PAYEE,
    payeeAddress: null,
    amount: money(AMOUNT),
    memo: null,
    purpose: 'Annual service test of the hose on Engines 1 and 2',
    status: state.status,
    approvedBy: 'u-mreyes',
    approvedAt: f.approved,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    checkNumber: state.checkNumber,
    checkDate: state.checkDate,
    voidedAt: null,
    qbExportedAt: null,
    qbVoidExportedAt: null,
    expenseReportId: null,
    expenseReportNumber: null,
    notes: null,
    receiptDocumentId: 'doc-hose-test-invoice',
    // _set_receipt_fields: served through the request's own endpoint.
    receiptFileUrl: `/api/v1/finance/check-requests/${CR_ID}/receipt`,
    receiptRequired: true,
    createdAt: f.created,
    updatedAt: state.checkDate ?? f.approved,
    approvalSteps: [
      {
        id: 'sr-chief-review',
        chainId: 'ch-checks',
        stepId: 'st-chief-review',
        entityType: 'check_request',
        entityId: CR_ID,
        status: 'approved',
        assignedTo: null,
        actedBy: 'u-mreyes',
        actedAt: f.approved,
        notes: null,
        stepName: 'Chief review',
        stepOrder: 1,
        createdAt: f.created,
        assigneeLabel: 'Fire Chief position',
        canAct: false,
        requiresOverride: false,
      },
    ],
  };
}

/** BudgetResponse, as _budget_row builds it. */
function budgetRow(f: Fixtures) {
  return {
    id: LINE,
    organizationId: ORG,
    fiscalYearId: f.fy.id,
    categoryId: CATEGORY,
    amountBudgeted: money(BUDGETED),
    amountSpent: money(state.spent),
    amountEncumbered: '0.00',
    notes: null,
    categoryName: 'Hose and Nozzles',
    fiscalYearName: f.fy.name,
    fiscalYearStatus: 'active',
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: 'pos-engine-captain',
    effectiveOwnerPositionName: 'Engine Captain',
    ownerInherited: true,
    originalAmount: money(BUDGETED),
    amendmentsTotal: '0.00',
    amendmentCount: 0,
    pendingAmendmentCount: 0,
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

/** list_budget_transactions for the line, newest first. */
function transactions(f: Fixtures) {
  const rows = [
    {
      id: 'cr-nozzle-kits',
      kind: 'check_request',
      entityId: 'c0000000-0000-4000-8000-000000000019',
      number: `CK-${f.year}-0019`,
      description: 'Rebuild kits for six combination nozzles',
      counterparty: 'Example Nozzle Supply',
      requesterName: 'Sam Ortiz',
      status: 'issued',
      amount: '1250.00',
      effect: 'spent',
      occurredAt: f.earlierCheck,
    },
  ];
  if (state.status === 'issued') {
    rows.unshift({
      id: CR_ID,
      kind: 'check_request',
      entityId: CR_ID,
      number: `CK-${f.year}-0031`,
      // coalesce(memo, purpose): this request has no memo.
      description: 'Annual service test of the hose on Engines 1 and 2',
      counterparty: PAYEE,
      requesterName: REQUESTER.name,
      status: 'issued',
      amount: money(AMOUNT),
      effect: 'spent',
      occurredAt: state.checkDate ?? f.stamp,
    });
  }
  return rows;
}

/** The issue endpoint's Query rule, then FinanceService.issue_check. */
function issue(f: Fixtures, checkNumber: string | null): { status: number; detail?: unknown } {
  if (checkNumber === null) {
    return { status: 422, detail: [{ loc: ['query', 'check_number'], msg: 'Field required' }] };
  }
  if (checkNumber.length < 1 || checkNumber.length > 50 || !/\S/.test(checkNumber)) {
    return {
      status: 422,
      detail: [{ loc: ['query', 'check_number'], msg: 'String should have at most 50 characters' }],
    };
  }
  // assert_different_person: never the requester.
  if (state.who === REQUESTER.id) {
    return {
      status: 400,
      detail:
        'You cannot issue your own check request. Separation of duties requires a second person, so this must go to another authorized approver.',
    };
  }
  if (state.status !== 'approved') return { status: 400, detail: 'Only approved requests can have checks issued' };
  // _add_to_spent through _mutate_budget: the ceiling is spent plus committed.
  if (state.spent + AMOUNT > BUDGETED) return { status: 409, detail: 'Insufficient available budget' };
  state.status = 'issued';
  state.checkNumber = checkNumber;
  state.checkDate = f.now.toISOString();
  state.spent += AMOUNT;
  return { status: 200 };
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
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/budget-categories',
    (route) =>
      json(route, [
        {
          id: CATEGORY,
          organizationId: ORG,
          name: 'Hose and Nozzles',
          description: null,
          parentCategoryId: null,
          sortOrder: 0,
          isActive: true,
          qbAccountName: null,
          ownerPositionId: 'pos-engine-captain',
          ownerPositionName: 'Engine Captain',
          functionalClass: 'program',
          chargeAccess: null,
          effectiveChargeAccess: 'open',
          chargeAccessInheritedFrom: null,
          chargePositionIds: [],
          path: ['Hose and Nozzles'],
          inactiveThrough: null,
          createdAt: f.stamp,
          updatedAt: f.stamp,
        },
      ])
  );
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));

  const budgetBase = `/api/v1/finance/budgets/${LINE}`;
  await page.route(
    (url) => url.pathname === budgetBase || url.pathname.startsWith(`${budgetBase}/`),
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const url = new URL(req.url());
      const sub = url.pathname.slice(budgetBase.length);
      if (sub === '') return json(route, budgetRow(f));
      if (sub === '/amendments') return json(route, []);
      if (sub === '/transactions') {
        const items = transactions(f);
        return json(route, {
          items,
          total: items.length,
          limit: Number(url.searchParams.get('limit') ?? 25),
          offset: Number(url.searchParams.get('offset') ?? 0),
        });
      }
      return route.fallback();
    }
  );

  await page.route(
    (url) => url.pathname === `/api/v1/finance/check-requests/${CR_ID}`,
    (route) => (route.request().method() === 'GET' ? json(route, checkRequest(f)) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === ISSUE_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const url = new URL(req.url());
      state.posts.push({
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        body: req.postData(),
        who: state.who,
      });
      const outcome = issue(f, url.searchParams.get('check_number'));
      if (outcome.status === 200) return json(route, checkRequest(f));
      return json(route, { detail: outcome.detail }, outcome.status);
    }
  );
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ii-issue-check', async ({ page }) => {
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
  await signIn(page, { permissions: ['finance.view', 'finance.manage'] });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const dialog = page.getByRole('dialog', { name: 'Issue check' });
  const issueButton = main.getByRole('button', { name: 'Issue Check', exact: true });
  const payeeHeading = main.getByRole('heading', { name: PAYEE, level: 1 });
  // A label/value pair in a detail grid: the value beside its label.
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');
  const stat = (label: string) =>
    main
      .locator('p.text-sm')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::p[1]');
  const history = main.getByRole('list', { name: 'Transactions' });

  // Off camera, the request's page once, so the dev server has built its
  // code before the shots reach it.
  await page.goto(`/finance/check-requests/${CR_ID}`);
  await payeeHeading.waitFor();
  await page.goto(`/finance/budgets/${LINE}`);
  await main.getByRole('heading', { name: 'Hose and Nozzles' }).waitFor();
  await expect(history.getByRole('listitem')).toHaveCount(1);
  await settle(page);

  await recordShots(page, '8ii-issue-check', async (shot) => {
    await shot('hook', async () => {
      await expect(stat('Budgeted')).toHaveText('$4,000');
      await expect(stat('Spent')).toHaveText('$1,250');
      await expect(stat('Committed')).toHaveText('$0');
      await expect(stat('Remaining')).toHaveText('$2,750');
      await page.waitForTimeout(800);
      await centre(page, stat('Spent'));
      await page.waitForTimeout(1500);
    });

    await shot('open', async () => {
      await goInApp(page, `/finance/check-requests/${CR_ID}`);
      await payeeHeading.waitFor();
      await expect(main.getByText('Approved', { exact: true }).first()).toBeVisible();
      await expect(main.getByText(`CK-${f.year}-0031`, { exact: true })).toBeVisible();
      await expect(field('Amount')).toHaveText('$640.00');
      await expect(main.getByText('Annual service test of the hose on Engines 1 and 2')).toBeVisible();
      await settle(page);
      await page.waitForTimeout(1500);
      await centre(page, main.getByText('Purpose', { exact: true }));
      await page.waitForTimeout(800);
    });

    await shot('rules', async () => {
      await expect(main.getByRole('button', { name: `Download receipt for ${PAYEE}` })).toBeVisible();
      await expect(main.getByText('Attach the receipt or invoice before issuing this check.')).toHaveCount(0);
      await expect(issueButton).toBeEnabled();
      await centre(page, main.getByText('Receipt or invoice', { exact: true }));
      await page.waitForTimeout(3200);
      await centre(page, payeeHeading);
      await page.waitForTimeout(2200);
      expect(state.writes).toEqual([]);
      await tap(page, issueButton);
      await dialog.waitFor();
      await expect(dialog).toContainText(
        `Enter the number of the check paying $640.00 to ${PAYEE} CK-${f.year}-0031 will be marked as issued.`
      );
      await settle(page);
    });

    await shot('number', async () => {
      const box = dialog.getByRole('textbox', { name: /^Check number/ });
      await expect(box).toHaveValue('');
      await expect(box).toHaveAttribute('placeholder', 'e.g. 10428');
      await tap(page, box);
      await box.pressSequentially(CHECK_NUMBER, { delay: 120 });
      await page.waitForTimeout(2600);
      expect(state.writes).toEqual([]);
      await tap(page, dialog.getByRole('button', { name: 'Issue check', exact: true }));
      await expect(dialog).toBeHidden();
    });

    await shot('issued', async () => {
      await expect(toast).toHaveText('Check issued');
      expect(state.posts).toEqual([
        { path: ISSUE_PATH, query: { check_number: CHECK_NUMBER }, body: null, who: TEST_USER.id },
      ]);
      await expect(main.getByText('Issued', { exact: true }).first()).toBeVisible();
      await expect(field('Check Number')).toHaveText(CHECK_NUMBER);
      await expect(field('Check Date')).toBeVisible();
      await expect(issueButton).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Void Request' })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, field('Check Date'));
      await page.waitForTimeout(1500);
    });

    await shot('budget', async () => {
      await goInApp(page, `/finance/budgets/${LINE}`);
      await main.getByRole('heading', { name: 'Hose and Nozzles' }).waitFor();
      await expect(stat('Spent')).toHaveText('$1,890');
      await expect(stat('Committed')).toHaveText('$0');
      await expect(stat('Remaining')).toHaveText('$2,110');
      await expect(history.getByRole('listitem')).toHaveCount(2);
      const top = history.getByRole('listitem').first();
      await expect(top).toContainText(`Check request CK-${f.year}-0031`);
      await expect(top).toContainText('Spent');
      await expect(top).toContainText('$640.00');
      await expect(top).toContainText(`${PAYEE} · Requested by ${REQUESTER.name} · Issued`);
      await centre(page, stat('Spent'));
      await page.waitForTimeout(2600);
      await centre(page, history);
      await page.waitForTimeout(2000);
    });
  });

  // Only the issue: nothing else wrote.
  expect(state.writes).toEqual([`POST ${ISSUE_PATH}`]);
  expect(state.status).toBe('issued');
  expect([...state.unmocked]).toEqual([]);
});
