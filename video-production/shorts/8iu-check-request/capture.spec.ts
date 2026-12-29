import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8IU — "Creating a Check Request", on a phone, as a member holding
 * only finance.request.
 *
 * Finance › My Check Requests is empty; New Check Request opens
 * CheckRequestFormPage. Payee Name and Payee Address are typed for an
 * invented vendor, the Amount is 385.00, Fiscal Year is chosen (the form
 * preselects none) and then the Budget line, from that year's options. The
 * "Who will approve this" panel names the department's one check-request
 * chain, "Check Requests": Treasurer Approval, waiting on the Treasurer
 * position. Purpose and Memo are filled in; Save draft creates the request
 * and the app opens it as a Draft, CK-<year>-0007. Submit for Approval sends
 * it into the chain, and it reads Pending Approval with Treasurer Approval
 * pending in its Approval Timeline.
 *
 * The stand-in server applies CheckRequestCreate (payee_name 1-300, amount
 * above zero with at most two decimals and twelve digits, fiscal_year_id
 * required, one charge target, a cover only beside a grant line, an advance
 * charging nothing) and FinanceService.create_check_request
 * (_validate_finance_fks: the budget line and the year are the department's;
 * _assert_budget_open_for_new_charges: the line's category is active;
 * require_year_accepts: the year is not locked; the CK-<start year>-NNNN
 * number), and submit_check_request (draft only; the line still open;
 * _route_check_request: a chain with steps makes it pending_approval with
 * one pending step per approval step).
 *
 * Asserted: exactly two writes, in order — POST /finance/check-requests with
 * the create payload exactly, POST .../submit with no body — and nothing
 * else; the route preview asked for a check_request at 385.00 with the
 * chosen line; the labels, toasts and statuses on screen; no GET is left
 * unmocked. Every name, place and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER_PERMISSIONS = ['finance.request'];
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const CR_ID = 'c0000000-0000-4000-8000-000000000091';
const LINES = [
  { id: 'bud-apparatus-maintenance', label: 'Apparatus Maintenance', categoryActive: true },
  { id: 'bud-station-supplies', label: 'Station Supplies', categoryActive: true },
  { id: 'bud-training', label: 'Training', categoryActive: true },
];
const LINE = 'bud-apparatus-maintenance';
const PAYEE = 'Example Pump Service Co.';
const ADDRESS = '1200 Example Way, Oakville, IL 60000';
const AMOUNT = '385.00';
const PURPOSE = 'Annual pump service test on Engine 2';
const MEMO = 'Invoice 4471';
const SUBMIT_PATH = `/api/v1/finance/check-requests/${CR_ID}/submit`;

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return {
    now: zoned(today, 10, 0),
    created: zoned(today, 10, 1).toISOString(),
    submitted: zoned(today, 10, 2).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    // _generate_request_number: the year the fiscal year starts.
    requestNumber: `CK-${String(year)}-0007`,
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface Stored {
  status: 'draft' | 'pending_approval';
  payeeName: string;
  payeeAddress: string | null;
  amount: string;
  memo: string | null;
  purpose: string | null;
  budgetId: string | null;
  notes: string | null;
  submittedAt: string | null;
}

const state = {
  request: null as Stored | null,
  writes: [] as string[],
  created: [] as unknown[],
  submits: [] as (string | null)[],
  previews: [] as string[],
  unmocked: new Set<string>(),
};

/** CheckRequestResponse, with the detail endpoint's approval steps. */
function requestRow(f: Fixtures, r: Stored) {
  return {
    id: CR_ID,
    organizationId: ORG,
    requestNumber: f.requestNumber,
    requestedBy: TEST_USER.id,
    fiscalYearId: f.fyId,
    budgetId: r.budgetId,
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
    payeeName: r.payeeName,
    payeeAddress: r.payeeAddress,
    amount: r.amount,
    memo: r.memo,
    purpose: r.purpose,
    status: r.status,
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
    expenseReportId: null,
    expenseReportNumber: null,
    notes: r.notes,
    receiptDocumentId: null,
    receiptFileUrl: null,
    receiptRequired: true,
    createdAt: f.created,
    updatedAt: r.submittedAt ?? f.created,
    approvalSteps:
      r.status === 'pending_approval'
        ? [
            {
              id: 'asr-cr-1',
              chainId: 'ch-check-requests',
              stepId: 'step-treasurer',
              entityType: 'check_request',
              entityId: CR_ID,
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

const optionalText = (value: unknown) => (typeof value === 'string' ? value : null);

/** CheckRequestCreate, then FinanceService.create_check_request. */
function createRequest(f: Fixtures, body: Record<string, unknown>): { status: number; body: unknown } {
  const detail: Detail[] = [];
  const payee = body.payeeName;
  if (typeof payee !== 'string' || payee.length < 1 || payee.length > 300) {
    detail.push({
      loc: ['body', 'payee_name'],
      msg: 'String should have between 1 and 300 characters',
      type: 'string_too_long',
    });
  }
  const amount = body.amount;
  const digits = typeof amount === 'string' ? amount.replace('.', '').replace(/^0+/, '') : '';
  if (typeof amount !== 'string' || !/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 || digits.length > 12) {
    detail.push({ loc: ['body', 'amount'], msg: 'Input should be greater than 0', type: 'greater_than' });
  }
  if (typeof body.fiscalYearId !== 'string') {
    detail.push({ loc: ['body', 'fiscal_year_id'], msg: 'Field required', type: 'missing' });
  }
  // _one_charge_target and _cover_needs_grant_line.
  const targets = ['budgetId', 'fundCampaignId', 'grantBudgetItemId'].filter((k) => body[k]);
  if (body.grantBudgetItemId && targets.length > 1) {
    detail.push({
      loc: ['body', 'grant_budget_item_id'],
      msg: 'Value error, Charge a grant line or a budget line, not both',
      type: 'value_error',
    });
  }
  if (body.coverBudgetId && !body.grantBudgetItemId) {
    detail.push({
      loc: ['body', 'cover_budget_id'],
      msg: 'Value error, A covering line needs a grant line',
      type: 'value_error',
    });
  }
  if (detail.length > 0) return { status: 422, body: { detail } };

  if (body.isAdvance && targets.length > 0) {
    return { status: 400, body: { detail: 'A cash advance charges no budget line, fund or grant' } };
  }
  const budgetId = optionalText(body.budgetId);
  // _validate_finance_fks.
  if (budgetId && !LINES.some((l) => l.id === budgetId)) return { status: 400, body: { detail: 'Budget not found' } };
  if (body.fiscalYearId !== f.fyId) return { status: 400, body: { detail: 'Fiscal year not found' } };
  // _assert_budget_open_for_new_charges: every category here is active.
  if (budgetId && LINES.find((l) => l.id === budgetId)?.categoryActive === false) {
    return { status: 400, body: { detail: 'This budget line takes no new charges' } };
  }
  // require_year_accepts: the one year is active and unlocked.
  state.request = {
    status: 'draft',
    payeeName: String(payee),
    payeeAddress: optionalText(body.payeeAddress),
    amount: Number(amount).toFixed(2),
    memo: optionalText(body.memo),
    purpose: optionalText(body.purpose),
    budgetId,
    notes: optionalText(body.notes),
    submittedAt: null,
  };
  return { status: 201, body: requestRow(f, state.request) };
}

/** submit_check_request and _route_check_request. */
function submitRequest(f: Fixtures): { status: number; body: unknown } {
  const r = state.request;
  if (!r) return { status: 404, body: { detail: 'Check request not found' } };
  if (r.status !== 'draft') return { status: 400, body: { detail: 'Only draft requests can be submitted' } };
  // _assert_charges_open_for_submit: the line's category is still active.
  if (r.budgetId && LINES.find((l) => l.id === r.budgetId)?.categoryActive === false) {
    return { status: 400, body: { detail: 'This budget line takes no new charges' } };
  }
  // The department's one check-request chain has a step, so the request waits on it.
  r.status = 'pending_approval';
  r.submittedAt = f.submitted;
  return { status: 200, body: requestRow(f, r) };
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
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      mileageRate: null,
      advanceReturnMethod: 'fixed_date',
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/advances**', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fyId, name: f.fyName, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  // list_budget_options for a member who owns none of the lines: no amounts.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('fiscal_year_id')).toBe(f.fyId);
    return json(
      route,
      LINES.map((l) => ({ id: l.id, label: l.label, amountRemaining: null, categoryActive: l.categoryActive }))
    );
  });
  // preview_request_route: the department's one check-request chain.
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    state.previews.push(
      `${params.get('entity_type') ?? ''} ${params.get('amount') ?? ''} ${params.get('budget_id') ?? '-'}`
    );
    return json(route, {
      chainName: 'Check Requests',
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
    (url) => url.pathname === '/api/v1/finance/check-requests',
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') return json(route, state.request ? [requestRow(f, state.request)] : []);
      if (req.method() !== 'POST') return route.fallback();
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.created.push(body);
      const out = createRequest(f, body);
      return json(route, out.body, out.status);
    }
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/finance/check-requests/${CR_ID}`),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === `/api/v1/finance/check-requests/${CR_ID}` && req.method() === 'GET') {
        return state.request
          ? json(route, requestRow(f, state.request))
          : json(route, { detail: 'Check request not found' }, 404);
      }
      if (path === SUBMIT_PATH && req.method() === 'POST') {
        state.submits.push(req.postData());
        const out = submitRequest(f);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8iu-check-request', async ({ page }) => {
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
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/check-requests');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  /** Type into a box in view: focused (its ring shows where), then filled. */
  const enter = async (box: Locator, text: string) => {
    await box.focus();
    await page.waitForTimeout(150);
    await box.fill(text);
    await page.waitForTimeout(300);
  };

  await main.getByRole('heading', { name: 'My Check Requests' }).waitFor();
  await main.getByText('No check requests found', { exact: true }).waitFor();
  await settle(page);

  await recordShots(page, '8iu-check-request', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1000);
      // The header's button; the empty state below offers a second one.
      await tap(page, main.getByRole('button', { name: 'New Check Request' }).first());
      await main.getByRole('heading', { name: 'New Check Request' }).waitFor();
      await main.locator('#payeeName').waitFor();
      await settle(page);
    });

    await shot('payee', async () => {
      const payee = main.locator('#payeeName');
      await tap(page, payee);
      await payee.pressSequentially(PAYEE, { delay: 25 });
      await enter(main.locator('#payeeAddress'), ADDRESS);
      await expect(payee).toHaveValue(PAYEE);
      // FormField's counter shows only near the 300-character limit.
      await expect(main.getByText(`${String(PAYEE.length)} / 300`, { exact: true })).toHaveCount(0);
    });

    await shot('amount', async () => {
      const amount = main.locator('#amount');
      await centre(page, amount);
      await enter(amount, AMOUNT);
      const year = main.locator('#fiscalYearId');
      // The form names no year until one is chosen.
      await expect(year).toHaveValue('');
      await expect(year.locator('option:checked')).toHaveText('Select fiscal year');
      await choose(page, year, f.fyId);
      await expect(year.locator('option:checked')).toHaveText(f.fyName);
      const budget = main.locator('#budgetId');
      await expect(budget.locator('option')).toHaveText(['No budget linked', ...LINES.map((l) => l.label)]);
      await choose(page, budget, LINE);
      await expect(budget.locator('option:checked')).toHaveText('Apparatus Maintenance');
      await page.waitForTimeout(400);
    });

    await shot('route', async () => {
      const panel = main.getByRole('region', { name: 'Who will approve this' });
      await centre(page, panel);
      await expect(panel).toContainText('Check Requests');
      await expect(panel.getByRole('listitem')).toHaveText(['Treasurer Approval — waits on Treasurer position']);
      await page.waitForTimeout(400);
    });

    await shot('purpose', async () => {
      const purpose = main.locator('#purpose');
      await centre(page, main.locator('#memo'));
      await enter(purpose, PURPOSE);
      await enter(main.locator('#memo'), MEMO);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save draft' });
      await centre(page, save);
      await tap(page, save);
      await expect(toast.filter({ hasText: 'Check request created' })).toBeVisible();
      await page.waitForURL(`**/finance/check-requests/${CR_ID}`);
      expect(state.created).toEqual([
        {
          payeeName: PAYEE,
          amount: AMOUNT,
          fiscalYearId: f.fyId,
          payeeAddress: ADDRESS,
          memo: MEMO,
          purpose: PURPOSE,
          budgetId: LINE,
        },
      ]);
      await main.getByRole('heading', { name: PAYEE }).waitFor();
      await expect(badge('Draft')).toBeVisible();
      await expect(main.getByText(f.requestNumber, { exact: true })).toBeVisible();
      await expect(main.getByText('$385.00', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeEnabled();
      await settle(page);
    });

    await shot('submit', async () => {
      const submit = main.getByRole('button', { name: 'Submit for Approval' });
      await tap(page, submit);
      await expect(toast.filter({ hasText: 'Check request submitted for approval' })).toBeVisible();
      expect(state.submits).toEqual([null]);
      await expect(badge('Pending Approval')).toBeVisible();
      await expect(submit).toHaveCount(0);
      await page.waitForTimeout(900);
      const timeline = main.getByRole('heading', { name: 'Approval Timeline' });
      await centre(page, timeline);
      await expect(main.getByText('Treasurer Approval', { exact: true })).toBeVisible();
      await expect(main.getByText('Waiting on Treasurer position.', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
    });
  });

  // The create and the submit, and nothing else.
  expect(state.writes).toEqual(['POST /api/v1/finance/check-requests', `POST ${SUBMIT_PATH}`]);
  // The route was previewed for this amount, at the end with the chosen line.
  expect(state.previews.at(-1)).toBe(`check_request ${AMOUNT} ${LINE}`);
  expect(state.previews.every((p) => p.startsWith('check_request '))).toBe(true);
  expect([...state.unmocked]).toEqual([]);
});
