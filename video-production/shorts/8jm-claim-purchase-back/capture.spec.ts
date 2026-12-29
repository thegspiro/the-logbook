import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8JM — "Paying Yourself Back for a Purchase", on a phone, as a member
 * holding only finance.request.
 *
 * The member's own purchase request PR-<year>-0052, "Spare battery for the
 * thermal camera", $189.00 from Example Safety Supply on the Small Tools
 * line, was approved yesterday, with its receipt uploaded. They bought it
 * themselves. PurchaseRequestDetailPage offers Request Reimbursement to the
 * requester while the request is Approved, Ordered or Received and no live
 * report claims it (canClaim). ReimbursementClaimDialog ("Request
 * reimbursement") starts What you paid at the request's amount, Paid on at
 * today and Where at its vendor; the member enters $176.40, two days ago and
 * Example Hardware Co., and Start expense report sends POST
 * .../purchase-requests/{id}/reimbursement-report with the amount, the day at
 * noon in the department's zone and the merchant, toasts "Expense report
 * ER-<year>-0040 started" and opens the draft. Its one line is the request's
 * own: its title, the Small Tools line, the receipt. Submit for Approval
 * sends POST .../expense-reports/{id}/submit with no body; the report reads
 * Pending Approval with "Claims back purchase PR-<year>-0052", and the
 * request reads "Reimbursement ER-<year>-0040 (awaiting approval)" with no
 * Request Reimbursement left.
 *
 * The stand-in server applies ReimbursementReportCreate (amount above zero to
 * the cent, merchant up to 300) and FinanceService.create_reimbursement_report
 * (another member's request is not found to a caller without manage; only the
 * requester; an open year; Approved, Ordered or Received; no live report;
 * each field defaulting to the request's own), the reimbursement links
 * (reimbursement_links), and submit_expense_report (the caller's own draft,
 * lines and a receipt on each, the purchase still claimable, then the
 * department's one expense-report chain, leaving it Pending Approval).
 *
 * Asserted: exactly two writes, in order — the claim with its body exactly,
 * and the submit with none — both by the member; the dialog's text and
 * starting values, the toasts, the copied line, the statuses and both links;
 * no GET is left unmocked. Every name, place and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const PR_ID = 'a0000000-0000-4000-8000-000000000052';
const ER_ID = 'c0000000-0000-4000-8000-000000000140';
const LINE_ID = 'c0000000-0000-4000-8000-000000000141';
const BUDGET = { id: 'b0000000-0000-4000-8000-000000000014', label: 'Small Tools' };
const RECEIPT = 'doc-thermal-battery-receipt';
const TITLE = 'Spare battery for the thermal camera';
const VENDOR = 'Example Safety Supply';
const WHERE = 'Example Hardware Co.';
const ESTIMATE = '189.00';
const PAID = '176.40';
const PR_BASE = `/api/v1/finance/purchase-requests/${PR_ID}`;
const ER_BASE = '/api/v1/finance/expense-reports';

/** Whole cents, so comparisons are exact as Decimal's are. */
const cents = (value: string) => Math.round(Number(value) * 100);

interface StoredReport {
  id: string;
  number: string;
  status: 'draft' | 'pending_approval';
  amount: string;
  dateIncurred: string;
  merchant: string;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
}

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return {
    year,
    now: zoned(today, 10, 0),
    paidDay: zoneDay(-2),
    created: zoned(zoneDay(-5), 18, 20).toISOString(),
    approved: zoned(zoneDay(-1), 9, 15).toISOString(),
    fyId: `fy-${String(year)}`,
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const state = {
  // The member who is signed in: the request's own requester.
  who: TEST_USER.id as string,
  prStatus: 'approved',
  report: null as StoredReport | null,
  claims: [] as { body: unknown; who: string }[],
  submits: [] as { body: string | null; who: string }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const requestNumber = (f: Fixtures) => `PR-${String(f.year)}-0052`;
const reportNumber = (f: Fixtures) => `ER-${String(f.year)}-0040`;

/** PurchaseRequestResponse, with reimbursement_links for a purchase. */
function purchaseRequest(f: Fixtures) {
  const live = state.report;
  return {
    id: PR_ID,
    organizationId: ORG,
    requestNumber: requestNumber(f),
    fiscalYearId: f.fyId,
    budgetId: BUDGET.id,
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
    requestedBy: TEST_USER.id,
    title: TITLE,
    description: 'A second battery, so the camera is never off the engine while one charges.',
    vendor: VENDOR,
    estimatedAmount: ESTIMATE,
    actualAmount: null,
    paidDifference: null,
    status: state.prStatus,
    priority: 'medium',
    approvedBy: 'u-cmorrow',
    approvedAt: f.approved,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    orderedAt: null,
    receivedAt: null,
    paidAt: null,
    qbExportedAt: null,
    notes: null,
    receiptUrl: null,
    receiptDocumentId: RECEIPT,
    receiptFileUrl: `${PR_BASE}/receipt`,
    apparatusId: null,
    facilityId: null,
    reimbursementReportId: live ? live.id : null,
    reimbursementReportNumber: live ? live.number : null,
    reimbursementReportStatus: live ? live.status : null,
    createdAt: f.created,
    updatedAt: f.approved,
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

/** ExpenseReportResponse, with its steps and reimbursement_links. */
function reportRow(f: Fixtures, r: StoredReport) {
  const submitted = r.status !== 'draft';
  return {
    id: r.id,
    organizationId: ORG,
    reportNumber: r.number,
    submittedBy: TEST_USER.id,
    fiscalYearId: f.fyId,
    title: TITLE,
    description: `Reimbursement for purchase request ${requestNumber(f)}`,
    totalAmount: r.amount,
    status: r.status,
    approvedBy: null,
    approvedAt: null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    paidAt: null,
    paymentMethod: null,
    qbExportedAt: null,
    notes: null,
    advanceId: null,
    advanceApplied: null,
    submittedAt: r.submittedAt,
    lateLineCount: 0,
    lateAcknowledgedBy: null,
    lateAcknowledgedAt: null,
    awaitingLateAcknowledgement: false,
    budgetCommittedAt: null,
    fundShortfall: null,
    grantWarnings: [],
    purchaseRequestId: PR_ID,
    purchaseRequestNumber: requestNumber(f),
    reimbursementCheckId: null,
    reimbursementCheckNumber: null,
    reimbursementCheckStatus: null,
    amountOwed: r.amount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    lineItems: [
      {
        id: LINE_ID,
        expenseReportId: r.id,
        budgetId: BUDGET.id,
        budgetLabel: BUDGET.label,
        description: TITLE,
        amount: r.amount,
        dateIncurred: r.dateIncurred,
        expenseType: 'general',
        receiptUrl: null,
        receiptDocumentId: RECEIPT,
        receiptFileUrl: `${ER_BASE}/${r.id}/items/${LINE_ID}/receipt`,
        merchant: r.merchant,
        substantiatedLate: false,
        functionalClass: null,
        effectiveFunctionalClass: 'program',
        fundCampaignId: null,
        fundName: null,
        grantBudgetItemId: null,
        grantTitle: null,
        grantLineName: null,
        mileageTrips: null,
        mileageRate: null,
        totalMiles: null,
        createdAt: r.createdAt,
      },
    ],
    approvalSteps: submitted
      ? [
          {
            id: 'sr-treasurer-approval',
            chainId: 'ch-expense-reports',
            stepId: 'st-treasurer-approval',
            entityType: 'expense_report',
            entityId: r.id,
            status: 'pending',
            assignedTo: null,
            actedBy: null,
            actedAt: null,
            notes: null,
            stepName: 'Treasurer Approval',
            stepOrder: 1,
            createdAt: r.submittedAt,
            assigneeLabel: 'Treasurer position',
            canAct: false,
            requiresOverride: false,
          },
        ]
      : [],
  };
}

type Out = { status: number; body: unknown };
const CLAIMABLE = ['approved', 'ordered', 'received'];

/** ReimbursementReportCreate, then FinanceService.create_reimbursement_report. */
function claim(f: Fixtures, raw: unknown): Out {
  const body = (raw ?? {}) as Record<string, unknown>;
  const detail: { loc: string[]; msg: string; type: string }[] = [];
  const amount = body.amount;
  if (amount !== undefined && amount !== null) {
    if (!(typeof amount === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(amount) && cents(amount) > 0)) {
      detail.push({ loc: ['body', 'amount'], msg: 'Input should be greater than 0', type: 'greater_than' });
    }
  }
  const date = body.dateIncurred ?? body.date_incurred;
  if (date !== undefined && date !== null && (typeof date !== 'string' || Number.isNaN(Date.parse(date)))) {
    detail.push({ loc: ['body', 'date_incurred'], msg: 'Input should be a valid datetime', type: 'datetime_parsing' });
  }
  const merchant = body.merchant;
  if (merchant !== undefined && merchant !== null && (typeof merchant !== 'string' || merchant.length > 300)) {
    detail.push({
      loc: ['body', 'merchant'],
      msg: 'String should have at most 300 characters',
      type: 'string_too_long',
    });
  }
  if (detail.length > 0) return { status: 422, body: { detail } };

  // requester_scope: without finance.manage, another member's request is not found.
  if (state.who !== TEST_USER.id) return { status: 404, body: { detail: 'Purchase request not found' } };
  if (!CLAIMABLE.includes(state.prStatus)) {
    return { status: 400, body: { detail: 'Only an approved purchase that has not been paid can be claimed back.' } };
  }
  if (state.report) {
    return {
      status: 400,
      body: { detail: `Expense report ${state.report.number} already claims this purchase back.` },
    };
  }
  const at = f.now.toISOString();
  state.report = {
    id: ER_ID,
    number: reportNumber(f),
    status: 'draft',
    // amount or the request's actual amount or its estimate.
    amount: typeof amount === 'string' ? (cents(amount) / 100).toFixed(2) : ESTIMATE,
    // date_incurred or received_at or ordered_at or now: none of the two is set.
    dateIncurred: typeof date === 'string' ? new Date(date).toISOString() : at,
    // merchant or the request's vendor.
    merchant: typeof merchant === 'string' && merchant !== '' ? merchant : VENDOR,
    createdAt: at,
    updatedAt: at,
    submittedAt: null,
  };
  return { status: 201, body: reportRow(f, state.report) };
}

/** FinanceService.submit_expense_report, for the member's own report. */
function submit(f: Fixtures, id: string): Out {
  const r = state.report;
  if (!r || r.id !== id || state.who !== TEST_USER.id) {
    return { status: 404, body: { detail: 'Expense report not found' } };
  }
  if (r.status !== 'draft') return { status: 400, body: { detail: 'Only draft reports can be submitted' } };
  if (cents(r.amount) <= 0) return { status: 400, body: { detail: 'Expense report must have line items' } };
  // Every line has its receipt: the one line carries the request's.
  // _assert_purchase_claimable: the purchase is still approved and unpaid.
  if (!CLAIMABLE.includes(state.prStatus)) {
    return {
      status: 400,
      body: {
        detail:
          'The purchase request this report claims back is no longer approved and unpaid, so it cannot be reimbursed.',
      },
    };
  }
  // The department's expense-report chain has one Treasurer step, not yet decided.
  const at = new Date(f.now.getTime() + 60_000).toISOString();
  r.status = 'pending_approval';
  r.submittedAt = at;
  r.updatedAt = at;
  return { status: 200, body: reportRow(f, r) };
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
  // preview_request_route: the department's one expense report chain.
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('entity_type')).toBe('expense_report');
    return json(route, {
      chainName: 'Expense Reports',
      manual: false,
      steps: [
        {
          name: 'Treasurer Approval',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Treasurer position',
          autoApproved: false,
        },
      ],
      secondApproverRequired: false,
    });
  });

  await page.route(
    (url) => url.pathname === PR_BASE || url.pathname === `${PR_BASE}/reimbursement-report`,
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === PR_BASE && req.method() === 'GET') return json(route, purchaseRequest(f));
      if (path === `${PR_BASE}/reimbursement-report` && req.method() === 'POST') {
        const body: unknown = req.postDataJSON();
        state.claims.push({ body, who: state.who });
        const out = claim(f, body);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname.startsWith(`${ER_BASE}/`),
    (route) => {
      const req = route.request();
      const parts = new URL(req.url()).pathname.slice(ER_BASE.length + 1).split('/');
      const id = parts[0] ?? '';
      if (parts.length === 1 && req.method() === 'GET') {
        return state.report && state.report.id === id
          ? json(route, reportRow(f, state.report))
          : json(route, { detail: 'Expense report not found' }, 404);
      }
      if (parts.length === 2 && parts[1] === 'submit' && req.method() === 'POST') {
        state.submits.push({ body: req.postData(), who: state.who });
        const out = submit(f, id);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jm-claim-purchase-back', async ({ page }) => {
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
  const prNumber = requestNumber(f);
  const erNumber = reportNumber(f);
  await prepare(page);
  // A running clock from the morning of the capture day, so toasts clear.
  await page.clock.install({ time: f.now });
  await page.clock.resume();
  await signIn(page, { permissions: ['finance.request'] });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const dialog = page.getByRole('dialog', { name: 'Request reimbursement' });
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const heading = main.getByRole('heading', { name: TITLE, level: 1 });
  const badge = (label: string) => heading.locator('xpath=following-sibling::span[1]').filter({ hasText: label });
  // A label/value pair in a detail grid: the value beside its label.
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');
  const enter = async (box: Locator, text: string) => {
    await tap(page, box);
    await box.fill('');
    await box.pressSequentially(text, { delay: 80 });
    await page.waitForTimeout(300);
  };

  await page.goto(`/finance/purchase-requests/${PR_ID}`);
  await heading.waitFor();
  // Off camera, the report page's code, so the dev server has built it before
  // the shots reach it. Imported rather than visited: until the claim exists
  // the page would answer 404.
  await page.evaluate((path) => import(path), '/src/modules/finance/pages/ExpenseReportDetailPage.tsx');
  await settle(page);

  await recordShots(page, '8jm-claim-purchase-back', async (shot) => {
    await shot('hook', async () => {
      await expect(badge('Approved')).toBeVisible();
      await expect(main.getByText(prNumber, { exact: true })).toBeVisible();
      await expect(field('Estimated Amount')).toHaveText('$189.00');
      await expect(field('Vendor')).toHaveText(VENDOR);
      await expect(main.getByRole('button', { name: `Download receipt for ${TITLE}` })).toBeVisible();
      await expect(button('Request Reimbursement')).toBeVisible();
      // finance.request alone: none of the office's steps is offered.
      await expect(button('Mark Ordered')).toHaveCount(0);
      await expect(button('Cancel Request')).toHaveCount(0);
      await page.waitForTimeout(1500);
      await centre(page, field('Vendor'));
      await page.waitForTimeout(1500);
    });

    await shot('open', async () => {
      await centre(page, heading);
      await page.waitForTimeout(300);
      await tap(page, button('Request Reimbursement'));
      await dialog.waitFor();
      await expect(dialog).toContainText(
        `If you paid for ${prNumber} yourself, this starts an expense report for it, charged to the same budget line. Check the receipt on it and submit it for approval; once it is approved the finance office pays you back. The request was approved for $189.00.`
      );
      await expect(dialog.getByRole('spinbutton', { name: /^What you paid/ })).toHaveValue(ESTIMATE);
      await expect(dialog.getByLabel(/^Paid on/)).toHaveValue(dayKey(zoneDay(0)));
      await expect(dialog.getByRole('textbox', { name: /^Where/ })).toHaveValue(VENDOR);
      await settle(page);
      await page.waitForTimeout(1200);
    });

    await shot('fill', async () => {
      await enter(dialog.getByRole('spinbutton', { name: /^What you paid/ }), PAID);
      const day = dialog.getByLabel(/^Paid on/);
      await tap(page, day);
      await day.fill(dayKey(f.paidDay));
      await page.waitForTimeout(400);
      await enter(dialog.getByRole('textbox', { name: /^Where/ }), WHERE);
      await expect(dialog.getByRole('spinbutton', { name: /^What you paid/ })).toHaveValue(PAID);
      await expect(day).toHaveValue(dayKey(f.paidDay));
      await expect(dialog.getByRole('textbox', { name: /^Where/ })).toHaveValue(WHERE);
      expect(state.writes).toEqual([]);
    });

    await shot('start', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Start expense report', exact: true }));
      await expect(toast.filter({ hasText: `Expense report ${erNumber} started` })).toBeVisible();
      await page.waitForURL(`**/finance/expenses/${ER_ID}`);
      await heading.waitFor();
      // The amount, the chosen day at noon in the department's zone, the place.
      expect(state.claims).toEqual([
        {
          body: { amount: PAID, dateIncurred: zoned(f.paidDay, 12, 0).toISOString(), merchant: WHERE },
          who: TEST_USER.id,
        },
      ]);
      await expect(badge('Draft')).toBeVisible();
      await expect(main.getByText(erNumber, { exact: true })).toBeVisible();
      await expect(field('Total Amount')).toHaveText('$176.40');
      await expect(main.getByText(`Reimbursement for purchase request ${prNumber}`)).toBeVisible();
      const lead = main.locator('td[data-label="Description"]');
      await expect(lead).toContainText(TITLE);
      await expect(lead).toContainText('Budget line: Small Tools');
      await settle(page);
      await page.waitForTimeout(800);
      await centre(page, lead);
      await page.waitForTimeout(1500);
    });

    await shot('receipt', async () => {
      const receipt = main.getByRole('button', { name: `Download receipt for ${TITLE}` });
      await expect(receipt).toBeVisible();
      await expect(main.locator('td[data-label="Amount"]')).toHaveText('$176.40');
      await expect(main.locator('#expense-receipts-needed')).toHaveCount(0);
      await centre(page, receipt);
      await page.waitForTimeout(1500);
      await centre(page, heading);
      await page.waitForTimeout(400);
      expect(state.submits).toEqual([]);
      await tap(page, button('Submit for Approval'));
    });

    await shot('submitted', async () => {
      await expect(toast.filter({ hasText: 'Expense report submitted for approval' })).toBeVisible();
      expect(state.submits).toEqual([{ body: null, who: TEST_USER.id }]);
      await expect(badge('Pending Approval')).toBeVisible();
      await expect(button('Submit for Approval')).toHaveCount(0);
      await expect(button('Withdraw Report')).toHaveCount(0);
      await expect(field('Claims back purchase')).toHaveText(prNumber);
      await page.waitForTimeout(800);
      await centre(page, field('Claims back purchase'));
      await page.waitForTimeout(1500);
    });

    await shot('linked', async () => {
      await tap(page, main.getByRole('link', { name: prNumber, exact: true }));
      await page.waitForURL(`**/finance/purchase-requests/${PR_ID}`);
      await heading.waitFor();
      await expect(badge('Approved')).toBeVisible();
      await expect(field('Reimbursement')).toHaveText(`${erNumber} (awaiting approval)`);
      await expect(button('Request Reimbursement')).toHaveCount(0);
      await settle(page);
      await page.waitForTimeout(600);
      await centre(page, field('Reimbursement'));
      await page.waitForTimeout(2500);
    });
  });

  // The claim and the submit, and nothing else.
  expect(state.writes).toEqual([`POST ${PR_BASE}/reimbursement-report`, `POST ${ER_BASE}/${ER_ID}/submit`]);
  expect(state.report?.status).toBe('pending_approval');
  expect(state.prStatus).toBe('approved');
  expect([...state.unmocked]).toEqual([]);
});
