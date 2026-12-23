import { expect, test, type Page, type Route } from '@playwright/test';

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
 * Short 8JZ — "Charging a Request to a Grant", on a phone.
 *
 * A member holding only finance.request (Dana Whitlock, invented) is on New
 * Purchase Request with the title, description and vendor typed and the
 * Equipment budget line chosen, off camera. On camera Paid from grant
 * (GrantLineSelect) offers the department's open grants by name: the stand-in
 * GET /finance/grant-lines applies chargeable_grant_lines, so of five grants
 * the Awarded, Active and Reporting ones are listed (sorted by title, lines by
 * sort order, no amounts) and the Closed and Draft ones are not. Choosing
 * Lakeshore Equipment Grant shows Grant budget line on Choose a line. The
 * amount is typed; Save draft is refused with GRANT_LINE_REQUIRED on the line
 * select, and nothing is sent (the autosave is held while a grant has no
 * line). Choosing Thermal imaging cameras (Equipment) clears and hides Budget
 * and Restricted fund; the cover picker's shortfall check is asserted to POST
 * exactly { amount: "8400.00" } (answered not short), and the autosave to POST
 * /finance/purchase-requests with exactly createPurchaseRequestPayload's body,
 * the grant line and no budget line. Save draft sends nothing more and the
 * request page shows "Paid from grant" with the grant and the line.
 *
 * Off camera the request is approved through its chain (no write from this
 * page; the stand-in does what final approval does, adjust_reserved: the line's
 * reserved rises by the estimate and remaining falls by it), and a grant
 * officer (Jordan Pike, invented; fundraising.view) opens the grant's Budget
 * tab: the line's Reserved and Remaining, and nothing spent.
 *
 * The stand-in server applies: PurchaseRequestCreate (title 1 to 300
 * characters, an estimate above zero with two decimals, _one_charge_target and
 * _cover_needs_grant_line) and create_purchase_request (the open year,
 * assert_grant_line_chargeable: the line in this department and its grant
 * Awarded, Active or Reporting); the shortfall check (available_for: the lesser
 * of the line's remaining and the award's balance). Every name and amount is
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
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
const OFFICER = {
  ...TEST_USER,
  id: 'member-jpike',
  username: 'jpike',
  email: 'jordan.pike@example.com',
  first_name: 'Jordan',
  last_name: 'Pike',
  full_name: 'Jordan Pike',
  display_name: 'Jordan Pike',
  permissions: ['fundraising.view'],
};
type Who = 'member' | 'officer';
const person = (who: Who) => (who === 'officer' ? OFFICER : MEMBER);

// UUID-shaped, as the backend's are.
const LAKESHORE = 'a0000000-0000-4000-8000-000000000101';
const COUNTY = 'a0000000-0000-4000-8000-000000000102';
const STATION = 'a0000000-0000-4000-8000-000000000103';
const RIDGEVIEW = 'a0000000-0000-4000-8000-000000000104';
const WILDLAND = 'a0000000-0000-4000-8000-000000000105';
const CAMERAS_LINE = 'b1000000-0000-4000-8000-000000000111';
const TRAINING_LINE = 'b1000000-0000-4000-8000-000000000112';
const BUDGET_LINE = 'b0000000-0000-4000-8000-000000000009';
const FUND = 'c0000000-0000-4000-8000-000000000017';
const NEW_PR = 'd0000000-0000-4000-8000-000000000072';

const TITLE = 'Two thermal imaging cameras';
const DESCRIPTION = 'Handheld thermal cameras with truck chargers, for Engines 1 and 2.';
const VENDOR = 'Example Fire Equipment Co.';
const AMOUNT = 8400;
const LINE_REQUIRED = "Choose the grant's budget line, or choose Not paid from a grant";

const money = (n: number) => n.toFixed(2);

interface Line {
  id: string;
  grant: string;
  category: string;
  description: string;
  sortOrder: number;
  budgeted: number;
  spent: number;
  committed: number;
}

interface Grant {
  id: string;
  title: string;
  status: string;
  awarded: number | null;
}

interface Purchase {
  id: string;
  number: string;
  line: string | null;
  title: string;
  description: string | null;
  vendor: string | null;
  estimated: number;
  status: string;
  created: string;
  updated: string;
}

const state = {
  who: 'member' as Who,
  grants: [] as Grant[],
  lines: [] as Line[],
  purchases: [] as Purchase[],
  writes: [] as string[],
  creates: [] as { body: unknown; who: Who }[],
  checks: [] as { path: string; body: unknown; who: Who }[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-90), 9, 0).toISOString();
  return {
    year,
    now: zoned(today, 10, 0),
    stamp,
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
      createdBy: OFFICER.id,
      createdAt: stamp,
      updatedAt: stamp,
    },
    awardDate: dayKey(zoneDay(-60)),
    startDate: dayKey(zoneDay(-55)),
    endDate: dayKey(zoneDay(300)),
    deadline: dayKey(zoneDay(-120)),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

function seed() {
  state.grants = [
    { id: LAKESHORE, title: 'Lakeshore Equipment Grant', status: 'awarded', awarded: 30000 },
    { id: COUNTY, title: 'County Rescue Tools Grant', status: 'active', awarded: 18000 },
    { id: STATION, title: 'Station Safety Grant', status: 'reporting', awarded: 4000 },
    { id: RIDGEVIEW, title: 'Ridgeview Water Rescue Grant', status: 'closed', awarded: 12000 },
    { id: WILDLAND, title: 'Wildland Gear Grant', status: 'draft', awarded: null },
  ];
  const line = (
    id: string,
    grant: string,
    sortOrder: number,
    category: string,
    description: string,
    budgeted: number
  ) => ({
    id,
    grant,
    category,
    description,
    sortOrder,
    budgeted,
    spent: 0,
    committed: 0,
  });
  state.lines = [
    line(TRAINING_LINE, LAKESHORE, 1, 'training', 'Camera operator training', 6000),
    line(CAMERAS_LINE, LAKESHORE, 0, 'equipment', 'Thermal imaging cameras', 24000),
    line('b1000000-0000-4000-8000-000000000121', COUNTY, 0, 'equipment', 'Hydraulic rescue tools', 18000),
    line('b1000000-0000-4000-8000-000000000131', STATION, 0, 'supplies', 'Smoke alarms for residents', 4000),
    line('b1000000-0000-4000-8000-000000000141', RIDGEVIEW, 0, 'equipment', 'Rescue boat and motor', 12000),
    line('b1000000-0000-4000-8000-000000000151', WILDLAND, 0, 'equipment', 'Wildland packs', 8000),
  ];
  state.purchases = [];
}

const OPEN = ['awarded', 'active', 'reporting'];
const remaining = (l: Line) => l.budgeted - l.spent - l.committed;

/** chargeable_grant_lines: open grants by title, their lines by sort order, names only. */
function chargeable() {
  return state.grants
    .filter((g) => OPEN.includes(g.status))
    .sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()))
    .map((g) => ({
      grantId: g.id,
      grantTitle: g.title,
      lines: state.lines
        .filter((l) => l.grant === g.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((l) => ({ id: l.id, name: l.description, category: l.category })),
    }));
}

/** available_for: the lesser of the line's remaining and the award's balance, floored at zero. */
function availableFor(lineId: string): number {
  const l = state.lines.find((x) => x.id === lineId);
  const g = state.grants.find((x) => x.id === l?.grant);
  if (!l || !g) return 0;
  let available = remaining(l);
  if (g.awarded !== null) {
    const used = state.lines.filter((x) => x.grant === g.id).reduce((sum, x) => sum + x.spent + x.committed, 0);
    available = Math.min(available, g.awarded - used);
  }
  return Math.max(0, available);
}

/** PurchaseRequestResponse; the detail endpoint adds the approval steps (none on a draft). */
function requestRow(f: Fixtures, p: Purchase) {
  const l = state.lines.find((x) => x.id === p.line);
  const g = state.grants.find((x) => x.id === l?.grant);
  return {
    id: p.id,
    organizationId: ORG,
    requestNumber: p.number,
    fiscalYearId: f.fy.id,
    budgetId: null,
    functionalClass: null,
    effectiveFunctionalClass: 'program',
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: p.line,
    grantTitle: g?.title ?? null,
    grantLineName: l?.description ?? null,
    fundShortfall: null,
    grantWarnings: [],
    coverBudgetId: null,
    coverBudgetName: null,
    grantPortion: null,
    coverPortion: null,
    coverApproval: null,
    requestedBy: MEMBER.id,
    title: p.title,
    description: p.description,
    vendor: p.vendor,
    estimatedAmount: money(p.estimated),
    actualAmount: null,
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
    approvalSteps: [],
  };
}

type Outcome = { status: number; body: unknown };
const invalid = (field: string, msg: string): Outcome => ({
  status: 422,
  body: { detail: [{ loc: ['body', field], msg }] },
});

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
  const lineId = body.grantBudgetItemId;
  // _one_charge_target and _cover_needs_grant_line.
  if (lineId && body.budgetId) {
    return invalid('grant_budget_item_id', 'Value error, Charge a grant line or a department budget line, not both');
  }
  if (lineId && body.fundCampaignId) {
    return invalid('grant_budget_item_id', 'Value error, Charge a grant line or a restricted fund, not both');
  }
  if (body.coverBudgetId && !lineId) {
    return invalid('cover_budget_id', 'Value error, A second account only covers a grant line.');
  }
  if (body.fiscalYearId !== f.fy.id) return { status: 400, body: { detail: 'Invalid Fiscal Year' } };
  if (typeof lineId === 'string') {
    // assert_grant_line_chargeable.
    const l = state.lines.find((x) => x.id === lineId);
    const g = state.grants.find((x) => x.id === l?.grant);
    if (!l || !g) return { status: 400, body: { detail: 'Grant line not found' } };
    if (!OPEN.includes(g.status)) {
      return { status: 400, body: { detail: `${g.title} is ${g.status} and cannot take new charges` } };
    }
  }
  const p: Purchase = {
    id: NEW_PR,
    number: `PR-${f.year}-0072`,
    line: (lineId as string | undefined) ?? null,
    title,
    description: (body.description as string | undefined) ?? null,
    vendor: (body.vendor as string | undefined) ?? null,
    estimated: Number(raw),
    status: 'draft',
    created: f.now.toISOString(),
    updated: f.now.toISOString(),
  };
  state.purchases.push(p);
  return { status: 201, body: requestRow(f, p) };
}

/** GrantApplicationDetailResponse for the officer's Budget tab. */
function grantDetail(f: Fixtures, g: Grant) {
  const lines = state.lines
    .filter((l) => l.grant === g.id)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((l) => ({
      id: l.id,
      applicationId: g.id,
      category: l.category,
      description: l.description,
      amountBudgeted: money(l.budgeted),
      amountSpent: money(l.spent),
      amountCommitted: money(l.committed),
      amountRemaining: money(remaining(l)),
      overspentBy: l.spent > l.budgeted ? money(l.spent - l.budgeted) : null,
      federalShare: null,
      localMatch: null,
      notes: null,
      sortOrder: l.sortOrder,
      qbAccountName: null,
      qbOffsetAccountName: null,
      functionalClass: null,
      createdAt: f.stamp,
      updatedAt: f.stamp,
    }));
  return {
    id: g.id,
    organizationId: ORG,
    opportunityId: null,
    grantProgramName: g.title,
    grantAgency: 'Lakeshore Community Foundation',
    applicationStatus: g.status,
    amountRequested: money(g.awarded ?? 0),
    amountAwarded: g.awarded === null ? null : money(g.awarded),
    matchAmount: null,
    matchSource: null,
    applicationDeadline: f.deadline,
    submittedDate: f.deadline,
    awardDate: f.awardDate,
    grantStartDate: f.startDate,
    grantEndDate: f.endDate,
    projectDescription: 'Thermal imaging cameras for both engines, and training to use them.',
    narrativeSummary: null,
    budgetSummary: null,
    keyContacts: null,
    federalAwardId: null,
    nfirsCompliant: null,
    performancePeriodMonths: 12,
    reportingFrequency: 'annual',
    nextReportDue: null,
    finalReportDue: null,
    assignedTo: null,
    priority: 'medium',
    linkedCampaignId: null,
    notes: null,
    createdBy: OFFICER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
    budgetItems: lines,
    expenditures: [],
    complianceTasks: [],
    grantNotes: [],
    allowedNextStatuses: [],
    totalExpended: '0.00',
    overspentBy: null,
  };
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance or grants GET no route below
  // answered would otherwise get the signIn fixtures.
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
  // The grant page names assignees from the roster.
  await page.route('**/api/v1/users', (route) =>
    json(
      route,
      [MEMBER, OFFICER].map((u) => ({
        id: u.id,
        username: u.username,
        email: u.email,
        first_name: u.first_name,
        last_name: u.last_name,
        status: 'active',
      }))
    )
  );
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
  await page.route('**/api/v1/finance/funds', (route) =>
    json(route, [
      {
        campaignId: FUND,
        name: 'Turnout Gear Fund',
        purpose: 'Replacing turnout gear past its ten-year service life',
        available: '4550.00',
      },
    ])
  );
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, chargeable()));
  await page.route(
    (url) => /^\/api\/v1\/finance\/grant-lines\/[^/]+\/shortfall-check$/.test(url.pathname),
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const url = new URL(req.url());
      const body = req.postDataJSON() as { amount?: string };
      state.checks.push({ path: url.pathname, body, who: state.who });
      const lineId = url.pathname.split('/')[5] ?? '';
      if (!state.lines.some((l) => l.id === lineId)) return json(route, { detail: 'Grant line not found' }, 404);
      return json(route, { short: Number(body.amount) > availableFor(lineId) });
    }
  );
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fy.id, name: f.fy.name, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    const year = new URL(route.request().url()).searchParams.get('fiscal_year_id');
    if (year !== f.fy.id) return json(route, []);
    return json(route, [{ id: BUDGET_LINE, label: 'Equipment', amountRemaining: null, categoryActive: true }]);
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
        state.creates.push({ body, who: state.who });
        const out = createRequest(f, body);
        return json(route, out.body, out.status);
      }
      if (id && action === undefined && req.method() === 'GET') {
        const p = state.purchases.find((x) => x.id === id);
        return p ? json(route, requestRow(f, p)) : json(route, { detail: 'Purchase request not found' }, 404);
      }
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/grants/applications/'),
    (route) => {
      const req = route.request();
      const id = new URL(req.url()).pathname.slice('/api/v1/grants/applications/'.length);
      const g = state.grants.find((x) => x.id === id);
      if (req.method() !== 'GET' || !g) return route.fallback();
      return json(route, grantDetail(f, g));
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jz-charge-to-grant', async ({ page }) => {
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
  seed();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const formHeading = main.getByRole('heading', { name: 'New Purchase Request', level: 1 });
  const grant = main.locator('#pr-grantBudgetItemId');
  const line = main.locator('#pr-grantBudgetItemId-line');
  const budget = main.locator('#pr-budgetId');
  const fund = main.locator('#fundCampaignId');
  const amount = main.locator('#pr-estimatedAmount');
  const heading = main.getByRole('heading', { name: TITLE, level: 1 });
  const refusal = main.getByText(LINE_REQUIRED, { exact: true });

  // Off camera, the grant page once, so the dev server has built its code
  // before the last shot reaches it; then the member's form, partly filled.
  state.who = 'officer';
  await page.goto(`/grants/applications/${LAKESHORE}`);
  await main.getByRole('heading', { name: 'Lakeshore Equipment Grant', exact: true }).waitFor();
  state.who = 'member';
  await page.goto('/finance/purchase-requests/new');
  await formHeading.waitFor();
  await expect(main.locator('#pr-fiscalYearId')).toHaveValue(f.fy.id);
  await main.locator('#pr-title').fill(TITLE);
  await main.locator('#pr-description').fill(DESCRIPTION);
  await main.locator('#pr-vendor').fill(VENDOR);
  await expect(budget.locator('option')).toHaveText(['No budget linked', 'Equipment']);
  await budget.selectOption(BUDGET_LINE);
  await expect(main.getByText('Add a title and an amount to start saving a draft.')).toBeVisible();
  await settle(page);
  // Open on the page's heading, with no box focused.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await formHeading.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8jz-charge-to-grant', async (shot) => {
    await shot('hook', async () => {
      await expect(main.locator('#pr-title')).toHaveValue(TITLE);
      await page.waitForTimeout(1200);
      await centre(page, grant);
      await expect(grant.locator('option:checked')).toHaveText('Not paid from a grant');
      await expect(budget).toBeVisible();
      await expect(budget.locator('option:checked')).toHaveText('Equipment');
      await expect(fund).toBeVisible();
      await expect(line).toHaveCount(0);
      await page.waitForTimeout(600);
    });

    await shot('grant', async () => {
      // Awarded, Active and Reporting, by title; the Closed and Draft grants are not offered.
      await expect(grant.locator('option')).toHaveText([
        'Not paid from a grant',
        'County Rescue Tools Grant',
        'Lakeshore Equipment Grant',
        'Station Safety Grant',
      ]);
      await expect(grant).not.toContainText('$');
      await choose(page, grant, LAKESHORE);
      await expect(grant.locator('option:checked')).toHaveText('Lakeshore Equipment Grant');
      await expect(line).toBeVisible();
      await expect(line.locator('option')).toHaveText([
        'Choose a line',
        'Thermal imaging cameras (Equipment)',
        'Camera operator training (Training)',
      ]);
      await expect(line.locator('option:checked')).toHaveText('Choose a line');
      await centre(page, line);
      await page.waitForTimeout(500);
    });

    await shot('refuse', async () => {
      await centre(page, amount);
      await tap(page, amount);
      // A new form's amount holds 0; the member clears it before typing.
      await amount.fill('');
      await amount.pressSequentially(String(AMOUNT), { delay: 140 });
      await expect(amount).toHaveValue(String(AMOUNT));
      const save = main.getByRole('button', { name: 'Save draft' });
      await centre(page, save);
      await tap(page, save);
      await expect(refusal).toBeVisible();
      await expect(line).toBeFocused();
      await centre(page, refusal);
      // The autosave holds while a grant has no line, and the save sent nothing.
      await page.waitForTimeout(2000);
      expect(state.writes).toEqual([]);
    });

    await shot('line', async () => {
      await choose(page, line, CAMERAS_LINE);
      await expect(line.locator('option:checked')).toHaveText('Thermal imaging cameras (Equipment)');
      await expect(refusal).toHaveCount(0);
      // The grant line is the whole charge: Budget and Restricted fund go.
      await expect(budget).toHaveCount(0);
      await expect(fund).toHaveCount(0);
      await centre(page, line);
      // The cover picker asks whether the line is short (it is not), and the
      // draft autosaves 1.5 s after the change: createPurchaseRequestPayload's
      // body, the grant line and no budget line.
      await expect.poll(() => state.creates.length, { timeout: 8000 }).toBe(1);
      expect(state.checks).toEqual([
        {
          path: `/api/v1/finance/grant-lines/${CAMERAS_LINE}/shortfall-check`,
          body: { amount: '8400.00' },
          who: 'member',
        },
      ]);
      expect(state.creates).toEqual([
        {
          who: 'member',
          body: {
            title: TITLE,
            estimatedAmount: '8400.00',
            priority: 'medium',
            fiscalYearId: f.fy.id,
            description: DESCRIPTION,
            vendor: VENDOR,
            grantBudgetItemId: CAMERAS_LINE,
          },
        },
      ]);
      await expect(main.getByText(/^Draft saved at 10:00\sAM$/)).toBeVisible();
      await expect(main.getByText(/more than this grant line has left/)).toHaveCount(0);
    });

    await shot(
      'save',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Save draft' }));
        await expect(toast.filter({ hasText: 'Purchase request saved as a draft' })).toBeVisible();
        await heading.waitFor();
        // Save draft flushed nothing new: the autosave already held it.
        expect(state.writes).toEqual([
          `POST /api/v1/finance/grant-lines/${CAMERAS_LINE}/shortfall-check`,
          'POST /api/v1/finance/purchase-requests',
        ]);
        const paid = main.locator('p.text-xs').filter({ hasText: /^Paid from grant$/ });
        const value = paid.locator('xpath=following-sibling::*[1]');
        await expect(value).toHaveText('Lakeshore Equipment Grant — Thermal imaging cameras');
        await page.waitForTimeout(600);
        await centre(page, paid);
      },
      async () => {
        // Off camera the request goes through its approval chain. Final
        // approval reserves the estimate on the grant line (adjust_reserved).
        const p = state.purchases.find((x) => x.id === NEW_PR);
        const l = state.lines.find((x) => x.id === CAMERAS_LINE);
        if (!p || !l) throw new Error('the new request or its line is missing');
        p.status = 'approved';
        l.committed += p.estimated;
        // The grant officer's phone, on the grant's page.
        state.who = 'officer';
        await page.goto(`/grants/applications/${LAKESHORE}`);
        await main.getByRole('heading', { name: 'Lakeshore Equipment Grant', exact: true }).waitFor();
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
      }
    );

    await shot('reserved', async () => {
      const tab = main.getByRole('button', { name: 'Budget', exact: true });
      await centre(page, tab);
      await tap(page, tab);
      const row = main.locator('tbody tr').filter({ hasText: 'Thermal imaging cameras' });
      await row.waitFor();
      await expect(row.locator('td[data-label="Reserved"]')).toHaveText('$8,400.00');
      await expect(row.locator('td[data-label="Spent"]')).toHaveText('$0.00');
      await expect(row.locator('td[data-label="Remaining"]')).toHaveText('$15,600.00');
      await expect(main.getByText('Approved in Finance, not yet paid', { exact: true })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await centre(page, row.locator('td[data-label="Reserved"]'));
      await page.waitForTimeout(1500);
    });
  });

  // The shortfall check and the autosave's create, and nothing else.
  expect(state.writes).toEqual([
    `POST /api/v1/finance/grant-lines/${CAMERAS_LINE}/shortfall-check`,
    'POST /api/v1/finance/purchase-requests',
  ]);
  expect(state.creates).toHaveLength(1);
  expect(state.checks).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
