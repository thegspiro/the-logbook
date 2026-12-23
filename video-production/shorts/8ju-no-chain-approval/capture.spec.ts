import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8JU — "When No Approval Chain Applies", on a phone, as the Treasurer
 * (finance.view, finance.approve, finance.manage).
 *
 * Riley Okafor's purchase request PR-<year>-0061, "Two smooth-bore nozzles
 * for Engine 4", $640.00 on the Hose & Appliances line, was submitted when no
 * approval chain matched (the department's only chain routes check
 * requests), so it waits in Pending Approval with no approval steps. The
 * Approvals screen lists it under "Waiting for a decision on their own page",
 * Needs "An approver (no chain applies)". Its page shows ManualApprovalPanel:
 * "No approval chain applies to this request. Approve or deny it here.", with
 * Approve and Deny, and the timeline says "This request has no approval
 * steps." Deny opens "Deny request", whose Reason is required ("The
 * requester sees this reason."); it is cancelled. Approve opens "Approve
 * request", whose Note is optional ("Saved in the audit log."); a note is
 * typed and the request is approved. It reads Approved, and the Hose &
 * Appliances line now has $640 committed, listed in its Transaction History.
 *
 * The stand-in server applies the backend's rules. The detail response's
 * approveRefusal is FinanceService.approve_refusal: _assert_may_approve's
 * message for the requester (assert_different_person) or, on a check
 * request, the officer who raised a cash advance (assert_not_raiser), else
 * null — so the Treasurer, who is neither, is offered Approve. The approve
 * endpoint is FinanceService.manual_approve: _lock_unrouted_entity (Pending
 * Approval, no pending step; else 409), _assert_may_approve, _approvers_so_far,
 * then _finalize_approval: under the $1,000 dual-approval threshold it is not
 * held, and the estimate is encumbered on its line through _mutate_budget,
 * refused with 409 "Insufficient available budget" past the amount budgeted;
 * status Approved, approved_by and approved_at set. The unrouted listing
 * follows get_unrouted_approvals and the line's history
 * list_budget_transactions (an approved request listed as "encumbered").
 *
 * Asserted: exactly one write, POST to the manual approve endpoint with the
 * body {"notes": <the note>}, made by the Treasurer; no deny was sent; no GET
 * is left unmocked. Every name, vendor and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const PR_ID = 'c0000000-0000-4000-8000-000000000061';
const LINE = 'b0000000-0000-4000-8000-000000000031';
const EARLIER_PR = 'c0000000-0000-4000-8000-000000000038';
const CATEGORY = 'cat-hose-appliances';
const REQUESTER = { id: 'u-rokafor', first_name: 'Riley', last_name: 'Okafor' };
const TITLE = 'Two smooth-bore nozzles for Engine 4';
const VENDOR = 'Example Nozzle Co.';
const ESTIMATE = 640;
const BUDGETED = 6000;
const THRESHOLD = 1000;
const NOTE = 'Within this year’s nozzle replacement plan.';
const ENTITY_TYPE = 'purchase_request';
const APPROVE_PATH = `/api/v1/finance/approvals/manual/${ENTITY_TYPE}/${PR_ID}/approve`;
const DENY_PATH = `/api/v1/finance/approvals/manual/${ENTITY_TYPE}/${PR_ID}/deny`;
const TREASURER_PERMISSIONS = ['finance.view', 'finance.approve', 'finance.manage'];

const money = (n: number) => n.toFixed(2);

const state = {
  who: TEST_USER.id as string,
  status: 'pending_approval',
  approvedBy: null as string | null,
  approvedAt: null as string | null,
  spent: 2150,
  encumbered: 0,
  posts: [] as { path: string; body: string | null; who: string }[],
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
    created: zoned(zoneDay(-1), 16, 10).toISOString(),
    earlierPaid: zoned(zoneDay(-41), 11, 30).toISOString(),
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

/**
 * FinanceService.approve_refusal: the separation-of-duties refusal approve
 * would give the viewer, or null. A purchase request has no raiser
 * (_entity_raiser_id answers only for a check request).
 */
function approveRefusal(who: string, entityType: string, raisedBy: string | null = null): string | null {
  if (who === REQUESTER.id) {
    return `You cannot approve your own ${entityType.replace(/_/g, ' ')}. Separation of duties requires a second person, so this must go to another authorized approver.`;
  }
  if (entityType === 'check_request' && raisedBy && who === raisedBy) {
    return 'You raised this cash advance for the member, so you cannot approve it. Separation of duties requires someone else to.';
  }
  return null;
}

/** PurchaseRequestResponse, as the detail endpoint builds it. */
function purchaseRequest(f: Fixtures) {
  return {
    id: PR_ID,
    organizationId: ORG,
    requestNumber: `PR-${f.year}-0061`,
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
    description: 'Replaces the two fog nozzles that failed this year’s flow test.',
    vendor: VENDOR,
    estimatedAmount: money(ESTIMATE),
    actualAmount: null,
    paidDifference: null,
    status: state.status,
    priority: 'medium',
    approvedBy: state.approvedBy,
    approvedAt: state.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    // is_awaiting_second_approval: no chain has run and no first approval.
    awaitingSecondApproval: false,
    approveRefusal: approveRefusal(state.who, ENTITY_TYPE),
    denialReason: null,
    orderedAt: null,
    receivedAt: null,
    paidAt: null,
    qbExportedAt: null,
    notes: null,
    receiptUrl: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    apparatusId: null,
    facilityId: null,
    reimbursementReportId: null,
    reimbursementReportNumber: null,
    reimbursementReportStatus: null,
    createdAt: f.created,
    updatedAt: state.approvedAt ?? f.created,
    approvalSteps: [],
  };
}

/** UnroutedApprovalResponse rows, as get_unrouted_approvals lists them. */
function unrouted(f: Fixtures) {
  if (state.status !== 'pending_approval') return [];
  return [
    {
      entityType: ENTITY_TYPE,
      entityId: PR_ID,
      entityTitle: TITLE,
      entityAmount: money(ESTIMATE),
      requesterName: `${REQUESTER.first_name} ${REQUESTER.last_name}`,
      submittedAt: f.created,
      awaitingSecondApproval: false,
      firstApprovedBy: null,
      lateLineCount: 0,
      awaitingLateAcknowledgement: false,
      fundShortfall: null,
      grantWarnings: [],
    },
  ];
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
    categoryName: 'Hose & Appliances',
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

/** list_budget_transactions for the line, newest first: pending requests are not listed. */
function transactions(f: Fixtures) {
  const rows = [];
  if (state.status === 'approved' && state.approvedAt) {
    rows.push({
      id: PR_ID,
      kind: 'purchase_request',
      entityId: PR_ID,
      number: `PR-${f.year}-0061`,
      description: TITLE,
      counterparty: VENDOR,
      requesterName: `${REQUESTER.first_name} ${REQUESTER.last_name}`,
      status: 'approved',
      amount: money(ESTIMATE),
      effect: 'encumbered',
      occurredAt: state.approvedAt,
    });
  }
  rows.push({
    id: EARLIER_PR,
    kind: 'purchase_request',
    entityId: EARLIER_PR,
    number: `PR-${f.year}-0038`,
    description: 'Replacement 1¾-inch attack hose',
    counterparty: 'Example Hose Supply',
    requesterName: 'Jordan Pike',
    status: 'paid',
    amount: money(2150),
    effect: 'spent',
    occurredAt: f.earlierPaid,
  });
  return rows;
}

/** FinanceService.manual_approve for this request, as the signed-in person. */
function manualApprove(): { status: number; detail?: string } {
  // _lock_unrouted_entity: waiting for approval, with no pending step.
  if (state.status !== 'pending_approval') {
    return { status: 409, detail: 'This purchase request is not waiting for approval' };
  }
  // _assert_may_approve.
  const refusal = approveRefusal(state.who, ENTITY_TYPE);
  if (refusal) return { status: 400, detail: refusal };
  // _approvers_so_far: no chain ran and no first approval was given.
  // _held_for_second_approver: under the threshold, so not held.
  if (ESTIMATE >= THRESHOLD) throw new Error('the stand-in only models a request under the threshold');
  // _finalize_approval -> _encumber_budget -> _mutate_budget's ceiling.
  const encumbered = state.encumbered + ESTIMATE;
  if (state.spent + encumbered > BUDGETED) return { status: 409, detail: 'Insufficient available budget' };
  state.encumbered = encumbered;
  state.status = 'approved';
  state.approvedBy = state.who;
  state.approvedAt = zoned(zoneDay(0), 10, 1).toISOString();
  return { status: 204 };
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
          name: 'Hose & Appliances',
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
          path: ['Hose & Appliances'],
          inactiveThrough: null,
          createdAt: f.stamp,
          updatedAt: f.stamp,
        },
      ])
  );
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  await page.route('**/api/v1/finance/approvals/pending**', (route) => json(route, []));
  await page.route('**/api/v1/finance/cover-approvals/pending**', (route) => json(route, []));
  await page.route('**/api/v1/finance/approvals/unrouted**', (route) => json(route, unrouted(f)));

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
    (url) => url.pathname === APPROVE_PATH || url.pathname === DENY_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const path = new URL(req.url()).pathname;
      state.posts.push({ path, body: req.postData(), who: state.who });
      if (path === DENY_PATH) return json(route, { detail: 'The stand-in does not deny in this short' }, 500);
      const outcome = manualApprove();
      if (outcome.status === 204) return route.fulfill({ status: 204, body: '' });
      return json(route, { detail: outcome.detail }, outcome.status);
    }
  );
  await page.route(
    (url) => url.pathname === `/api/v1/finance/purchase-requests/${PR_ID}`,
    (route) => (route.request().method() === 'GET' ? json(route, purchaseRequest(f)) : route.fallback())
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

test('capture 8ju-no-chain-approval', async ({ page }) => {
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
  const number = `PR-${f.year}-0061`;
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);

  // The stand-in's refusal follows the backend's rule for each person.
  expect(approveRefusal(TEST_USER.id, ENTITY_TYPE)).toBeNull();
  expect(approveRefusal(REQUESTER.id, ENTITY_TYPE)).toBe(
    'You cannot approve your own purchase request. Separation of duties requires a second person, so this must go to another authorized approver.'
  );

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const approveDialog = page.getByRole('dialog', { name: 'Approve request' });
  const denyDialog = page.getByRole('dialog', { name: 'Deny request' });
  const panelText = 'No approval chain applies to this request. Approve or deny it here.';
  const titleHeading = main.getByRole('heading', { name: TITLE, level: 1 });
  const badge = (label: string) => titleHeading.locator('xpath=following-sibling::span[1]').filter({ hasText: label });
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
  const section = main.getByRole('region', { name: 'Waiting for a decision on their own page' });
  const requestLink = section.getByRole('link', { name: TITLE });
  const button = (name: string) => main.getByRole('button', { name, exact: true });

  // Off camera, the request's page and the line once, so the dev server has
  // built their code before the shots reach them.
  await page.goto(`/finance/purchase-requests/${PR_ID}`);
  await titleHeading.waitFor();
  await page.goto(`/finance/budgets/${LINE}`);
  await main.getByRole('heading', { name: 'Hose & Appliances' }).waitFor();
  await expect(stat('Committed')).toHaveText('$0');
  await page.goto('/finance/approvals');
  await section.waitFor();
  await settle(page);

  await recordShots(page, '8ju-no-chain-approval', async (shot) => {
    await shot('hook', async () => {
      await expect(requestLink).toBeVisible();
      const row = section.locator('tr').filter({ has: page.getByRole('link', { name: TITLE }) });
      await expect(row).toContainText('Purchase request');
      await expect(row).toContainText('Riley Okafor');
      await expect(row).toContainText('$640.00');
      await expect(row).toContainText('An approver (no chain applies)');
      await page.waitForTimeout(800);
      await centre(page, section);
      await page.waitForTimeout(2500);
    });

    await shot('open', async () => {
      await tap(page, requestLink);
      await page.waitForURL(`**/finance/purchase-requests/${PR_ID}`);
      await titleHeading.waitFor();
      await expect(badge('Pending Approval')).toBeVisible();
      await expect(main.getByText(number, { exact: true })).toBeVisible();
      await expect(field('Estimated Amount')).toHaveText('$640.00');
      await expect(main.getByText('This request has no approval steps.')).toBeVisible();
      const panel = main.getByText(panelText, { exact: true });
      await expect(panel).toBeVisible();
      await expect(button('Approve')).toBeVisible();
      await expect(button('Deny')).toBeVisible();
      await expect(main.getByText(/You can still deny it/)).toHaveCount(0);
      await settle(page);
      await page.waitForTimeout(2200);
      await centre(page, panel);
      await page.waitForTimeout(1500);
    });

    await shot('deny', async () => {
      await tap(page, button('Deny'));
      await denyDialog.waitFor();
      await expect(denyDialog).toContainText('The request will be marked denied.');
      await expect(denyDialog.getByText('Reason', { exact: true })).toBeVisible();
      await expect(denyDialog.getByText('(optional)')).toHaveCount(0);
      await expect(denyDialog.getByText('The requester sees this reason.')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('approve', async () => {
      await tap(page, denyDialog.getByRole('button', { name: 'Cancel', exact: true }));
      await expect(denyDialog).toBeHidden();
      await page.waitForTimeout(500);
      await tap(page, button('Approve'));
      await approveDialog.waitFor();
      await expect(approveDialog).toContainText('The request will be marked approved.');
      await expect(approveDialog.getByText('(optional)')).toBeVisible();
      await expect(approveDialog.getByText('Saved in the audit log.')).toBeVisible();
      const box = approveDialog.getByRole('textbox', { name: /^Note/ });
      await page.waitForTimeout(600);
      await tap(page, box);
      await box.pressSequentially(NOTE, { delay: 45 });
      await page.waitForTimeout(800);
      expect(state.posts).toEqual([]);
    });

    await shot('approved', async () => {
      await tap(page, approveDialog.getByRole('button', { name: 'Approve', exact: true }));
      await expect(toast).toHaveText('Approval recorded');
      await expect(approveDialog).toBeHidden();
      expect(state.posts).toEqual([{ path: APPROVE_PATH, body: JSON.stringify({ notes: NOTE }), who: TEST_USER.id }]);
      await expect(badge('Approved')).toBeVisible();
      await expect(field('Approved')).toBeVisible();
      await expect(main.getByText(panelText, { exact: true })).toHaveCount(0);
      await expect(button('Mark Ordered')).toBeVisible();
      await page.waitForTimeout(800);
      await centre(page, field('Approved'));
      await page.waitForTimeout(1500);
    });

    await shot('budget', async () => {
      await goInApp(page, `/finance/budgets/${LINE}`);
      await main.getByRole('heading', { name: 'Hose & Appliances' }).waitFor();
      await expect(stat('Budgeted')).toHaveText('$6,000');
      await expect(stat('Spent')).toHaveText('$2,150');
      await expect(stat('Committed')).toHaveText('$640');
      await expect(stat('Remaining')).toHaveText('$3,210');
      const top = history.getByRole('listitem').first();
      await expect(top).toContainText(`Purchase request ${number}`);
      await expect(top).toContainText('Committed');
      await expect(top).toContainText('$640.00');
      await expect(top).toContainText(`${VENDOR} · Requested by Riley Okafor · Approved`);
      await page.waitForTimeout(600);
      await centre(page, stat('Committed'));
      await page.waitForTimeout(2200);
      await centre(page, top);
      await page.waitForTimeout(2000);
    });
  });

  // The one approval, and nothing else: no deny was sent.
  expect(state.writes).toEqual([`POST ${APPROVE_PATH}`]);
  expect(state.status).toBe('approved');
  expect(state.approvedBy).toBe(TEST_USER.id);
  expect(state.encumbered).toBe(ESTIMATE);
  expect([...state.unmocked]).toEqual([]);
});
