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
 * Short 8KS — "What a Fiscal Year's Status Lets You Do", on a phone.
 *
 * A member holding only finance.request (Morgan Ellery, invented) files
 * purchase requests. The department's fiscal year starts on the first of the
 * month two months before the capture month, so on any capture day four years
 * stand: next year a draft (being planned), this year active, last year
 * closing (status `closed`, not locked: its year-end close has begun), and the
 * year before that locked (status `closed`, is_locked).
 *
 * GET /finance/fiscal-years/options is list_fiscal_year_options: every
 * unlocked year that is active, draft or closed, newest first. The locked one
 * is not in it. PurchaseRequestFormPage labels each by fiscalYearOptionLabel
 * (a closing year as "<name> (Closing)") plus "(Active)" on the active one,
 * and preselects the active year. A draft year carries its name alone.
 *
 * Two requests are filed: "Pump operator course tuition" on next year's
 * Training line, and "Late hose testing invoice" on last year's Hose &
 * Appliances line. Each is a new draft, created by the form's autosave
 * (useDraftAutosave, POST /finance/purchase-requests with
 * createPurchaseRequestPayload once it has a title, a year and an amount),
 * kept by Save draft (which flushes nothing new) and submitted from its page
 * with Submit for Approval (POST .../submit, no body).
 *
 * Then the member's list, and an old draft left in the locked year: Submit
 * for Approval there is refused with require_year_accepts's message, which
 * the page shows in its error banner (financeStore.submitPurchaseRequest).
 *
 * The stand-in applies the backend: PurchaseRequestCreate (title 1 to 300
 * characters, estimated_amount above zero with two decimals, priority one of
 * low/medium/high/urgent); _validate_finance_fks (the year and the line must be
 * the department's); _assert_budget_open_for_new_charges (an active category);
 * require_year_accepts (a locked year refused with "<name> is locked; its
 * records can no longer change.", any other status accepted) on create and on
 * submit; _generate_request_number (PR-<start year of the request's fiscal
 * year>-<next number>); submit_purchase_request (the caller's own request,
 * year check first, then Draft only, then the line's category still active)
 * routing into the one purchase chain, Captain review, so the request reads
 * Pending Approval with that step pending; list_purchase_requests (the
 * caller's own, newest first, by status when asked).
 *
 * Asserted: exactly five writes, in order, each with exactly its body — two
 * creates, two submits and the refused submit — and no PUT; the year list's
 * three options in order and the locked year's absence; each form's year and
 * line; the toasts, badges and request numbers; the refusal's text, and the
 * old draft still a draft; no GET left unmocked. Every name and amount is
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER = {
  ...TEST_USER,
  id: 'member-mellery',
  username: 'mellery',
  email: 'morgan.ellery@example.com',
  first_name: 'Morgan',
  last_name: 'Ellery',
  full_name: 'Morgan Ellery',
  display_name: 'Morgan Ellery',
  permissions: ['finance.request'],
};

// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const OLD_DRAFT_ID = 'd0000000-0000-4000-8000-000000000063';
const PAID_ID = 'd0000000-0000-4000-8000-000000000012';
const NEW_IDS = ['d0000000-0000-4000-8000-000000000101', 'd0000000-0000-4000-8000-000000000102'];
const prPath = (id: string) => `/api/v1/finance/purchase-requests/${id}`;

type Key = 'next' | 'current' | 'last' | 'locked';

interface Year {
  key: Key;
  id: string;
  name: string;
  startDate: string;
  startYear: number;
  status: 'draft' | 'active' | 'closed';
  isLocked: boolean;
  planningStage: string | null;
  /** The year's budget lines: id and category. */
  lines: { id: string; category: string }[];
}

const CATEGORIES: Record<string, { name: string; active: boolean }> = {
  'cat-training': { name: 'Training', active: true },
  'cat-hose': { name: 'Hose & Appliances', active: true },
  'cat-small-tools': { name: 'Small Tools', active: true },
};

interface Stored {
  id: string;
  number: string;
  fiscalYearId: string;
  requestedBy: string;
  title: string;
  description: string | null;
  vendor: string | null;
  estimatedAmount: string;
  priority: string;
  budgetId: string | null;
  status: string;
  created: string;
  updated: string;
  submitted: string | null;
}

const state = {
  requests: [] as Stored[],
  writes: [] as string[],
  posts: [] as { path: string; body: unknown }[],
  previews: [] as string[],
  unmocked: new Set<string>(),
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

function fixtures() {
  const today = zoneDay(0);
  // The current year began on the first of the month two months back.
  const startOf = (shift: number) => new Date(Date.UTC(today.getUTCFullYear() + shift, today.getUTCMonth() - 2, 1));
  const year = (key: Key, shift: number, status: Year['status'], isLocked: boolean): Year => {
    const start = startOf(shift);
    const end = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), 0));
    const sy = start.getUTCFullYear();
    const ey = end.getUTCFullYear();
    return {
      key,
      id: `fy-${key}`,
      name: sy === ey ? `FY ${sy}` : `FY ${sy}-${ey}`,
      startDate: iso(start),
      startYear: sy,
      status,
      isLocked,
      planningStage: status === 'draft' ? 'requests' : 'adopted',
      lines: [
        { id: `line-${key}-training`, category: 'cat-training' },
        { id: `line-${key}-hose`, category: 'cat-hose' },
        ...(key === 'current' ? [{ id: `line-${key}-tools`, category: 'cat-small-tools' }] : []),
      ],
    };
  };
  const years = [
    year('next', 1, 'draft', false),
    year('current', 0, 'active', false),
    year('last', -1, 'closed', false),
    year('locked', -2, 'closed', true),
  ];
  return {
    years,
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-200), 9, 0).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const yearOf = (f: Fixtures, key: Key): Year => {
  const y = f.years.find((x) => x.key === key);
  if (!y) throw new Error(`no ${key} year`);
  return y;
};
const lineOf = (y: Year, category: string): string => y.lines.find((l) => l.category === category)?.id ?? '';
const lineYear = (f: Fixtures, lineId: string) => f.years.find((y) => y.lines.some((l) => l.id === lineId));

function seed(f: Fixtures) {
  const locked = yearOf(f, 'locked');
  const current = yearOf(f, 'current');
  const oldCreated = zoned(zoneDay(-470), 16, 40).toISOString();
  const paidCreated = zoned(zoneDay(-34), 9, 15).toISOString();
  state.requests = [
    {
      id: OLD_DRAFT_ID,
      number: `PR-${locked.startYear}-0063`,
      fiscalYearId: locked.id,
      requestedBy: MEMBER.id,
      title: 'Replacement SCBA facepiece lenses',
      description: 'Four lenses scratched past use at the spring drill.',
      vendor: 'Example Breathing Air Supply',
      estimatedAmount: '310.00',
      priority: 'medium',
      budgetId: lineOf(locked, 'cat-hose'),
      status: 'draft',
      created: oldCreated,
      updated: oldCreated,
      submitted: null,
    },
    {
      id: PAID_ID,
      number: `PR-${current.startYear}-0012`,
      fiscalYearId: current.id,
      requestedBy: MEMBER.id,
      title: 'Rehab tent side walls',
      description: null,
      vendor: 'Example Canopy Co.',
      estimatedAmount: '240.00',
      priority: 'low',
      budgetId: lineOf(current, 'cat-small-tools'),
      status: 'paid',
      created: paidCreated,
      updated: paidCreated,
      submitted: paidCreated,
    },
  ];
}

/** PurchaseRequestResponse; the detail and submit endpoints add the steps. */
function requestRow(r: Stored, withSteps: boolean) {
  const pending = ['pending_approval'].includes(r.status) && r.submitted;
  return {
    id: r.id,
    organizationId: ORG,
    requestNumber: r.number,
    fiscalYearId: r.fiscalYearId,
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
    actualAmount: r.status === 'paid' ? r.estimatedAmount : null,
    paidDifference: null,
    status: r.status,
    priority: r.priority,
    approvedBy: r.status === 'paid' ? 'u-cmorrow' : null,
    approvedAt: r.status === 'paid' ? r.submitted : null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    approveRefusal: null,
    denialReason: null,
    orderedAt: null,
    receivedAt: null,
    paidAt: r.status === 'paid' ? r.submitted : null,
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
    ...(withSteps
      ? {
          approvalSteps: pending
            ? [
                {
                  id: `sr-${r.id.slice(-3)}`,
                  chainId: 'ch-purchases',
                  stepId: 'st-captain-review',
                  entityType: 'purchase_request',
                  entityId: r.id,
                  status: 'pending',
                  assignedTo: null,
                  actedBy: null,
                  actedAt: null,
                  notes: null,
                  stepName: 'Captain review',
                  stepOrder: 1,
                  createdAt: r.submitted,
                  assigneeLabel: 'Captain position',
                  canAct: false,
                  requiresOverride: false,
                  approveRefusal: null,
                },
              ]
            : [],
        }
      : {}),
  };
}

type Outcome = { status: number; body: unknown };
const notFound: Outcome = { status: 404, body: { detail: 'Purchase request not found' } };
const bad = (detail: string): Outcome => ({ status: 400, body: { detail } });
const invalid = (field: string, msg: string): Outcome => ({
  status: 422,
  body: { detail: [{ loc: ['body', field], msg }] },
});

/** require_year_accepts: only a locked year refuses. */
function yearRefusal(f: Fixtures, fiscalYearId: string): string | null {
  const y = f.years.find((x) => x.id === fiscalYearId);
  return y?.isLocked ? `${y.name} is locked; its records can no longer change.` : null;
}

/** PurchaseRequestCreate, then FinanceService.create_purchase_request. */
function create(f: Fixtures, body: Record<string, unknown>): Outcome {
  if (typeof body.fiscalYearId !== 'string') return invalid('fiscal_year_id', 'Field required');
  if (typeof body.title !== 'string' || body.title.length < 1 || body.title.length > 300) {
    return invalid('title', 'String should have 1 to 300 characters');
  }
  const raw = String(body.estimatedAmount ?? '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
    return invalid('estimated_amount', 'Input should be greater than 0');
  }
  const priority = body.priority ?? 'medium';
  if (!['low', 'medium', 'high', 'urgent'].includes(String(priority))) {
    return invalid('priority', 'priority must be one of low, medium, high, urgent');
  }
  // _validate_finance_fks, then the charge checks, then the year.
  const budgetId = typeof body.budgetId === 'string' ? body.budgetId : null;
  const year = f.years.find((y) => y.id === body.fiscalYearId);
  if (budgetId && !lineYear(f, budgetId)) return bad('Budget not found');
  if (!year) return bad('Fiscal year not found');
  if (budgetId) {
    const category = lineYear(f, budgetId)?.lines.find((l) => l.id === budgetId)?.category ?? '';
    if (!CATEGORIES[category]?.active) {
      return bad('This budget line is in an inactive category and takes no new charges.');
    }
  }
  const refusal = yearRefusal(f, year.id);
  if (refusal) return bad(refusal);
  const prefix = `PR-${year.startYear}-`;
  const taken = state.requests
    .filter((r) => r.number.startsWith(prefix))
    .map((r) => Number(r.number.slice(prefix.length)));
  // Last year's numbering ran to 0047 before this late request.
  const floor = year.key === 'last' ? 47 : 0;
  const next = Math.max(floor, ...taken) + 1;
  const id = NEW_IDS[state.requests.length - 2] ?? `d0000000-0000-4000-8000-${String(900 + state.requests.length)}`;
  const stamp = f.now.toISOString();
  const r: Stored = {
    id,
    number: `${prefix}${String(next).padStart(4, '0')}`,
    fiscalYearId: year.id,
    requestedBy: MEMBER.id,
    title: body.title,
    description: typeof body.description === 'string' ? body.description : null,
    vendor: typeof body.vendor === 'string' ? body.vendor : null,
    estimatedAmount: Number(raw).toFixed(2),
    priority: String(priority),
    budgetId,
    status: 'draft',
    created: stamp,
    updated: stamp,
    submitted: null,
  };
  state.requests.push(r);
  return { status: 201, body: requestRow(r, false) };
}

/** FinanceService.submit_purchase_request, then the chain's routing. */
function submit(f: Fixtures, id: string): Outcome {
  const r = state.requests.find((x) => x.id === id && x.requestedBy === MEMBER.id);
  if (!r) return notFound;
  const refusal = yearRefusal(f, r.fiscalYearId);
  if (refusal) return bad(refusal);
  if (r.status !== 'draft') return bad('Only draft requests can be submitted');
  const category = r.budgetId ? (lineYear(f, r.budgetId)?.lines.find((l) => l.id === r.budgetId)?.category ?? '') : '';
  if (r.budgetId && !CATEGORIES[category]?.active) {
    return bad('This budget line is in an inactive category and takes no new charges.');
  }
  // The one purchase chain has a Captain review that is not auto-approved.
  r.status = 'pending_approval';
  r.submitted = f.now.toISOString();
  r.updated = r.submitted;
  return { status: 200, body: requestRow(r, true) };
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
  // list_fiscal_year_options: unlocked active, draft and closed years, newest
  // first, through fiscal_year_rows.
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(
      route,
      f.years
        .filter((y) => !y.isLocked && ['active', 'draft', 'closed'].includes(y.status))
        .sort((a, b) => b.startDate.localeCompare(a.startDate))
        .map((y) => ({
          id: y.id,
          name: y.name,
          status: y.status,
          requestDeadline: null,
          requestsOpen: y.status === 'draft',
          planningStage: y.planningStage,
        }))
    )
  );
  // list_budget_options for a member who neither views finance nor owns a
  // line: a label each, and no amount left.
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    const yearId = new URL(route.request().url()).searchParams.get('fiscal_year_id');
    const year = f.years.find((y) => y.id === yearId);
    return json(
      route,
      (year?.lines ?? [])
        .map((l) => ({
          id: l.id,
          label: CATEGORIES[l.category]?.name ?? '',
          amountRemaining: null,
          categoryActive: CATEGORIES[l.category]?.active ?? false,
        }))
        .sort((a, b) => a.label.localeCompare(b.label))
    );
  });
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    state.previews.push(`${params.get('entity_type') ?? ''} ${params.get('budget_id') ?? '-'}`);
    return json(route, {
      chainName: 'Purchases',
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
    (url) => url.pathname === '/api/v1/finance/purchase-requests',
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        const status = new URL(req.url()).searchParams.get('status');
        const rows = state.requests
          .filter((r) => r.requestedBy === MEMBER.id && (!status || r.status === status))
          .sort((a, b) => b.created.localeCompare(a.created) || b.number.localeCompare(a.number))
          .map((r) => requestRow(r, false));
        return json(route, rows);
      }
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.posts.push({ path: new URL(req.url()).pathname, body });
        const out = create(f, body);
        return json(route, out.body, out.status);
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
        const r = state.requests.find((x) => x.id === id && x.requestedBy === MEMBER.id);
        return r ? json(route, requestRow(r, true)) : json(route, notFound.body, 404);
      }
      if (action === 'submit' && req.method() === 'POST') {
        state.posts.push({ path: url.pathname, body: req.postData() });
        const out = submit(f, id);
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

/** Show a select's options in place, as a phone's picker lists them. */
async function openList(select: Locator, rows: number) {
  await select.evaluate((el, n) => {
    const list = el as HTMLSelectElement;
    list.size = n;
    list.style.height = 'auto';
  }, rows);
}

/** Back to a one-line select. */
async function closeList(select: Locator) {
  await select.evaluate((el) => {
    const list = el as HTMLSelectElement;
    list.size = 0;
    list.style.height = '';
  });
}

const optionTexts = (select: Locator) =>
  select.locator('option').evaluateAll((options) => options.map((o) => (o.textContent ?? '').trim()));

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ks-year-statuses', async ({ page }) => {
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
  const next = yearOf(f, 'next');
  const current = yearOf(f, 'current');
  const last = yearOf(f, 'last');
  const locked = yearOf(f, 'locked');
  const oldDraft = state.requests[0];
  if (!oldDraft) throw new Error('no requests seeded');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const heading = (title: string) => main.getByRole('heading', { name: title, level: 1 });
  const badge = (title: string, label: string) =>
    heading(title)
      .locator('xpath=following-sibling::span[1]')
      .filter({ hasText: new RegExp(`^${label}$`) });
  const formHeading = main.getByRole('heading', { name: 'New Purchase Request', level: 1 });
  const yearBox = main.locator('#pr-fiscalYearId');
  const lineBox = main.locator('#pr-budgetId');
  const title = main.locator('#pr-title');
  const amount = main.locator('#pr-estimatedAmount');
  const banner = main.locator('div.border-red-200').filter({ hasText: 'is locked' });

  const course = {
    title: 'Pump operator course tuition',
    amount: '650',
  };
  const late = {
    title: 'Late hose testing invoice',
    amount: '1180',
  };

  /** Fill a new request's fields, the year and line first so the first save is the whole request. */
  async function fill(year: Year, entry: typeof course) {
    await expect(lineBox.locator('option', { hasText: 'Training' })).toHaveCount(1);
    await choose(page, lineBox, lineOf(year, entry === course ? 'cat-training' : 'cat-hose'));
    await page.waitForTimeout(200);
    await centre(page, title);
    await tap(page, title);
    await title.pressSequentially(entry.title, { delay: 20 });
    await tap(page, amount);
    await amount.fill('');
    await amount.pressSequentially(entry.amount, { delay: 120 });
  }

  // Off camera, every page once, so the dev server has built its code before
  // the shots reach it; then the new request form.
  await page.goto('/finance/purchase-requests');
  await heading('My Purchase Requests').waitFor();
  await page.goto(`/finance/purchase-requests/${OLD_DRAFT_ID}`);
  await heading(oldDraft.title).waitFor();
  await page.goto('/finance/purchase-requests/new');
  await formHeading.waitFor();
  await expect(yearBox).toHaveValue(current.id);
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8ks-year-statuses', async (shot) => {
    await shot('hook', async () => {
      await expect(yearBox.locator('option:checked')).toHaveText(`${current.name} (Active)`);
      expect(await optionTexts(yearBox)).toEqual([
        'Select fiscal year',
        next.name,
        `${current.name} (Active)`,
        `${last.name} (Closing)`,
      ]);
      expect(await optionTexts(yearBox)).not.toContain(locked.name);
      await centre(page, yearBox);
      await page.waitForTimeout(900);
      await openList(yearBox, 4);
      await page.waitForTimeout(600);
    });

    await shot('draft', async () => {
      await tap(page, yearBox.locator('option', { hasText: next.name }));
      await yearBox.selectOption(next.id);
      await page.waitForTimeout(500);
      await closeList(yearBox);
      await expect(yearBox).toHaveValue(next.id);
      expect(await optionTexts(lineBox)).toEqual(['No budget linked', 'Hose & Appliances', 'Training']);
      await fill(next, course);
      expect(state.writes).toEqual([]);
    });

    await shot('draftSubmit', async () => {
      await tap(page, main.getByRole('button', { name: 'Save draft' }));
      await expect(toast.filter({ hasText: 'Purchase request saved as a draft' })).toBeVisible();
      await heading(course.title).waitFor();
      await expect(badge(course.title, 'Draft')).toBeVisible();
      await expect(main.getByText(`PR-${next.startYear}-0001`, { exact: true })).toBeVisible();
      // One save, the autosave's or Save draft's, with the whole request.
      expect(state.posts).toEqual([
        {
          path: '/api/v1/finance/purchase-requests',
          body: {
            title: course.title,
            estimatedAmount: '650.00',
            priority: 'medium',
            fiscalYearId: next.id,
            budgetId: lineOf(next, 'cat-training'),
          },
        },
      ]);
      await settle(page);
      // The request page opens where the form was scrolled to; from the top
      // its buttons sit clear of the save toast.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(300);
      await tap(page, button('Submit for Approval'));
      await expect(toast.filter({ hasText: 'Purchase request submitted for approval' })).toBeVisible();
      await expect(badge(course.title, 'Pending Approval')).toBeVisible();
      await expect(button('Submit for Approval')).toHaveCount(0);
      await centre(page, heading(course.title));
    });

    await shot('closing', async () => {
      await goInApp(page, '/finance/purchase-requests/new');
      await formHeading.waitFor();
      await expect(yearBox).toHaveValue(current.id);
      await choose(page, yearBox, last.id);
      await expect(yearBox.locator('option:checked')).toHaveText(`${last.name} (Closing)`);
      await page.waitForTimeout(800);
      await fill(last, late);
    });

    await shot('closingSubmit', async () => {
      await tap(page, main.getByRole('button', { name: 'Save draft' }));
      await heading(late.title).waitFor();
      await expect(main.getByText(`PR-${last.startYear}-0048`, { exact: true })).toBeVisible();
      expect(state.posts[2]).toEqual({
        path: '/api/v1/finance/purchase-requests',
        body: {
          title: late.title,
          estimatedAmount: '1180.00',
          priority: 'medium',
          fiscalYearId: last.id,
          budgetId: lineOf(last, 'cat-hose'),
        },
      });
      expect(state.posts).toHaveLength(3);
      await settle(page);
      // The request page opens where the form was scrolled to; from the top
      // its buttons sit clear of the save toast.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(300);
      await tap(page, button('Submit for Approval'));
      await expect(toast.filter({ hasText: 'Purchase request submitted for approval' })).toBeVisible();
      await expect(badge(late.title, 'Pending Approval')).toBeVisible();
      await centre(page, heading(late.title));
    });

    await shot('closed', async () => {
      await tap(page, main.getByRole('link', { name: 'Back to Purchase Requests' }));
      await heading('My Purchase Requests').waitFor();
      const rows = main.locator('tbody tr');
      await expect(rows).toHaveCount(4);
      const row = rows.filter({ hasText: oldDraft.number });
      await expect(row).toContainText(oldDraft.title);
      await expect(row).toContainText('Draft');
      await settle(page);
      await centre(page, row);
      await page.waitForTimeout(400);
      await tap(page, row.getByText(oldDraft.title));
      await heading(oldDraft.title).waitFor();
      await expect(badge(oldDraft.title, 'Draft')).toBeVisible();
      await settle(page);
    });

    await shot('refused', async () => {
      await page.waitForTimeout(300);
      await tap(page, button('Submit for Approval'));
      await expect(banner).toHaveText(`${locked.name} is locked; its records can no longer change.`);
      await expect(badge(oldDraft.title, 'Draft')).toBeVisible();
      await centre(page, banner);
      await page.waitForTimeout(800);
    });
  });

  // Two creates and three submits, in order, and nothing else.
  const created = state.requests.slice(2);
  const [courseId = '', lateId = ''] = created.map((r) => r.id);
  expect(state.writes).toEqual([
    'POST /api/v1/finance/purchase-requests',
    `POST ${prPath(courseId)}/submit`,
    'POST /api/v1/finance/purchase-requests',
    `POST ${prPath(lateId)}/submit`,
    `POST ${prPath(OLD_DRAFT_ID)}/submit`,
  ]);
  expect(state.posts.map((p) => p.path)).toEqual(state.writes.map((w) => w.replace(/^POST /, '')));
  expect(state.posts[1]?.body).toBeNull();
  expect(state.posts[3]?.body).toBeNull();
  expect(state.posts[4]?.body).toBeNull();
  expect(created.map((r) => [r.number, r.fiscalYearId, r.status])).toEqual([
    [`PR-${next.startYear}-0001`, next.id, 'pending_approval'],
    [`PR-${last.startYear}-0048`, last.id, 'pending_approval'],
  ]);
  expect(oldDraft.status).toBe('draft');
  // Each draft's route was previewed on its own line.
  expect(state.previews.length).toBeGreaterThan(0);
  expect(state.previews.every((p) => p.startsWith('purchase_request '))).toBe(true);
  expect([...state.unmocked]).toEqual([]);
});
