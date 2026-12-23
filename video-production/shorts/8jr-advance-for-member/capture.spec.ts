import { expect, test, type Page, type Route } from '@playwright/test';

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
 * Short 8JR — "Raising a Cash Advance for a Member", on a phone, as the
 * Treasurer (Avery Quinn, finance.view and finance.manage, invented), who
 * holds the Treasurer position.
 *
 * Check Requests (the whole queue, for finance.manage) → New Check Request.
 * Ticking "This is a cash advance" fills Payee Name with the Treasurer's own
 * legal name (the advance is theirs until someone else is chosen) and shows
 * "Advance for", whose options are GET /finance/advances/holders less the
 * Treasurer, offered as "Me". Choosing Sam Okafor (legal name Samuel Okafor,
 * invented) changes the payee to the legal name. Amount, fiscal year and
 * purpose are entered; Save draft creates it and opens it as Draft, Cash
 * advance, "Raised by Avery Quinn for Sam Okafor, who holds the advance."
 * Submit for Approval sends it to the department's one check-request chain,
 * whose step, Treasurer Approval, waits on the Treasurer position: the
 * Treasurer matches the step, so the server's approve_refusal says why they
 * may not approve it, and the page offers Deny alone.
 *
 * Off camera, after the submit shot's hold, the Fire Chief (Dana Whitcomb,
 * invented) approves it as approvals administrator the next morning, and the
 * page is reloaded on that day. It reads Approved, still raised by the
 * Treasurer for the member, and offers no Issue Check: can_issue is false,
 * because assert_may_issue refuses the officer who raised it.
 *
 * The stand-in server applies CheckRequestCreate (payee 1-300, amount > 0 to
 * the cent, fiscal year required, holder id at most 36), the create
 * endpoint's on-behalf rule (finance.manage; the caller's own id is no
 * on-behalf), FinanceService.create_check_request (only an advance may be
 * raised for someone else; assert_holder_eligible; _refuse_advance_charges;
 * the fiscal year in the org and unlocked), submit_check_request (a draft;
 * assert_no_overdue for the holder; a chain with steps makes it
 * pending_approval), and the detail fields: step_actor_flags,
 * approve_refusal (assert_different_person, then assert_not_raiser),
 * _with_check_viewer_fields (can_issue; raised_by_name and
 * advance_holder_name from member_labels, display names).
 *
 * Asserted: exactly two writes — POST /finance/check-requests with exactly
 * {payeeName: "Samuel Okafor", amount: "480.00", fiscalYearId, purpose,
 * isAdvance: true, advanceHolderId} and POST .../submit with no body — and
 * nothing else; the labels, hints, toasts, badges, the raised-by line, the
 * refusal word for word, Deny without Approve, and no Issue Check; no GET
 * left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const TREASURER = {
  ...TEST_USER,
  id: 'member-aquinn',
  username: 'aquinn',
  email: 'avery.quinn@example.com',
  first_name: 'Avery',
  last_name: 'Quinn',
  full_name: 'Avery Quinn',
  display_name: 'Avery Quinn',
  permissions: ['finance.view', 'finance.manage'],
};

interface Member {
  id: string;
  first: string;
  last: string;
  preferred: string | null;
}
// The department's current members, as list_advance_holders reads them.
const MEMBERS: Member[] = [
  { id: TREASURER.id, first: 'Avery', last: 'Quinn', preferred: null },
  { id: 'member-sokafor', first: 'Samuel', last: 'Okafor', preferred: 'Sam' },
  { id: 'member-dwhitcomb', first: 'Dana', last: 'Whitcomb', preferred: null },
  { id: 'member-mhale', first: 'Morgan', last: 'Hale', preferred: null },
  { id: 'member-pnatarajan', first: 'Priya', last: 'Natarajan', preferred: null },
];
const HOLDER_ID = 'member-sokafor';
const CHIEF_ID = 'member-dwhitcomb';
const legalName = (m: Member) => `${m.first} ${m.last}`;
const displayName = (m: Member) => `${m.preferred ?? m.first} ${m.last}`;
const member = (id: string) => MEMBERS.find((m) => m.id === id);

// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const CR_ID = 'c0000000-0000-4000-8000-000000000051';
const CREATE_PATH = '/api/v1/finance/check-requests';
const SUBMIT_PATH = `${CREATE_PATH}/${CR_ID}/submit`;
const AMOUNT = '480';
const PURPOSE = 'Hotel and meals for the state hazardous materials technician course';
const FORM_HINT =
  'Money paid to a member before an expense, such as for travel. Within 120 days of the check, submit an expense report against it and return anything not spent. Until the member does, it may count as their taxable pay and they cannot request another advance.';
const HOLDER_HINT =
  'The member holds the advance: it is paid to them, its statements and deadline are theirs, and an overdue one stops them requesting another. As the one who raised it, you cannot approve it or issue its check.';
// assert_not_raiser's message, as approve_refusal returns it.
const RAISER_REFUSAL =
  'You raised this cash advance for the member, so you cannot approve it. Separation of duties requires someone else to.';

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return {
    year,
    now: zoned(today, 10, 0),
    nextMorning: zoned(zoneDay(1), 10, 30),
    approvedAt: zoned(zoneDay(1), 8, 45).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    requestNumber: `CK-${String(year)}-0051`,
    queued: zoned(zoneDay(-4), 13, 10).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface Stored {
  id: string;
  number: string;
  requestedBy: string;
  raisedBy: string | null;
  isAdvance: boolean;
  payeeName: string;
  amount: string;
  purpose: string | null;
  status: 'draft' | 'pending_approval' | 'approved';
  createdAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
}

const state = {
  cr: null as Stored | null,
  writes: [] as string[],
  created: [] as unknown[],
  submits: [] as (string | null)[],
  holderReads: 0,
  ownAdvanceReads: 0,
  previews: [] as string[],
  unmocked: new Set<string>(),
};

/** Whole cents, so the amount is formatted exactly as Decimal's quantize does. */
const toMoney = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

/** The Treasurer's queue before the advance: two requests other members raised. */
function queue(f: Fixtures): Stored[] {
  return [
    {
      id: 'c0000000-0000-4000-8000-000000000047',
      number: `CK-${String(f.year)}-0047`,
      requestedBy: 'member-mhale',
      raisedBy: null,
      isAdvance: false,
      payeeName: 'Example Hose Supply Co.',
      amount: '1240.00',
      purpose: 'Replacement supply line couplings',
      status: 'pending_approval',
      createdAt: f.queued,
      submittedAt: f.queued,
      approvedAt: null,
      approvedBy: null,
    },
    {
      id: 'c0000000-0000-4000-8000-000000000049',
      number: `CK-${String(f.year)}-0049`,
      requestedBy: 'member-pnatarajan',
      raisedBy: null,
      isAdvance: false,
      payeeName: 'Example Uniform Outfitters',
      amount: '318.75',
      purpose: 'Class B shirts for two new members',
      status: 'pending_approval',
      createdAt: f.queued,
      submittedAt: f.queued,
      approvedAt: null,
      approvedBy: null,
    },
  ];
}

/** approve_refusal: _assert_may_approve, the requester rule then the raiser rule. */
function approveRefusal(viewerId: string, s: Stored): string | null {
  if (viewerId === s.requestedBy) {
    return 'You cannot approve your own check request. Separation of duties requires a second person, so this must go to another authorized approver.';
  }
  if (s.raisedBy && viewerId === s.raisedBy) return RAISER_REFUSAL;
  return null;
}

/** The approval records, with step_actor_flags for the Treasurer as viewer. */
function steps(s: Stored) {
  if (s.status === 'draft') return [];
  const approved = s.status === 'approved';
  // The current step (the first pending one), an approval step on the
  // Treasurer position, which the viewer holds: user_matches_step is true.
  const current = !approved;
  return [
    {
      id: 'asr-ck-51',
      chainId: 'ch-check-requests',
      stepId: 'step-treasurer',
      entityType: 'check_request',
      entityId: s.id,
      status: approved ? 'approved' : 'pending',
      assignedTo: null,
      actedBy: approved ? s.approvedBy : null,
      actedAt: approved ? s.approvedAt : null,
      notes: null,
      stepName: 'Treasurer Approval',
      stepOrder: 1,
      createdAt: s.submittedAt ?? s.createdAt,
      assigneeLabel: 'Treasurer position',
      canAct: current,
      requiresOverride: false,
      approveRefusal: current ? approveRefusal(TREASURER.id, s) : null,
    },
  ];
}

/** CheckRequestResponse; `detail` adds what _with_approval_steps fills. */
function checkRequest(f: Fixtures, s: Stored, detail: boolean) {
  const base = {
    id: s.id,
    organizationId: ORG,
    requestNumber: s.number,
    requestedBy: s.requestedBy,
    fiscalYearId: f.fyId,
    budgetId: s.isAdvance ? null : 'bud-station-supplies',
    functionalClass: null,
    effectiveFunctionalClass: s.isAdvance ? null : 'program',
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
    isAdvance: s.isAdvance,
    raisedBy: s.raisedBy,
    raisedByName: null as string | null,
    advanceHolderName: null as string | null,
    canIssue: false,
    payeeName: s.payeeName,
    payeeAddress: null,
    amount: s.amount,
    memo: null,
    purpose: s.purpose,
    status: s.status,
    approvedBy: s.approvedBy,
    approvedAt: s.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    approveRefusal: null as string | null,
    denialReason: null,
    checkNumber: null,
    checkDate: null,
    voidedAt: null,
    qbExportedAt: null,
    qbVoidExportedAt: null,
    expenseReportId: null,
    expenseReportNumber: null,
    notes: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    // check_request_needs_receipt: an advance is paid before anything is bought.
    receiptRequired: !s.isAdvance,
    createdAt: s.createdAt,
    updatedAt: s.approvedAt ?? s.submittedAt ?? s.createdAt,
    approvalSteps: [] as ReturnType<typeof steps>,
  };
  if (!detail) return base;
  base.approvalSteps = steps(s);
  base.approveRefusal = approveRefusal(TREASURER.id, s);
  // _with_check_viewer_fields: finance.manage, approved, and assert_may_issue
  // (neither the requester nor the officer who raised it).
  const mayIssue = TREASURER.id !== s.requestedBy && TREASURER.id !== s.raisedBy;
  base.canIssue = s.status === 'approved' && mayIssue;
  if (s.raisedBy) {
    const raiser = member(s.raisedBy);
    const holder = member(s.requestedBy);
    base.raisedByName = raiser ? displayName(raiser) : null;
    base.advanceHolderName = holder ? displayName(holder) : null;
  }
  return base;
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
  const holder = body.advanceHolderId;
  if (typeof holder === 'string' && holder.length > 36) {
    detail.push({
      loc: ['body', 'advance_holder_id'],
      msg: 'String should have at most 36 characters',
      type: 'string_too_long',
    });
  }
  if (detail.length > 0) return { status: 422, body: { detail } };

  // The Treasurer holds finance.manage, so the 403 for an on-behalf advance
  // without it does not apply; the caller's own id is no on-behalf.
  const onBehalf = typeof holder === 'string' && holder !== '' && holder !== TREASURER.id;
  const isAdvance = body.isAdvance === true;
  if (onBehalf && !isAdvance) {
    return { status: 400, body: { detail: "Only a cash advance can be raised on another member's behalf." } };
  }
  // assert_holder_eligible: a current member of this department.
  if (onBehalf && !member(String(holder))) {
    return {
      status: 400,
      body: { detail: 'A cash advance can be raised only for a current member of this department.' },
    };
  }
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
  if (!isAdvance || !onBehalf) throw new Error('8JR raises an advance for a member; something else was sent');
  state.cr = {
    id: CR_ID,
    number: f.requestNumber,
    requestedBy: String(holder),
    raisedBy: TREASURER.id,
    isAdvance: true,
    payeeName: String(payee),
    amount: toMoney(Number(amount)),
    purpose: typeof body.purpose === 'string' ? body.purpose : null,
    status: 'draft',
    createdAt: f.now.toISOString(),
    submittedAt: null,
    approvedAt: null,
    approvedBy: null,
  };
  // The create endpoint answers with the bare row (_as_viewer), not the detail fields.
  return { status: 201, body: checkRequest(f, state.cr, false) };
}

/** submit_check_request: a draft, the holder has no overdue advance, into the chain's one step. */
function submitCheckRequest(f: Fixtures): { status: number; body: unknown } {
  const s = state.cr;
  if (!s) return { status: 404, body: { detail: 'Check request not found' } };
  if (s.status !== 'draft') return { status: 400, body: { detail: 'Only draft requests can be submitted' } };
  // assert_no_overdue(requested_by): Sam Okafor holds no other advance.
  s.status = 'pending_approval';
  s.submittedAt = new Date(f.now.getTime() + 4 * 60_000).toISOString();
  // With its steps, as the endpoint answers (_with_approval_steps).
  return { status: 200, body: checkRequest(f, s, true) };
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
  await page.route('**/api/v1/auth/me', (route) => json(route, TREASURER));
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
      // The Treasurer's own open advances, read while "Me" is the holder: none.
      const params = new URL(route.request().url()).searchParams;
      expect(params.get('mine')).toBe('true');
      expect(params.get('outstanding_only')).toBe('true');
      state.ownAdvanceReads += 1;
      return json(route, []);
    }
  );
  // list_advance_holders: every current member, by display name, with the
  // legal name a check is made out to.
  await page.route(
    (url) => url.pathname === '/api/v1/finance/advances/holders',
    (route) => {
      state.holderReads += 1;
      const rows = MEMBERS.map((m) => ({ id: m.id, name: displayName(m), legalName: legalName(m) }));
      rows.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
      return json(route, rows);
    }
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
      if (req.method() === 'GET') {
        const rows = [...(state.cr ? [state.cr] : []), ...queue(f).reverse()];
        return json(
          route,
          rows.map((r) => checkRequest(f, r, false))
        );
      }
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
          ? json(route, checkRequest(f, state.cr, true))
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

test('capture 8jr-advance-for-member', async ({ page }) => {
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
  const holder = member(HOLDER_ID);
  if (!holder) throw new Error('no holder');
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);
  await page.goto('/finance/check-requests');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  const advanceBadge = main.locator('span.badge', { hasText: /^Cash advance$/ });
  const advanceBox = main.getByRole('checkbox', { name: 'This is a cash advance', exact: true });
  const payee = main.locator('#payeeName');
  const holderSelect = main.locator('#advanceHolder');
  const route = main.locator('section[aria-labelledby="approval-route-heading"]');
  const raisedLine = main.getByText(
    `Raised by ${TREASURER.display_name} for ${displayName(holder)}, who holds the advance.`,
    { exact: true }
  );
  const heading = main.getByRole('heading', { name: legalName(holder), level: 1 });
  const approveButton = main.getByRole('button', { name: /^Approve/ });
  const denyButton = main.getByRole('button', { name: 'Deny', exact: true });
  const issueButton = main.getByRole('button', { name: 'Issue Check' });
  const timeline = main.getByRole('heading', { name: 'Approval Timeline' });
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');

  await main.getByRole('heading', { name: 'Check Requests', level: 1 }).waitFor();
  await main.getByText('Example Hose Supply Co.').first().waitFor();
  await settle(page);

  await recordShots(page, '8jr-advance-for-member', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('button', { name: 'New Check Request' }).first());
      await main.getByRole('heading', { name: 'New Check Request' }).waitFor();
      await advanceBox.waitFor();
      await settle(page);
    });

    await shot('holder', async () => {
      await expect(advanceBox).not.toBeChecked();
      await expect(payee).toHaveValue('');
      await expect(holderSelect).toHaveCount(0);
      await expect(main.locator('#isAdvance-hint')).toHaveText(FORM_HINT);
      await page.waitForTimeout(500);
      await tap(page, advanceBox);
      await expect(advanceBox).toBeChecked();
      // Until someone else is chosen, the advance is the Treasurer's own.
      await expect(payee).toHaveValue(TREASURER.full_name);
      await expect(holderSelect).toBeVisible();
      await expect(main.locator('#advanceHolder-hint')).toHaveText(HOLDER_HINT);
      await expect(main.locator('#budgetId')).toHaveCount(0);
      // The holders, less the Treasurer, who is offered as "Me".
      await expect(holderSelect.locator('option')).toHaveText([
        'Me',
        'Dana Whitcomb',
        'Morgan Hale',
        'Priya Natarajan',
        'Sam Okafor',
      ]);
      await centre(page, holderSelect);
      await page.waitForTimeout(600);
      await choose(page, holderSelect, HOLDER_ID);
      await expect(holderSelect.locator('option:checked')).toHaveText(displayName(holder));
      await expect(payee).toHaveValue(legalName(holder));
      await expect(main.getByRole('alert')).toHaveCount(0);
      await centre(page, payee);
      await page.waitForTimeout(700);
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
      await purpose.pressSequentially(PURPOSE, { delay: 16 });
      await expect(route).toContainText('Treasurer Approval — waits on Treasurer position');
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
          payeeName: legalName(holder),
          amount: '480.00',
          fiscalYearId: f.fyId,
          purpose: PURPOSE,
          isAdvance: true,
          advanceHolderId: HOLDER_ID,
        },
      ]);
      await heading.waitFor();
      await expect(badge('Draft')).toBeVisible();
      await expect(advanceBadge).toBeVisible();
      await expect(main.getByText(f.requestNumber, { exact: true })).toBeVisible();
      await expect(raisedLine).toBeVisible();
      await expect(field('Amount')).toHaveText('$480.00');
      await expect(field('Payee')).toHaveText(legalName(holder));
      await settle(page);
      await centre(page, heading);
      await page.waitForTimeout(600);
    });

    await shot(
      'submit',
      async () => {
        const submit = main.getByRole('button', { name: 'Submit for Approval' });
        await expect(submit).toBeEnabled();
        await page.waitForTimeout(500);
        await tap(page, submit);
        await expect(toast.filter({ hasText: 'Check request submitted for approval' })).toBeVisible();
        expect(state.submits).toEqual([null]);
        await expect(badge('Pending Approval')).toBeVisible();
        await expect(submit).toHaveCount(0);
        await expect(raisedLine).toBeVisible();
        await page.waitForTimeout(700);
        await centre(page, timeline);
        await expect(main.getByText('Waiting on Treasurer position.')).toBeVisible();
        const refusal = main.getByText(`${RAISER_REFUSAL} You can still deny it.`, { exact: true });
        await expect(refusal).toBeVisible();
        await expect(denyButton).toBeVisible();
        await expect(approveButton).toHaveCount(0);
        await expect(main.getByText('You can approve or deny this step.')).toHaveCount(0);
        await expect(issueButton).toHaveCount(0);
        await centre(page, refusal);
      },
      async () => {
        // The next morning the Fire Chief, as approvals administrator,
        // approved it. Same Treasurer, same page, opened again.
        if (!state.cr) throw new Error('no check request to approve');
        state.cr.status = 'approved';
        state.cr.approvedBy = CHIEF_ID;
        state.cr.approvedAt = f.approvedAt;
        await page.clock.setFixedTime(f.nextMorning);
        await page.reload();
        await heading.waitFor();
        await expect(badge('Approved').first()).toBeVisible();
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
      }
    );

    await shot('approved', async () => {
      await expect(badge('Approved').first()).toBeVisible();
      await expect(advanceBadge).toBeVisible();
      await expect(raisedLine).toBeVisible();
      await expect(field('Approved')).toBeVisible();
      await expect(issueButton).toHaveCount(0);
      await expect(approveButton).toHaveCount(0);
      await expect(denyButton).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Cancel Request' })).toBeVisible();
      await centre(page, heading);
      await page.waitForTimeout(1800);
      await centre(page, timeline);
      await expect(main.getByText('Treasurer Approval', { exact: true })).toBeVisible();
      await expect(main.getByText('Waiting on Treasurer position.')).toHaveCount(0);
      await page.waitForTimeout(1200);
    });
  });

  // The create and the submit, and nothing else.
  expect(state.writes).toEqual([`POST ${CREATE_PATH}`, `POST ${SUBMIT_PATH}`]);
  expect(state.holderReads).toBeGreaterThan(0);
  // The approval route asked about the amount alone, never a budget line.
  expect(state.previews.every((p) => p.startsWith('check_request ') && p.endsWith(' -'))).toBe(true);
  expect([...state.unmocked]).toEqual([]);
});
