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
 * Short 8KO — "Claiming Mileage with a Trip Log", on a phone, as a member
 * holding only finance.request.
 *
 * New Expense Report (ExpenseReportFormPage) opens with its title typed and
 * the active year chosen. Add Item makes a line whose Type is changed to
 * Mileage, and the Trips list (MileageTripLog) appears. Two trips are logged,
 * one for each day of a class; once the first is added the line's own Amount
 * and Date boxes are gone, and "55.1 miles: $36.92" shows under the list at
 * the department's 0.670 rate. Save draft creates the report; its page lists
 * both trips and reads "Trip log: 55.1 mi at $0.67/mi" where a receipt would
 * be, and Submit for Approval is enabled with nothing uploaded. Submitting
 * sends it to the Expense Reports chain's one step, Treasurer Approval.
 *
 * The stand-in server applies ExpenseReportCreate, ExpenseLineItemCreate and
 * MileageTrip (title 1-300, description 1-500, from/to 1-200 and purpose 1-500
 * after trimming, miles above 0 and at most 1000 to a tenth, at most 100
 * trips, a log only on a mileage line), FinanceService._price_trip_logs and
 * settle_mileage_fields (an unlogged line needs an amount and a date; a
 * logged line is the summed miles times the rate, to the cent, half up, dated
 * at noon UTC on its earliest trip; no trip after today; a rate must be set;
 * the year must take requests; the total is the sum of the lines) and
 * submit_expense_report (draft only, total above zero, every line a receipt
 * or a trip log; the one chain makes it pending_approval).
 *
 * Asserted: exactly two writes, in order — POST /finance/expense-reports with
 * the create payload exactly (no amount or date on the logged line) and POST
 * .../submit with no body — and nothing else; the stored line's amount and
 * date as the server works them out; the labels, totals, toasts and statuses
 * on screen; no GET left unmocked. Every name, place and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER_PERMISSIONS = ['finance.request'];
// UUID-shaped, as the backend's are.
const ER_ID = 'c0000000-0000-4000-8000-000000000091';
const MILEAGE_ITEM = 'c0000000-0000-4000-8000-000000000092';
const RATE = '0.670';
const TITLE = 'Pump operator class';
const DESCRIPTION = 'Mileage to the class';
const MAX_TRIPS_PER_LINE = 100;
const LINES = [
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
const SUBSTANTIATION_DAYS = 60;

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return {
    today: dayKey(today),
    now: zoned(today, 10, 0),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    reportNumber: `ER-${String(year)}-0014`,
    trips: [
      {
        tripDate: dayKey(zoneDay(-9)),
        fromLocation: 'Station 1',
        toLocation: 'County Training Center',
        purpose: 'Pump operator class, day 1',
        miles: '23.4',
      },
      {
        tripDate: dayKey(zoneDay(-8)),
        fromLocation: 'Station 3',
        toLocation: 'County Training Center',
        purpose: 'Pump operator class, day 2',
        miles: '31.7',
      },
    ],
  };
}
type Fixtures = ReturnType<typeof fixtures>;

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
  budgetId: string | null;
  receiptDocumentId: string | null;
  mileageTrips: Trip[] | null;
  mileageRate: string | null;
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
  submits: [] as (string | null)[],
  unmocked: new Set<string>(),
};

/** Whole cents, so sums and comparisons are exact as Decimal's are. */
const cents = (value: string | number) => Math.round(Number(value) * 100);
const money = (c: number) => `${String(Math.floor(c / 100))}.${String(c % 100).padStart(2, '0')}`;
/** Whole tenths of a mile, as MileageTrip stores them. */
const tenths = (trips: Trip[]) => trips.reduce((sum, t) => sum + Math.round(Number(t.miles) * 10), 0);

/** price_trip_log: the summed miles times the rate, to the cent, half up (tenths x thousandths). */
function priceTrips(trips: Trip[], rate: string): number {
  const perMile = Math.round(Number(rate) * 1000);
  return Math.floor((tenths(trips) * perMile + 50) / 100);
}

/** ExpenseLineItemResponse, total_miles summed from the trips. */
function lineRow(line: StoredLine, created: string) {
  const trips = line.mileageTrips;
  const miles = trips ? tenths(trips) : 0;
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
    receiptFileUrl: null,
    merchant: null,
    substantiatedLate: false,
    functionalClass: null,
    effectiveFunctionalClass: null,
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    mileageTrips: trips,
    mileageRate: line.mileageRate,
    totalMiles: trips ? `${String(Math.floor(miles / 10))}.${String(miles % 10)}` : null,
    createdAt: created,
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
    createdAt: created,
    updatedAt: r.submittedAt ?? created,
    lineItems: r.lines.map((l) => lineRow(l, created)),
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
    detail.push({ loc: ['body', 'title'], msg: 'String should have between 1 and 300 characters', type: 'string' });
  }
  if (typeof body.fiscalYearId !== 'string') {
    detail.push({ loc: ['body', 'fiscal_year_id'], msg: 'Field required', type: 'missing' });
  }
  const items = Array.isArray(body.lineItems) ? (body.lineItems as Record<string, unknown>[]) : [];
  items.forEach((item, i) => {
    const at = (field: string) => ['body', 'line_items', i, field];
    const desc = item.description;
    if (typeof desc !== 'string' || desc.length < 1 || desc.length > 500) {
      detail.push({ loc: at('description'), msg: 'String should have between 1 and 500 characters', type: 'string' });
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
    if (trips && trips.length > MAX_TRIPS_PER_LINE) {
      detail.push({ loc: at('mileage_trips'), msg: 'List should have at most 100 items', type: 'too_long' });
    }
    for (const [n, trip] of (trips ?? []).entries()) {
      const limits = { fromLocation: 200, toLocation: 200, purpose: 500 } as const;
      for (const [field, max] of Object.entries(limits) as [keyof typeof limits, number][]) {
        const value = String(trip[field] ?? '');
        if (!value.trim() || value.length > max) {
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
          type: 'date',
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
      id: i === 0 ? MILEAGE_ITEM : `${MILEAGE_ITEM}-${String(i)}`,
      description: String(item.description),
      expenseType: String(item.expenseType ?? 'general'),
      budgetId,
      receiptDocumentId: null,
    };
    if (trips.length === 0) {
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
    // settle_mileage_fields: a figure sent beside a log would be replaced.
    if (trips.some((t) => t.tripDate > f.today)) {
      return { status: 400, body: { detail: 'A trip cannot be dated after today' } };
    }
    const stored = trips.map((t) => ({
      tripDate: t.tripDate,
      fromLocation: t.fromLocation.trim(),
      toLocation: t.toLocation.trim(),
      purpose: t.purpose.trim(),
      miles: (Math.round(Number(t.miles) * 10) / 10).toFixed(1),
    }));
    const amount = priceTrips(stored, RATE);
    if (amount < 1) return { status: 400, body: { detail: 'The trips come to less than a cent at the mileage rate' } };
    // _incurred: the earliest trip, at noon UTC.
    const earliest = stored.map((t) => t.tripDate).sort()[0] ?? '';
    lines.push({
      ...base,
      amount: money(amount),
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
  // A mileage line's trip log stands in for its receipt.
  const missing = r.lines.filter((l) => !l.receiptDocumentId && !(l.mileageTrips?.length ?? 0));
  if (missing.length > 0) {
    const named = missing.map((l) => `"${l.description}"`).join(', ');
    return { status: 400, body: { detail: `Attach a receipt to every line before submitting. Missing: ${named}.` } };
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
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ko-mileage-trips', async ({ page }) => {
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
  const [first, second] = f.trips;
  if (!first || !second) throw new Error('two trips expected');
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/expenses/new');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  /** Type into a box in view: focused (its ring shows where), then filled. */
  const enter = async (box: Locator, text: string) => {
    await box.focus();
    await page.waitForTimeout(150);
    await box.fill(text);
    await page.waitForTimeout(250);
  };
  const tripBox = (n: number, field: string) => main.locator(`#line-0-trip-${String(n)}-${field}`);
  const fillTrip = async (n: number, trip: Trip) => {
    await tripBox(n, 'date').waitFor();
    await centre(page, tripBox(n, 'from'));
    await enter(tripBox(n, 'date'), trip.tripDate);
    await enter(tripBox(n, 'miles'), trip.miles);
    await enter(tripBox(n, 'from'), trip.fromLocation);
    await enter(tripBox(n, 'to'), trip.toLocation);
    await enter(tripBox(n, 'purpose'), trip.purpose);
  };
  const addTrip = main.getByRole('button', { name: 'Add a trip' });

  // Off camera: the report's title, and the active year it starts on.
  await main.getByRole('heading', { name: 'New Expense Report' }).waitFor();
  const year = main.locator('#er-fiscalYearId');
  await expect(year).toHaveValue(f.fyId);
  await expect(year.locator('option:checked')).toHaveText(`${f.fyName} (Active)`);
  await main.locator('#er-title').fill(TITLE);
  await settle(page);

  await recordShots(page, '8ko-mileage-trips', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      const add = main.getByRole('button', { name: 'Add Item', exact: true });
      await centre(page, add);
      await tap(page, add);
      const desc = main.locator('#line-0-description');
      await desc.waitFor();
      await centre(page, main.locator('#line-0-type'));
      await enter(desc, DESCRIPTION);
      const type = main.locator('#line-0-type');
      await expect(type).toHaveValue('general');
      await choose(page, type, 'mileage');
      await expect(type.locator('option:checked')).toHaveText('Mileage');
    });

    await shot('trip', async () => {
      const trips = main.getByRole('group', { name: 'Trips' });
      await expect(main.locator('legend', { hasText: /^Trips$/ })).toBeVisible();
      // Before a trip is added the line is still an ordinary one.
      await expect(main.locator('#line-0-amount')).toHaveCount(1);
      await centre(page, addTrip);
      await tap(page, addTrip);
      await fillTrip(0, first);
      await expect(trips.getByRole('group', { name: 'Trip 1' })).toBeVisible();
    });

    await shot('second', async () => {
      await centre(page, addTrip);
      await tap(page, addTrip);
      await fillTrip(1, second);
      await expect(main.getByRole('group', { name: 'Trip 2' })).toBeVisible();
    });

    await shot('priced', async () => {
      // With trips logged, the line's own Amount and Date give way to the log.
      await expect(main.locator('#line-0-amount')).toHaveCount(0);
      await expect(main.locator('#line-0-date')).toHaveCount(0);
      const priced = main.getByRole('status').filter({ hasText: /^55\.1 miles: / });
      await expect(priced).toHaveText('55.1 miles: $36.92');
      await expect(
        main.getByText(
          "Record each trip instead of uploading a log. The amount is the miles at the department's rate of $0.67 a mile, and a line with trips needs no receipt. Leave the list empty to claim with a receipt instead."
        )
      ).toBeVisible();
      // Nine days ago is inside the department's 60-day deadline: no warning.
      await expect(main.getByText(/^More than 60 days ago/)).toHaveCount(0);
      // The line's top: Description, then Type, with no Amount or Date between.
      await centre(page, main.locator('#line-0-type'));
      await page.waitForTimeout(1500);
      await centre(page, priced);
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
          lineItems: [{ description: DESCRIPTION, expenseType: 'mileage', mileageTrips: f.trips }],
        },
      ]);
      // The server's figures: 55.1 miles at 0.670 is 36.917, half up to the cent;
      // dated at noon UTC on the earliest trip.
      expect(state.report?.lines.map((l) => [l.amount, l.dateIncurred, l.mileageRate])).toEqual([
        ['36.92', `${first.tripDate}T12:00:00Z`, RATE],
      ]);
      await main.getByRole('heading', { name: TITLE }).waitFor();
      await expect(badge('Draft')).toBeVisible();
      await expect(main.getByText(f.reportNumber, { exact: true })).toBeVisible();
      const listed = main.getByRole('list', { name: 'Trips' }).getByRole('listitem');
      await expect(listed).toHaveCount(2);
      await expect(listed.nth(0)).toContainText(
        'Station 1 to County Training Center, 23.4 mi (Pump operator class, day 1)'
      );
      await expect(listed.nth(1)).toContainText(
        'Station 3 to County Training Center, 31.7 mi (Pump operator class, day 2)'
      );
      await expect(main.getByText('Trip log: 55.1 mi at $0.67/mi', { exact: true })).toBeVisible();
      await centre(page, main.getByRole('list', { name: 'Trips' }));
      await page.waitForTimeout(500);
    });

    await shot('submit', async () => {
      const submit = main.getByRole('button', { name: 'Submit for Approval' });
      await expect(main.getByText(/before submitting\.$/)).toHaveCount(0);
      await expect(main.locator('label', { hasText: 'Attach receipt' })).toHaveCount(0);
      await expect(submit).toBeEnabled();
      await centre(page, submit);
      await page.waitForTimeout(500);
      await tap(page, submit);
      await expect(toast.filter({ hasText: 'Expense report submitted for approval' })).toBeVisible();
      expect(state.submits).toEqual([null]);
      await expect(badge('Pending Approval')).toBeVisible();
      await expect(submit).toHaveCount(0);
      await centre(page, badge('Pending Approval'));
      await page.waitForTimeout(900);
      await centre(page, main.getByRole('heading', { name: 'Approval Timeline' }));
      await expect(main.getByText('Treasurer Approval', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
    });
  });

  // The create and the submit, and nothing else.
  expect(state.writes).toEqual([
    'POST /api/v1/finance/expense-reports',
    `POST /api/v1/finance/expense-reports/${ER_ID}/submit`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
