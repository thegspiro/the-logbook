import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8JF — "Paying an Expense Report by Check", on a phone, as a finance
 * manager (finance.view, finance.manage) who is not the member.
 *
 * Expense report ER-<year>-0027, "Pump operator course", filed by Alexandra
 * Lindqvist (invented), is Approved: three lines totalling $840.00, and it
 * accounts for her cash advance, which covered $300.00 of it, so $540.00 is
 * still owed (amount_owed). ExpenseReportDetailPage offers Pay by Check, Mark
 * Paid and Cancel Report (finance.manage, Approved, no live check, something
 * owed). Pay by Check opens PayByCheckDialog ("Pay by check"), whose text
 * names the $540.00; a mailing address and a memo are typed, and Request
 * check sends POST /finance/expense-reports/{id}/reimbursement-check with
 * exactly {payeeAddress, memo}. The toast names the new check request, and
 * the page moves to it: payable to Alexandra Lindqvist, $540.00, Pending
 * Approval, Reimburses ER-<year>-0027, with the address, purpose and memo,
 * and its approval chain's one step waiting on the Fire Chief position. The
 * Reimburses link leads back to the report, which now names the check
 * "(awaiting approval)" and offers neither Pay by Check, Mark Paid nor Cancel
 * Report.
 *
 * The stand-in server applies ReimbursementCheckCreate (payeeAddress up to
 * 1000 characters, memo up to 500), the endpoint's finance.manage and
 * FinanceService.request_reimbursement_check: only an Approved report; no
 * second live check (LIVE_CHECK_STATUSES); something owed; the payee the
 * member's legal name (format_legal_name: first and last name, never a
 * preferred name);
 * the memo defaulting to "Reimbursement <number>"; the purpose; and
 * _route_check_request putting it in the chain's step as Pending Approval.
 * A reimbursement check needs no receipt of its own
 * (check_request_needs_receipt).
 *
 * Asserted: exactly one write, that POST, with the body exactly; the dialog
 * text, toast, badges, figures and buttons before and after; no GET is left
 * unmocked. Every name, address and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER = { id: 'member-alindqvist', firstName: 'Alexandra', lastName: 'Lindqvist' };
const LEGAL_NAME = `${MEMBER.firstName} ${MEMBER.lastName}`;
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const ER_ID = 'c0000000-0000-4000-8000-000000000127';
const ADVANCE_ID = 'c0000000-0000-4000-8000-000000000048';
const CR_ID = 'c0000000-0000-4000-8000-000000000052';
const ER_PATH = `/api/v1/finance/expense-reports/${ER_ID}`;
const PAY_PATH = `${ER_PATH}/reimbursement-check`;
const CR_PATH = `/api/v1/finance/check-requests/${CR_ID}`;
const TITLE = 'Pump operator course';
const ADDRESS_LINES = ['100 Example Street', 'Oakville, IL 60000'];
const ADDRESS = ADDRESS_LINES.join('\n');
const MEMO = 'Pump operator course, tuition and lodging';
const ADVANCE_APPLIED = '300.00';

/** Whole cents, so sums and comparisons are exact as Decimal's are. */
const cents = (value: string | number) => Math.round(Number(value) * 100);
const money = (c: number) => `${String(Math.floor(c / 100))}.${String(c % 100).padStart(2, '0')}`;

const LINES = [
  {
    id: 'li-tuition',
    description: 'Course tuition',
    amount: '450.00',
    expenseType: 'training_reimbursement',
    days: -21,
  },
  { id: 'li-lodging', description: 'Lodging, three nights', amount: '327.00', expenseType: 'travel', days: -19 },
  { id: 'li-meals', description: 'Meals during the course', amount: '63.00', expenseType: 'meals', days: -18 },
];
const TOTAL = LINES.reduce((s, l) => s + cents(l.amount), 0);

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return {
    year,
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-30), 9, 0).toISOString(),
    fyId: `fy-${String(year)}`,
    reportNumber: `ER-${String(year)}-0027`,
    checkNumber: `CK-${String(year)}-0052`,
    submittedAt: zoned(zoneDay(-9), 18, 20).toISOString(),
    approvedAt: zoned(zoneDay(-2), 15, 5).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface StoredCheck {
  payeeAddress: string | null;
  memo: string;
  amount: string;
  createdAt: string;
}

const state = {
  permissions: [] as string[],
  check: null as StoredCheck | null,
  bodies: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** amount_owed: the total less what the advance already paid. */
const owed = () => TOTAL - cents(ADVANCE_APPLIED);

/** ExpenseLineItemResponse. */
function lineRow(f: Fixtures, line: (typeof LINES)[number]) {
  return {
    id: line.id,
    expenseReportId: ER_ID,
    budgetId: 'bud-training',
    budgetLabel: 'Training',
    description: line.description,
    amount: line.amount,
    dateIncurred: zoned(zoneDay(line.days), 12, 0).toISOString(),
    expenseType: line.expenseType,
    receiptUrl: null,
    receiptDocumentId: `doc-${line.id}`,
    receiptFileUrl: `${ER_PATH}/items/${line.id}/receipt`,
    merchant: null,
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
    createdAt: f.stamp,
  };
}

/** ExpenseReportResponse with the detail endpoint's steps and reimbursement links. */
function reportRow(f: Fixtures) {
  const check = state.check;
  return {
    id: ER_ID,
    organizationId: ORG,
    reportNumber: f.reportNumber,
    submittedBy: MEMBER.id,
    fiscalYearId: f.fyId,
    title: TITLE,
    description: 'Three-day pump operator course at Brightwater Regional Fire School',
    totalAmount: money(TOTAL),
    status: 'approved',
    approvedBy: 'u-chief',
    approvedAt: f.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    paidAt: null,
    paymentMethod: null,
    qbExportedAt: null,
    notes: null,
    advanceId: ADVANCE_ID,
    advanceApplied: ADVANCE_APPLIED,
    submittedAt: f.submittedAt,
    lateLineCount: 0,
    lateAcknowledgedBy: null,
    lateAcknowledgedAt: null,
    awaitingLateAcknowledgement: false,
    budgetCommittedAt: f.approvedAt,
    fundShortfall: null,
    grantWarnings: [],
    purchaseRequestId: null,
    purchaseRequestNumber: null,
    reimbursementCheckId: check ? CR_ID : null,
    reimbursementCheckNumber: check ? f.checkNumber : null,
    reimbursementCheckStatus: check ? 'pending_approval' : null,
    amountOwed: money(owed()),
    createdAt: f.stamp,
    updatedAt: f.approvedAt,
    lineItems: LINES.map((l) => lineRow(f, l)),
    approvalSteps: [
      {
        id: 'asr-er-1',
        chainId: 'ch-expense-reports',
        stepId: 'step-chief-er',
        entityType: 'expense_report',
        entityId: ER_ID,
        status: 'approved',
        assignedTo: null,
        actedBy: 'u-chief',
        actedAt: f.approvedAt,
        notes: null,
        stepName: 'Chief Approval',
        stepOrder: 1,
        createdAt: f.submittedAt,
        assigneeLabel: 'Fire Chief position',
        canAct: false,
        requiresOverride: false,
      },
    ],
  };
}

/** CheckRequestResponse, as the endpoint builds it with its steps and links. */
function checkRow(f: Fixtures, c: StoredCheck) {
  return {
    id: CR_ID,
    organizationId: ORG,
    requestNumber: f.checkNumber,
    requestedBy: MEMBER.id,
    fiscalYearId: f.fyId,
    budgetId: null,
    functionalClass: null,
    effectiveFunctionalClass: null,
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
    payeeName: LEGAL_NAME,
    payeeAddress: c.payeeAddress,
    amount: c.amount,
    memo: c.memo,
    purpose: `Reimbursement for expense report ${f.reportNumber}: ${TITLE}`,
    status: 'pending_approval',
    approvedBy: null,
    approvedAt: null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    checkNumber: null,
    checkDate: null,
    voidedAt: null,
    qbExportedAt: null,
    qbVoidExportedAt: null,
    expenseReportId: ER_ID,
    expenseReportNumber: f.reportNumber,
    notes: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    // check_request_needs_receipt: a reimbursement check needs none of its own.
    receiptRequired: false,
    createdAt: c.createdAt,
    updatedAt: c.createdAt,
    approvalSteps: [
      {
        id: 'asr-ck-1',
        chainId: 'ch-check-requests',
        stepId: 'step-chief-ck',
        entityType: 'check_request',
        entityId: CR_ID,
        status: 'pending',
        assignedTo: null,
        actedBy: null,
        actedAt: null,
        notes: null,
        stepName: 'Chief Approval',
        stepOrder: 1,
        createdAt: c.createdAt,
        assigneeLabel: 'Fire Chief position',
        canAct: false,
        requiresOverride: false,
      },
    ],
  };
}

/** ReimbursementCheckCreate, the endpoint's finance.manage, then request_reimbursement_check. */
function requestCheck(f: Fixtures, body: Record<string, unknown>): { status: number; body: unknown } {
  if (!state.permissions.includes('finance.manage')) {
    return { status: 403, body: { detail: 'Insufficient permissions' } };
  }
  const detail: { loc: string[]; msg: string; type: string }[] = [];
  const optionalText = (key: string, max: number): string | null => {
    const value = body[key];
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') {
      detail.push({ loc: ['body', key], msg: 'Input should be a valid string', type: 'string_type' });
      return null;
    }
    if (value.length > max) {
      detail.push({
        loc: ['body', key],
        msg: `String should have at most ${String(max)} characters`,
        type: 'too_long',
      });
    }
    return value;
  };
  const payeeAddress = optionalText('payeeAddress', 1000);
  const memo = optionalText('memo', 500);
  if (detail.length > 0) return { status: 422, body: { detail } };
  // The report here is Approved; a second live check is refused.
  if (state.check) {
    return { status: 400, body: { detail: `Check request ${f.checkNumber} is already paying this report.` } };
  }
  if (owed() <= 0) {
    return {
      status: 400,
      body: {
        detail: 'The cash advance covers this whole report, so there is nothing to pay by check. Mark it paid instead.',
      },
    };
  }
  state.check = {
    payeeAddress,
    memo: (memo || `Reimbursement ${f.reportNumber}`).slice(0, 500),
    amount: money(owed()),
    createdAt: f.now.toISOString(),
  };
  return { status: 201, body: checkRow(f, state.check) };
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
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === ER_PATH || url.pathname === PAY_PATH,
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === ER_PATH && req.method() === 'GET') return json(route, reportRow(f));
      if (path === PAY_PATH && req.method() === 'POST') {
        const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
        state.bodies.push(body);
        const out = requestCheck(f, body);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname === CR_PATH,
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return state.check
        ? json(route, checkRow(f, state.check))
        : json(route, { detail: 'Check request not found' }, 404);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jf-pay-report-by-check', async ({ page }) => {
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
  state.permissions = ['finance.view', 'finance.manage'];
  await prepare(page);
  // A running clock from the morning of the capture day, so the toast clears
  // as it would.
  await page.clock.install({ time: f.now });
  await page.clock.resume();
  await signIn(page, { permissions: state.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  // The header's status badge; the approval timeline's steps carry badges too.
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) }).first();
  const dialog = page.getByRole('dialog', { name: 'Pay by check' });
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  // A label/value pair in a detail grid: the value beside its label.
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');
  const heading = main.getByRole('heading', { name: TITLE, level: 1 });
  const typeInto = async (box: Locator, text: string) => {
    await tap(page, box);
    await box.pressSequentially(text, { delay: 18 });
  };

  // Off camera, the check request's page is not loaded first: it has no
  // record until the shots raise one. The report's page is.
  await page.goto(`/finance/expenses/${ER_ID}`);
  await heading.waitFor();
  await settle(page);

  await recordShots(page, '8jf-pay-report-by-check', async (shot) => {
    await shot('hook', async () => {
      await expect(badge('Approved')).toBeVisible();
      await expect(main.getByText(f.reportNumber, { exact: true })).toBeVisible();
      await expect(button('Pay by Check')).toBeVisible();
      await expect(button('Mark Paid')).toBeVisible();
      await expect(button('Cancel Report')).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, button('Pay by Check'));
      await page.waitForTimeout(1200);
    });

    await shot('advance', async () => {
      await expect(field('Total Amount')).toHaveText('$840.00');
      const covered = main.getByText('$300.00 of this report is covered by the advance; the rest is reimbursed', {
        exact: true,
      });
      await expect(covered).toBeVisible();
      await centre(page, covered);
      await page.waitForTimeout(1800);
      await centre(page, main.getByRole('heading', { name: 'Line Items' }));
      await page.waitForTimeout(1800);
    });

    await shot('dialog', async () => {
      await centre(page, button('Pay by Check'));
      await page.waitForTimeout(500);
      expect(state.writes).toEqual([]);
      await tap(page, button('Pay by Check'));
      await dialog.waitFor();
      await expect(dialog.locator('#pay-by-check-description')).toHaveText(
        `This raises a check request for $540.00, payable to the member who filed ${f.reportNumber}, and sends it through the check approval chain. Once it is approved, issuing the check marks this report paid.`
      );
      await expect(dialog.getByRole('textbox', { name: /^Memo/ })).toHaveAttribute(
        'placeholder',
        `Reimbursement ${f.reportNumber}`
      );
      await settle(page);
      await page.waitForTimeout(1500);
    });

    await shot('details', async () => {
      const address = dialog.getByRole('textbox', { name: /^Mailing address/ });
      await typeInto(address, ADDRESS);
      await expect(address).toHaveValue(ADDRESS);
      await typeInto(dialog.getByRole('textbox', { name: /^Memo/ }), MEMO);
      await page.waitForTimeout(500);
      expect(state.writes).toEqual([]);
      await tap(page, dialog.getByRole('button', { name: 'Request check', exact: true }));
      await expect(toast.filter({ hasText: `Check request ${f.checkNumber} sent for approval` })).toBeVisible();
      expect(state.bodies).toEqual([{ payeeAddress: ADDRESS, memo: MEMO }]);
      await page.waitForURL(`**/finance/check-requests/${CR_ID}`);
      await main.getByRole('heading', { name: LEGAL_NAME, level: 1 }).waitFor();
      await settle(page);
    });

    await shot('check', async () => {
      await expect(badge('Pending Approval')).toBeVisible();
      await expect(main.getByText(f.checkNumber, { exact: true })).toBeVisible();
      await expect(field('Amount')).toHaveText('$540.00');
      await expect(field('Payee')).toHaveText(LEGAL_NAME);
      await expect(field('Reimburses')).toHaveText(f.reportNumber);
      const payeeAddress = main.getByText('Payee Address', { exact: true }).locator('xpath=following-sibling::p[1]');
      await expect(payeeAddress).toHaveText(ADDRESS);
      // The address keeps the line break it was typed with (whitespace-pre-line).
      expect(await payeeAddress.evaluate((el) => (el as HTMLElement).innerText)).toBe(ADDRESS);
      expect(await payeeAddress.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('pre-line');
      await expect(main.getByText(MEMO, { exact: true })).toBeVisible();
      await expect(main.getByText(`Reimbursement for expense report ${f.reportNumber}: ${TITLE}`)).toBeVisible();
      await expect(main.getByText('Attach the receipt or invoice before issuing this check.')).toHaveCount(0);
      await page.waitForTimeout(1400);
      await centre(page, main.getByText('Payee Address', { exact: true }));
      await page.waitForTimeout(1600);
      const waiting = main.getByText('Waiting on', { exact: false });
      await expect(waiting).toHaveText('Waiting on Fire Chief position.');
      await centre(page, waiting);
      await page.waitForTimeout(1200);
    });

    await shot('back', async () => {
      await centre(page, field('Reimburses'));
      await page.waitForTimeout(400);
      await tap(page, main.getByRole('link', { name: f.reportNumber }));
      await page.waitForURL(`**/finance/expenses/${ER_ID}`);
      await heading.waitFor();
      await expect(field('Reimbursement check')).toHaveText(`${f.checkNumber} (awaiting approval)`);
      await expect(badge('Approved')).toBeVisible();
      await expect(button('Pay by Check')).toHaveCount(0);
      await expect(button('Mark Paid')).toHaveCount(0);
      await expect(button('Cancel Report')).toHaveCount(0);
      await settle(page);
      await page.waitForTimeout(1000);
      await centre(page, field('Reimbursement check'));
      await page.waitForTimeout(1500);
    });
  });

  // Only the request: nothing else wrote.
  expect(state.writes).toEqual([`POST ${PAY_PATH}`]);
  expect(state.bodies).toEqual([{ payeeAddress: ADDRESS, memo: MEMO }]);
  expect([...state.unmocked]).toEqual([]);
  expect(TEST_USER.id).not.toBe(MEMBER.id);
});
