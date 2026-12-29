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
 * Short 8JV — "Spending a Restricted Fund", on a phone.
 *
 * The Treasurer (Morgan Ellery, invented; fundraising.manage and finance.view)
 * opens Grants & Fundraising › Campaigns. Turnout Gear Fund is already a
 * restricted fund; Thermal Camera Fund is not. Its card's Mark as restricted
 * fund opens CampaignRestrictionControl's PromptDialog ("Make Thermal Camera
 * Fund a restricted fund", What the donors gave for); Mark as restricted is
 * asserted to PUT /grants/campaigns/<id> with exactly { isRestricted: true,
 * restrictionPurpose }, and the card then reads Restricted fund and "For: …".
 *
 * Off camera, a member holding only finance.request (Dana Whitlock, invented)
 * opens New Purchase Request with the title, description and vendor filled.
 * On camera the Restricted fund picker (FundSelect) offers each open fund with
 * what it has left; Thermal Camera Fund is chosen ("Donors gave this for: …"),
 * and an estimate of $6,850 against the $6,200 it has left brings up the warn
 * rule's warning. The draft autosave is asserted to POST
 * /finance/purchase-requests with exactly createPurchaseRequestPayload's body;
 * Save draft adds nothing, the request page shows the fund and "This is
 * $650.00 more than its restricted fund has left.", and Submit for Approval
 * is asserted to POST …/submit with no body and no query.
 *
 * Off camera again, the Treasurer opens Finance reports › Restricted funds.
 *
 * The stand-in server applies the backend's rules to the invented records
 * below: fund_balances (app/services/restricted_funds.py: received is
 * completed donations only; spent is purchases paid at their actual amount,
 * checks issued and expense lines on paid reports; committed is purchases
 * approved, ordered or received at their estimate, checks approved and lines
 * on approved reports; awaiting approval is submitted or pending_approval, and
 * is not subtracted; available is received less spent and committed); the
 * shortfall a request page reports while undecided (charges_of against
 * fund_balances excluding the request itself); GET /finance/funds (active
 * restricted funds, by name); CampaignUpdate and update_campaign (a restricted
 * fund needs its purpose); PurchaseRequestCreate and create_purchase_request
 * (title 1 to 300 characters, an estimate above zero with two decimals, the
 * department's open year, assert_chargeable on the fund);
 * submit_purchase_request (drafts only; a chain with a step makes it
 * pending_approval); the report's totals across every fund.
 *
 * Asserted: exactly three writes, in order, with their bodies; the dialog's
 * and the form's text; the request page; every figure on the report; no GET
 * left unmocked. The fund rule is the department's default, Warn. Every name
 * and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const TREASURER = {
  ...TEST_USER,
  id: 'member-mellery',
  username: 'mellery',
  email: 'morgan.ellery@example.com',
  first_name: 'Morgan',
  last_name: 'Ellery',
  full_name: 'Morgan Ellery',
  display_name: 'Morgan Ellery',
  permissions: ['fundraising.view', 'fundraising.manage', 'finance.view'],
};
const MEMBER = {
  ...TEST_USER,
  id: 'member-dwhitlock',
  username: 'dwhitlock',
  email: 'dana.whitlock@example.com',
  first_name: 'Dana',
  last_name: 'Whitlock',
  full_name: 'Dana Whitlock',
  display_name: 'Dana Whitlock',
  permissions: ['finance.request'],
};
type Who = 'treasurer' | 'member';
const person = (who: Who) => (who === 'member' ? MEMBER : TREASURER);

// UUID-shaped, as the backend's are.
const THERMAL = 'c0000000-0000-4000-8000-000000000031';
const TURNOUT = 'c0000000-0000-4000-8000-000000000017';
const NEW_PR = 'd0000000-0000-4000-8000-000000000061';
const PURPOSE = 'A thermal imaging camera for Engine 2';
const TITLE = 'Thermal imaging camera for Engine 2';
const DESCRIPTION = 'A handheld thermal camera with a truck charger, for interior attack on Engine 2.';
const VENDOR = 'Example Fire Equipment Co.';

const money = (n: number) => n.toFixed(2);

interface Campaign {
  id: string;
  name: string;
  description: string;
  campaignType: string;
  goalAmount: number;
  status: string;
  isRestricted: boolean;
  restrictionPurpose: string | null;
  active: boolean;
}

interface Donation {
  campaign: string;
  amount: number;
  status: 'completed' | 'pending' | 'failed' | 'refunded' | 'cancelled';
}

interface Purchase {
  id: string;
  number: string;
  fund: string | null;
  title: string;
  description: string | null;
  vendor: string | null;
  estimated: number;
  actual: number | null;
  status: string;
  requestedBy: string;
  created: string;
  updated: string;
}

interface Check {
  fund: string;
  amount: number;
  status: string;
}

interface Line {
  fund: string;
  amount: number;
  reportStatus: string;
}

const state = {
  who: 'treasurer' as Who,
  campaigns: [] as Campaign[],
  donations: [] as Donation[],
  purchases: [] as Purchase[],
  checks: [] as Check[],
  lines: [] as Line[],
  writes: [] as string[],
  campaignPuts: [] as { path: string; body: unknown; who: Who }[],
  creates: [] as { path: string; body: unknown; who: Who }[],
  submits: [] as { path: string; query: Record<string, string>; body: string | null; who: Who }[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-120), 9, 0).toISOString();
  return {
    year,
    now: zoned(today, 10, 0),
    stamp,
    campaignStart: zoneDay(-75).toISOString().slice(0, 10),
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
      createdBy: TREASURER.id,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

function seed(f: Fixtures) {
  state.campaigns = [
    {
      id: THERMAL,
      name: 'Thermal Camera Fund',
      description: 'Raising the cost of a thermal imaging camera for Engine 2.',
      campaignType: 'equipment',
      goalAmount: 9000,
      status: 'active',
      isRestricted: false,
      restrictionPurpose: null,
      active: true,
    },
    {
      id: TURNOUT,
      name: 'Turnout Gear Fund',
      description: 'New turnout gear for the members whose sets reach ten years in service.',
      campaignType: 'equipment',
      goalAmount: 25000,
      status: 'active',
      isRestricted: true,
      restrictionPurpose: 'Replacing turnout gear past its ten-year service life',
      active: true,
    },
  ];
  state.donations = [
    { campaign: THERMAL, amount: 2500, status: 'completed' },
    { campaign: THERMAL, amount: 1800, status: 'completed' },
    { campaign: THERMAL, amount: 1900, status: 'completed' },
    { campaign: THERMAL, amount: 400, status: 'pending' },
    { campaign: THERMAL, amount: 250, status: 'refunded' },
    { campaign: TURNOUT, amount: 10000, status: 'completed' },
    { campaign: TURNOUT, amount: 8400, status: 'completed' },
    { campaign: TURNOUT, amount: 600, status: 'failed' },
  ];
  state.purchases = [
    {
      id: 'd0000000-0000-4000-8000-000000000038',
      number: `PR-${f.year}-0038`,
      fund: TURNOUT,
      title: 'Four sets of turnout gear',
      description: null,
      vendor: 'Example Gear Outfitters',
      estimated: 9800,
      actual: 9600,
      status: 'paid',
      requestedBy: 'u-rokafor',
      created: f.stamp,
      updated: f.stamp,
    },
  ];
  state.checks = [
    { fund: TURNOUT, amount: 4250, status: 'approved' },
    { fund: TURNOUT, amount: 500, status: 'voided' },
  ];
  state.lines = [{ fund: TURNOUT, amount: 1180, reportStatus: 'submitted' }];
}

/** FundraisingService._update_campaign_total: completed donations only. */
const raised = (campaignId: string) =>
  state.donations
    .filter((d) => d.campaign === campaignId && d.status === 'completed')
    .reduce((sum, d) => sum + d.amount, 0);

interface Balance {
  campaignId: string;
  name: string;
  purpose: string | null;
  active: boolean;
  received: number;
  spent: number;
  committed: number;
  awaiting: number;
}

/** restricted_funds.fund_balances, over the records above. */
function balances(exclude?: string): Balance[] {
  const awaiting = ['submitted', 'pending_approval'];
  return state.campaigns
    .filter((c) => c.isRestricted)
    .map((c) => {
      const prs = state.purchases.filter((p) => p.fund === c.id && p.id !== exclude);
      const checks = state.checks.filter((k) => k.fund === c.id);
      const lines = state.lines.filter((l) => l.fund === c.id);
      const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
      return {
        campaignId: c.id,
        name: c.name,
        purpose: c.restrictionPurpose,
        active: c.active,
        received: raised(c.id),
        spent: sum([
          ...prs.filter((p) => p.status === 'paid').map((p) => p.actual ?? p.estimated),
          ...checks.filter((k) => k.status === 'issued').map((k) => k.amount),
          ...lines.filter((l) => l.reportStatus === 'paid').map((l) => l.amount),
        ]),
        committed: sum([
          ...prs.filter((p) => ['approved', 'ordered', 'received'].includes(p.status)).map((p) => p.estimated),
          ...checks.filter((k) => k.status === 'approved').map((k) => k.amount),
          ...lines.filter((l) => l.reportStatus === 'approved').map((l) => l.amount),
        ]),
        awaiting: sum([
          ...prs.filter((p) => awaiting.includes(p.status)).map((p) => p.estimated),
          ...checks.filter((k) => awaiting.includes(k.status)).map((k) => k.amount),
          ...lines.filter((l) => awaiting.includes(l.reportStatus)).map((l) => l.amount),
        ]),
      };
    });
}
const available = (b: Balance) => b.received - b.spent - b.committed;

/** The shortfall the request endpoints report while a request is undecided. */
function shortfall(p: Purchase): string | null {
  if (!p.fund || !['draft', 'submitted', 'pending_approval'].includes(p.status)) return null;
  const fund = balances(p.id).find((b) => b.campaignId === p.fund);
  if (!fund) return null;
  const short = p.estimated - available(fund);
  return short > 0 ? money(short) : null;
}

/** CampaignResponse. */
function campaignRow(f: Fixtures, c: Campaign) {
  return {
    id: c.id,
    organizationId: ORG,
    name: c.name,
    description: c.description,
    campaignType: c.campaignType,
    goalAmount: c.goalAmount,
    currentAmount: raised(c.id),
    startDate: f.campaignStart,
    endDate: null,
    status: c.status,
    publicPageEnabled: false,
    publicShowGoal: false,
    publicShowRaised: false,
    publicShowProgress: false,
    publicDonorDisplay: 'none',
    publicPageUrl: null,
    publicSlug: null,
    heroImageUrl: null,
    thankYouMessage: null,
    allowAnonymous: true,
    minimumDonation: null,
    suggestedAmounts: null,
    isRestricted: c.isRestricted,
    restrictionPurpose: c.restrictionPurpose,
    createdBy: TREASURER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

/** PurchaseRequestResponse; the detail and submit endpoints add the approval steps. */
function requestRow(f: Fixtures, p: Purchase, withSteps: boolean) {
  const fund = state.campaigns.find((c) => c.id === p.fund);
  return {
    id: p.id,
    organizationId: ORG,
    requestNumber: p.number,
    fiscalYearId: f.fy.id,
    budgetId: null,
    functionalClass: null,
    effectiveFunctionalClass: 'program',
    fundCampaignId: p.fund,
    fundName: fund?.name ?? null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    fundShortfall: withSteps ? shortfall(p) : null,
    grantWarnings: [],
    coverBudgetId: null,
    coverBudgetName: null,
    grantPortion: null,
    coverPortion: null,
    coverApproval: null,
    requestedBy: p.requestedBy,
    title: p.title,
    description: p.description,
    vendor: p.vendor,
    estimatedAmount: money(p.estimated),
    actualAmount: p.actual === null ? null : money(p.actual),
    paidDifference: null,
    status: p.status,
    priority: 'medium',
    approvedBy: null,
    approvedAt: null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    approveRefusal: null,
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
    createdAt: p.created,
    updatedAt: p.updated,
    approvalSteps:
      withSteps && p.status === 'pending_approval'
        ? [
            {
              id: 'sr-chief-review',
              chainId: 'ch-purchases',
              stepId: 'st-chief-review',
              entityType: 'purchase_request',
              entityId: p.id,
              status: 'pending',
              assignedTo: null,
              actedBy: null,
              actedAt: null,
              notes: null,
              stepName: 'Chief review',
              stepOrder: 1,
              createdAt: p.updated,
              assigneeLabel: 'Fire Chief position',
              canAct: false,
              requiresOverride: false,
            },
          ]
        : [],
  };
}

type Outcome = { status: number; body: unknown };
const invalid = (field: string, msg: string): Outcome => ({
  status: 422,
  body: { detail: [{ loc: ['body', field], msg }] },
});

/** CampaignUpdate, then FundraisingService.update_campaign. */
function updateCampaign(f: Fixtures, id: string, body: Record<string, unknown>): Outcome {
  const c = state.campaigns.find((x) => x.id === id && x.active);
  if (!c) return { status: 404, body: { detail: 'Campaign not found' } };
  const purpose = body.restrictionPurpose;
  if (typeof purpose === 'string' && purpose.length > 2000) {
    return invalid('restrictionPurpose', 'String should have at most 2000 characters');
  }
  const next = { ...c };
  if (typeof body.isRestricted === 'boolean') next.isRestricted = body.isRestricted;
  if ('restrictionPurpose' in body) next.restrictionPurpose = (purpose as string | null) ?? null;
  if (typeof body.status === 'string') next.status = body.status;
  // Unmarking a fund that payments are charged to is refused; nothing here unmarks.
  if (next.isRestricted && !(next.restrictionPurpose ?? '').trim()) {
    return { status: 400, body: { detail: 'A restricted fund needs the purpose it is for.' } };
  }
  Object.assign(c, next);
  return { status: 200, body: campaignRow(f, c) };
}

/** PurchaseRequestCreate, then FinanceService.create_purchase_request. */
function createRequest(f: Fixtures, body: Record<string, unknown>): Outcome {
  const title = body.title;
  if (typeof title !== 'string' || title.length < 1 || title.length > 300) {
    return invalid('title', 'String should have 1 to 300 characters');
  }
  const raw = String(body.estimatedAmount ?? '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
    return invalid('estimated_amount', 'Input should be greater than 0');
  }
  if (body.fiscalYearId !== f.fy.id) return { status: 400, body: { detail: 'Invalid Fiscal Year' } };
  const fund = body.fundCampaignId;
  if (fund !== undefined && fund !== null) {
    // assert_chargeable: an active restricted fund of this department.
    const c = state.campaigns.find((x) => x.id === fund && x.isRestricted && x.active);
    if (!c) {
      return { status: 400, body: { detail: "That fund is not one of this department's active restricted funds." } };
    }
  }
  const p: Purchase = {
    id: NEW_PR,
    number: `PR-${f.year}-0061`,
    fund: (fund as string | undefined) ?? null,
    title,
    description: (body.description as string | undefined) ?? null,
    vendor: (body.vendor as string | undefined) ?? null,
    estimated: Number(raw),
    actual: null,
    status: 'draft',
    requestedBy: MEMBER.id,
    created: f.now.toISOString(),
    updated: f.now.toISOString(),
  };
  state.purchases.push(p);
  return { status: 201, body: requestRow(f, p, false) };
}

/** get_purchase_request, scoped as _requester_scope scopes it. */
function visible(id: string): Purchase | undefined {
  const p = state.purchases.find((x) => x.id === id);
  if (!p) return undefined;
  return state.who === 'treasurer' || p.requestedBy === person(state.who).id ? p : undefined;
}

/** FinanceService.submit_purchase_request; the department's chain has one step. */
function submitRequest(f: Fixtures, id: string): Outcome {
  const p = visible(id);
  if (!p) return { status: 404, body: { detail: 'Purchase request not found' } };
  if (p.status !== 'draft') return { status: 400, body: { detail: 'Only draft requests can be submitted' } };
  p.status = 'pending_approval';
  p.updated = f.now.toISOString();
  return { status: 200, body: requestRow(f, p, true) };
}

function report() {
  const funds = balances()
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    .map((b) => ({
      campaignId: b.campaignId,
      name: b.name,
      purpose: b.purpose,
      active: b.active,
      received: money(b.received),
      spent: money(b.spent),
      committed: money(b.committed),
      awaitingApproval: money(b.awaiting),
      available: money(available(b)),
    }));
  const total = (key: 'received' | 'spent' | 'committed' | 'awaitingApproval' | 'available') =>
    money(funds.reduce((sum, row) => sum + Number(row[key]), 0));
  return {
    funds,
    received: total('received'),
    spent: total('spent'),
    committed: total('committed'),
    awaitingApproval: total('awaitingApproval'),
    available: total('available'),
  };
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance or grants request no route
  // below answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance') || url.pathname.startsWith('/api/v1/grants'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, person(state.who)));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants', 'finance'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/grants/public-names/waiting', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  await page.route('**/api/v1/finance/settings', (route) =>
    json(route, {
      dualApprovalThreshold: null,
      dualApprovalThresholds: [],
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'off',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      mileageRate: null,
      advanceReturnMethod: 'fixed_date',
    })
  );
  // list_restricted_funds: the active restricted funds, by name, with what each has left.
  await page.route('**/api/v1/finance/funds', (route) =>
    json(
      route,
      balances()
        .filter((b) => b.active)
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
        .map((b) => ({ campaignId: b.campaignId, name: b.name, purpose: b.purpose, available: money(available(b)) }))
    )
  );
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fy.id, name: f.fy.name, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    const year = new URL(route.request().url()).searchParams.get('fiscal_year_id');
    if (year !== f.fy.id) return json(route, []);
    return json(route, [
      { id: 'b0000000-0000-4000-8000-000000000009', label: 'Equipment', amountRemaining: null, categoryActive: true },
    ]);
  });
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) =>
    json(route, {
      chainName: 'Purchases',
      manual: false,
      steps: [
        {
          name: 'Chief review',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Fire Chief position',
          autoApproved: false,
        },
      ],
      secondApproverRequired: false,
    })
  );
  await page.route('**/api/v1/finance/reports/fund-balances**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('format') === 'csv') return route.fallback();
    return json(route, report());
  });

  await page.route(
    (url) => url.pathname === '/api/v1/grants/campaigns' || url.pathname.startsWith('/api/v1/grants/campaigns/'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const id = url.pathname.slice('/api/v1/grants/campaigns'.length).replace(/^\//, '');
      if (id === '' && req.method() === 'GET') {
        return json(
          route,
          state.campaigns.filter((c) => c.active).map((c) => campaignRow(f, c))
        );
      }
      if (id && !id.includes('/') && req.method() === 'PUT') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.campaignPuts.push({ path: url.pathname, body, who: state.who });
        const out = updateCampaign(f, id, body);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );

  await page.route(
    (url) =>
      url.pathname === '/api/v1/finance/purchase-requests' ||
      url.pathname.startsWith('/api/v1/finance/purchase-requests/'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const [id = '', action] = url.pathname
        .slice('/api/v1/finance/purchase-requests'.length)
        .replace(/^\//, '')
        .split('/');
      if (id === '' && req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.creates.push({ path: url.pathname, body, who: state.who });
        const out = createRequest(f, body);
        return json(route, out.body, out.status);
      }
      if (id && action === undefined && req.method() === 'GET') {
        const p = visible(id);
        return p ? json(route, requestRow(f, p, true)) : json(route, { detail: 'Purchase request not found' }, 404);
      }
      if (id && action === 'submit' && req.method() === 'POST') {
        state.submits.push({
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          body: req.postData(),
          who: state.who,
        });
        const out = submitRequest(f, id);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jv-restricted-fund', async ({ page }) => {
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
  seed(f);

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const card = (name: string) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const thermal = card('Thermal Camera Fund');
  const turnout = card('Turnout Gear Fund');
  const dialog = page.getByRole('dialog');
  const formHeading = main.getByRole('heading', { name: 'New Purchase Request', level: 1 });
  const fund = main.locator('#fundCampaignId');
  const amount = main.locator('#pr-estimatedAmount');
  const heading = main.getByRole('heading', { name: TITLE, level: 1 });
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');
  const badge = (label: string) =>
    heading.locator('xpath=following-sibling::span[1]').filter({ hasText: new RegExp(`^${label}$`) });
  const warning =
    'This is $650.00 more than the fund has left. It can still be approved, and the approvers will see the shortfall.';
  const notice = main.getByText('This is $650.00 more than its restricted fund has left.', { exact: true });
  const row = (name: string) => main.getByRole('row').filter({ hasText: name });
  const cell = (name: string, label: string) => row(name).locator(`td[data-label="${label}"]`);

  // Off camera, the member's form and the report once, so the dev server has
  // built their code before the shots reach them; then the Treasurer's campaigns.
  state.who = 'member';
  await page.goto('/finance/purchase-requests/new');
  await formHeading.waitFor();
  state.who = 'treasurer';
  await page.goto('/finance/reports?report=fund-balances');
  await main.getByRole('heading', { name: 'Restricted funds' }).waitFor();
  await page.goto('/grants/campaigns');
  await thermal.waitFor();
  await turnout.waitFor();
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8jv-restricted-fund', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Fundraising Campaigns' })).toBeVisible();
      await expect(thermal.getByText('$6,200', { exact: true })).toBeVisible();
      await expect(thermal.getByText('Restricted fund', { exact: true })).toHaveCount(0);
      await expect(turnout.getByText('Restricted fund', { exact: true })).toBeVisible();
      await page.waitForTimeout(900);
      const mark = thermal.getByRole('button', { name: 'Mark as restricted fund' });
      await centre(page, mark);
      await page.waitForTimeout(700);
      await tap(page, mark);
      await expect(dialog).toContainText('Make Thermal Camera Fund a restricted fund');
      await expect(dialog).toContainText(
        'Donations to it can then be spent only on what the donors gave for. Finance requests can be charged to it, and its balance shows on the Restricted funds report.'
      );
      await page.waitForTimeout(400);
    });

    await shot(
      'purpose',
      async () => {
        const box = dialog.getByRole('textbox', { name: /What the donors gave for/ });
        await tap(page, box);
        await box.pressSequentially(PURPOSE, { delay: 15 });
        expect(state.campaignPuts).toEqual([]);
        await tap(page, dialog.getByRole('button', { name: 'Mark as restricted', exact: true }));
        await expect.poll(() => state.campaignPuts.length).toBe(1);
        expect(state.campaignPuts).toEqual([
          {
            path: `/api/v1/grants/campaigns/${THERMAL}`,
            who: 'treasurer',
            body: { isRestricted: true, restrictionPurpose: PURPOSE },
          },
        ]);
        await expect(toast.filter({ hasText: 'Campaign is now a restricted fund' })).toBeVisible();
        await expect(dialog).toBeHidden();
        await expect(thermal.getByText('Restricted fund', { exact: true })).toBeVisible();
        await expect(thermal.getByText(`For: ${PURPOSE}`, { exact: true })).toBeVisible();
        await expect(thermal.getByRole('button', { name: 'Make unrestricted' })).toBeVisible();
      },
      async () => {
        // The member's phone: a new purchase request for the camera, its words
        // already typed. No amount yet, so nothing has been saved.
        state.who = 'member';
        await page.goto('/finance/purchase-requests/new');
        await formHeading.waitFor();
        await expect(main.locator('#pr-fiscalYearId')).toHaveValue(f.fy.id);
        await main.locator('#pr-title').fill(TITLE);
        await main.locator('#pr-description').fill(DESCRIPTION);
        await main.locator('#pr-vendor').fill(VENDOR);
        await expect(main.getByText('Add a title and an amount to start saving a draft.')).toBeVisible();
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
        expect(state.creates).toEqual([]);
      }
    );

    await shot('picker', async () => {
      await expect(fund.locator('option')).toHaveText([
        'Not paid from a restricted fund',
        'Thermal Camera Fund — $6,200.00 left',
        'Turnout Gear Fund — $4,550.00 left',
      ]);
      await centre(page, fund);
      await page.waitForTimeout(900);
      await choose(page, fund, THERMAL);
      await expect(fund.locator('option:checked')).toHaveText('Thermal Camera Fund — $6,200.00 left');
      await expect(main.getByText(`Donors gave this for: ${PURPOSE}`, { exact: true })).toBeVisible();
      await expect(main.getByText(warning)).toHaveCount(0);
      await page.waitForTimeout(400);
    });

    await shot('warn', async () => {
      await centre(page, amount);
      await tap(page, amount);
      // A new form's amount holds 0; the member clears it before typing.
      await amount.fill('');
      await amount.pressSequentially('6850', { delay: 140 });
      await expect(amount).toHaveValue('6850');
      await expect(main.getByText(warning, { exact: true })).toBeVisible();
      await centre(page, main.getByText(warning, { exact: true }));
      // The draft autosaves 1.5 s after the last keystroke: one create, with
      // createPurchaseRequestPayload's body and no blank field in it.
      await expect.poll(() => state.creates.length, { timeout: 8000 }).toBe(1);
      expect(state.creates).toEqual([
        {
          path: '/api/v1/finance/purchase-requests',
          who: 'member',
          body: {
            title: TITLE,
            estimatedAmount: '6850.00',
            priority: 'medium',
            fiscalYearId: f.fy.id,
            description: DESCRIPTION,
            vendor: VENDOR,
            fundCampaignId: THERMAL,
          },
        },
      ]);
      await expect(main.getByText(/^Draft saved at 10:00\sAM$/)).toBeVisible();
    });

    await shot(
      'submit',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Save draft' }));
        await expect(toast.filter({ hasText: 'Purchase request saved as a draft' })).toBeVisible();
        await heading.waitFor();
        // Save draft flushed nothing new: the autosave already held it.
        expect(state.writes).toEqual([
          `PUT /api/v1/grants/campaigns/${THERMAL}`,
          'POST /api/v1/finance/purchase-requests',
        ]);
        await expect(badge('Draft')).toBeVisible();
        await expect(field('Restricted fund')).toHaveText('Thermal Camera Fund');
        await expect(notice).toBeVisible();
        expect(state.submits).toEqual([]);
        await tap(page, main.getByRole('button', { name: 'Submit for Approval', exact: true }));
        await expect(toast.filter({ hasText: 'Purchase request submitted for approval' })).toBeVisible();
        expect(state.submits).toEqual([
          { path: `/api/v1/finance/purchase-requests/${NEW_PR}/submit`, query: {}, body: null, who: 'member' },
        ]);
        await expect(badge('Pending Approval')).toBeVisible();
        await expect(notice).toBeVisible();
        await centre(page, notice);
      },
      async () => {
        // The Treasurer's phone, on the report.
        state.who = 'treasurer';
        await page.goto('/finance/reports?report=fund-balances');
        await main.getByRole('heading', { name: 'Restricted funds' }).waitFor();
        await row('Thermal Camera Fund').first().waitFor();
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
      }
    );

    await shot('report', async () => {
      await expect(main.getByRole('tab', { name: 'Restricted funds', selected: true })).toBeVisible();
      await expect(cell('Thermal Camera Fund', 'Received')).toHaveText('$6,200.00');
      await expect(cell('Thermal Camera Fund', 'Spent')).toHaveText('$0.00');
      await expect(cell('Thermal Camera Fund', 'Committed')).toHaveText('$0.00');
      await expect(cell('Thermal Camera Fund', 'Available')).toHaveText('$6,200.00');
      await expect(cell('Thermal Camera Fund', 'Awaiting approval')).toHaveText('$6,850.00');
      await expect(row('Thermal Camera Fund')).toContainText(PURPOSE);
      await page.waitForTimeout(600);
      await centre(page, cell('Thermal Camera Fund', 'Spent'));
      await page.waitForTimeout(900);
    });

    await shot('figures', async () => {
      await expect(cell('Turnout Gear Fund', 'Received')).toHaveText('$18,400.00');
      await expect(cell('Turnout Gear Fund', 'Spent')).toHaveText('$9,600.00');
      await expect(cell('Turnout Gear Fund', 'Committed')).toHaveText('$4,250.00');
      await expect(cell('Turnout Gear Fund', 'Available')).toHaveText('$4,550.00');
      await expect(cell('Turnout Gear Fund', 'Awaiting approval')).toHaveText('$1,180.00');
      const totals = main.locator('tfoot tr');
      await expect(totals.locator('td[data-label="Received"]')).toHaveText('$24,600.00');
      await expect(totals.locator('td[data-label="Available"]')).toHaveText('$10,750.00');
      await expect(totals.locator('td[data-label="Awaiting approval"]')).toHaveText('$8,030.00');
      await centre(page, cell('Turnout Gear Fund', 'Committed'));
      await page.waitForTimeout(1500);
    });
  });

  // The Treasurer's mark, the member's autosave and submit, and nothing else.
  expect(state.writes).toEqual([
    `PUT /api/v1/grants/campaigns/${THERMAL}`,
    'POST /api/v1/finance/purchase-requests',
    `POST /api/v1/finance/purchase-requests/${NEW_PR}/submit`,
  ]);
  expect(state.campaigns.find((c) => c.id === THERMAL)?.isRestricted).toBe(true);
  expect(state.purchases.find((p) => p.id === NEW_PR)?.status).toBe('pending_approval');
  expect([...state.unmocked]).toEqual([]);
});
