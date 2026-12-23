import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8JI — "Fixing a Draft Expense Report", on a phone, as a member
 * holding only finance.request.
 *
 * The member's own draft ER-<year>-0031, "Hazmat awareness class", has three
 * lines, each with its receipt: Class registration $85.00, Parking at the
 * academy $21.00 (Oak Avenue Garage) and Lunch with the crew $38.40, $144.40
 * in all. ExpenseReportDetailPage offers a pencil and a bin on each line
 * (canEditLines: a draft, the member's own). The pencil opens
 * ExpenseLineDialog ("Edit line"); the amount becomes 12.00 and the
 * merchant Elm Street Garage, and Save line sends PUT
 * /finance/expense-reports/{id}/items/{item} with every field the dialog owns
 * — the date left out, as it was not changed — and the toast "Line updated".
 * The bin asks "Remove this line?" (Remove line / Keep it), sends DELETE
 * .../items/{item}, and the toast "Line removed"; the total reads $97.00.
 *
 * A second draft, ER-<year>-0032 "Hazmat class registration", was started by
 * mistake: Withdraw Report asks "Withdraw this report?" (Withdraw report /
 * Keep it), POST .../cancel, the toast "Report withdrawn", and the report
 * reads Cancelled with no Withdraw Report, pencil or bin left.
 *
 * The stand-in server applies ExpenseLineItemUpdate (description 1-500,
 * amount above zero to the cent, merchant up to 300, the expense type enum,
 * one charge target), FinanceService._draft_line (the caller's own report,
 * a draft, the line on it), update_expense_line_item (apply_updates; a
 * changed budget line must be one the member may charge),
 * delete_expense_line_item, _recalculate_report_total (the sum of the lines
 * left) and cancel_expense_report (a member withdraws only their own draft).
 *
 * Asserted: exactly three writes, in order, with the PUT's body exactly and
 * the DELETE and the cancel with none; the dialogs' text, toasts, totals and
 * statuses on screen; no GET left unmocked. Every name, place and amount is
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER_PERMISSIONS = ['finance.request'];
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const ER_ID = 'c0000000-0000-4000-8000-000000000131';
const DUP_ID = 'c0000000-0000-4000-8000-000000000132';
const REGISTRATION = 'c0000000-0000-4000-8000-000000000133';
const PARKING = 'c0000000-0000-4000-8000-000000000134';
const LUNCH = 'c0000000-0000-4000-8000-000000000135';
const DUP_LINE = 'c0000000-0000-4000-8000-000000000136';
const BASE = '/api/v1/finance/expense-reports';
const BUDGETS = [
  { id: 'bud-station-supplies', label: 'Station Supplies' },
  { id: 'bud-training', label: 'Training' },
];
const EXPENSE_TYPES = [
  'general',
  'uniform_reimbursement',
  'ppe_replacement',
  'boot_allowance',
  'training_reimbursement',
  'certification_fee',
  'conference',
  'travel',
  'meals',
  'mileage',
  'equipment_purchase',
  'other',
];

/** Whole cents, so sums and comparisons are exact as Decimal's are. */
const cents = (value: string | number) => Math.round(Number(value) * 100);
const money = (c: number) => `${String(Math.floor(c / 100))}.${String(c % 100).padStart(2, '0')}`;

interface StoredLine {
  id: string;
  description: string;
  amount: string;
  dateIncurred: string;
  expenseType: string;
  merchant: string | null;
  budgetId: string | null;
  fundCampaignId: string | null;
  grantBudgetItemId: string | null;
  receiptDocumentId: string;
}

interface StoredReport {
  id: string;
  number: string;
  title: string;
  status: 'draft' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  lines: StoredLine[];
}

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const classDay = zoned(zoneDay(-4), 12, 0).toISOString();
  const made = zoned(zoneDay(-3), 19, 10).toISOString();
  const line = (
    id: string,
    description: string,
    amount: string,
    expenseType: string,
    merchant: string
  ): StoredLine => ({
    id,
    description,
    amount,
    dateIncurred: classDay,
    expenseType,
    merchant,
    budgetId: 'bud-training',
    fundCampaignId: null,
    grantBudgetItemId: null,
    receiptDocumentId: `doc-${id.slice(-3)}`,
  });
  const reports: StoredReport[] = [
    {
      id: ER_ID,
      number: `ER-${String(year)}-0031`,
      title: 'Hazmat awareness class',
      status: 'draft',
      createdAt: made,
      updatedAt: made,
      lines: [
        line(REGISTRATION, 'Class registration', '85.00', 'training_reimbursement', 'Example Fire Academy'),
        line(PARKING, 'Parking at the academy', '21.00', 'travel', 'Oak Avenue Garage'),
        line(LUNCH, 'Lunch with the crew', '38.40', 'meals', 'Example Deli'),
      ],
    },
    {
      id: DUP_ID,
      number: `ER-${String(year)}-0032`,
      title: 'Hazmat class registration',
      status: 'draft',
      createdAt: zoned(zoneDay(-3), 19, 25).toISOString(),
      updatedAt: zoned(zoneDay(-3), 19, 25).toISOString(),
      lines: [line(DUP_LINE, 'Class registration', '85.00', 'training_reimbursement', 'Example Fire Academy')],
    },
  ];
  return { now: zoned(today, 10, 0), reports };
}
type Fixtures = ReturnType<typeof fixtures>;

const state = {
  reports: [] as StoredReport[],
  writes: [] as string[],
  puts: [] as unknown[],
  deletes: [] as (string | null)[],
  cancels: [] as (string | null)[],
  unmocked: new Set<string>(),
};

/** ExpenseLineItemResponse. */
function lineRow(r: StoredReport, line: StoredLine) {
  return {
    id: line.id,
    expenseReportId: r.id,
    budgetId: line.budgetId,
    budgetLabel: BUDGETS.find((b) => b.id === line.budgetId)?.label ?? null,
    description: line.description,
    amount: line.amount,
    dateIncurred: line.dateIncurred,
    expenseType: line.expenseType,
    receiptUrl: null,
    receiptDocumentId: line.receiptDocumentId,
    receiptFileUrl: `${BASE}/${r.id}/items/${line.id}/receipt`,
    merchant: line.merchant,
    substantiatedLate: false,
    functionalClass: null,
    effectiveFunctionalClass: null,
    fundCampaignId: line.fundCampaignId,
    fundName: null,
    grantBudgetItemId: line.grantBudgetItemId,
    grantTitle: null,
    grantLineName: null,
    mileageTrips: null,
    mileageRate: null,
    totalMiles: null,
    createdAt: r.createdAt,
  };
}

/** ExpenseReportResponse, as the detail endpoint builds it. */
function reportRow(r: StoredReport) {
  const total = r.lines.reduce((s, l) => s + cents(l.amount), 0);
  return {
    id: r.id,
    organizationId: ORG,
    reportNumber: r.number,
    submittedBy: TEST_USER.id,
    fiscalYearId: 'fy-current',
    title: r.title,
    description: null,
    totalAmount: money(total),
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
    submittedAt: null,
    lateLineCount: 0,
    lateAcknowledgedBy: null,
    lateAcknowledgedAt: null,
    awaitingLateAcknowledgement: false,
    budgetCommittedAt: null,
    fundShortfall: null,
    grantWarnings: [],
    purchaseRequestId: null,
    purchaseRequestNumber: null,
    reimbursementCheckId: null,
    reimbursementCheckNumber: null,
    reimbursementCheckStatus: null,
    amountOwed: money(total),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    lineItems: r.lines.map((l) => lineRow(r, l)),
    approvalSteps: [],
  };
}

type Detail = { loc: (string | number)[]; msg: string; type: string };
type Out = { status: number; body?: unknown };

/** FinanceService._draft_line: the member's own report, a draft, the line on it. */
function draftLine(reportId: string, itemId: string): { report: StoredReport; line: StoredLine } | Out {
  const report = state.reports.find((r) => r.id === reportId);
  if (!report) return { status: 404, body: { detail: 'Expense report not found' } };
  if (report.status !== 'draft') {
    return { status: 400, body: { detail: 'Lines can only be changed while the report is a draft' } };
  }
  const line = report.lines.find((l) => l.id === itemId);
  if (!line) return { status: 404, body: { detail: 'Expense line not found' } };
  return { report, line };
}

const FIELDS: Record<string, keyof StoredLine> = {
  description: 'description',
  amount: 'amount',
  dateIncurred: 'dateIncurred',
  expenseType: 'expenseType',
  merchant: 'merchant',
  budgetId: 'budgetId',
  fundCampaignId: 'fundCampaignId',
  grantBudgetItemId: 'grantBudgetItemId',
};

/** ExpenseLineItemUpdate, then update_expense_line_item. */
function updateLine(f: Fixtures, reportId: string, itemId: string, body: Record<string, unknown>): Out {
  const detail: Detail[] = [];
  const at = (field: string) => ['body', field];
  const unknownKeys = Object.keys(body).filter((k) => !(k in FIELDS) && k !== 'mileageTrips');
  for (const key of unknownKeys) {
    detail.push({ loc: at(key), msg: 'Extra inputs are not permitted', type: 'extra_forbidden' });
  }
  if ('description' in body) {
    const d = body.description;
    if (typeof d !== 'string' || d.length < 1 || d.length > 500) {
      detail.push({
        loc: at('description'),
        msg: 'String should have between 1 and 500 characters',
        type: 'string_too_long',
      });
    }
  }
  if ('amount' in body) {
    const a = body.amount;
    if (!(typeof a === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(a) && cents(a) > 0)) {
      detail.push({ loc: at('amount'), msg: 'Input should be greater than 0', type: 'greater_than' });
    }
  }
  if ('expenseType' in body && !(typeof body.expenseType === 'string' && EXPENSE_TYPES.includes(body.expenseType))) {
    detail.push({ loc: at('expense_type'), msg: 'Input should be a valid expense type', type: 'enum' });
  }
  if ('merchant' in body && body.merchant !== null) {
    if (typeof body.merchant !== 'string' || body.merchant.length > 300) {
      detail.push({ loc: at('merchant'), msg: 'String should have at most 300 characters', type: 'string_too_long' });
    }
  }
  if (body.grantBudgetItemId && (body.budgetId || body.fundCampaignId)) {
    detail.push({
      loc: at('grant_budget_item_id'),
      msg: 'Value error, A grant line is the only charge on a line',
      type: 'value_error',
    });
  }
  if (detail.length > 0) return { status: 422, body: { detail } };

  const found = draftLine(reportId, itemId);
  if ('status' in found) return found;
  const { report, line } = found;
  // The non-nullable columns: a null is refused rather than written.
  for (const key of ['description', 'amount', 'dateIncurred', 'expenseType']) {
    if (key in body && body[key] === null) return { status: 400, body: { detail: `${key} cannot be cleared` } };
  }
  if ('budgetId' in body && body.budgetId !== line.budgetId) {
    // assert_may_charge: a member charges any line of an open category here.
    if (body.budgetId !== null && !BUDGETS.some((b) => b.id === body.budgetId)) {
      return { status: 404, body: { detail: 'Budget not found' } };
    }
  }
  if ('fundCampaignId' in body && body.fundCampaignId !== null) {
    return { status: 404, body: { detail: 'Fund not found' } };
  }
  if ('grantBudgetItemId' in body && body.grantBudgetItemId !== null) {
    return { status: 404, body: { detail: 'Grant line not found' } };
  }
  if (Array.isArray(body.mileageTrips) && body.mileageTrips.length > 0) {
    return { status: 400, body: { detail: 'The department has no mileage rate set' } };
  }
  // apply_updates: every key sent is written, an explicit null clears.
  for (const [key, column] of Object.entries(FIELDS)) {
    if (!(key in body)) continue;
    const value = body[key];
    if (key === 'amount') line.amount = money(cents(String(value)));
    else (line as unknown as Record<string, unknown>)[column] = value;
  }
  report.updatedAt = f.now.toISOString();
  return { status: 200, body: lineRow(report, line) };
}

/** delete_expense_line_item. */
function deleteLine(f: Fixtures, reportId: string, itemId: string): Out {
  const found = draftLine(reportId, itemId);
  if ('status' in found) return found;
  found.report.lines = found.report.lines.filter((l) => l.id !== itemId);
  found.report.updatedAt = f.now.toISOString();
  return { status: 204 };
}

/** cancel_expense_report, for a member: only their own draft. */
function cancelReport(f: Fixtures, reportId: string): Out {
  const report = state.reports.find((r) => r.id === reportId);
  if (!report) return { status: 404, body: { detail: 'Expense report not found' } };
  if (report.status === 'cancelled') return { status: 400, body: { detail: 'This report is already closed' } };
  if (report.status !== 'draft') {
    return {
      status: 400,
      body: {
        detail:
          'You can withdraw your own report only while it is a draft; ask the finance office to cancel a submitted report',
      },
    };
  }
  report.status = 'cancelled';
  report.updatedAt = f.now.toISOString();
  return { status: 200, body: reportRow(report) };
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
  await page.route('**/api/v1/finance/settings', (route) =>
    json(route, {
      dualApprovalThreshold: null,
      dualApprovalThresholds: ['purchase_request', 'check_request', 'expense_report', 'reimbursement_request'].map(
        (entityType) => ({ entityType, threshold: null, followsDefault: true })
      ),
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'warn',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      mileageRate: null,
      advanceReturnMethod: 'fixed_date',
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [
      {
        id: 'fy-current',
        name: `FY ${String(zoneDay(0).getUTCFullYear())}`,
        status: 'active',
        requestDeadline: null,
        requestsOpen: false,
      },
    ])
  );
  // list_budget_options for a member who owns none of the lines.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('fiscal_year_id')).toBe('fy-current');
    return json(
      route,
      BUDGETS.map((b) => ({ id: b.id, label: b.label, amountRemaining: null, categoryActive: true }))
    );
  });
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
    (url) => url.pathname === BASE,
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return json(
        route,
        [...state.reports].reverse().map((r) => reportRow(r))
      );
    }
  );
  await page.route(
    (url) => url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const parts = new URL(req.url()).pathname.slice(BASE.length + 1).split('/');
      const reportId = parts[0] ?? '';
      const send = (out: Out) =>
        out.body === undefined ? route.fulfill({ status: out.status }) : json(route, out.body, out.status);
      if (parts.length === 1 && req.method() === 'GET') {
        const report = state.reports.find((r) => r.id === reportId);
        return report ? json(route, reportRow(report)) : json(route, { detail: 'Expense report not found' }, 404);
      }
      if (parts.length === 2 && parts[1] === 'cancel' && req.method() === 'POST') {
        state.cancels.push(req.postData());
        return send(cancelReport(f, reportId));
      }
      if (parts.length === 3 && parts[1] === 'items') {
        const itemId = parts[2] ?? '';
        if (req.method() === 'PUT') {
          const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
          state.puts.push(body);
          return send(updateLine(f, reportId, itemId, body));
        }
        if (req.method() === 'DELETE') {
          state.deletes.push(req.postData());
          return send(deleteLine(f, reportId, itemId));
        }
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ji-fix-draft-report', async ({ page }) => {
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
  state.reports = f.reports;
  const [report, duplicate] = f.reports;
  if (!report || !duplicate) throw new Error('fixtures');
  await prepare(page);
  // A running clock from the morning of the capture day, so toasts clear.
  await page.clock.install({ time: f.now });
  await page.clock.resume();
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  // The header's status badge.
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) }).first();
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const total = main.locator('td[data-label="Total"]');
  const totalAmount = main
    .locator('p.text-xs')
    .filter({ hasText: /^Total Amount$/ })
    .locator('xpath=following-sibling::*[1]');
  const editLine = page.getByRole('dialog', { name: 'Edit line' });
  const enter = async (box: Locator, text: string) => {
    await tap(page, box);
    await box.fill('');
    await box.pressSequentially(text, { delay: 15 });
    await page.waitForTimeout(150);
  };

  await page.goto(`/finance/expenses/${ER_ID}`);
  await main.getByRole('heading', { name: report.title, level: 1 }).waitFor();
  await settle(page);

  await recordShots(page, '8ji-fix-draft-report', async (shot) => {
    await shot('hook', async () => {
      await expect(badge('Draft')).toBeVisible();
      await expect(main.getByText(report.number, { exact: true })).toBeVisible();
      await expect(totalAmount).toHaveText('$144.40');
      await expect(button('Submit for Approval')).toBeEnabled();
      await expect(button('Withdraw Report')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('heading', { name: 'Line Items' }));
      await page.waitForTimeout(800);
    });

    await shot('edit', async () => {
      const pencil = main.getByRole('button', { name: 'Edit line: Parking at the academy' });
      await centre(page, pencil);
      await page.waitForTimeout(1200);
      await tap(page, pencil);
      await editLine.waitFor();
      await expect(editLine.locator('#expense-line-description')).toHaveValue('Parking at the academy');
      await expect(editLine.locator('#expense-line-amount')).toHaveValue('21.00');
      await expect(editLine.locator('#expense-line-merchant')).toHaveValue('Oak Avenue Garage');
      await expect(editLine.locator('#expense-line-type')).toHaveValue('travel');
      await expect(editLine.locator('#expense-line-budget')).toHaveValue('bud-training');
      await settle(page);
    });

    await shot('save', async () => {
      await enter(editLine.locator('#expense-line-amount'), '12.00');
      await enter(editLine.locator('#expense-line-merchant'), 'Elm Street Garage');
      expect(state.writes).toEqual([]);
      await tap(page, editLine.getByRole('button', { name: 'Save line', exact: true }));
      await expect(toast.filter({ hasText: 'Line updated' })).toBeVisible();
      await expect(editLine).toHaveCount(0);
      // Every field the dialog owns; the date is left out, as it was not changed.
      expect(state.puts).toEqual([
        {
          description: 'Parking at the academy',
          expenseType: 'travel',
          merchant: 'Elm Street Garage',
          fundCampaignId: null,
          budgetId: 'bud-training',
          grantBudgetItemId: null,
          mileageTrips: null,
          amount: '12.00',
        },
      ]);
      await expect(total).toHaveText('$135.40');
      await expect(main.locator('td[data-label="Amount"]').nth(1)).toHaveText('$12.00');
    });

    await shot('remove', async () => {
      const bin = main.getByRole('button', { name: 'Remove line: Lunch with the crew' });
      await centre(page, bin);
      await page.waitForTimeout(500);
      await tap(page, bin);
      const ask = page.getByRole('dialog', { name: 'Remove this line?' });
      await ask.waitFor();
      await expect(ask).toContainText(
        '"Lunch with the crew" ($38.40) is taken off the report. Its receipt stays on file.'
      );
      await expect(ask.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      await page.waitForTimeout(1600);
      await tap(page, ask.getByRole('button', { name: 'Remove line', exact: true }));
      await expect(toast.filter({ hasText: 'Line removed' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Remove line: Lunch with the crew' })).toHaveCount(0);
      expect(state.deletes).toEqual([null]);
    });

    await shot('total', async () => {
      await expect(total).toHaveText('$97.00');
      await centre(page, total);
      await page.waitForTimeout(1500);
      await centre(page, totalAmount);
      await expect(totalAmount).toHaveText('$97.00');
      await page.waitForTimeout(800);
    });

    await shot('withdraw', async () => {
      const back = main.getByRole('link', { name: 'Back to Expense Reports' });
      await centre(page, back);
      await tap(page, back);
      await page.waitForURL('**/finance/expenses');
      const row = main.locator('td[data-label="Report #"]', { hasText: duplicate.number });
      await row.waitFor();
      await settle(page);
      await tap(page, row);
      await page.waitForURL(`**/finance/expenses/${DUP_ID}`);
      await main.getByRole('heading', { name: duplicate.title, level: 1 }).waitFor();
      await expect(badge('Draft')).toBeVisible();
      await settle(page);
      await tap(page, button('Withdraw Report'));
    });

    await shot('confirm', async () => {
      const ask = page.getByRole('dialog', { name: 'Withdraw this report?' });
      await ask.waitFor();
      await expect(ask).toContainText(
        `${duplicate.number} is closed and nobody is asked to approve it. It cannot be reopened; start a new report to claim these expenses later.`
      );
      await expect(ask.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, ask.getByRole('button', { name: 'Withdraw report', exact: true }));
      await expect(toast.filter({ hasText: 'Report withdrawn' })).toBeVisible();
      expect(state.cancels).toEqual([null]);
      await expect(badge('Cancelled')).toBeVisible();
      await expect(button('Withdraw Report')).toHaveCount(0);
      await expect(button('Submit for Approval')).toHaveCount(0);
      await expect(main.getByRole('button', { name: /^Edit line:/ })).toHaveCount(0);
      await expect(main.getByRole('button', { name: /^Remove line:/ })).toHaveCount(0);
      await page.waitForTimeout(600);
    });

    await shot('after', async () => {
      const back = main.getByRole('link', { name: 'Back to Expense Reports' });
      await tap(page, back);
      await page.waitForURL('**/finance/expenses');
      const status = (number: string) =>
        main.locator('tr', { has: page.locator('td[data-label="Report #"]', { hasText: number }) });
      await expect(status(report.number).locator('td[data-label="Status"]')).toHaveText('Draft');
      await expect(status(report.number).locator('td[data-label="Amount"]')).toHaveText('$97.00');
      await expect(status(duplicate.number).locator('td[data-label="Status"]')).toHaveText('Cancelled');
      await settle(page);
      await centre(page, status(report.number));
      await page.waitForTimeout(1200);
    });
  });

  // The edit, the removal and the withdrawal, and nothing else.
  expect(state.writes).toEqual([
    `PUT ${BASE}/${ER_ID}/items/${PARKING}`,
    `DELETE ${BASE}/${ER_ID}/items/${LUNCH}`,
    `POST ${BASE}/${DUP_ID}/cancel`,
  ]);
  expect(report.lines.map((l) => [l.description, l.amount, l.merchant])).toEqual([
    ['Class registration', '85.00', 'Example Fire Academy'],
    ['Parking at the academy', '12.00', 'Elm Street Garage'],
  ]);
  expect([...state.unmocked]).toEqual([]);
});
