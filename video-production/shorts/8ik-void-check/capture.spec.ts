import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8IK — "Voiding an Issued Check", on a phone, as the Treasurer
 * (finance.view, finance.manage).
 *
 * The Apparatus Repairs budget line reads $2,310 spent: an earlier $1,830
 * check and check request CK-<year>-0027, $480.00 to Example Pump Service
 * Co., raised by Riley Okafor and issued twelve days ago as check 2093. The
 * vendor says it never arrived. CheckRequestDetailPage offers Void Request
 * (finance.manage and Issued); its confirmation "Void this check?" names the
 * request, the amount and the payee and asks for no reason, and Void check
 * sends POST /finance/check-requests/{id}/void with no body and no query.
 * The page is fetched again and reads Voided, with the Voided date; the
 * budget line, opened again, reads $1,830 spent and lists the check as
 * Reversed, its amount struck through.
 *
 * The stand-in server applies the endpoint and FinanceService.void_check:
 * finance.manage alone (no separation-of-duties check); a locked fiscal year
 * refused; only an Issued request ("Only issued checks can be voided"); a
 * cash advance with reports or returns refused (this is not an advance);
 * then status voided, voided_at now, and the amount taken off the line's
 * spent through _mutate_budget, floored at zero. list_budget_transactions
 * keeps a voided check with effect "none", still dated by its check date.
 * The check paid no expense report, so no report or purchase request moves;
 * it was never sent to QuickBooks, so no reversal is due.
 *
 * Asserted: exactly one write, that POST, with no query and no body, made by
 * the Treasurer; the dialog's text; the toast; the figures before and after;
 * no GET is left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const CR_ID = 'c0000000-0000-4000-8000-000000000027';
const LINE = 'b0000000-0000-4000-8000-000000000014';
const CATEGORY = 'cat-apparatus-repairs';
const REQUESTER = { id: 'u-rokafor', name: 'Riley Okafor' };
const PAYEE = 'Example Pump Service Co.';
const PURPOSE = 'Pump seal replacement on Engine 3';
const AMOUNT = 480;
const BUDGETED = 6000;
const CHECK_NUMBER = '2093';
const VOID_PATH = `/api/v1/finance/check-requests/${CR_ID}/void`;

const money = (n: number) => n.toFixed(2);

const state = {
  who: TEST_USER.id as string,
  status: 'issued',
  voidedAt: null as string | null,
  spent: 2310,
  yearLocked: false,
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
    created: zoned(zoneDay(-16), 14, 10).toISOString(),
    approved: zoned(zoneDay(-14), 16, 45).toISOString(),
    checkDate: zoned(zoneDay(-12), 11, 20).toISOString(),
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

/** CheckRequestResponse, as the detail and void endpoints build it. */
function checkRequest(f: Fixtures) {
  return {
    id: CR_ID,
    organizationId: ORG,
    requestNumber: `CK-${f.year}-0027`,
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
    purpose: PURPOSE,
    status: state.status,
    approvedBy: 'u-mreyes',
    approvedAt: f.approved,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    checkNumber: CHECK_NUMBER,
    checkDate: f.checkDate,
    voidedAt: state.voidedAt,
    qbExportedAt: null,
    qbVoidExportedAt: null,
    expenseReportId: null,
    expenseReportNumber: null,
    notes: null,
    receiptDocumentId: 'doc-pump-seal-invoice',
    // _set_receipt_fields: served through the request's own endpoint.
    receiptFileUrl: `/api/v1/finance/check-requests/${CR_ID}/receipt`,
    receiptRequired: true,
    createdAt: f.created,
    updatedAt: state.voidedAt ?? f.checkDate,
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
    categoryName: 'Apparatus Repairs',
    fiscalYearName: f.fy.name,
    fiscalYearStatus: 'active',
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: 'pos-apparatus-officer',
    effectiveOwnerPositionName: 'Apparatus Officer',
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
  return [
    {
      id: CR_ID,
      kind: 'check_request',
      entityId: CR_ID,
      number: `CK-${f.year}-0027`,
      // coalesce(memo, purpose): this request has no memo.
      description: PURPOSE,
      counterparty: PAYEE,
      requesterName: REQUESTER.name,
      status: state.status,
      amount: money(AMOUNT),
      // An issued check is spent; a voided one is kept with effect "none".
      effect: state.status === 'issued' ? 'spent' : 'none',
      // coalesce(check_date, updated_at): still the check's own date.
      occurredAt: f.checkDate,
    },
    {
      id: 'cr-ladder-hinge',
      kind: 'check_request',
      entityId: 'c0000000-0000-4000-8000-000000000011',
      number: `CK-${f.year}-0011`,
      description: 'Aerial ladder hinge pin and bushing repair',
      counterparty: 'Example Aerial Repair',
      requesterName: 'Sam Ortiz',
      status: 'issued',
      amount: '1830.00',
      effect: 'spent',
      occurredAt: f.earlierCheck,
    },
  ];
}

/** The void endpoint, then FinanceService.void_check. */
function voidCheck(f: Fixtures): { status: number; detail?: unknown } {
  if (state.yearLocked) return { status: 400, detail: `${f.fy.name} is locked; its records can no longer change.` };
  if (state.status !== 'issued') return { status: 400, detail: 'Only issued checks can be voided' };
  state.status = 'voided';
  state.voidedAt = f.now.toISOString();
  // _mutate_budget: spent_delta=-amount, floored at zero.
  state.spent = Math.max(0, state.spent - AMOUNT);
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
          name: 'Apparatus Repairs',
          description: null,
          parentCategoryId: null,
          sortOrder: 0,
          isActive: true,
          qbAccountName: null,
          ownerPositionId: 'pos-apparatus-officer',
          ownerPositionName: 'Apparatus Officer',
          functionalClass: 'program',
          chargeAccess: null,
          effectiveChargeAccess: 'open',
          chargeAccessInheritedFrom: null,
          chargePositionIds: [],
          path: ['Apparatus Repairs'],
          inactiveThrough: null,
          createdAt: f.stamp,
          updatedAt: f.stamp,
        },
      ])
  );
  // Never sent to QuickBooks: no posting to note.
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
    (url) => url.pathname === VOID_PATH,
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
      const outcome = voidCheck(f);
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

test('capture 8ik-void-check', async ({ page }) => {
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
  const dialog = page.getByRole('dialog', { name: 'Void this check?' });
  const voidButton = main.getByRole('button', { name: 'Void Request', exact: true });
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
  const checkRow = history.getByRole('listitem').first();

  // Off camera, the request's page once, so the dev server has built its
  // code before the shots reach it.
  await page.goto(`/finance/check-requests/${CR_ID}`);
  await payeeHeading.waitFor();
  await page.goto(`/finance/budgets/${LINE}`);
  await main.getByRole('heading', { name: 'Apparatus Repairs' }).waitFor();
  await expect(history.getByRole('listitem')).toHaveCount(2);
  await settle(page);

  await recordShots(page, '8ik-void-check', async (shot) => {
    await shot('hook', async () => {
      await expect(stat('Budgeted')).toHaveText('$6,000');
      await expect(stat('Spent')).toHaveText('$2,310');
      await expect(stat('Committed')).toHaveText('$0');
      await expect(stat('Remaining')).toHaveText('$3,690');
      await expect(checkRow).toContainText(`Check request CK-${f.year}-0027`);
      await expect(checkRow).toContainText('Spent');
      await expect(checkRow).toContainText('$480.00');
      await expect(checkRow).toContainText(`${PAYEE} · Requested by ${REQUESTER.name} · Issued`);
      await page.waitForTimeout(800);
      await centre(page, stat('Spent'));
      await page.waitForTimeout(2200);
      await centre(page, history);
      await page.waitForTimeout(1500);
    });

    await shot('open', async () => {
      await page.evaluate((to) => {
        window.history.pushState({}, '', to);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, `/finance/check-requests/${CR_ID}`);
      // The layout keeps the budget page's scroll: jump straight to the
      // header, with its badge and the check number.
      await payeeHeading.waitFor();
      await payeeHeading.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expect(main.getByText('Issued', { exact: true }).first()).toBeVisible();
      await expect(main.getByText(`CK-${f.year}-0027`, { exact: true })).toBeVisible();
      await expect(field('Amount')).toHaveText('$480.00');
      await expect(field('Check Number')).toHaveText(CHECK_NUMBER);
      await expect(field('Check Date')).toBeVisible();
      await settle(page);
      await centre(page, payeeHeading);
      await page.waitForTimeout(3000);
    });

    await shot('rules', async () => {
      await expect(voidButton).toBeVisible();
      await expect(main.getByRole('button', { name: 'Cancel Request' })).toHaveCount(0);
      await page.waitForTimeout(3600);
      expect(state.writes).toEqual([]);
      await tap(page, voidButton);
      await dialog.waitFor();
      await settle(page);
    });

    await shot('confirm', async () => {
      await expect(dialog).toContainText(
        `CK-${f.year}-0027, $480.00 to ${PAYEE}, will be marked as voided and its amount taken off the budget line's spending. This cannot be undone.`
      );
      await expect(dialog.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      await expect(dialog.getByRole('textbox')).toHaveCount(0);
      await page.waitForTimeout(4200);
      expect(state.writes).toEqual([]);
      await tap(page, dialog.getByRole('button', { name: 'Void check', exact: true }));
      await expect(dialog).toBeHidden();
    });

    await shot('voided', async () => {
      await expect(toast).toHaveText('Check request voided');
      expect(state.posts).toEqual([{ path: VOID_PATH, query: {}, body: null, who: TEST_USER.id }]);
      await expect(main.getByText('Voided', { exact: true }).first()).toBeVisible();
      await expect(field('Voided')).toBeVisible();
      await expect(field('Check Number')).toHaveText(CHECK_NUMBER);
      await expect(voidButton).toHaveCount(0);
      await centre(page, payeeHeading);
      await page.waitForTimeout(2000);
      await centre(page, field('Voided'));
      await page.waitForTimeout(1500);
    });

    await shot('budget', async () => {
      await goInApp(page, `/finance/budgets/${LINE}`);
      await main.getByRole('heading', { name: 'Apparatus Repairs' }).waitFor();
      await expect(stat('Spent')).toHaveText('$1,830');
      await expect(stat('Committed')).toHaveText('$0');
      await expect(stat('Remaining')).toHaveText('$4,170');
      await expect(history.getByRole('listitem')).toHaveCount(2);
      await expect(checkRow).toContainText(`Check request CK-${f.year}-0027`);
      await expect(checkRow).toContainText('Reversed');
      await expect(checkRow.locator('.line-through')).toHaveText('$480.00');
      await expect(checkRow).toContainText(`${PAYEE} · Requested by ${REQUESTER.name} · Voided`);
      await centre(page, stat('Spent'));
      await page.waitForTimeout(2600);
      await centre(page, history);
      await page.waitForTimeout(2400);
    });
  });

  // Only the void: nothing else wrote.
  expect(state.writes).toEqual([`POST ${VOID_PATH}`]);
  expect(state.status).toBe('voided');
  expect([...state.unmocked]).toEqual([]);
});
