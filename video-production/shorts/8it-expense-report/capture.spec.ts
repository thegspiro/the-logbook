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
 * Short 8IT — "Creating an Expense Report", on a phone, as a member holding
 * only finance.request.
 *
 * Finance › Expense Reports is empty; New Expense Report opens the form
 * (ExpenseReportFormPage), whose Fiscal Year is already the active year.
 * Add Item makes a Mileage line: a trip is logged (date, miles, from, to,
 * purpose) and the trip log prices it at the department's 0.700 rate, so its
 * Amount and Date boxes give way to the log. A second item is lunch: amount,
 * date and Meals; neither names a budget line, which is optional. Save
 * draft creates the report and opens it as a Draft; Submit for Approval is
 * disabled, with "Attach a receipt to the remaining line before submitting."
 * beside it, until the lunch line's receipt is attached (an 8x8 grey PNG made
 * below, never shown). Submitting sends it to the Expense Reports chain's
 * one step, Treasurer Approval, and it reads Pending Approval.
 *
 * The stand-in server applies ExpenseReportCreate and ExpenseLineItemCreate
 * (title 1-300, line description 1-500, amount > 0 to the cent, the expense
 * type enum, a trip log only on mileage, MileageTrip's fields), and
 * FinanceService.create_expense_report (_price_trip_logs: a line without a
 * log needs an amount and a date; a logged line is the miles at the rate,
 * half up, dated by its first trip, and no trip after today; the year must
 * take requests; the total is the sum of the lines), submit_expense_report
 * (draft only, total above zero, every line a receipt or a trip log, the
 * substantiation deadline graded on the submit day; a chain with steps makes
 * it pending_approval) and the receipt upload (a file field, a receipt type).
 *
 * Asserted: exactly three writes, in order — POST /finance/expense-reports
 * with the create payload exactly, POST .../items/<meal>/receipt as one
 * multipart file field carrying the PNG, POST .../submit with no body — and
 * nothing else; the labels, totals, toasts and statuses on screen; no GET
 * left unmocked. Every name, place and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER_PERMISSIONS = ['finance.request'];
// UUID-shaped, as the backend's are.
const ER_ID = 'c0000000-0000-4000-8000-000000000081';
const MILEAGE_ITEM = 'c0000000-0000-4000-8000-000000000082';
const MEAL_ITEM = 'c0000000-0000-4000-8000-000000000083';
const RATE = '0.700';
const TITLE = 'Fire Officer I course';
const LINES = [
  { id: 'bud-station-supplies', label: 'Station Supplies' },
  { id: 'bud-training', label: 'Training' },
  { id: 'bud-turnout-gear', label: 'Turnout Gear' },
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
const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic'];
const SUBSTANTIATION_DAYS = 60;

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const courseDay = zoneDay(-6);
  return {
    today: dayKey(today),
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-200), 9, 0).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    reportNumber: `ER-${String(year)}-0012`,
    courseDay: dayKey(courseDay),
    trip: {
      tripDate: dayKey(courseDay),
      fromLocation: 'Station 1',
      toLocation: 'County Training Center',
      purpose: 'Fire Officer I course',
      miles: '46.5',
    },
    meal: {
      description: 'Lunch at the course',
      amount: '14.85',
    },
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

interface Trip {
  tripDate: string;
  fromLocation: string;
  toLocation: string;
  purpose: string;
  miles: string;
}

interface StoredLine {
  id: string;
  description: string;
  amount: string;
  dateIncurred: string;
  expenseType: string;
  merchant: string | null;
  budgetId: string | null;
  receiptDocumentId: string | null;
  mileageTrips: Trip[] | null;
  mileageRate: string | null;
  substantiatedLate: boolean;
}

interface StoredReport {
  status: 'draft' | 'pending_approval';
  title: string;
  submittedAt: string | null;
  lines: StoredLine[];
}

const state = {
  report: null as StoredReport | null,
  writes: [] as string[],
  created: [] as unknown[],
  uploads: [] as { item: string; contentType: string; body: Buffer }[],
  submits: [] as (string | null)[],
  previews: [] as string[],
  unmocked: new Set<string>(),
};

/** Whole cents, so sums and comparisons are exact as Decimal's are. */
const cents = (value: string | number) => Math.round(Number(value) * 100);
const money = (c: number) => `${String(Math.floor(c / 100))}.${String(c % 100).padStart(2, '0')}`;

/** price_trip_log: the miles times the rate, to the cent, half up (tenths x thousandths). */
function priceTrips(trips: Trip[], rate: string): string {
  const tenths = trips.reduce((sum, t) => sum + Math.round(Number(t.miles) * 10), 0);
  const perMile = Math.round(Number(rate) * 1000);
  return money(Math.floor((tenths * perMile + 50) / 100));
}

/** ExpenseLineItemResponse. */
function lineRow(line: StoredLine) {
  const trips = line.mileageTrips;
  return {
    id: line.id,
    expenseReportId: ER_ID,
    budgetId: line.budgetId,
    budgetLabel: LINES.find((l) => l.id === line.budgetId)?.label ?? null,
    description: line.description,
    amount: line.amount,
    dateIncurred: line.dateIncurred,
    expenseType: line.expenseType,
    receiptUrl: null,
    receiptDocumentId: line.receiptDocumentId,
    receiptFileUrl: line.receiptDocumentId ? `/api/v1/finance/expense-reports/${ER_ID}/items/${line.id}/receipt` : null,
    merchant: line.merchant,
    substantiatedLate: line.substantiatedLate,
    functionalClass: null,
    effectiveFunctionalClass: null,
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    mileageTrips: trips,
    mileageRate: line.mileageRate,
    totalMiles: trips ? (trips.reduce((s, t) => s + Math.round(Number(t.miles) * 10), 0) / 10).toFixed(1) : null,
    createdAt: '',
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
    submittedBy: TEST_USER.id,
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
    advanceId: null,
    advanceApplied: null,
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
    amountOwed: money(total),
    createdAt: created,
    updatedAt: r.submittedAt ?? created,
    lineItems: r.lines.map((l) => ({ ...lineRow(l), createdAt: created })),
    approvalSteps:
      r.status === 'pending_approval'
        ? [
            {
              id: 'asr-er-1',
              chainId: 'ch-expense-reports',
              stepId: 'step-treasurer',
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

/** ExpenseReportCreate / ExpenseLineItemCreate / MileageTrip, then create_expense_report. */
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
    const trips = item.mileageTrips as Trip[] | undefined;
    for (const [n, trip] of (trips ?? []).entries()) {
      for (const field of ['fromLocation', 'toLocation', 'purpose'] as const) {
        if (!String(trip[field] ?? '').trim()) {
          detail.push({
            loc: [...at('mileage_trips'), n, field],
            msg: 'Each trip needs where it started, where it ended and why',
            type: 'value_error',
          });
        }
      }
      if (!/^\d{1,4}(\.\d)?$/.test(String(trip.miles)) || Number(trip.miles) <= 0 || Number(trip.miles) > 1000) {
        detail.push({
          loc: [...at('mileage_trips'), n, 'miles'],
          msg: 'Input should be less than or equal to 1000',
          type: 'less_than_equal',
        });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(trip.tripDate))) {
        detail.push({
          loc: [...at('mileage_trips'), n, 'trip_date'],
          msg: 'Input should be a valid date',
          type: 'date_parsing',
        });
      }
    }
    if (trips && trips.length > 0 && kind !== 'mileage') {
      detail.push({
        loc: ['body', 'line_items', i],
        msg: 'Value error, Only a mileage line can carry a trip log',
        type: 'value_error',
      });
    }
  });
  if (detail.length > 0) return { status: 422, body: { detail } };

  const lines: StoredLine[] = [];
  for (const [i, item] of items.entries()) {
    const trips = (item.mileageTrips as Trip[] | undefined) ?? [];
    const budgetId = (item.budgetId as string | undefined) ?? null;
    if (budgetId && !LINES.some((l) => l.id === budgetId)) {
      return { status: 400, body: { detail: 'Budget not found' } };
    }
    const base = {
      id: i === 0 ? MILEAGE_ITEM : MEAL_ITEM,
      description: String(item.description),
      expenseType: String(item.expenseType ?? 'general'),
      merchant: (item.merchant as string | undefined) ?? null,
      budgetId,
      receiptDocumentId: null,
      substantiatedLate: false,
    };
    if (trips.length === 0) {
      // _price_trip_logs: an unlogged line needs both.
      if (item.amount === undefined || item.dateIncurred === undefined) {
        return { status: 400, body: { detail: "Enter each line's amount and date" } };
      }
      lines.push({
        ...base,
        amount: money(cents(String(item.amount))),
        dateIncurred: `${String(item.dateIncurred)}T00:00:00Z`,
        mileageTrips: null,
        mileageRate: null,
      });
      continue;
    }
    // settle_mileage_fields.
    if (trips.some((t) => t.tripDate > f.today)) {
      return { status: 400, body: { detail: 'A trip cannot be dated after today' } };
    }
    const stored = trips.map((t) => ({
      tripDate: t.tripDate,
      fromLocation: t.fromLocation.trim(),
      toLocation: t.toLocation.trim(),
      purpose: t.purpose.trim(),
      miles: Number(t.miles).toFixed(1),
    }));
    const earliest = [...stored].map((t) => t.tripDate).sort()[0] ?? '';
    lines.push({
      ...base,
      amount: priceTrips(stored, RATE),
      dateIncurred: `${earliest}T12:00:00Z`,
      mileageTrips: stored,
      mileageRate: RATE,
    });
  }
  // require_year_accepts: the one year here is active.
  if (body.fiscalYearId !== f.fyId) return { status: 404, body: { detail: 'Fiscal year not found' } };
  state.report = { status: 'draft', title: String(title), submittedAt: null, lines };
  return { status: 201, body: reportRow(f, state.report) };
}

/** submit_expense_report. */
function submitReport(f: Fixtures): { status: number; body: unknown } {
  const r = state.report;
  if (!r) return { status: 404, body: { detail: 'Expense report not found' } };
  if (r.status !== 'draft') return { status: 400, body: { detail: 'Only draft reports can be submitted' } };
  if (r.lines.reduce((s, l) => s + cents(l.amount), 0) <= 0) {
    return { status: 400, body: { detail: 'Expense report must have line items' } };
  }
  const missing = r.lines.filter((l) => !l.receiptDocumentId && !(l.mileageTrips?.length ?? 0));
  if (missing.length > 0) {
    const named = missing.map((l) => `"${l.description}"`).join(', ');
    return { status: 400, body: { detail: `Attach a receipt to every line before submitting. Missing: ${named}.` } };
  }
  // The department warns (substantiation "warn", 60 days): a late line is
  // marked, not refused. Graded on the submit day.
  const submitted = Date.parse(`${f.today}T00:00:00Z`);
  for (const line of r.lines) {
    const incurred = Date.parse(`${line.dateIncurred.slice(0, 10)}T00:00:00Z`);
    line.substantiatedLate = (submitted - incurred) / 86_400_000 > SUBSTANTIATION_DAYS;
  }
  r.status = 'pending_approval';
  r.submittedAt = zoned(zoneDay(0), 10, 3).toISOString();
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
      mileageRate: RATE,
      advanceReturnMethod: 'fixed_date',
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/advances**', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fyId, name: f.fyName, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  // list_budget_options for a member who owns none of the lines.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('fiscal_year_id')).toBe(f.fyId);
    return json(
      route,
      LINES.map((l) => ({ id: l.id, label: l.label, amountRemaining: null, categoryActive: true }))
    );
  });
  // preview_request_route: the department's one expense report chain.
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    state.previews.push(`${params.get('entity_type') ?? ''} ${params.get('amount') ?? ''}`);
    expect(params.get('entity_type')).toBe('expense_report');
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
    (url) => url.pathname === '/api/v1/finance/expense-reports',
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
    (url) => url.pathname.startsWith(`/api/v1/finance/expense-reports/${ER_ID}`),
    (route) => {
      const req = route.request();
      const sub = new URL(req.url()).pathname.slice(`/api/v1/finance/expense-reports/${ER_ID}`.length);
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
        line.receiptDocumentId = 'doc-receipt-0001';
        return json(route, { ...lineRow(line), createdAt: f.now.toISOString() });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8it-expense-report', async ({ page }) => {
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
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/expenses');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  const newReport = main.getByRole('link', { name: 'New Expense Report' });
  /** Type into a box in view: focused (its ring shows where), then filled. */
  const enter = async (box: Locator, text: string) => {
    await box.focus();
    await page.waitForTimeout(150);
    await box.fill(text);
    await page.waitForTimeout(300);
  };

  await main.getByText('No expense reports found', { exact: true }).waitFor();
  await settle(page);

  await recordShots(page, '8it-expense-report', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1000);
      await tap(page, newReport);
      await main.getByRole('heading', { name: 'New Expense Report' }).waitFor();
      await main.locator('#er-title').waitFor();
      await settle(page);
    });

    await shot('title', async () => {
      const title = main.locator('#er-title');
      await tap(page, title);
      await title.pressSequentially(TITLE, { delay: 25 });
      const year = main.locator('#er-fiscalYearId');
      await expect(year).toHaveValue(f.fyId);
      await expect(year.locator('option:checked')).toHaveText(`${f.fyName} (Active)`);
      await centre(page, year);
    });

    await shot('mileage', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Item', exact: true }));
      const desc = main.locator('#line-0-description');
      await desc.waitFor();
      await enter(desc, 'Mileage to the course');
      await choose(page, main.locator('#line-0-type'), 'mileage');
      const addTrip = main.getByRole('button', { name: 'Add a trip' });
      await tap(page, addTrip);
      const trip = (field: string) => main.locator(`#line-0-trip-0-${field}`);
      await trip('date').waitFor();
      // With a trip logged, the line's own Amount and Date give way to the log.
      await expect(main.locator('#line-0-amount')).toHaveCount(0);
      await expect(main.locator('#line-0-date')).toHaveCount(0);
      await centre(page, trip('miles'));
      await enter(trip('date'), f.trip.tripDate);
      await enter(trip('miles'), f.trip.miles);
      await enter(trip('from'), f.trip.fromLocation);
      await enter(trip('to'), f.trip.toLocation);
      await enter(trip('purpose'), f.trip.purpose);
    });

    await shot('rate', async () => {
      const priced = main.getByRole('status').filter({ hasText: /^46\.5 miles: / });
      await expect(priced).toHaveText('46.5 miles: $32.55');
      await expect(
        main.getByText(
          "Record each trip instead of uploading a log. The amount is the miles at the department's rate of $0.70 a mile, and a line with trips needs no receipt. Leave the list empty to claim with a receipt instead."
        )
      ).toBeVisible();
      await centre(page, priced);
    });

    await shot('meal', async () => {
      const add = main.getByRole('button', { name: 'Add Item', exact: true });
      await tap(page, add);
      const desc = main.locator('#line-1-description');
      await desc.waitFor();
      await centre(page, main.locator('#line-1-date'));
      await enter(desc, f.meal.description);
      await enter(main.locator('#line-1-amount'), f.meal.amount);
      await enter(main.locator('#line-1-date'), f.courseDay);
      const type = main.locator('#line-1-type');
      await expect(type).toHaveValue('general');
      await choose(page, type, 'meals');
      // Six days ago is inside the department's 60-day deadline: no warning.
      await expect(main.getByText(/^More than 60 days ago/)).toHaveCount(0);
      await expect(main.getByText('Total:', { exact: false }).locator('..')).toContainText('$47.40');
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save draft' });
      await centre(page, save);
      await tap(page, save);
      await expect(toast.filter({ hasText: 'Expense report created' })).toBeVisible();
      await page.waitForURL(`**/finance/expenses/${ER_ID}`);
      expect(state.created).toEqual([
        {
          title: TITLE,
          fiscalYearId: f.fyId,
          lineItems: [
            {
              description: 'Mileage to the course',
              expenseType: 'mileage',
              mileageTrips: [f.trip],
            },
            {
              description: f.meal.description,
              amount: f.meal.amount,
              dateIncurred: f.courseDay,
              expenseType: 'meals',
            },
          ],
        },
      ]);
      await main.getByRole('heading', { name: TITLE }).waitFor();
      await expect(badge('Draft')).toBeVisible();
      await expect(main.getByText(f.reportNumber, { exact: true })).toBeVisible();
      await expect(main.getByText('Attach a receipt to the remaining line before submitting.')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeDisabled();
      await settle(page);
    });

    await shot('receipt', async () => {
      await expect(main.getByText('Trip log: 46.5 mi at $0.70/mi', { exact: true })).toBeVisible();
      const attach = main.locator('label', { hasText: 'Attach receipt' });
      await expect(attach).toHaveCount(1);
      await centre(page, attach);
      await page.waitForTimeout(300);
      const chooser = page.waitForEvent('filechooser');
      await tap(page, attach);
      await (await chooser).setFiles({ name: 'lunch-receipt.png', mimeType: 'image/png', buffer: png });
      await expect(toast.filter({ hasText: 'Receipt attached' })).toBeVisible();
      await expect(main.getByRole('button', { name: `Download receipt for ${f.meal.description}` })).toBeVisible();
      expect(state.uploads).toHaveLength(1);
      const upload = state.uploads[0];
      expect(upload?.item).toBe(MEAL_ITEM);
      expect(upload?.contentType).toMatch(/^multipart\/form-data; boundary=/);
      const text = upload?.body.toString('latin1') ?? '';
      expect(text.match(/Content-Disposition: form-data; name="[^"]+"/g)).toEqual([
        'Content-Disposition: form-data; name="file"',
      ]);
      expect(text).toContain('filename="lunch-receipt.png"');
      expect(text).toContain('Content-Type: image/png');
      expect(upload?.body.includes(png)).toBe(true);
      await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeEnabled();
      await page.waitForTimeout(400);
    });

    await shot('submit', async () => {
      const submit = main.getByRole('button', { name: 'Submit for Approval' });
      await centre(page, submit);
      await tap(page, submit);
      await expect(toast.filter({ hasText: 'Expense report submitted for approval' })).toBeVisible();
      expect(state.submits).toEqual([null]);
      await expect(badge('Pending Approval')).toBeVisible();
      await expect(submit).toHaveCount(0);
      await centre(page, badge('Pending Approval'));
      await page.waitForTimeout(900);
      const timeline = main.getByRole('heading', { name: 'Approval Timeline' });
      await centre(page, timeline);
      await expect(main.getByText('Treasurer Approval', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
    });
  });

  // The create, the receipt and the submit, and nothing else.
  expect(state.writes).toEqual([
    'POST /api/v1/finance/expense-reports',
    `POST /api/v1/finance/expense-reports/${ER_ID}/items/${MEAL_ITEM}/receipt`,
    `POST /api/v1/finance/expense-reports/${ER_ID}/submit`,
  ]);
  expect(state.report?.lines.map((l) => l.substantiatedLate)).toEqual([false, false]);
  expect([...state.unmocked]).toEqual([]);
});
