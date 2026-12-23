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
 * Short 8IV — "Asking for a Cash Advance", on a phone, as a member holding
 * only finance.request (Jordan Ellery, invented).
 *
 * My Check Requests is empty; New Check Request opens CheckRequestFormPage.
 * Ticking "This is a cash advance to me" fills Payee Name with the member's
 * legal name (`full_name`) and takes away the Budget, restricted fund and
 * grant pickers; the hint under the box gives the fixed-date rule (the
 * department's setting, GET /finance/settings). Amount 650, the active
 * fiscal year and a purpose are entered; "Who will approve this" shows the
 * department's one check-request chain. Save draft creates it and opens it as
 * Draft, badged Cash advance; Submit for Approval sends it to the chain's
 * step, Treasurer Approval, and it reads Pending Approval.
 *
 * Off camera, after the submit shot's hold, the Treasurer approves it and
 * another officer issues check 2214 six days later; the browser's clock moves
 * to that day and the page is reloaded. The member then sees Issued and the
 * AdvancePanel, "Accounting for this advance": $650.00 advanced and
 * outstanding, and "Due by" the check date plus 120 days
 * (AdvanceBalance.due_at, fixed-date method).
 *
 * The stand-in server applies CheckRequestCreate (payee 1-300, amount > 0 to
 * the cent, fiscal year required), the create endpoint's refusal of an
 * advance for someone else without finance.manage, and
 * FinanceService.create_check_request (_refuse_advance_charges: an advance
 * names no budget line, fund, grant line or cover; the fiscal year in the org
 * and unlocked), submit_check_request (own draft only, assert_no_overdue,
 * a chain with steps makes it pending_approval) and get_advance's figures.
 *
 * Asserted: exactly two writes — POST /finance/check-requests with exactly
 * {payeeName, amount: "650.00", fiscalYearId, purpose, isAdvance: true} and
 * POST .../submit with no body — and nothing else; the labels, hint, toasts,
 * badges and the deadline on screen; no GET left unmocked. Every name and
 * amount is invented.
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
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const CR_ID = 'c0000000-0000-4000-8000-000000000044';
const CREATE_PATH = '/api/v1/finance/check-requests';
const SUBMIT_PATH = `${CREATE_PATH}/${CR_ID}/submit`;
const AMOUNT = '650';
const PURPOSE = 'Registration and two nights of lodging for the regional fire instructors conference';
const CHECK_NUMBER = '2214';
const RETURN_DAYS = 120;
const HINT =
  'Money paid to you before an expense, such as for travel. Within 120 days of the check, submit an expense report against it and return anything not spent. Until you do, it may count as taxable pay and you cannot request another advance.';

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const issuedOn = zoneDay(6);
  const checkDate = zoned(issuedOn, 11, 15);
  return {
    year,
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-200), 9, 0).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    requestNumber: `CK-${String(year)}-0044`,
    approvedAt: zoned(zoneDay(2), 16, 40).toISOString(),
    issuedNow: zoned(issuedOn, 14, 0),
    checkDate: checkDate.toISOString(),
    // AdvanceBalance.due_at on the fixed-date method: the check plus 120 days.
    dueAt: new Date(checkDate.getTime() + RETURN_DAYS * 86_400_000).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface Stored {
  status: 'draft' | 'pending_approval' | 'issued';
  payeeName: string;
  amount: string;
  purpose: string | null;
  createdAt: string;
  submittedAt: string | null;
}

const state = {
  cr: null as Stored | null,
  writes: [] as string[],
  created: [] as unknown[],
  submits: [] as (string | null)[],
  previews: [] as string[],
  unmocked: new Set<string>(),
};

/** Whole cents, so the amount is formatted exactly as Decimal's quantize does. */
const toMoney = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

function steps(f: Fixtures, s: Stored) {
  if (s.status === 'draft') return [];
  const approved = s.status === 'issued';
  return [
    {
      id: 'asr-ck-1',
      chainId: 'ch-check-requests',
      stepId: 'step-treasurer',
      entityType: 'check_request',
      entityId: CR_ID,
      status: approved ? 'approved' : 'pending',
      assignedTo: null,
      actedBy: approved ? 'u-treasurer' : null,
      actedAt: approved ? f.approvedAt : null,
      notes: null,
      stepName: 'Treasurer Approval',
      stepOrder: 1,
      createdAt: s.submittedAt ?? s.createdAt,
      assigneeLabel: 'Treasurer position',
      canAct: false,
      requiresOverride: false,
    },
  ];
}

/** CheckRequestResponse, as the detail, create and submit endpoints build it. */
function checkRequest(f: Fixtures, s: Stored) {
  const issued = s.status === 'issued';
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
    payeeName: s.payeeName,
    payeeAddress: null,
    amount: s.amount,
    memo: null,
    purpose: s.purpose,
    status: s.status,
    approvedBy: issued ? 'u-treasurer' : null,
    approvedAt: issued ? f.approvedAt : null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    checkNumber: issued ? CHECK_NUMBER : null,
    checkDate: issued ? f.checkDate : null,
    voidedAt: null,
    qbExportedAt: null,
    qbVoidExportedAt: null,
    expenseReportId: null,
    expenseReportNumber: null,
    notes: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    // check_request_needs_receipt: an advance is paid before anything is bought.
    receiptRequired: false,
    createdAt: s.createdAt,
    updatedAt: issued ? f.checkDate : (s.submittedAt ?? s.createdAt),
    approvalSteps: steps(f, s),
  };
}

/** AdvanceDetailResponse for the issued advance: nothing accounted for or returned yet. */
function advanceDetail(f: Fixtures, s: Stored) {
  return {
    id: CR_ID,
    requestNumber: f.requestNumber,
    memberId: MEMBER.id,
    memberName: MEMBER.full_name,
    amount: s.amount,
    purpose: s.purpose,
    checkNumber: CHECK_NUMBER,
    issuedAt: f.checkDate,
    dueAt: f.dueAt,
    returnMethod: 'fixed_date',
    firstStatementDate: null,
    raisedBy: null,
    accounted: '0.00',
    returned: '0.00',
    outstanding: s.amount,
    overdue: false,
    raisedByName: null,
    statements: [],
    reports: [],
    returns: [],
  };
}

type Detail = { loc: (string | number)[]; msg: string; type: string };

/** CheckRequestCreate, the endpoint's on-behalf rule, then create_check_request. */
function createCheckRequest(f: Fixtures, body: Record<string, unknown>): { status: number; body: unknown } {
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
  if (!(typeof amount === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0)) {
    detail.push({ loc: ['body', 'amount'], msg: 'Input should be greater than 0', type: 'greater_than' });
  }
  if (typeof body.fiscalYearId !== 'string') {
    detail.push({ loc: ['body', 'fiscal_year_id'], msg: 'Field required', type: 'missing' });
  }
  if (detail.length > 0) return { status: 422, body: { detail } };

  const holder = body.advanceHolderId;
  if (typeof holder === 'string' && holder && holder !== MEMBER.id) {
    return { status: 403, body: { detail: 'Only the finance office can raise an advance for another member.' } };
  }
  const isAdvance = body.isAdvance === true;
  // _refuse_advance_charges.
  if (isAdvance && ['budgetId', 'fundCampaignId', 'grantBudgetItemId', 'coverBudgetId'].some((k) => body[k])) {
    return {
      status: 400,
      body: {
        detail:
          'A cash advance is not charged to a budget line, grant line or fund; the expense report that accounts for it is',
      },
    };
  }
  // _validate_finance_fks, then require_year_accepts: the one year here is active and unlocked.
  if (body.fiscalYearId !== f.fyId) return { status: 400, body: { detail: 'Fiscal year not found' } };
  if (!isAdvance) throw new Error('8IV raises an advance; an ordinary check request was sent');
  state.cr = {
    status: 'draft',
    payeeName: String(payee),
    amount: toMoney(Number(amount)),
    purpose: typeof body.purpose === 'string' ? body.purpose : null,
    createdAt: f.now.toISOString(),
    submittedAt: null,
  };
  return { status: 201, body: checkRequest(f, state.cr) };
}

/** submit_check_request: own draft, no overdue advance, into the chain's one step. */
function submitCheckRequest(f: Fixtures): { status: number; body: unknown } {
  const s = state.cr;
  if (!s) return { status: 404, body: { detail: 'Check request not found' } };
  if (s.status !== 'draft') return { status: 400, body: { detail: 'Only draft requests can be submitted' } };
  // assert_no_overdue: the member holds no other advance (GET /finance/advances is empty).
  s.status = 'pending_approval';
  s.submittedAt = new Date(f.now.getTime() + 3 * 60_000).toISOString();
  return { status: 200, body: checkRequest(f, s) };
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
  await page.route('**/api/v1/auth/me', (route) => json(route, MEMBER));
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
      mileageRate: '0.700',
      advanceReturnMethod: 'fixed_date',
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/advances',
    (route) => {
      // The member's own open advances: none, so no overdue warning.
      const params = new URL(route.request().url()).searchParams;
      expect(params.get('mine')).toBe('true');
      expect(params.get('outstanding_only')).toBe('true');
      return json(route, []);
    }
  );
  await page.route(
    (url) => url.pathname === `/api/v1/finance/advances/${CR_ID}`,
    (route) =>
      state.cr?.status === 'issued'
        ? json(route, advanceDetail(f, state.cr))
        : json(route, { detail: 'Cash advance not found' }, 404)
  );
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fyId, name: f.fyName, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  // The year's lines load once a year is picked, whatever the form then shows.
  await page.route('**/api/v1/finance/budgets/options**', (route) =>
    json(route, [
      { id: 'bud-training', label: 'Training', amountRemaining: null, categoryActive: true },
      { id: 'bud-station-supplies', label: 'Station Supplies', amountRemaining: null, categoryActive: true },
    ])
  );
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  // preview_request_route: an advance names no line, so the amount alone picks the chain.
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
    (url) => url.pathname === CREATE_PATH,
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') return json(route, state.cr ? [checkRequest(f, state.cr)] : []);
      if (req.method() !== 'POST') return route.fallback();
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.created.push(body);
      const out = createCheckRequest(f, body);
      return json(route, out.body, out.status);
    }
  );
  await page.route(
    (url) => url.pathname.startsWith(`${CREATE_PATH}/${CR_ID}`),
    (route) => {
      const req = route.request();
      const sub = new URL(req.url()).pathname.slice(`${CREATE_PATH}/${CR_ID}`.length);
      if (sub === '' && req.method() === 'GET') {
        return state.cr
          ? json(route, checkRequest(f, state.cr))
          : json(route, { detail: 'Check request not found' }, 404);
      }
      if (sub === '/submit' && req.method() === 'POST') {
        state.submits.push(req.postData());
        const out = submitCheckRequest(f);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8iv-cash-advance', async ({ page }) => {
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
  await signIn(page, { permissions: MEMBER.permissions });
  await mock(page, f);
  await page.goto('/finance/check-requests');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  const advanceBadge = main.locator('span.badge', { hasText: /^Cash advance$/ });
  const advanceBox = main.getByRole('checkbox', { name: 'This is a cash advance to me' });
  const payee = main.locator('#payeeName');
  const hint = main.locator('#isAdvance-hint');
  const route = main.locator('section[aria-labelledby="approval-route-heading"]');
  const panel = main.locator('section[aria-labelledby="advance-panel-heading"]');
  const term = (scope: Locator, label: string) =>
    scope
      .locator('dt')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::dd[1]');
  // A label/value pair in the request's detail grid.
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');

  await main.getByRole('heading', { name: 'My Check Requests' }).waitFor();
  await main.getByText('No check requests found', { exact: true }).waitFor();
  await settle(page);

  await recordShots(page, '8iv-cash-advance', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      // The page header's button; the empty state offers a second one below.
      await tap(page, main.getByRole('button', { name: 'New Check Request' }).first());
      await main.getByRole('heading', { name: 'New Check Request' }).waitFor();
      await advanceBox.waitFor();
      await settle(page);
    });

    await shot('advance', async () => {
      await expect(advanceBox).not.toBeChecked();
      await expect(payee).toHaveValue('');
      await expect(main.locator('#budgetId')).toHaveCount(1);
      await page.waitForTimeout(700);
      await tap(page, advanceBox);
      await expect(advanceBox).toBeChecked();
      await expect(payee).toHaveValue(MEMBER.full_name);
      await expect(main.locator('#budgetId')).toHaveCount(0);
      await expect(main.locator('#fundCampaignId')).toHaveCount(0);
      await expect(main.locator('#grantBudgetItemId')).toHaveCount(0);
      // A member is offered no one else to raise it for.
      await expect(main.locator('#advanceHolder')).toHaveCount(0);
      await expect(main.getByRole('alert')).toHaveCount(0);
      await page.waitForTimeout(900);
      await centre(page, payee);
    });

    await shot('rule', async () => {
      await expect(hint).toHaveText(HINT);
      await centre(page, hint);
      await page.waitForTimeout(800);
    });

    await shot('details', async () => {
      const amount = main.locator('#amount');
      await centre(page, amount);
      await tap(page, amount);
      await amount.pressSequentially(AMOUNT, { delay: 110 });
      const year = main.locator('#fiscalYearId');
      await expect(year).toHaveValue('');
      await choose(page, year, f.fyId);
      await expect(year.locator('option:checked')).toHaveText(f.fyName);
      const purpose = main.locator('#purpose');
      await centre(page, purpose);
      await tap(page, purpose);
      await purpose.pressSequentially(PURPOSE, { delay: 18 });
      await expect(route).toContainText('Check Requests');
      await expect(route).toContainText('Treasurer Approval — waits on Treasurer position');
      await centre(page, route);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save draft' });
      await centre(page, save);
      expect(state.writes).toEqual([]);
      await tap(page, save);
      await expect(toast.filter({ hasText: 'Check request created' })).toBeVisible();
      await page.waitForURL(`**/finance/check-requests/${CR_ID}`);
      expect(state.created).toEqual([
        {
          payeeName: MEMBER.full_name,
          amount: '650.00',
          fiscalYearId: f.fyId,
          purpose: PURPOSE,
          isAdvance: true,
        },
      ]);
      await main.getByRole('heading', { name: MEMBER.full_name, level: 1 }).waitFor();
      await expect(badge('Draft')).toBeVisible();
      await expect(advanceBadge).toBeVisible();
      await expect(main.getByText(f.requestNumber, { exact: true })).toBeVisible();
      await expect(field('Amount')).toHaveText('$650.00');
      // An advance is paid before anything is bought: no receipt is asked for.
      await expect(main.getByText('Receipt or invoice', { exact: true })).toHaveCount(0);
      await settle(page);
    });

    await shot(
      'submit',
      async () => {
        const submit = main.getByRole('button', { name: 'Submit for Approval' });
        await expect(submit).toBeEnabled();
        await page.waitForTimeout(600);
        await tap(page, submit);
        await expect(toast.filter({ hasText: 'Check request submitted for approval' })).toBeVisible();
        expect(state.submits).toEqual([null]);
        await expect(badge('Pending Approval')).toBeVisible();
        await expect(submit).toHaveCount(0);
        await page.waitForTimeout(900);
        const timeline = main.getByRole('heading', { name: 'Approval Timeline' });
        await centre(page, timeline);
        await expect(main.getByText('Treasurer Approval', { exact: true })).toBeVisible();
        await expect(main.getByText('Waiting on Treasurer position.')).toBeVisible();
      },
      async () => {
        // Six days on: the Treasurer approved it and another officer issued
        // the check. Same member, same page, opened again.
        if (!state.cr) throw new Error('no check request to issue');
        state.cr.status = 'issued';
        await page.clock.setFixedTime(f.issuedNow);
        await page.reload();
        await panel.waitFor();
        await expect(term(panel, 'Outstanding')).toHaveText('$650.00');
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
      }
    );

    await shot('issued', async () => {
      await expect(badge('Issued')).toBeVisible();
      await expect(advanceBadge).toBeVisible();
      await expect(field('Check Number')).toHaveText(CHECK_NUMBER);
      await expect(field('Check Date')).toBeVisible();
      await page.waitForTimeout(1400);
      await expect(panel.getByRole('heading', { name: 'Accounting for this advance' })).toBeVisible();
      await expect(term(panel, 'Advanced')).toHaveText('$650.00');
      await expect(term(panel, 'Accounted for by reports')).toHaveText('$0.00');
      await expect(term(panel, 'Returned')).toHaveText('$0.00');
      await expect(term(panel, 'Outstanding')).toHaveText('$650.00');
      const due = new Date(f.dueAt).toLocaleDateString('en-US', { timeZone: ZONE });
      const dueLine = panel.getByText(
        `Due by ${due}: submit expense reports against it, or return what was not spent.`,
        { exact: true }
      );
      await expect(dueLine).toBeVisible();
      // A member records no return of their own.
      await expect(panel.getByRole('button', { name: 'Record returned cash' })).toHaveCount(0);
      await centre(page, dueLine);
      await page.waitForTimeout(1500);
    });
  });

  // The create and the submit, and nothing else.
  expect(state.writes).toEqual([`POST ${CREATE_PATH}`, `POST ${SUBMIT_PATH}`]);
  // The approval route asked about the amount alone, never a budget line.
  expect(state.previews.every((p) => p.startsWith('check_request ') && p.endsWith(' -'))).toBe(true);
  expect([...state.unmocked]).toEqual([]);
});
