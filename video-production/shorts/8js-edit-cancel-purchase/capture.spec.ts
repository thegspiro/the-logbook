import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8JS — "Fixing or Withdrawing a Purchase Request", on a phone.
 *
 * First a member holding only finance.request (Casey Brandt, invented) opens
 * their own draft, PR-<year>-0052, "Two hydrant flow gauges", $340.00 from
 * Example Hydrant Supply on the Small Tools line. PurchaseRequestDetailPage
 * offers the requester Edit, Submit for Approval and Cancel Request on a draft
 * only (canEdit, canSubmit, canCancel). Edit opens PurchaseRequestFormPage,
 * whose Fiscal Year and Budget open on the saved year and line. The amount is
 * changed to 385; a draft autosaves (useDraftAutosave, 1.5 s after the last
 * keystroke) with PUT /finance/purchase-requests/<id> and the update payload
 * (updatePurchaseRequestPayload: every field the form owns, blanks as null),
 * and the line under the form reads "Draft saved at 10:00 AM". Save Changes
 * then flushes nothing new, toasts "Purchase request updated" and opens the
 * request, now $385.00.
 *
 * Then, off camera in the saved shot's `then`, the Treasurer (Avery Quinn,
 * finance.view and finance.manage) is signed in on the Hose & Appliances
 * line: $6,000 budgeted, $2,150 spent, $1,200 committed by PR-<year>-0044,
 * "Annual hose testing service", raised by Jordan Pike and approved. Its
 * Cancel Request asks "Cancel this purchase request?" (Keep it / Cancel
 * request); the toast is "Purchase request cancelled", the page reads
 * Cancelled, and the line reads $0 committed, $3,850 remaining, the request
 * gone from its Transaction History.
 *
 * The stand-in server applies the endpoints and FinanceService:
 * _requester_scope (without finance.manage only the caller's own request; any
 * other is a 404); update_purchase_request (only Draft or Submitted, else
 * "Cannot edit a purchase request in this status"; PurchaseRequestUpdate's
 * limits: title 1 to 300 characters, estimated_amount above zero with two
 * decimals; a field the schema does not declare, such as fiscalYearId, is
 * ignored; apply_updates over the rest); cancel_purchase_request (Paid and
 * Reimbursed refused, a requester past Draft refused with "You can withdraw
 * your own request only while it is a draft; ask the finance office to cancel
 * a submitted request", then the estimate's encumbrance released when it was
 * Approved, Ordered or Received, and status Cancelled); list_budget_transactions
 * lists a request only while Approved, Ordered, Received or Paid.
 *
 * Asserted: exactly two writes, in order — the member's PUT with exactly the
 * update payload, and the Treasurer's POST .../cancel with no query and no
 * body — and nothing else; the form's loaded year and line; the dialog's
 * text; the toasts, badges and buttons; the line's figures before and after;
 * no GET left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER = {
  ...TEST_USER,
  id: 'member-cbrandt',
  username: 'cbrandt',
  email: 'casey.brandt@example.com',
  first_name: 'Casey',
  last_name: 'Brandt',
  full_name: 'Casey Brandt',
  display_name: 'Casey Brandt',
  permissions: ['finance.request'],
};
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
type Who = 'member' | 'treasurer';
const person = (who: Who) => (who === 'member' ? MEMBER : TREASURER);

// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const DRAFT_ID = 'd0000000-0000-4000-8000-000000000052';
const APPROVED_ID = 'd0000000-0000-4000-8000-000000000044';
const EARLIER_ID = 'd0000000-0000-4000-8000-000000000019';
const TOOLS_LINE = 'b0000000-0000-4000-8000-000000000014';
const HOSE_LINE = 'b0000000-0000-4000-8000-000000000022';
const BUDGETED = 6000;
const prPath = (id: string) => `/api/v1/finance/purchase-requests/${id}`;

const money = (n: number) => n.toFixed(2);

interface Stored {
  id: string;
  number: string;
  requestedBy: string;
  title: string;
  description: string | null;
  vendor: string | null;
  estimatedAmount: string;
  priority: string;
  budgetId: string | null;
  status: string;
  created: string;
  approved: string | null;
  updated: string;
}

const state = {
  who: 'member' as Who,
  requests: [] as Stored[],
  spent: 2150,
  encumbered: 1200,
  writes: [] as string[],
  puts: [] as { path: string; body: unknown; who: Who }[],
  posts: [] as { path: string; query: Record<string, string>; body: string | null; who: Who }[],
  previews: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  return {
    year,
    now: zoned(today, 10, 0),
    stamp,
    draftCreated: zoned(zoneDay(-1), 18, 10).toISOString(),
    approvedCreated: zoned(zoneDay(-6), 8, 30).toISOString(),
    approvedAt: zoned(zoneDay(-2), 14, 5).toISOString(),
    earlierPaid: zoned(zoneDay(-41), 11, 0).toISOString(),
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
    nextFy: {
      id: `fy-${year + 1}`,
      name: `FY ${year + 1}`,
      status: 'draft',
      requestDeadline: null,
      requestsOpen: true,
    },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

function seed(f: Fixtures) {
  state.requests = [
    {
      id: DRAFT_ID,
      number: `PR-${f.year}-0052`,
      requestedBy: MEMBER.id,
      title: 'Two hydrant flow gauges',
      description: 'Pitot gauges for this spring’s hydrant flow testing.',
      vendor: 'Example Hydrant Supply',
      estimatedAmount: '340.00',
      priority: 'medium',
      budgetId: TOOLS_LINE,
      status: 'draft',
      created: f.draftCreated,
      approved: null,
      updated: f.draftCreated,
    },
    {
      id: APPROVED_ID,
      number: `PR-${f.year}-0044`,
      requestedBy: 'u-jpike',
      title: 'Annual hose testing service',
      description: 'Service test of the 2½-inch and 1¾-inch hose on Engines 1 and 3.',
      vendor: 'Example Hose Testing Co.',
      estimatedAmount: '1200.00',
      priority: 'medium',
      budgetId: HOSE_LINE,
      status: 'approved',
      created: f.approvedCreated,
      approved: f.approvedAt,
      updated: f.approvedAt,
    },
  ];
}

/** PurchaseRequestResponse; the detail endpoint adds the approval steps. */
function requestRow(f: Fixtures, r: Stored, withSteps: boolean) {
  return {
    id: r.id,
    organizationId: ORG,
    requestNumber: r.number,
    fiscalYearId: f.fy.id,
    budgetId: r.budgetId,
    functionalClass: null,
    effectiveFunctionalClass: 'program',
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
    requestedBy: r.requestedBy,
    title: r.title,
    description: r.description,
    vendor: r.vendor,
    estimatedAmount: r.estimatedAmount,
    actualAmount: null,
    paidDifference: null,
    status: r.status,
    priority: r.priority,
    approvedBy: r.approved ? 'u-cmorrow' : null,
    approvedAt: r.approved,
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
    createdAt: r.created,
    updatedAt: r.updated,
    approvalSteps:
      withSteps && r.approved
        ? [
            {
              id: 'sr-captain-review',
              chainId: 'ch-small-purchases',
              stepId: 'st-captain-review',
              entityType: 'purchase_request',
              entityId: r.id,
              status: 'approved',
              assignedTo: null,
              actedBy: 'u-cmorrow',
              actedAt: r.approved,
              notes: null,
              stepName: 'Captain review',
              stepOrder: 1,
              createdAt: r.created,
              assigneeLabel: 'Captain position',
              canAct: false,
              requiresOverride: false,
            },
          ]
        : [],
  };
}

/** get_purchase_request, scoped as _requester_scope scopes it. */
function visible(id: string): Stored | undefined {
  const r = state.requests.find((x) => x.id === id);
  if (!r) return undefined;
  return state.who === 'treasurer' || r.requestedBy === person(state.who).id ? r : undefined;
}

type Outcome = { status: number; body: unknown };
const notFound: Outcome = { status: 404, body: { detail: 'Purchase request not found' } };

/** PurchaseRequestUpdate, then FinanceService.update_purchase_request. */
function update(f: Fixtures, id: string, body: Record<string, unknown>): Outcome {
  const r = visible(id);
  if (!r) return notFound;
  if ('title' in body && (typeof body.title !== 'string' || body.title.length < 1 || body.title.length > 300)) {
    return {
      status: 422,
      body: { detail: [{ loc: ['body', 'title'], msg: 'String should have 1 to 300 characters' }] },
    };
  }
  if ('estimatedAmount' in body && body.estimatedAmount !== null) {
    const raw = String(body.estimatedAmount);
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
      return {
        status: 422,
        body: { detail: [{ loc: ['body', 'estimated_amount'], msg: 'Input should be greater than 0' }] },
      };
    }
  }
  if (!['draft', 'submitted'].includes(r.status)) {
    return { status: 400, body: { detail: 'Cannot edit a purchase request in this status' } };
  }
  // Only a change of line is checked against who may charge it; the draft
  // stays on its own line here.
  if ('budgetId' in body && body.budgetId !== r.budgetId && body.budgetId !== null) {
    if (![TOOLS_LINE, HOSE_LINE].includes(String(body.budgetId))) {
      return { status: 400, body: { detail: 'Invalid Budget' } };
    }
  }
  // apply_updates over the fields PurchaseRequestUpdate declares; fiscalYearId
  // is not one of them, so it is dropped before the service sees it.
  if (typeof body.title === 'string') r.title = body.title;
  if ('description' in body) r.description = (body.description as string | null) ?? null;
  if ('vendor' in body) r.vendor = (body.vendor as string | null) ?? null;
  if (typeof body.estimatedAmount === 'string') r.estimatedAmount = money(Number(body.estimatedAmount));
  if (typeof body.priority === 'string') r.priority = body.priority;
  if ('budgetId' in body) r.budgetId = (body.budgetId as string | null) ?? null;
  r.updated = f.now.toISOString();
  // The update endpoint returns the row without its approval steps.
  return { status: 200, body: requestRow(f, r, false) };
}

/** The cancel endpoint, then FinanceService.cancel_purchase_request. */
function cancel(f: Fixtures, id: string): Outcome {
  const r = visible(id);
  if (!r) return notFound;
  if (r.status === 'paid') return { status: 400, body: { detail: 'Paid requests cannot be cancelled' } };
  if (r.status === 'reimbursed') return { status: 400, body: { detail: 'Reimbursed requests cannot be cancelled' } };
  if (state.who !== 'treasurer' && r.status !== 'draft') {
    return {
      status: 400,
      body: {
        detail:
          'You can withdraw your own request only while it is a draft; ask the finance office to cancel a submitted request',
      },
    };
  }
  // _release_encumbrance: the estimate approval held on its line.
  if (r.budgetId === HOSE_LINE && ['approved', 'ordered', 'received'].includes(r.status)) {
    state.encumbered = Math.max(0, state.encumbered - Number(r.estimatedAmount));
  }
  r.status = 'cancelled';
  r.updated = f.now.toISOString();
  return { status: 200, body: requestRow(f, r, false) };
}

/** BudgetResponse for the Hose & Appliances line, as _budget_row builds it. */
function budgetRow(f: Fixtures) {
  return {
    id: HOSE_LINE,
    organizationId: ORG,
    fiscalYearId: f.fy.id,
    categoryId: 'cat-hose',
    amountBudgeted: money(BUDGETED),
    amountSpent: money(state.spent),
    amountEncumbered: money(state.encumbered),
    notes: null,
    categoryName: 'Hose & Appliances',
    fiscalYearName: f.fy.name,
    fiscalYearStatus: 'active',
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: 'pos-captain',
    effectiveOwnerPositionName: 'Captain',
    ownerInherited: true,
    originalAmount: money(BUDGETED),
    amendmentsTotal: '0.00',
    amendmentCount: 0,
    pendingAmendmentCount: 0,
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: TREASURER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

/** list_budget_transactions for the line: only requests that hold money. */
function transactions(f: Fixtures) {
  const rows = [];
  const pr = state.requests.find((r) => r.id === APPROVED_ID);
  if (pr && ['approved', 'ordered', 'received', 'paid'].includes(pr.status)) {
    rows.push({
      id: pr.id,
      kind: 'purchase_request',
      entityId: pr.id,
      number: pr.number,
      description: pr.title,
      counterparty: pr.vendor,
      requesterName: 'Jordan Pike',
      status: pr.status,
      amount: pr.estimatedAmount,
      effect: 'encumbered',
      occurredAt: pr.approved,
    });
  }
  rows.push({
    id: EARLIER_ID,
    kind: 'purchase_request',
    entityId: EARLIER_ID,
    number: `PR-${f.year}-0019`,
    description: 'Replacement couplings and gaskets',
    counterparty: 'Example Fire Hose Supply',
    requesterName: 'Riley Okonkwo',
    status: 'paid',
    amount: '2150.00',
    effect: 'spent',
    occurredAt: f.earlierPaid,
  });
  return rows;
}

const CATEGORIES = [
  { id: 'cat-hose', name: 'Hose & Appliances' },
  { id: 'cat-small-tools', name: 'Small Tools' },
];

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
  await page.route('**/api/v1/auth/me', (route) => json(route, person(state.who)));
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
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [
      { id: f.fy.id, name: f.fy.name, status: 'active', requestDeadline: null, requestsOpen: false },
      f.nextFy,
    ])
  );
  // list_budget_options for a member who neither views finance nor owns a
  // line: a label each, and no amount left.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    const year = new URL(route.request().url()).searchParams.get('fiscal_year_id');
    if (year !== f.fy.id) return json(route, []);
    return json(route, [
      { id: HOSE_LINE, label: 'Hose & Appliances', amountRemaining: null, categoryActive: true },
      { id: TOOLS_LINE, label: 'Small Tools', amountRemaining: null, categoryActive: true },
    ]);
  });
  // preview_request_route: the department's one purchase-request chain.
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    state.previews.push(
      `${params.get('entity_type') ?? ''} ${params.get('amount') ?? ''} ${params.get('budget_id') ?? '-'}`
    );
    return json(route, {
      chainName: 'Small Purchases',
      manual: false,
      steps: [
        {
          name: 'Captain review',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Captain position',
          autoApproved: false,
        },
      ],
      secondApproverRequired: false,
    });
  });
  await page.route(
    (url) => url.pathname === '/api/v1/finance/budget-categories',
    (route) =>
      json(
        route,
        CATEGORIES.map((c, i) => ({
          id: c.id,
          organizationId: ORG,
          name: c.name,
          description: null,
          parentCategoryId: null,
          sortOrder: i,
          isActive: true,
          qbAccountName: null,
          ownerPositionId: 'pos-captain',
          ownerPositionName: 'Captain',
          functionalClass: 'program',
          chargeAccess: null,
          effectiveChargeAccess: 'open',
          chargeAccessInheritedFrom: null,
          chargePositionIds: [],
          path: [c.name],
          inactiveThrough: null,
          createdAt: f.stamp,
          updatedAt: f.stamp,
        }))
      )
  );

  const budgetBase = `/api/v1/finance/budgets/${HOSE_LINE}`;
  await page.route(
    (url) => url.pathname === budgetBase || url.pathname.startsWith(`${budgetBase}/`),
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const url = new URL(req.url());
      const sub = url.pathname.slice(budgetBase.length);
      if (sub === '') return json(route, budgetRow(f));
      if (sub === '/amendments') return json(route, []);
      if (sub === '/transactions') {
        const items = transactions(f);
        return json(route, {
          items,
          total: items.length,
          limit: Number(url.searchParams.get('limit') ?? 25),
          offset: Number(url.searchParams.get('offset') ?? 0),
        });
      }
      return route.fallback();
    }
  );

  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance/purchase-requests/'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const [id = '', action] = url.pathname.slice('/api/v1/finance/purchase-requests/'.length).split('/');
      if (action === undefined && req.method() === 'GET') {
        const r = visible(id);
        return r ? json(route, requestRow(f, r, true)) : json(route, notFound.body, 404);
      }
      if (action === undefined && req.method() === 'PUT') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.puts.push({ path: url.pathname, body, who: state.who });
        const out = update(f, id, body);
        return json(route, out.body, out.status);
      }
      if (action === 'cancel' && req.method() === 'POST') {
        state.posts.push({
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          body: req.postData(),
          who: state.who,
        });
        const out = cancel(f, id);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8js-edit-cancel-purchase', async ({ page }) => {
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
  const draft = state.requests[0];
  const approved = state.requests[1];
  if (!draft || !approved) throw new Error('no requests seeded');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const heading = (r: Stored) => main.getByRole('heading', { name: r.title, level: 1 });
  const badge = (r: Stored, label: string) =>
    heading(r)
      .locator('xpath=following-sibling::span[1]')
      .filter({ hasText: new RegExp(`^${label}$`) });
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');
  const stat = (label: string) =>
    main
      .locator('p.text-sm')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::p[1]');
  const history = main.getByRole('list', { name: 'Transactions' });
  const formHeading = main.getByRole('heading', { name: 'Edit Purchase Request', level: 1 });
  const year = main.locator('#pr-fiscalYearId');
  const line = main.locator('#pr-budgetId');
  const amount = main.locator('#pr-estimatedAmount');
  const cancelDialog = page.getByRole('dialog', { name: 'Cancel this purchase request?' });

  // Off camera, every page once, so the dev server has built its code before
  // the shots reach it; then the member's draft.
  state.who = 'treasurer';
  await page.goto(`/finance/budgets/${HOSE_LINE}`);
  await main.getByRole('heading', { name: 'Hose & Appliances' }).waitFor();
  await page.goto(`/finance/purchase-requests/${APPROVED_ID}`);
  await heading(approved).waitFor();
  state.who = 'member';
  await page.goto(`/finance/purchase-requests/${DRAFT_ID}/edit`);
  await formHeading.waitFor();
  await page.goto(`/finance/purchase-requests/${DRAFT_ID}`);
  await heading(draft).waitFor();
  await main.locator('section[aria-labelledby="approval-route-heading"]').waitFor();
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8js-edit-cancel-purchase', async (shot) => {
    await shot('hook', async () => {
      await expect(badge(draft, 'Draft')).toBeVisible();
      await expect(main.getByText(draft.number, { exact: true })).toBeVisible();
      await expect(field('Estimated Amount')).toHaveText('$340.00');
      await expect(field('Vendor')).toHaveText('Example Hydrant Supply');
      await expect(button('Edit')).toBeVisible();
      await expect(button('Submit for Approval')).toBeVisible();
      await expect(button('Cancel Request')).toBeVisible();
      await centre(page, heading(draft));
      await page.waitForTimeout(1000);
    });

    await shot('form', async () => {
      await tap(page, button('Edit'));
      await formHeading.waitFor();
      await expect(main.getByText('Changes to this draft are saved as you type.', { exact: false })).toBeVisible();
      await expect(main.locator('#pr-title')).toHaveValue(draft.title);
      await expect(amount).toHaveValue('340');
      await expect(year).toHaveValue(f.fy.id);
      await expect(year.locator('option:checked')).toHaveText(`${f.fy.name} (Active)`);
      await expect(line).toHaveValue(TOOLS_LINE);
      await expect(line.locator('option:checked')).toHaveText('Small Tools');
      await settle(page);
      await page.waitForTimeout(800);
      await centre(page, year);
      await page.waitForTimeout(1200);
    });

    await shot('amount', async () => {
      await centre(page, amount);
      expect(state.writes).toEqual([]);
      await tap(page, amount);
      await amount.fill('');
      await amount.pressSequentially('385', { delay: 120 });
      await expect(main.getByText(/^Draft saved at 10:00\sAM$/)).toBeVisible();
      expect(state.puts).toEqual([
        {
          path: prPath(DRAFT_ID),
          who: 'member',
          body: {
            title: 'Two hydrant flow gauges',
            estimatedAmount: '385.00',
            priority: 'medium',
            fiscalYearId: f.fy.id,
            description: 'Pitot gauges for this spring’s hydrant flow testing.',
            vendor: 'Example Hydrant Supply',
            budgetId: TOOLS_LINE,
            fundCampaignId: null,
            grantBudgetItemId: null,
            coverBudgetId: null,
          },
        },
      ]);
      await centre(page, main.getByText(/^Draft saved at/));
    });

    await shot(
      'saved',
      async () => {
        // Lower on the screen than the request page's Submit for Approval, so
        // the tap mark, still fading as that page draws, does not sit on it.
        await page.evaluate(() => window.scrollBy({ top: -200, behavior: 'instant' }));
        await page.waitForTimeout(300);
        await tap(page, main.getByRole('button', { name: 'Save Changes' }));
        await expect(toast.filter({ hasText: 'Purchase request updated' })).toBeVisible();
        await heading(draft).waitFor();
        await expect(field('Estimated Amount')).toHaveText('$385.00');
        await expect(badge(draft, 'Draft')).toBeVisible();
        // Save Changes flushed nothing new: the autosave already held it.
        expect(state.writes).toEqual([`PUT ${prPath(DRAFT_ID)}`]);
        await centre(page, heading(draft));
      },
      async () => {
        // The Treasurer's phone: signed in as the finance office, on the line
        // a request someone else raised is committed against.
        state.who = 'treasurer';
        await page.goto(`/finance/budgets/${HOSE_LINE}`);
        await main.getByRole('heading', { name: 'Hose & Appliances' }).waitFor();
        await expect(history.getByRole('listitem')).toHaveCount(2);
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
      }
    );

    await shot('line', async () => {
      await expect(stat('Budgeted')).toHaveText('$6,000');
      await expect(stat('Spent')).toHaveText('$2,150');
      await expect(stat('Committed')).toHaveText('$1,200');
      await expect(stat('Remaining')).toHaveText('$2,650');
      await centre(page, stat('Committed'));
      await page.waitForTimeout(1000);
      const top = history.getByRole('listitem').first();
      await expect(top).toContainText(`Purchase request ${approved.number}`);
      await expect(top).toContainText('Committed');
      await expect(top).toContainText('$1,200.00');
      await centre(page, top);
      await page.waitForTimeout(800);
    });

    await shot('cancel', async () => {
      await goInApp(page, `/finance/purchase-requests/${APPROVED_ID}`);
      await heading(approved).waitFor();
      await expect(badge(approved, 'Approved')).toBeVisible();
      await expect(field('Estimated Amount')).toHaveText('$1,200.00');
      await expect(button('Edit')).toHaveCount(0);
      await expect(button('Mark Ordered')).toBeVisible();
      await centre(page, heading(approved));
      await page.waitForTimeout(600);
      expect(state.posts).toEqual([]);
      await tap(page, button('Cancel Request'));
      await cancelDialog.waitFor();
      await expect(cancelDialog).toContainText(
        'The request is closed for good: any approval still outstanding is withdrawn, emailed approval links stop working, and any budget held for it is released. It cannot be reopened.'
      );
      await expect(cancelDialog.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      await expect(cancelDialog.getByRole('textbox')).toHaveCount(0);
      await settle(page);
    });

    await shot('cancelled', async () => {
      await page.waitForTimeout(600);
      await tap(page, cancelDialog.getByRole('button', { name: 'Cancel request', exact: true }));
      await expect(cancelDialog).toBeHidden();
      await expect(toast.filter({ hasText: 'Purchase request cancelled' })).toBeVisible();
      expect(state.posts).toEqual([{ path: `${prPath(APPROVED_ID)}/cancel`, query: {}, body: null, who: 'treasurer' }]);
      await expect(badge(approved, 'Cancelled')).toBeVisible();
      await expect(button('Cancel Request')).toHaveCount(0);
      await expect(button('Mark Ordered')).toHaveCount(0);
      await centre(page, heading(approved));
      await page.waitForTimeout(600);
    });

    await shot('released', async () => {
      await goInApp(page, `/finance/budgets/${HOSE_LINE}`);
      await main.getByRole('heading', { name: 'Hose & Appliances' }).waitFor();
      await expect(stat('Spent')).toHaveText('$2,150');
      await expect(stat('Committed')).toHaveText('$0');
      await expect(stat('Remaining')).toHaveText('$3,850');
      await expect(history.getByRole('listitem')).toHaveCount(1);
      await expect(history).not.toContainText(approved.number);
      await centre(page, stat('Committed'));
      await page.waitForTimeout(1500);
    });
  });

  // The member's one autosave and the Treasurer's cancel, and nothing else.
  expect(state.writes).toEqual([`PUT ${prPath(DRAFT_ID)}`, `POST ${prPath(APPROVED_ID)}/cancel`]);
  expect(state.puts.map((p) => p.who)).toEqual(['member']);
  expect(state.requests.map((r) => r.status)).toEqual(['draft', 'cancelled']);
  expect(draft.estimatedAmount).toBe('385.00');
  expect(state.encumbered).toBe(0);
  // The draft's route was previewed for its own line.
  expect(state.previews.length).toBeGreaterThan(0);
  expect(state.previews.every((p) => p.startsWith('purchase_request ') && p.endsWith(` ${TOOLS_LINE}`))).toBe(true);
  expect([...state.unmocked]).toEqual([]);
});
