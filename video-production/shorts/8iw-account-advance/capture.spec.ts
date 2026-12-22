import { deflateSync } from 'node:zlib';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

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

/**
 * Short 8IW — "Accounting for a Cash Advance", on a phone. It picks up where
 * 8IV left off: Jordan Ellery (invented, finance.request only) holds cash
 * advance CK-<year>-0044, $650.00, check 2214, issued 24 days ago on the
 * fixed-date method, with nothing accounted for yet.
 *
 * Expense Reports is empty; New Expense Report opens ExpenseReportFormPage,
 * which offers "Accounts for a cash advance" because the member has an open
 * advance (GET /finance/advances?mine=true&outstanding_only=true). The
 * advance is picked, and two lines are added: the conference registration
 * ($395.00, Conference) and two nights of lodging ($198.00, Travel). Save
 * draft creates the report; a receipt is attached to each line (an 8x8 grey
 * PNG made below, never shown); Submit for Approval sends it to the Expense
 * Reports chain's one step and fixes how much the advance covers: all
 * $593.00 (FinanceService._apply_advance, the total up to what is
 * outstanding). "View the advance" opens the advance's check request, whose
 * AdvancePanel now reads $593.00 accounted for and $57.00 outstanding, with
 * the report listed as Pending approval.
 *
 * Off camera, after that shot's hold, the Treasurer (Morgan Halloway,
 * invented, finance.manage) opens the same advance: the page is reloaded as
 * them. Record returned cash opens AdvanceReturnDialog with the $57.00
 * outstanding already filled in; Cash is picked and Record return records it,
 * dated today. The panel then reads Returned $57.00, Outstanding $0.00 and
 * Accounted for.
 *
 * The stand-in server applies ExpenseReportCreate / ExpenseLineItemCreate
 * (title 1-300, description 1-500, amount > 0 to the cent, the expense type
 * enum), create_expense_report (an unlogged line needs an amount and a date;
 * assert_settleable: the advance is the member's own and issued; the year
 * takes requests), the receipt upload, submit_expense_report (draft only,
 * total above zero, every line a receipt, the 60-day warn grading, then
 * _apply_advance; a chain with steps makes it pending_approval),
 * advance_balances (reports submitted, pending, approved or paid count by
 * their advance_applied) and record_advance_return (finance.manage, not the
 * member who owes it, not dated in the future or before the check, not more
 * than is outstanding).
 *
 * Asserted: exactly five writes, in order — POST /finance/expense-reports
 * with the create payload exactly, a receipt for each line as one multipart
 * file field carrying the PNG, POST .../submit with no body, and POST
 * /finance/advances/<id>/returns with exactly {amount: "57.00",
 * paymentMethod: "cash"} — and nothing else; the labels, figures, toasts and
 * statuses on screen; no GET left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER = {
  ...TEST_USER,
  id: 'member-jellery',
  username: 'jellery',
  email: 'jordan.ellery@example.com',
  first_name: 'Jordan',
  last_name: 'Ellery',
  full_name: 'Jordan Ellery',
  display_name: 'Jordan Ellery',
  permissions: ['finance.request'],
};
const TREASURER = {
  ...TEST_USER,
  id: 'u-treasurer',
  username: 'mhalloway',
  email: 'morgan.halloway@example.com',
  first_name: 'Morgan',
  last_name: 'Halloway',
  full_name: 'Morgan Halloway',
  display_name: 'Morgan Halloway',
  permissions: ['finance.request', 'finance.view', 'finance.approve', 'finance.manage'],
};
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const CR_ID = 'c0000000-0000-4000-8000-000000000044';
const ER_ID = 'c0000000-0000-4000-8000-000000000091';
const REG_ITEM = 'c0000000-0000-4000-8000-000000000092';
const LODGING_ITEM = 'c0000000-0000-4000-8000-000000000093';
const RETURN_ID = 'c0000000-0000-4000-8000-000000000094';
const ER_PATH = '/api/v1/finance/expense-reports';
const RETURNS_PATH = `/api/v1/finance/advances/${CR_ID}/returns`;
const ADVANCE_AMOUNT = '650.00';
const PURPOSE = 'Registration and two nights of lodging for the regional fire instructors conference';
const CHECK_NUMBER = '2214';
const RETURN_DAYS = 120;
const TITLE = 'Regional fire instructors conference';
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
const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic'];
const SUBSTANTIATION_DAYS = 60;
const ADVANCE_HINT =
  'These expenses are taken off what you owe on the advance. Anything above it is reimbursed to you as usual; anything below, return to the Treasurer.';

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const checkDate = zoned(zoneDay(-24), 11, 15);
  return {
    today: dayKey(today),
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-30), 9, 0).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    requestNumber: `CK-${String(year)}-0044`,
    reportNumber: `ER-${String(year)}-0019`,
    approvedAt: zoned(zoneDay(-26), 16, 40).toISOString(),
    checkDate: checkDate.toISOString(),
    // AdvanceBalance.due_at on the fixed-date method: the check plus 120 days.
    dueAt: new Date(checkDate.getTime() + RETURN_DAYS * 86_400_000).toISOString(),
    lines: [
      {
        description: 'Conference registration',
        amount: '395.00',
        dateIncurred: dayKey(zoneDay(-12)),
        expenseType: 'conference',
      },
      {
        description: 'Lodging, two nights',
        amount: '198.00',
        dateIncurred: dayKey(zoneDay(-10)),
        expenseType: 'travel',
      },
    ],
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** An 8x8 grey PNG: a stand-in receipt photo, made here so nothing real is uploaded. */
function fakeReceiptPng(): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = (table[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(8, 0);
  header.writeUInt32BE(8, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // greyscale
  const rows = Buffer.alloc(8 * 9, 0x99);
  for (let row = 0; row < 8; row += 1) rows[row * 9] = 0; // filter: none
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

interface StoredLine {
  id: string;
  description: string;
  amount: string;
  dateIncurred: string;
  expenseType: string;
  receiptDocumentId: string | null;
  substantiatedLate: boolean;
}

interface StoredReport {
  status: 'draft' | 'pending_approval';
  title: string;
  advanceId: string | null;
  advanceApplied: string | null;
  submittedAt: string | null;
  lines: StoredLine[];
}

interface StoredReturn {
  id: string;
  amount: string;
  returnedAt: string;
  paymentMethod: string | null;
  reference: string | null;
  notes: string | null;
  recordedBy: string;
  createdAt: string;
}

const state = {
  user: MEMBER as typeof MEMBER | typeof TREASURER,
  report: null as StoredReport | null,
  returns: [] as StoredReturn[],
  writes: [] as string[],
  created: [] as unknown[],
  uploads: [] as { item: string; contentType: string; body: Buffer }[],
  submits: [] as (string | null)[],
  returnBodies: [] as unknown[],
  unmocked: new Set<string>(),
};

/** Whole cents, so sums and comparisons are exact as Decimal's are. */
const cents = (value: string | number) => Math.round(Number(value) * 100);
const money = (c: number) => `${String(Math.floor(c / 100))}.${String(c % 100).padStart(2, '0')}`;

/** advance_balances: reports in ACCOUNTING_STATUSES count by advance_applied; returns by amount. */
function balance() {
  const r = state.report;
  const accounted = r && r.advanceId === CR_ID && r.status === 'pending_approval' ? cents(r.advanceApplied ?? '0') : 0;
  const returned = state.returns.reduce((s, x) => s + cents(x.amount), 0);
  const outstanding = cents(ADVANCE_AMOUNT) - accounted - returned;
  return { accounted, returned, outstanding };
}

/** _advance_summary. */
function advanceSummary(f: Fixtures) {
  const b = balance();
  return {
    id: CR_ID,
    requestNumber: f.requestNumber,
    memberId: MEMBER.id,
    memberName: MEMBER.full_name,
    amount: ADVANCE_AMOUNT,
    purpose: PURPOSE,
    checkNumber: CHECK_NUMBER,
    issuedAt: f.checkDate,
    dueAt: f.dueAt,
    returnMethod: 'fixed_date',
    firstStatementDate: null,
    raisedBy: null,
    accounted: money(b.accounted),
    returned: money(b.returned),
    outstanding: money(b.outstanding),
    // Due 96 days from now.
    overdue: false,
  };
}

/** get_advance: the summary, its reports (every status) and its returns. */
function advanceDetail(f: Fixtures) {
  const r = state.report;
  return {
    ...advanceSummary(f),
    raisedByName: null,
    statements: [],
    reports:
      r && r.advanceId === CR_ID
        ? [
            {
              id: ER_ID,
              reportNumber: f.reportNumber,
              title: r.title,
              status: r.status,
              totalAmount: money(r.lines.reduce((s, l) => s + cents(l.amount), 0)),
              advanceApplied: r.advanceApplied,
              submittedAt: r.submittedAt,
            },
          ]
        : [],
    returns: state.returns.map((x) => ({ ...x, qbExportedAt: null })),
  };
}

/** CheckRequestResponse for the issued advance, as the detail endpoint builds it. */
function checkRequest(f: Fixtures) {
  return {
    id: CR_ID,
    organizationId: ORG,
    requestNumber: f.requestNumber,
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
    isAdvance: true,
    raisedBy: null,
    payeeName: MEMBER.full_name,
    payeeAddress: null,
    amount: ADVANCE_AMOUNT,
    memo: null,
    purpose: PURPOSE,
    status: 'issued',
    approvedBy: TREASURER.id,
    approvedAt: f.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    checkNumber: CHECK_NUMBER,
    checkDate: f.checkDate,
    voidedAt: null,
    qbExportedAt: null,
    qbVoidExportedAt: null,
    expenseReportId: null,
    expenseReportNumber: null,
    notes: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    receiptRequired: false,
    createdAt: f.stamp,
    updatedAt: f.checkDate,
    approvalSteps: [
      {
        id: 'asr-ck-1',
        chainId: 'ch-check-requests',
        stepId: 'step-treasurer',
        entityType: 'check_request',
        entityId: CR_ID,
        status: 'approved',
        assignedTo: null,
        actedBy: TREASURER.id,
        actedAt: f.approvedAt,
        notes: null,
        stepName: 'Treasurer Approval',
        stepOrder: 1,
        createdAt: f.stamp,
        assigneeLabel: 'Treasurer position',
        canAct: false,
        requiresOverride: false,
      },
    ],
  };
}

/** ExpenseLineItemResponse. */
function lineRow(f: Fixtures, line: StoredLine) {
  return {
    id: line.id,
    expenseReportId: ER_ID,
    budgetId: null,
    budgetLabel: null,
    description: line.description,
    amount: line.amount,
    dateIncurred: line.dateIncurred,
    expenseType: line.expenseType,
    receiptUrl: null,
    receiptDocumentId: line.receiptDocumentId,
    receiptFileUrl: line.receiptDocumentId ? `${ER_PATH}/${ER_ID}/items/${line.id}/receipt` : null,
    merchant: null,
    substantiatedLate: line.substantiatedLate,
    functionalClass: null,
    effectiveFunctionalClass: null,
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    mileageTrips: null,
    mileageRate: null,
    totalMiles: null,
    createdAt: f.now.toISOString(),
  };
}

/** ExpenseReportResponse, with the detail endpoint's approval steps. */
function reportRow(f: Fixtures, r: StoredReport) {
  const total = r.lines.reduce((s, l) => s + cents(l.amount), 0);
  const created = f.now.toISOString();
  return {
    id: ER_ID,
    organizationId: ORG,
    reportNumber: f.reportNumber,
    submittedBy: MEMBER.id,
    fiscalYearId: f.fyId,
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
    advanceId: r.advanceId,
    advanceApplied: r.advanceApplied,
    submittedAt: r.submittedAt,
    lateLineCount: r.lines.filter((l) => l.substantiatedLate).length,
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
    // amount_owed: the total less what the advance already paid.
    amountOwed: money(total - cents(r.advanceApplied ?? '0')),
    createdAt: created,
    updatedAt: r.submittedAt ?? created,
    lineItems: r.lines.map((l) => lineRow(f, l)),
    approvalSteps:
      r.status === 'pending_approval'
        ? [
            {
              id: 'asr-er-1',
              chainId: 'ch-expense-reports',
              stepId: 'step-treasurer-er',
              entityType: 'expense_report',
              entityId: ER_ID,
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

type Detail = { loc: (string | number)[]; msg: string; type: string };

/** ExpenseReportCreate / ExpenseLineItemCreate, then create_expense_report. */
function createReport(f: Fixtures, body: Record<string, unknown>): { status: number; body: unknown } {
  const detail: Detail[] = [];
  const title = body.title;
  if (typeof title !== 'string' || title.length < 1 || title.length > 300) {
    detail.push({
      loc: ['body', 'title'],
      msg: 'String should have between 1 and 300 characters',
      type: 'string_too_long',
    });
  }
  if (typeof body.fiscalYearId !== 'string') {
    detail.push({ loc: ['body', 'fiscal_year_id'], msg: 'Field required', type: 'missing' });
  }
  const items = Array.isArray(body.lineItems) ? (body.lineItems as Record<string, unknown>[]) : [];
  items.forEach((item, i) => {
    const at = (field: string) => ['body', 'line_items', i, field];
    const desc = item.description;
    if (typeof desc !== 'string' || desc.length < 1 || desc.length > 500) {
      detail.push({
        loc: at('description'),
        msg: 'String should have between 1 and 500 characters',
        type: 'string_too_long',
      });
    }
    if (
      item.amount !== undefined &&
      !(typeof item.amount === 'string' && /^\d+(\.\d{1,2})?$/.test(item.amount) && cents(item.amount) > 0)
    ) {
      detail.push({ loc: at('amount'), msg: 'Input should be greater than 0', type: 'greater_than' });
    }
    const kind = item.expenseType ?? 'general';
    if (typeof kind !== 'string' || !EXPENSE_TYPES.includes(kind)) {
      detail.push({ loc: at('expense_type'), msg: 'Input should be a valid expense type', type: 'enum' });
    }
  });
  if (detail.length > 0) return { status: 422, body: { detail } };

  const lines: StoredLine[] = [];
  for (const [i, item] of items.entries()) {
    // _price_trip_logs: a line without a trip log needs both.
    if (item.amount === undefined || item.dateIncurred === undefined) {
      return { status: 400, body: { detail: "Enter each line's amount and date" } };
    }
    lines.push({
      id: i === 0 ? REG_ITEM : LODGING_ITEM,
      description: String(item.description),
      amount: money(cents(String(item.amount))),
      dateIncurred: `${String(item.dateIncurred)}T00:00:00Z`,
      expenseType: String(item.expenseType ?? 'general'),
      receiptDocumentId: null,
      substantiatedLate: false,
    });
  }
  const advanceId = typeof body.advanceId === 'string' && body.advanceId ? body.advanceId : null;
  // assert_settleable: the member's own issued advance, in this department.
  if (advanceId !== null && advanceId !== CR_ID) {
    return { status: 400, body: { detail: 'That is not one of your issued cash advances.' } };
  }
  // require_year_accepts: the one year here is active.
  if (body.fiscalYearId !== f.fyId) return { status: 404, body: { detail: 'Fiscal year not found' } };
  state.report = {
    status: 'draft',
    title: String(title),
    advanceId,
    advanceApplied: null,
    submittedAt: null,
    lines,
  };
  return { status: 201, body: reportRow(f, state.report) };
}

/** submit_expense_report, with _apply_advance. */
function submitReport(f: Fixtures): { status: number; body: unknown } {
  const r = state.report;
  if (!r) return { status: 404, body: { detail: 'Expense report not found' } };
  if (r.status !== 'draft') return { status: 400, body: { detail: 'Only draft reports can be submitted' } };
  const total = r.lines.reduce((s, l) => s + cents(l.amount), 0);
  if (total <= 0) return { status: 400, body: { detail: 'Expense report must have line items' } };
  const missing = r.lines.filter((l) => !l.receiptDocumentId);
  if (missing.length > 0) {
    const named = missing.map((l) => `"${l.description}"`).join(', ');
    return { status: 400, body: { detail: `Attach a receipt to every line before submitting. Missing: ${named}.` } };
  }
  // Substantiation "warn", 60 days: a late line is marked, not refused.
  const submitted = Date.parse(`${f.today}T00:00:00Z`);
  for (const line of r.lines) {
    const incurred = Date.parse(`${line.dateIncurred.slice(0, 10)}T00:00:00Z`);
    line.substantiatedLate = (submitted - incurred) / 86_400_000 > SUBSTANTIATION_DAYS;
  }
  if (r.advanceId) {
    const { outstanding } = balance();
    if (outstanding <= 0) {
      return {
        status: 400,
        body: {
          detail: `Cash advance ${f.requestNumber} is already fully accounted for. Remove it from this report to claim these expenses as a reimbursement.`,
        },
      };
    }
    r.advanceApplied = money(Math.min(total, outstanding));
  }
  r.status = 'pending_approval';
  r.submittedAt = zoned(zoneDay(0), 10, 4).toISOString();
  return { status: 200, body: reportRow(f, r) };
}

/** AdvanceReturnCreate, the endpoint's finance.manage, then record_advance_return. */
function recordReturn(f: Fixtures, body: Record<string, unknown>): { status: number; body: unknown } {
  if (!state.user.permissions.includes('finance.manage')) {
    return { status: 403, body: { detail: 'Insufficient permissions' } };
  }
  const amount = body.amount;
  if (!(typeof amount === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(amount) && cents(amount) > 0)) {
    return {
      status: 422,
      body: { detail: [{ loc: ['body', 'amount'], msg: 'Input should be greater than 0', type: 'greater_than' }] },
    };
  }
  // assert_different_person: the member who owes it does not record it.
  if (state.user.id === MEMBER.id) {
    return {
      status: 400,
      body: {
        detail:
          'You cannot record a return on your own cash advance. Separation of duties requires a second person, so this must go to another authorized approver.',
      },
    };
  }
  const now = f.now;
  const when = typeof body.returnedAt === 'string' ? new Date(body.returnedAt) : now;
  if (when.getTime() > now.getTime()) {
    return { status: 400, body: { detail: 'A return cannot be dated in the future' } };
  }
  if (when.getTime() < Date.parse(f.checkDate)) {
    return { status: 400, body: { detail: 'A return cannot be dated before the advance was issued' } };
  }
  const { outstanding } = balance();
  if (cents(amount) > outstanding) {
    return { status: 400, body: { detail: `Only ${money(outstanding)} of this advance is outstanding` } };
  }
  const strip = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const entry: StoredReturn = {
    id: RETURN_ID,
    amount: money(cents(amount)),
    returnedAt: when.toISOString(),
    paymentMethod: strip(body.paymentMethod),
    reference: strip(body.reference),
    notes: strip(body.notes),
    recordedBy: state.user.id,
    createdAt: now.toISOString(),
  };
  state.returns.push(entry);
  return { status: 201, body: { ...entry, qbExportedAt: null } };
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
  await page.route('**/api/v1/auth/me', (route) => json(route, state.user));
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
  await page.route('**/api/v1/finance/settings', (route) =>
    json(route, {
      dualApprovalThreshold: null,
      dualApprovalThresholds: ['purchase_request', 'check_request', 'expense_report', 'reimbursement_request'].map(
        (entityType) => ({ entityType, threshold: null, followsDefault: true })
      ),
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'warn',
      substantiationDays: SUBSTANTIATION_DAYS,
      fundOverspendMode: 'warn',
      mileageRate: '0.700',
      advanceReturnMethod: 'fixed_date',
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/advances',
    (route) => {
      // The member's own open advances, as useMyOpenAdvances asks for them.
      const params = new URL(route.request().url()).searchParams;
      expect(params.get('mine')).toBe('true');
      expect(params.get('outstanding_only')).toBe('true');
      return json(route, balance().outstanding > 0 ? [advanceSummary(f)] : []);
    }
  );
  await page.route(
    (url) => url.pathname === `/api/v1/finance/advances/${CR_ID}`,
    (route) => json(route, advanceDetail(f))
  );
  await page.route(
    (url) => url.pathname === RETURNS_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.returnBodies.push(body);
      const out = recordReturn(f, body);
      return json(route, out.body, out.status);
    }
  );
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fyId, name: f.fyName, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('fiscal_year_id')).toBe(f.fyId);
    return json(route, [
      { id: 'bud-training', label: 'Training', amountRemaining: null, categoryActive: true },
      { id: 'bud-station-supplies', label: 'Station Supplies', amountRemaining: null, categoryActive: true },
    ]);
  });
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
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
    (url) => url.pathname === `/api/v1/finance/check-requests/${CR_ID}`,
    (route) => (route.request().method() === 'GET' ? json(route, checkRequest(f)) : route.fallback())
  );

  await page.route(
    (url) => url.pathname === ER_PATH,
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') return json(route, state.report ? [reportRow(f, state.report)] : []);
      if (req.method() !== 'POST') return route.fallback();
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.created.push(body);
      const out = createReport(f, body);
      return json(route, out.body, out.status);
    }
  );
  await page.route(
    (url) => url.pathname.startsWith(`${ER_PATH}/${ER_ID}`),
    (route) => {
      const req = route.request();
      const sub = new URL(req.url()).pathname.slice(`${ER_PATH}/${ER_ID}`.length);
      if (sub === '' && req.method() === 'GET') {
        return state.report
          ? json(route, reportRow(f, state.report))
          : json(route, { detail: 'Expense report not found' }, 404);
      }
      if (sub === '/submit' && req.method() === 'POST') {
        state.submits.push(req.postData());
        const out = submitReport(f);
        return json(route, out.body, out.status);
      }
      const receipt = /^\/items\/([^/]+)\/receipt$/.exec(sub);
      if (receipt && req.method() === 'POST') {
        const itemId = receipt[1] ?? '';
        const body = req.postDataBuffer() ?? Buffer.alloc(0);
        const contentType = req.headers()['content-type'] ?? '';
        state.uploads.push({ item: itemId, contentType, body });
        const line = state.report?.lines.find((l) => l.id === itemId);
        if (!state.report || !line) return json(route, { detail: 'Expense line item not found' }, 404);
        // _ER_RECEIPT_OPEN_TO_REQUESTER: a member attaches while it is a draft.
        if (state.report.status !== 'draft') {
          return json(route, { detail: "A receipt can't be attached to a report in this status" }, 400);
        }
        const part = /Content-Type: ([\w/.+-]+)/.exec(body.toString('latin1'))?.[1] ?? '';
        if (!body.toString('latin1').includes('name="file"') || !RECEIPT_TYPES.includes(part)) {
          return json(route, { detail: 'Upload a PDF or a photo' }, 400);
        }
        line.receiptDocumentId = `doc-receipt-000${String(state.uploads.length)}`;
        return json(route, lineRow(f, line));
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8iw-account-advance', async ({ page }) => {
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
  const png = fakeReceiptPng();
  await prepare(page);
  // A running clock from the morning of the capture day, not a fixed one: a
  // frozen Date.now never ages react-hot-toast's toasts, and each new one (or
  // the touch marker resting on them) restarts the rest, so they would stack
  // over the page for the rest of the short.
  await page.clock.install({ time: f.now });
  await page.clock.resume();
  await signIn(page, { permissions: MEMBER.permissions });
  await mock(page, f);
  await page.goto('/finance/expenses');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  const panel = main.locator('section[aria-labelledby="advance-panel-heading"]');
  const dialog = page.getByRole('dialog', { name: 'Record returned cash' });
  const term = (scope: Locator, label: string) =>
    scope
      .locator('dt')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::dd[1]');
  /** Type into a box in view: focused (its ring shows where), then filled. */
  const enter = async (box: Locator, text: string) => {
    await box.focus();
    await page.waitForTimeout(100);
    await box.fill(text);
    await page.waitForTimeout(150);
  };

  await main.getByText('No expense reports found', { exact: true }).waitFor();
  await settle(page);

  await recordShots(page, '8iw-account-advance', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1000);
      await tap(page, main.getByRole('link', { name: 'New Expense Report' }));
      await main.getByRole('heading', { name: 'New Expense Report' }).waitFor();
      await main.locator('#advanceId').waitFor();
      await settle(page);
    });

    await shot('advance', async () => {
      const title = main.locator('#er-title');
      await tap(page, title);
      await title.pressSequentially(TITLE, { delay: 22 });
      await expect(main.locator('#er-fiscalYearId')).toHaveValue(f.fyId);
      const advance = main.locator('#advanceId');
      await expect(advance).toHaveValue('');
      await expect(advance.locator('option:checked')).toHaveText('No, reimburse me for these expenses');
      await expect(main.getByText(ADVANCE_HINT, { exact: true })).toBeVisible();
      await choose(page, advance, CR_ID);
      await expect(advance.locator('option:checked')).toHaveText(
        `${f.requestNumber}: $650.00 outstanding (${PURPOSE})`
      );
      await centre(page, advance);
    });

    await shot('items', async () => {
      const add = main.getByRole('button', { name: 'Add Item', exact: true });
      for (const [i, line] of f.lines.entries()) {
        await tap(page, add);
        const desc = main.locator(`#line-${String(i)}-description`);
        await desc.waitFor();
        await main
          .locator(`#line-${String(i)}-date`)
          .evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        await page.waitForTimeout(450);
        await enter(desc, line.description);
        await enter(main.locator(`#line-${String(i)}-amount`), line.amount.replace(/\.00$/, ''));
        await enter(main.locator(`#line-${String(i)}-date`), line.dateIncurred);
        await choose(page, main.locator(`#line-${String(i)}-type`), line.expenseType);
      }
      await expect(main.getByText(/^More than 60 days ago/)).toHaveCount(0);
      await expect(main.getByText('Total:', { exact: false }).locator('..')).toContainText('$593.00');
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save draft' });
      await centre(page, save);
      expect(state.writes).toEqual([]);
      await tap(page, save);
      await expect(toast.filter({ hasText: 'Expense report created' })).toBeVisible();
      await page.waitForURL(`**/finance/expenses/${ER_ID}`);
      expect(state.created).toEqual([
        {
          title: TITLE,
          fiscalYearId: f.fyId,
          lineItems: f.lines,
          advanceId: CR_ID,
        },
      ]);
      await main.getByRole('heading', { name: TITLE }).waitFor();
      await expect(badge('Draft')).toBeVisible();
      await expect(main.getByText('Attach a receipt to 2 lines before submitting.')).toBeVisible();
      await expect(main.getByText('How much the advance covers is fixed when the report is submitted')).toBeVisible();
      const attach = main.locator('label', { hasText: 'Attach receipt' });
      for (const [i, line] of f.lines.entries()) {
        await expect(attach).toHaveCount(2 - i);
        if (i === 0) await centre(page, attach.first());
        const chooser = page.waitForEvent('filechooser');
        await tap(page, attach.first());
        await (await chooser).setFiles({ name: `receipt-${String(i + 1)}.png`, mimeType: 'image/png', buffer: png });
        await expect(main.getByRole('button', { name: `Download receipt for ${line.description}` })).toBeVisible();
      }
      expect(state.uploads.map((u) => u.item)).toEqual([REG_ITEM, LODGING_ITEM]);
      for (const upload of state.uploads) {
        expect(upload.contentType).toMatch(/^multipart\/form-data; boundary=/);
        const text = upload.body.toString('latin1');
        expect(text.match(/Content-Disposition: form-data; name="/g)).toHaveLength(1);
        expect(text).toContain('name="file"');
        expect(text).toContain('Content-Type: image/png');
        expect(upload.body.includes(png)).toBe(true);
      }
      await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeEnabled();
    });

    await shot('submit', async () => {
      const submit = main.getByRole('button', { name: 'Submit for Approval' });
      await centre(page, submit);
      await tap(page, submit);
      await expect(toast.filter({ hasText: 'Expense report submitted for approval' })).toBeVisible();
      expect(state.submits).toEqual([null]);
      await expect(badge('Pending Approval')).toBeVisible();
      await expect(submit).toHaveCount(0);
      const covered = main.getByText('$593.00 of this report is covered by the advance; the rest is reimbursed', {
        exact: true,
      });
      await expect(covered).toBeVisible();
      await page.waitForTimeout(600);
      await centre(page, covered);
    });

    await shot(
      'balance',
      async () => {
        await tap(page, main.getByRole('link', { name: 'View the advance' }));
        await page.waitForURL(`**/finance/check-requests/${CR_ID}`);
        await panel.waitFor();
        await expect(badge('Issued')).toBeVisible();
        await expect(term(panel, 'Advanced')).toHaveText('$650.00');
        await expect(term(panel, 'Accounted for by reports')).toHaveText('$593.00');
        await expect(term(panel, 'Returned')).toHaveText('$0.00');
        await expect(term(panel, 'Outstanding')).toHaveText('$57.00');
        const due = new Date(f.dueAt).toLocaleDateString('en-US', { timeZone: ZONE });
        await expect(
          panel.getByText(`Due by ${due}: submit expense reports against it, or return what was not spent.`, {
            exact: true,
          })
        ).toBeVisible();
        await expect(panel.getByRole('link', { name: f.reportNumber })).toBeVisible();
        await expect(panel.getByText('Pending approval', { exact: true })).toBeVisible();
        await expect(panel.getByText('$593.00 of $593.00', { exact: true })).toBeVisible();
        // The member records no return of their own.
        await expect(panel.getByRole('button', { name: 'Record returned cash' })).toHaveCount(0);
        await centre(page, term(panel, 'Outstanding'));
      },
      async () => {
        // The Treasurer, at their own desk, opens the same advance.
        state.user = TREASURER;
        await page.reload();
        await panel.waitFor();
        await expect(term(panel, 'Outstanding')).toHaveText('$57.00');
        await panel.getByRole('button', { name: 'Record returned cash' }).waitFor();
        await panel.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await page.evaluate(() => window.scrollBy({ top: -80 }));
        await page.waitForTimeout(250);
      }
    );

    await shot('return', async () => {
      await page.waitForTimeout(300);
      await tap(page, panel.getByRole('button', { name: 'Record returned cash' }));
      await dialog.waitFor();
      await expect(
        dialog.getByText(
          `${MEMBER.full_name} has $57.00 of advance ${f.requestNumber} not yet accounted for. Record the cash they handed back.`,
          { exact: true }
        )
      ).toBeVisible();
      await expect(dialog.getByLabel('Amount returned')).toHaveValue('57.00');
      await expect(dialog.getByLabel('Returned on')).toHaveValue(f.today);
      await settle(page);
    });

    await shot('recorded', async () => {
      const method = dialog.locator('#advance-return-method');
      await expect(method).toHaveValue('');
      await choose(page, method, 'cash');
      await expect(method.locator('option:checked')).toHaveText('Cash');
      await page.waitForTimeout(400);
      await tap(page, dialog.getByRole('button', { name: 'Record return' }));
      await expect(toast.filter({ hasText: 'Return recorded' })).toBeVisible();
      await expect(dialog).toHaveCount(0);
      expect(state.returnBodies).toEqual([{ amount: '57.00', paymentMethod: 'cash' }]);
      await expect(panel.getByText('Accounted for', { exact: true })).toBeVisible();
      await expect(term(panel, 'Returned')).toHaveText('$57.00');
      await expect(term(panel, 'Outstanding')).toHaveText('$0.00');
      await expect(panel.getByRole('button', { name: 'Record returned cash' })).toHaveCount(0);
      await expect(panel.getByText(/^Due by /)).toHaveCount(0);
      await page.waitForTimeout(400);
    });
  });

  // The create, a receipt per line, the submit and the return, and nothing else.
  expect(state.writes).toEqual([
    `POST ${ER_PATH}`,
    `POST ${ER_PATH}/${ER_ID}/items/${REG_ITEM}/receipt`,
    `POST ${ER_PATH}/${ER_ID}/items/${LODGING_ITEM}/receipt`,
    `POST ${ER_PATH}/${ER_ID}/submit`,
    `POST ${RETURNS_PATH}`,
  ]);
  expect(state.report?.lines.map((l) => l.substantiatedLate)).toEqual([false, false]);
  expect([...state.unmocked]).toEqual([]);
});
