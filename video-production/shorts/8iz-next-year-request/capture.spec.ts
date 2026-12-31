import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  bottomMost,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Short 8IZ — "Requesting Next Year's Budget", on a phone.
 *
 * The Quartermaster holds no finance permission but finance.request, which
 * every member has (it opens GET /finance/fiscal-years/options; every
 * budget-request endpoint needs only a session). The Treasurer has created
 * next year's draft fiscal year, copied this year's lines into it with
 * "Start from last year" and set a request deadline three weeks out. The
 * Quartermaster position owns the Turnout Gear line, so
 * GET /finance/my-budgets/summary answers plansNextYear and the Finance menu
 * offers "Next year's budget" (financeNavigation.ts; usePlansNextYear).
 *
 * BudgetRequestsPage lists the one draft year (no Fiscal year picker), its
 * banner "Requests close {date}" with "… stay open through the end of the
 * deadline day.", and the line's card: "Turnout Gear · Department-wide",
 * "Owner: Quartermaster", this year's Budgeted and Spent (the ACTIVE year's
 * figures for the same category and station, _last_year), "No request yet".
 * Request an amount opens BudgetRequestDialog, the amount and the
 * justification are typed, and Save draft POSTs the create; the card then
 * reads Draft with the amount requested, and Submit, Edit and Delete draft.
 * Submit POSTs /submit with no body; the card reads Submitted, with Edit and
 * Withdraw.
 *
 * The stand-in server applies the backend's rules: BudgetRequestCreate
 * (amount ≥ 0, at most two places and twelve digits; a blank justification
 * is none; at most 4000 characters) and create_request (a draft, unlocked
 * year; the line in that year and owned by the caller; requests open through
 * the deadline day on the department's calendar; one live request per line);
 * submit_request (a draft only, while open, needing both the amount and the
 * justification — BudgetRequestIncompleteError otherwise). Rows are built as
 * describe() builds them.
 *
 * Asserted: exactly two writes, the create's body exactly and the submit
 * with no body; the toasts; the card's figures, badge and buttons after each;
 * no GET left unmocked. Every name and figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const PERMISSIONS = ['finance.request'];
const OWNER = { id: 'pos-quartermaster', name: 'Quartermaster' };
const GEAR = { id: 'cat-turnout-gear', name: 'Turnout Gear' };
const LINE_LABEL = `${GEAR.name} · Department-wide`;
// UUID-shaped, as the backend's are.
const DRAFT_LINE = 'b0000000-0000-4000-8000-000000000041';
const REQUEST_ID = 'c0000000-0000-4000-8000-000000000051';
const AMOUNT_TYPED = '27500';
const JUSTIFICATION =
  'Six sets of turnout gear reach their ten-year retirement date next year, and two new recruits need gear of their own.';

const money = (n: number) => n.toFixed(2);

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  // A July–June fiscal year, so next year's draft is months from starting
  // whenever this is rendered.
  const startYear = today.getUTCMonth() >= 6 ? year : year - 1;
  const deadlineDay = zoneDay(21);
  return {
    today: dayKey(today),
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-40), 9, 0).toISOString(),
    saved: zoned(today, 10, 1).toISOString(),
    submitted: zoned(today, 10, 2).toISOString(),
    thisYear: {
      id: `fy-${String(startYear)}`,
      name: `FY ${String(startYear)}-${String(startYear + 1)}`,
      status: 'active',
    },
    nextYear: {
      id: `fy-${String(startYear + 1)}`,
      name: `FY ${String(startYear + 1)}-${String(startYear + 2)}`,
      status: 'draft',
    },
    deadline: dayKey(deadlineDay),
    // formatCalendarDate's wording.
    deadlineShown: deadlineDay.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** The active year's line: this year's figures the card compares against. */
const THIS_YEAR = { budgeted: 24000, spent: 17385.4 };
/** The draft year's copy, started at the line's current budget (start_from). */
const NEXT_YEAR = { budgeted: 24000 };

interface StoredRequest {
  id: string;
  requestedAmount: string | null;
  justification: string | null;
  status: 'draft' | 'submitted';
  submittedBy: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const state = {
  requests: [] as StoredRequest[],
  posts: [] as { path: string; body: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** FiscalYearOptionResponse, as fiscal_year_rows builds it. */
function yearRow(f: Fixtures, y: Fixtures['thisYear']) {
  const draft = y.status === 'draft';
  return {
    id: y.id,
    name: y.name,
    status: y.status,
    requestDeadline: draft ? f.deadline : null,
    // requests_open: a draft, unlocked year in the requests stage, through the deadline day.
    requestsOpen: draft && f.today <= f.deadline,
    planningStage: draft ? 'requests' : null,
  };
}

/** MyBudgetResponse for the draft year's line (list_my_budgets). */
function draftLineRow(f: Fixtures) {
  return {
    id: DRAFT_LINE,
    organizationId: ORG,
    fiscalYearId: f.nextYear.id,
    categoryId: GEAR.id,
    amountBudgeted: money(NEXT_YEAR.budgeted),
    amountSpent: '0.00',
    amountEncumbered: '0.00',
    notes: 'Turnout coats, pants, hoods and gloves.',
    categoryName: GEAR.name,
    fiscalYearName: f.nextYear.name,
    fiscalYearStatus: 'draft',
    stationId: null,
    stationName: null,
    // Copied with its own owner position, so nothing is inherited.
    ownerPositionId: OWNER.id,
    ownerPositionName: OWNER.name,
    effectiveOwnerPositionId: OWNER.id,
    effectiveOwnerPositionName: OWNER.name,
    ownerInherited: false,
    originalAmount: money(NEXT_YEAR.budgeted),
    amendmentsTotal: '0.00',
    amendmentCount: 0,
    pendingAmendmentCount: 0,
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: 'u-treasurer',
    createdAt: f.stamp,
    updatedAt: f.stamp,
    amountRemaining: money(NEXT_YEAR.budgeted),
    percentUsed: 0,
  };
}

/** BudgetRequestResponse, as describe() builds it. */
function requestRow(f: Fixtures, r: StoredRequest) {
  return {
    id: r.id,
    organizationId: ORG,
    fiscalYearId: f.nextYear.id,
    fiscalYearName: f.nextYear.name,
    budgetId: DRAFT_LINE,
    categoryId: GEAR.id,
    categoryName: GEAR.name,
    stationId: null,
    stationName: null,
    lineLabel: GEAR.name,
    isProposedLine: false,
    ownerPositionId: OWNER.id,
    ownerPositionName: OWNER.name,
    requestedAmount: r.requestedAmount,
    approvedAmount: null,
    status: r.status,
    justification: r.justification,
    decisionNote: null,
    submittedBy: r.submittedBy,
    submittedByName: r.submittedBy ? `${TEST_USER.first_name} ${TEST_USER.last_name}` : null,
    submittedAt: r.submittedAt,
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    reviewAmount: null,
    reviewNote: null,
    reviewedBy: null,
    reviewedByName: null,
    reviewedAt: null,
    lastYearFiscalYearName: f.thisYear.name,
    lastYearBudgeted: money(THIS_YEAR.budgeted),
    lastYearSpent: money(THIS_YEAR.spent),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** pydantic's Decimal(ge=0, max_digits=12, decimal_places=2), from a JSON number or string. */
function readAmount(value: unknown): { ok: true; value: string | null } | { ok: false; msg: string } {
  if (value === undefined || value === null) return { ok: true, value: null };
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d+(\.\d+)?$/.test(text)) return { ok: false, msg: 'Input should be a valid decimal' };
  const [whole = '', places = ''] = text.split('.');
  if (places.replace(/0+$/, '').length > 2)
    return { ok: false, msg: 'Decimal input should have no more than 2 decimal places' };
  if (whole.replace(/^0+/, '').length + 2 > 12)
    return { ok: false, msg: 'Decimal input should have no more than 12 digits in total' };
  return { ok: true, value: Number(text).toFixed(2) };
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
  // The position owns this year's line and next year's copy of it.
  await page.route('**/api/v1/finance/my-budgets/summary', (route) =>
    json(route, { ownsAny: true, plansNextYear: true })
  );
  await page.route('**/api/v1/finance/my-dues', (route) => json(route, []));
  // list_fiscal_year_options: active and draft years.
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [yearRow(f, f.nextYear), yearRow(f, f.thisYear)])
  );
  // proposal_options: the positions the member holds, then categories and stations.
  await page.route('**/api/v1/finance/budget-requests/proposal-options', (route) =>
    json(route, {
      positions: [OWNER],
      categories: [{ id: 'cat-fuel', name: 'Fuel' }, { id: 'cat-station-supplies', name: 'Station Supplies' }, GEAR],
      stations: [
        { id: 'fac-station-1', name: 'Station 1' },
        { id: 'fac-station-2', name: 'Station 2' },
      ],
    })
  );
  await page.route('**/api/v1/finance/budget-requests/my-lines**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('fiscal_year_id') !== f.nextYear.id) {
      return json(route, { detail: 'Fiscal year not found' }, 404);
    }
    const request = state.requests[0];
    return json(route, {
      fiscalYear: yearRow(f, f.nextYear),
      lines: [
        {
          budget: draftLineRow(f),
          request: request ? requestRow(f, request) : null,
          lastYearFiscalYearName: f.thisYear.name,
          lastYearBudgeted: money(THIS_YEAR.budgeted),
          lastYearSpent: money(THIS_YEAR.spent),
        },
      ],
    });
  });

  const isOpen = () => f.today <= f.deadline;
  await page.route(
    (url) => url.pathname === '/api/v1/finance/budget-requests',
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'GET') {
        // list_requests for an owner: their lines' requests, newest first.
        const year = url.searchParams.get('fiscal_year_id');
        const rows = year === f.nextYear.id ? state.requests : [];
        return json(
          route,
          rows.map((r) => requestRow(f, r))
        );
      }
      if (req.method() !== 'POST') return route.fallback();
      state.posts.push({ path: url.pathname, body: req.postData() });
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      // BudgetRequestCreate (camelCase aliases, populate_by_name).
      const fyId = body.fiscalYearId ?? body.fiscal_year_id;
      if (typeof fyId !== 'string') {
        return json(
          route,
          { detail: [{ loc: ['body', 'fiscal_year_id'], msg: 'Field required', type: 'missing' }] },
          422
        );
      }
      const amount = readAmount(body.requestedAmount ?? body.requested_amount);
      if (!amount.ok) {
        return json(route, { detail: [{ loc: ['body', 'requested_amount'], msg: amount.msg, type: 'decimal' }] }, 422);
      }
      const rawJustification = body.justification;
      if (typeof rawJustification === 'string' && rawJustification.length > 4000) {
        return json(
          route,
          {
            detail: [
              { loc: ['body', 'justification'], msg: 'String should have at most 4000 characters', type: 'too_long' },
            ],
          },
          422
        );
      }
      const justification = typeof rawJustification === 'string' ? rawJustification.trim() || null : null;
      // create_request.
      if (fyId !== f.nextYear.id) {
        return json(
          route,
          {
            detail:
              fyId === f.thisYear.id
                ? 'Budget requests can only be made for a draft fiscal year.'
                : 'Fiscal year not found',
          },
          400
        );
      }
      const budgetId = body.budgetId ?? body.budget_id;
      if (budgetId !== DRAFT_LINE) {
        return json(route, { detail: `That budget line is not in ${f.nextYear.name}.` }, 400);
      }
      if (body.categoryId || body.stationId) {
        return json(
          route,
          { detail: 'A request for an existing line names the line, not a category or station.' },
          400
        );
      }
      if (!isOpen()) return json(route, { detail: `The request deadline for ${f.nextYear.name} has passed.` }, 400);
      if (state.requests.length > 0) {
        return json(
          route,
          { detail: 'This line already has a request for the year. Edit that one, or wait for it to be declined.' },
          409
        );
      }
      const created: StoredRequest = {
        id: REQUEST_ID,
        requestedAmount: amount.value,
        justification,
        status: 'draft',
        submittedBy: null,
        submittedAt: null,
        createdAt: f.saved,
        updatedAt: f.saved,
      };
      state.requests.push(created);
      return json(route, requestRow(f, created), 201);
    }
  );
  await page.route(
    (url) => url.pathname === `/api/v1/finance/budget-requests/${REQUEST_ID}/submit`,
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      state.posts.push({ path: new URL(req.url()).pathname, body: req.postData() });
      const request = state.requests.find((r) => r.id === REQUEST_ID);
      if (!request) return json(route, { detail: 'Budget request not found' }, 404);
      // submit_request: _authorize_owner_change, then a draft only, then both fields.
      if (!isOpen()) return json(route, { detail: `The request deadline for ${f.nextYear.name} has passed.` }, 400);
      if (request.status !== 'draft') return json(route, { detail: 'Only a draft request can be submitted.' }, 400);
      const detail: { loc: string[]; msg: string; type: string }[] = [];
      if (request.requestedAmount === null) {
        detail.push({
          loc: ['body', 'requested_amount'],
          msg: 'Enter the amount you are requesting before you submit.',
          type: 'value_error',
        });
      }
      if (!request.justification) {
        detail.push({
          loc: ['body', 'justification'],
          msg: 'Say what the money is for before you submit.',
          type: 'value_error',
        });
      }
      if (detail.length > 0) return json(route, { detail }, 422);
      request.status = 'submitted';
      request.submittedBy = TEST_USER.id;
      request.submittedAt = f.submitted;
      request.updatedAt = f.submitted;
      return json(route, requestRow(f, request));
    }
  );
}

interface TapWindow {
  __videoTap: (x: number, y: number) => void;
  __videoRelease: () => void;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8iz-next-year-request', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/my-dues');

  const main = page.getByRole('main');
  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  await main.getByRole('heading', { name: 'My Dues', exact: true }).waitFor();
  await main.getByText('You have no dues', { exact: true }).waitFor();
  await settle(page);

  /**
   * The tab bar's More, pressed where it sits. `tap` reads anything in the
   * bottom 90px as hidden under the tab bar and scrolls before giving up.
   */
  const tapMore = async () => {
    const more = await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ }));
    const box = await more.boundingBox();
    if (!box) throw new Error('More has no bounding box');
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.evaluate(([px, py]) => (window as unknown as TapWindow).__videoTap(px ?? 0, py ?? 0), [x, y]);
    await page.waitForTimeout(380);
    await page.mouse.click(x, y);
    await page.evaluate(() => (window as unknown as TapWindow).__videoRelease());
  };

  const card = main.getByRole('listitem', { name: LINE_LABEL });
  const dd = (term: string) =>
    card.locator('div', { has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) }).locator('dd');
  const badge = card.locator('span.badge');
  const button = (name: string) => card.getByRole('button', { name, exact: true });
  const cardButtons = card.getByRole('button');

  await recordShots(page, '8iz-next-year-request', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await tapMore();
      await menu.waitFor();
      await page.waitForTimeout(300);
      const finance = menuEntry(menu, { name: 'Finance', exact: true });
      if ((await finance.getAttribute('aria-expanded')) !== 'true') {
        await centre(page, finance);
        await tap(page, finance);
        await expect(finance).toHaveAttribute('aria-expanded', 'true');
      }
      // No finance.view: the request lists are the member's own, "My …".
      await expect(menuEntry(menu, { name: 'My Purchase Requests', exact: true })).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('menu', async () => {
      const entry = menuEntry(menu, { name: "Next year's budget", exact: true });
      // The Treasurer's review screen is finance.manage's, not offered here.
      await expect(menuEntry(menu, { name: 'Budget requests', exact: true })).toHaveCount(0);
      await centre(page, entry);
      await page.waitForTimeout(1600);
      await tap(page, entry);
      await page.waitForURL('**/finance/budget-requests');
      await expect(main.getByRole('heading', { name: "Next year's budget", exact: true, level: 1 })).toBeVisible();
      await card.waitFor();
      // One draft year: no Fiscal year picker.
      await expect(main.getByLabel('Fiscal year')).toHaveCount(0);
      await settle(page);
      await page.waitForTimeout(800);
    });

    await shot('page', async () => {
      const banner = main.getByRole('region', { name: 'Request deadline' });
      await expect(banner).toContainText(`Requests close ${f.deadlineShown}`);
      await expect(banner).toContainText(
        `Requests for ${f.nextYear.name} stay open through the end of the deadline day.`
      );
      await expect(
        main.getByRole('heading', { name: `Your budget lines in ${f.nextYear.name}`, level: 2 })
      ).toBeVisible();
      await expect(card).toContainText(`Owner: ${OWNER.name}`);
      await expect(dd(`Budgeted ${f.thisYear.name}`)).toHaveText('$24,000.00');
      await expect(dd(`Spent ${f.thisYear.name}`)).toHaveText('$17,385.40');
      await expect(dd('Requested')).toHaveText('No request yet');
      await expect(dd('Approved')).toHaveText('-');
      await expect(badge).toHaveCount(0);
      await expect(cardButtons).toHaveText(['Request an amount']);
      await centre(page, banner);
      await page.waitForTimeout(1800);
      await centre(page, card);
      await page.waitForTimeout(1500);
    });

    const amountBox = dialog.getByRole('spinbutton', { name: 'Amount requested' });
    const justificationBox = dialog.getByRole('textbox', { name: 'Justification' });
    await shot('request', async () => {
      await tap(page, button('Request an amount'));
      await dialog.getByRole('heading', { name: 'Request an amount' }).waitFor();
      await expect(dialog).toContainText(
        `What ${LINE_LABEL} needs in ${f.nextYear.name}. It is saved as a draft; the Treasurer sees it once you submit it. The amount and justification can wait until then; submitting needs both. This year's budget is $24,000.00.`
      );
      await settle(page);
      await page.waitForTimeout(500);
      await tap(page, amountBox);
      await amountBox.pressSequentially(AMOUNT_TYPED, { delay: 110 });
      await expect(amountBox).toHaveValue(AMOUNT_TYPED);
      await page.waitForTimeout(300);
      await tap(page, justificationBox);
      await justificationBox.pressSequentially(JUSTIFICATION, { delay: 16 });
      await expect(justificationBox).toHaveValue(JUSTIFICATION);
      await page.waitForTimeout(400);
    });

    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Save draft', exact: true }));
      await expect(toast).toHaveText('Draft request saved. Submit it when it is ready.');
      await expect(dialog).toBeHidden();
      expect(state.posts).toHaveLength(1);
      expect(state.posts[0]?.path).toBe('/api/v1/finance/budget-requests');
      expect(JSON.parse(state.posts[0]?.body ?? 'null')).toEqual({
        fiscalYearId: f.nextYear.id,
        budgetId: DRAFT_LINE,
        requestedAmount: '27500.00',
        justification: JUSTIFICATION,
      });
      await expect(badge).toHaveText('Draft');
      await expect(dd('Requested')).toHaveText('$27,500.00');
      await expect(cardButtons).toHaveText(['Submit', 'Edit', 'Delete draft']);
      await centre(page, card);
      await page.waitForTimeout(1500);
    });

    await shot('submit', async () => {
      await tap(page, button('Submit'));
      await expect(toast.filter({ hasText: 'Request submitted to the Treasurer' })).toBeVisible();
      expect(state.posts).toHaveLength(2);
      expect(state.posts[1]?.path).toBe(`/api/v1/finance/budget-requests/${REQUEST_ID}/submit`);
      expect(state.posts[1]?.body).toBeNull();
      await expect(badge).toHaveText('Submitted');
      await expect(dd('Requested')).toHaveText('$27,500.00');
      await expect(dd('Approved')).toHaveText('-');
      await expect(cardButtons).toHaveText(['Edit', 'Withdraw']);
      await centre(page, card);
      await page.waitForTimeout(2000);
    });
  });

  // The create and the submit, and nothing else.
  expect(state.writes).toEqual([
    'POST /api/v1/finance/budget-requests',
    `POST /api/v1/finance/budget-requests/${REQUEST_ID}/submit`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
