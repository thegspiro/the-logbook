import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8JE — "After a Purchase Request Is Approved", on a phone, as the
 * Treasurer (finance.view, finance.manage).
 *
 * The Small Tools budget line reads $4,000 budgeted, $1,250 spent (an
 * earlier paid request) and $500 committed: purchase request PR-<year>-0047,
 * "Two rechargeable scene lights", $500.00 from Example Lighting Supply,
 * raised by Jordan Pike and approved yesterday, with its invoice uploaded.
 * PurchaseRequestDetailPage offers finance.manage one step at a time, with no
 * confirmation: Mark Ordered while Approved, Mark Received while Ordered, and
 * Mark Paid only while Received (canMarkPaid; disabled until a receipt is on
 * file). Mark Paid opens MarkPaidDialog, whose Amount paid starts at the
 * estimate; $470 is entered and Mark paid sends
 * POST .../mark-paid?actual_amount=470.00 with no body. The request then
 * reads Paid, Amount Paid $470.00 and Difference from Approved "$30.00
 * under"; the budget line reads $1,720 spent, $0 committed, $2,280
 * remaining, and its Transaction History lists the request as Spent $470.00.
 *
 * The stand-in server applies the endpoints and FinanceService:
 * mark_pr_ordered (only Approved, else "Only approved requests can be marked
 * as ordered"; ordered_at now), mark_pr_received (only Ordered; received_at
 * now), and mark_pr_paid: the actual_amount Query (gt 0, two decimals, else
 * 422), assert_different_person against the requester, Approved, Ordered or
 * Received, the uploaded receipt (ReceiptRequiredError), then the whole
 * estimate released from encumbered and the amount paid added to spent in
 * one _mutate_budget, refused with 409 "Insufficient available budget" past
 * the amount budgeted. PurchaseRequestResponse's paid_difference is
 * actual less estimate once paid; list_budget_transactions lists an open
 * request as "encumbered" at its estimate on its approval date and a paid one
 * as "spent" at what was paid on its payment date.
 *
 * Asserted: exactly three writes, in order — mark-ordered and mark-received
 * with no body and no query, and mark-paid with the query
 * {actual_amount: "470.00"} and no body — all made by the Treasurer; each
 * toast; the figures before and after; no GET is left unmocked. Every name
 * and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const PR_ID = 'a0000000-0000-4000-8000-000000000047';
const EARLIER_PR = 'a0000000-0000-4000-8000-000000000021';
const LINE = 'b0000000-0000-4000-8000-000000000014';
const CATEGORY = 'cat-small-tools';
const REQUESTER = { id: 'u-jpike', name: 'Jordan Pike' };
const TITLE = 'Two rechargeable scene lights';
const VENDOR = 'Example Lighting Supply';
const ESTIMATE = 500;
const PAID = 470;
const BUDGETED = 4000;
const BASE = `/api/v1/finance/purchase-requests/${PR_ID}`;

const money = (n: number) => n.toFixed(2);

const state = {
  who: TEST_USER.id as string,
  status: 'approved',
  orderedAt: null as string | null,
  receivedAt: null as string | null,
  paidAt: null as string | null,
  actual: null as number | null,
  spent: 1250,
  encumbered: ESTIMATE,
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
    created: zoned(zoneDay(-4), 13, 25).toISOString(),
    approved: zoned(zoneDay(-1), 15, 40).toISOString(),
    earlierPaid: zoned(zoneDay(-38), 11, 0).toISOString(),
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

/** PurchaseRequestResponse, as the detail and step endpoints build it. */
function purchaseRequest(f: Fixtures) {
  return {
    id: PR_ID,
    organizationId: ORG,
    requestNumber: `PR-${f.year}-0047`,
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
    requestedBy: REQUESTER.id,
    title: TITLE,
    description: 'Battery scene lights for Engine 3, to replace the two halogen units.',
    vendor: VENDOR,
    estimatedAmount: money(ESTIMATE),
    actualAmount: state.actual === null ? null : money(state.actual),
    // _set_paid_difference: actual less estimate, once paid.
    paidDifference: state.status === 'paid' && state.actual !== null ? money(state.actual - ESTIMATE) : null,
    status: state.status,
    priority: 'medium',
    approvedBy: 'u-cmorrow',
    approvedAt: f.approved,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    orderedAt: state.orderedAt,
    receivedAt: state.receivedAt,
    paidAt: state.paidAt,
    qbExportedAt: null,
    notes: null,
    receiptUrl: null,
    receiptDocumentId: 'doc-scene-light-invoice',
    // _set_receipt_file_url: served through the request's own endpoint.
    receiptFileUrl: `${BASE}/receipt`,
    apparatusId: null,
    facilityId: null,
    reimbursementReportId: null,
    reimbursementReportNumber: null,
    reimbursementReportStatus: null,
    createdAt: f.created,
    updatedAt: state.paidAt ?? state.receivedAt ?? state.orderedAt ?? f.approved,
    approvalSteps: [
      {
        id: 'sr-captain-review',
        chainId: 'ch-small-purchases',
        stepId: 'st-captain-review',
        entityType: 'purchase_request',
        entityId: PR_ID,
        status: 'approved',
        assignedTo: null,
        actedBy: 'u-cmorrow',
        actedAt: f.approved,
        notes: null,
        stepName: 'Captain review',
        stepOrder: 1,
        createdAt: f.created,
        assigneeLabel: 'Captain position',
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
    amountEncumbered: money(state.encumbered),
    notes: null,
    categoryName: 'Small Tools',
    fiscalYearName: f.fy.name,
    fiscalYearStatus: 'active',
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: 'pos-captain',
    effectiveOwnerPositionName: 'Captain',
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
  const paid = state.status === 'paid';
  return [
    {
      id: PR_ID,
      kind: 'purchase_request',
      entityId: PR_ID,
      number: `PR-${f.year}-0047`,
      description: TITLE,
      counterparty: VENDOR,
      requesterName: REQUESTER.name,
      status: state.status,
      amount: money(paid && state.actual !== null ? state.actual : ESTIMATE),
      effect: paid ? 'spent' : 'encumbered',
      occurredAt: paid && state.paidAt ? state.paidAt : f.approved,
    },
    {
      id: EARLIER_PR,
      kind: 'purchase_request',
      entityId: EARLIER_PR,
      number: `PR-${f.year}-0021`,
      description: 'Battery packs for the hydraulic rescue tools',
      counterparty: 'Example Rescue Tools Co.',
      requesterName: 'Avery Lindqvist',
      status: 'paid',
      amount: '1250.00',
      effect: 'spent',
      occurredAt: f.earlierPaid,
    },
  ];
}

type Outcome = { status: number; detail?: unknown };

/** The server's clock for each step: the recording runs them a minute apart. */
const minutesAfter = (at: Date, minutes: number) => new Date(at.getTime() + minutes * 60_000).toISOString();

/** FinanceService.mark_pr_ordered. */
function markOrdered(f: Fixtures): Outcome {
  if (state.status !== 'approved') return { status: 400, detail: 'Only approved requests can be marked as ordered' };
  state.status = 'ordered';
  state.orderedAt = minutesAfter(f.now, 0);
  return { status: 200 };
}

/** FinanceService.mark_pr_received. */
function markReceived(f: Fixtures): Outcome {
  if (state.status !== 'ordered') return { status: 400, detail: 'Only ordered requests can be marked as received' };
  state.status = 'received';
  state.receivedAt = minutesAfter(f.now, 1);
  return { status: 200 };
}

/** The mark-paid endpoint's Query rule, then FinanceService.mark_pr_paid. */
function markPaid(f: Fixtures, raw: string | null): Outcome {
  let paid = ESTIMATE;
  if (raw !== null) {
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
      return {
        status: 422,
        detail: [{ loc: ['query', 'actual_amount'], msg: 'Input should be greater than 0' }],
      };
    }
    paid = Number(raw);
  }
  // assert_different_person: never the requester.
  if (state.who === REQUESTER.id) {
    return {
      status: 400,
      detail:
        'You cannot mark paid your own purchase request. Separation of duties requires a second person, so this must go to another authorized approver.',
    };
  }
  if (!['approved', 'ordered', 'received'].includes(state.status)) {
    return { status: 400, detail: 'Request cannot be marked as paid in this status' };
  }
  if (!purchaseRequest(f).receiptDocumentId) {
    return {
      status: 400,
      detail:
        'Attach the receipt or invoice to this purchase request before it is marked paid. It is the record of what the department paid for.',
    };
  }
  // _mutate_budget: release the whole estimate and spend what was paid, at once.
  const spent = state.spent + paid;
  const encumbered = state.encumbered - ESTIMATE;
  if (spent + encumbered > BUDGETED) return { status: 409, detail: 'Insufficient available budget' };
  state.spent = spent;
  state.encumbered = encumbered;
  state.status = 'paid';
  state.actual = paid;
  state.paidAt = minutesAfter(f.now, 2);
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
          name: 'Small Tools',
          description: null,
          parentCategoryId: null,
          sortOrder: 0,
          isActive: true,
          qbAccountName: null,
          ownerPositionId: 'pos-captain',
          ownerPositionName: 'Captain',
          functionalClass: 'program',
          chargeAccess: null,
          effectiveChargeAccess: 'open',
          chargeAccessInheritedFrom: null,
          chargePositionIds: [],
          path: ['Small Tools'],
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
    (url) => url.pathname === BASE,
    (route) => (route.request().method() === 'GET' ? json(route, purchaseRequest(f)) : route.fallback())
  );
  await page.route(
    (url) => [`${BASE}/mark-ordered`, `${BASE}/mark-received`, `${BASE}/mark-paid`].includes(url.pathname),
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
      // require_permission("finance.manage") is met: the Treasurer holds it.
      const step = url.pathname.slice(BASE.length);
      const outcome =
        step === '/mark-ordered'
          ? markOrdered(f)
          : step === '/mark-received'
            ? markReceived(f)
            : markPaid(f, url.searchParams.get('actual_amount'));
      if (outcome.status === 200) return json(route, purchaseRequest(f));
      return json(route, { detail: outcome.detail }, outcome.status);
    }
  );
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen. From the top, so the next page does not
  // open scrolled to where the last one was.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8je-purchase-fulfilment', async ({ page }) => {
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
  const number = `PR-${f.year}-0047`;
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: ['finance.view', 'finance.manage'] });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const dialog = page.getByRole('dialog', { name: 'Mark paid' });
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const titleHeading = main.getByRole('heading', { name: TITLE, level: 1 });
  const badge = (label: string) => titleHeading.locator('xpath=following-sibling::span[1]').filter({ hasText: label });
  // A label/value pair in the request's detail grid: the value beside its label.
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
  await page.goto(`/finance/purchase-requests/${PR_ID}`);
  await titleHeading.waitFor();
  await page.goto(`/finance/budgets/${LINE}`);
  await main.getByRole('heading', { name: 'Small Tools' }).waitFor();
  await expect(history.getByRole('listitem')).toHaveCount(2);
  await settle(page);

  await recordShots(page, '8je-purchase-fulfilment', async (shot) => {
    await shot('hook', async () => {
      await expect(stat('Budgeted')).toHaveText('$4,000');
      await expect(stat('Spent')).toHaveText('$1,250');
      await expect(stat('Committed')).toHaveText('$500');
      await expect(stat('Remaining')).toHaveText('$2,250');
      await page.waitForTimeout(800);
      await centre(page, stat('Committed'));
      await page.waitForTimeout(1500);
      const top = history.getByRole('listitem').first();
      await expect(top).toContainText(`Purchase request ${number}`);
      await expect(top).toContainText('Committed');
      await expect(top).toContainText('$500.00');
      await expect(top).toContainText(`${VENDOR} · Requested by ${REQUESTER.name} · Approved`);
      await centre(page, top);
      await page.waitForTimeout(1500);
    });

    await shot('open', async () => {
      await goInApp(page, `/finance/purchase-requests/${PR_ID}`);
      await titleHeading.waitFor();
      await expect(badge('Approved')).toBeVisible();
      await expect(main.getByText(number, { exact: true })).toBeVisible();
      await expect(field('Estimated Amount')).toHaveText('$500.00');
      await expect(field('Vendor')).toHaveText(VENDOR);
      await expect(button('Mark Ordered')).toBeVisible();
      await expect(button('Mark Received')).toHaveCount(0);
      await expect(button('Mark Paid')).toHaveCount(0);
      // The classification select shows its whole chosen option (commit
      // 2276e7e992): measured as finance-functional-class-select.spec.ts does.
      const classification = main.getByRole('combobox', { name: `Expense classification for ${number}` });
      await expect(classification.locator('option:checked')).toHaveText('Category: Program services');
      const fit = await classification.evaluate((el) => {
        const node = el as HTMLSelectElement;
        const style = getComputedStyle(node);
        const context = document.createElement('canvas').getContext('2d');
        if (!context) throw new Error('no 2d canvas context');
        context.font = style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const text = node.options[node.selectedIndex]?.text ?? '';
        const room = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20;
        return { text, over: context.measureText(text).width - room };
      });
      expect(fit.over, JSON.stringify(fit)).toBeLessThanOrEqual(0);
      await settle(page);
      await page.waitForTimeout(1500);
      await centre(page, field('Vendor'));
      await page.waitForTimeout(1200);
    });

    await shot('ordered', async () => {
      await centre(page, titleHeading);
      await page.waitForTimeout(300);
      expect(state.writes).toEqual([]);
      await tap(page, button('Mark Ordered'));
      await expect(toast).toHaveText('Marked as ordered');
      await expect(badge('Ordered')).toBeVisible();
      await expect(field('Ordered')).toBeVisible();
      await expect(button('Mark Ordered')).toHaveCount(0);
      await expect(button('Mark Received')).toBeVisible();
      await page.waitForTimeout(600);
      await centre(page, field('Ordered'));
      await page.waitForTimeout(800);
    });

    await shot('received', async () => {
      await centre(page, titleHeading);
      await page.waitForTimeout(600);
      await tap(page, button('Mark Received'));
      await expect(toast.filter({ hasText: 'Marked as received' })).toBeVisible();
      await expect(badge('Received')).toBeVisible();
      await expect(field('Received')).toBeVisible();
      await expect(button('Mark Received')).toHaveCount(0);
      await expect(button('Mark Paid')).toBeEnabled();
      await expect(main.getByRole('button', { name: `Download receipt for ${TITLE}` })).toBeVisible();
      await expect(main.locator('#pr-receipt-needed')).toHaveCount(0);
      await page.waitForTimeout(1000);
      await centre(page, main.getByRole('button', { name: `Download receipt for ${TITLE}` }));
      await page.waitForTimeout(1500);
    });

    await shot('pay', async () => {
      await centre(page, titleHeading);
      await page.waitForTimeout(300);
      await tap(page, button('Mark Paid'));
      await dialog.waitFor();
      await expect(dialog).toContainText(
        `${number} was approved for $500.00. Enter what the invoice or receipt actually came to: the budget line is charged that amount, and the request shows any difference from what was approved.`
      );
      const box = dialog.getByRole('spinbutton', { name: /^Amount paid/ });
      await expect(box).toHaveValue('500.00');
      await page.waitForTimeout(700);
      await tap(page, box);
      await box.fill('');
      await box.pressSequentially('470', { delay: 100 });
      await page.waitForTimeout(500);
      expect(state.posts.length).toBe(2);
      await tap(page, dialog.getByRole('button', { name: 'Mark paid', exact: true }));
      await expect(dialog).toBeHidden();
    });

    await shot('paid', async () => {
      await expect(toast.filter({ hasText: `${number} marked paid` })).toBeVisible();
      expect(state.posts).toEqual([
        { path: `${BASE}/mark-ordered`, query: {}, body: null, who: TEST_USER.id },
        { path: `${BASE}/mark-received`, query: {}, body: null, who: TEST_USER.id },
        { path: `${BASE}/mark-paid`, query: { actual_amount: '470.00' }, body: null, who: TEST_USER.id },
      ]);
      await expect(badge('Paid')).toBeVisible();
      await expect(field('Amount Paid')).toHaveText('$470.00');
      await expect(field('Difference from Approved')).toHaveText('$30.00 under');
      await expect(button('Mark Paid')).toHaveCount(0);
      await expect(button('Cancel Request')).toHaveCount(0);
      await page.waitForTimeout(800);
      await centre(page, field('Difference from Approved'));
      await page.waitForTimeout(1800);
    });

    await shot('budget', async () => {
      await goInApp(page, `/finance/budgets/${LINE}`);
      await main.getByRole('heading', { name: 'Small Tools' }).waitFor();
      await expect(stat('Spent')).toHaveText('$1,720');
      await expect(stat('Committed')).toHaveText('$0');
      await expect(stat('Remaining')).toHaveText('$2,280');
      const top = history.getByRole('listitem').first();
      await expect(top).toContainText(`Purchase request ${number}`);
      await expect(top).toContainText('Spent');
      await expect(top).toContainText('$470.00');
      await expect(top).toContainText(`${VENDOR} · Requested by ${REQUESTER.name} · Paid`);
      await centre(page, stat('Committed'));
      await page.waitForTimeout(2800);
      await centre(page, top);
      await page.waitForTimeout(2000);
    });
  });

  // Only the three steps: nothing else wrote.
  expect(state.writes).toEqual([`POST ${BASE}/mark-ordered`, `POST ${BASE}/mark-received`, `POST ${BASE}/mark-paid`]);
  expect(state.status).toBe('paid');
  expect(state.spent).toBe(1250 + PAID);
  expect(state.encumbered).toBe(0);
  expect([...state.unmocked]).toEqual([]);
});
