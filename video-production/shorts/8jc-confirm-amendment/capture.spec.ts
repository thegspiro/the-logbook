import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8JC — "Confirming a Budget Amendment", on a phone.
 *
 * Yesterday the Treasurer (finance.view, finance.manage) entered a +$1,200.00
 * amendment to the Hose & Nozzles line, approved by a board vote; it is
 * pending, so the line still reads Budgeted $18,000. The Treasurer's Finance >
 * Budget amendments queue (PendingAmendmentsPage) lists it with Withdraw and
 * no Confirm. Off camera the President (finance.view, finance.budget_review)
 * signs in: the same queue offers Confirm and Reject. The President opens the
 * line from the row's link (BudgetDetailPage), where the amendment is marked
 * Pending confirmation under "1 amendment is awaiting confirmation by a second
 * officer…", taps Confirm, reads the useConfirm note "This raises the line's
 * budget by $1,200.00. Confirm only if it matches what {approver} approved."
 * and taps Confirm amendment. The line then reads Original budget $18,000.00,
 * Current budget $19,200.00, Amendments +$1,200.00 (1), and the amendment
 * "Confirmed {today} by Jordan Avery".
 *
 * The stand-in server applies FinanceService's rules: list_pending_amendments
 * (pending rows only, oldest first, with the line's category, station and
 * fiscal year) and confirm_budget_amendment (_pending_amendment: the line,
 * then the amendment on that line, 404 otherwise, 409 once decided;
 * assert_different_person refuses whoever entered it; a locked year is
 * refused; the total stays under the column's limit; then amount_budgeted
 * moves). _budget_row and list_budget_amendments supply the figures and rows.
 *
 * Asserted: exactly one write, the POST of the confirmation with no body,
 * made by the President; no GET is left unmocked. Every name and amount is
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const LINE = 'b0000000-0000-4000-8000-000000000031';
const HOSE = 'cat-hose-nozzles';
const AMENDMENT = 'a0000000-0000-4000-8000-000000000015';
const CATEGORY = 'Hose & Nozzles';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];
const TREASURER_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const PRESIDENT = {
  id: 'u-javery',
  username: 'javery',
  email: 'javery@example.com',
  first_name: 'Jordan',
  last_name: 'Avery',
  permissions: ['finance.view', 'finance.budget_review', 'finance.request'],
};
const PRESIDENT_NAME = `${PRESIDENT.first_name} ${PRESIDENT.last_name}`;
const REASON = 'Two replacement lengths of attack hose for Engine 2.';
const SPENT = 9400;
const COMMITTED = 2100;
const MAX_BUDGET = 9999999999.99;
const SELF_CONFIRM =
  'You cannot confirm your own budget amendment. Separation of duties requires a second person, so this must go to another authorized approver.';

interface Amendment {
  id: string;
  amount: string;
  reason: string;
  approvedBy: string;
  approvedOn: string;
  createdBy: string;
  enteredByName: string;
  createdAt: string;
  status: 'pending' | 'confirmed' | 'rejected';
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
}

const state = {
  who: TEST_USER.id as string,
  budgeted: 18000,
  locked: false,
  amendments: [] as Amendment[],
  posts: [] as { path: string; body: string | null; who: string }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const money = (n: number) => n.toFixed(2);
const shown = (key: string) => {
  const [y = '', m = '', d = ''] = key.split('-');
  return `${String(Number(m))}/${String(Number(d))}/${y}`;
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  const voteDay = zoneDay(-6);
  const fy = {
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
    createdBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const approvedBy = `Board vote ${String(voteDay.getUTCMonth() + 1)}/${String(voteDay.getUTCDate())}`;
  // Entered by the Treasurer yesterday afternoon, still pending.
  const entered: Amendment = {
    id: AMENDMENT,
    amount: '1200.00',
    reason: REASON,
    approvedBy,
    approvedOn: dayKey(voteDay),
    createdBy: TEST_USER.id,
    enteredByName: TREASURER_NAME,
    createdAt: zoned(zoneDay(-1), 16, 10).toISOString(),
    status: 'pending',
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
  };
  return { today, fy, stamp, entered, approvedBy, voteKey: dayKey(voteDay), now: zoned(today, 10, 0) };
}
type Fixtures = ReturnType<typeof fixtures>;

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures) {
  const confirmed = state.amendments.filter((a) => a.status === 'confirmed');
  const total = confirmed.reduce((s, a) => s + Number(a.amount), 0);
  return {
    id: LINE,
    organizationId: ORG,
    fiscalYearId: f.fy.id,
    categoryId: HOSE,
    amountBudgeted: money(state.budgeted),
    amountSpent: money(SPENT),
    amountEncumbered: money(COMMITTED),
    notes: null,
    categoryName: CATEGORY,
    fiscalYearName: f.fy.name,
    fiscalYearStatus: 'active',
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: `pos-${HOSE}`,
    effectiveOwnerPositionName: 'Engine Captain',
    ownerInherited: true,
    originalAmount: money(state.budgeted - total),
    amendmentsTotal: money(total),
    amendmentCount: confirmed.length,
    pendingAmendmentCount: state.amendments.filter((a) => a.status === 'pending').length,
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

/** BudgetAmendmentResponse, as list_budget_amendments builds it (nothing here is reversed). */
const amendmentRow = (a: Amendment) => ({
  id: a.id,
  organizationId: ORG,
  budgetId: LINE,
  amount: a.amount,
  reason: a.reason,
  approvedBy: a.approvedBy,
  approvedOn: a.approvedOn,
  createdBy: a.createdBy,
  enteredByName: a.enteredByName,
  createdAt: a.createdAt,
  reversesAmendmentId: null,
  isReversal: Number(a.amount) < 0,
  reversedByAmendmentId: null,
  reversedAt: null,
  reversedByName: null,
  reversalStatus: null,
  reversedAmount: null,
  reversesAmendmentRef: null,
  status: a.status,
  decidedBy: a.decidedBy,
  decidedByName: a.decidedByName,
  decidedAt: a.decidedAt,
  decisionNote: null,
});

/** PendingBudgetAmendmentResponse, as list_pending_amendments builds it. */
const pendingRow = (f: Fixtures, a: Amendment) => ({
  ...amendmentRow(a),
  categoryName: CATEGORY,
  stationName: null,
  fiscalYearId: f.fy.id,
  fiscalYearName: f.fy.name,
  yearLocked: state.locked,
  reversedAmendmentAmount: null,
  reversedAmendmentApprovedOn: null,
});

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
    json(route, {
      configured: true,
      enabled_modules: ['events', 'training', 'finance'],
      module_settings: {},
    })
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
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route('**/api/v1/finance/budget-categories', (route) => json(route, []));
  await page.route('**/api/v1/finance/budget-amendments/pending', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    // Pending only, oldest first.
    const rows = state.amendments
      .filter((a) => a.status === 'pending')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((a) => pendingRow(f, a));
    return json(route, rows);
  });

  const base = `/api/v1/finance/budgets/${LINE}`;
  await page.route(
    (url) => url.pathname === base || url.pathname.startsWith(`${base}/`),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.slice(base.length);
      const method = req.method();

      if (sub === '' && method === 'GET') return json(route, budgetRow(f));
      if (sub === '/transactions' && method === 'GET') {
        return json(route, {
          items: [],
          total: 0,
          limit: Number(url.searchParams.get('limit') ?? 20),
          offset: 0,
        });
      }
      if (sub === '/amendments' && method === 'GET') {
        // Newest first, as list_budget_amendments orders them.
        return json(route, [...state.amendments].reverse().map(amendmentRow));
      }

      const confirm = /^\/amendments\/([^/]+)\/confirm$/.exec(sub);
      if (confirm && method === 'POST') {
        state.posts.push({ path: url.pathname, body: req.postData(), who: state.who });
        // _pending_amendment: on this line, and still pending.
        const target = state.amendments.find((a) => a.id === confirm[1]);
        if (!target) return json(route, { detail: 'Amendment not found' }, 404);
        if (target.status !== 'pending') {
          return json(route, { detail: 'This amendment has already been confirmed or rejected.' }, 409);
        }
        // assert_different_person: never whoever entered it.
        if (target.createdBy === state.who) return json(route, { detail: SELF_CONFIRM }, 400);
        if (state.locked) {
          return json(
            route,
            { detail: 'This fiscal year is locked. Budget amounts can no longer be changed or amended.' },
            400
          );
        }
        const next = state.budgeted + Number(target.amount);
        if (next > MAX_BUDGET) {
          return json(route, { detail: 'That amendment would take the budget past its limit.' }, 400);
        }
        if (Number(target.amount) < 0 && next < SPENT + COMMITTED) {
          return json(route, { detail: 'Insufficient available budget' }, 409);
        }
        state.budgeted = next;
        target.status = 'confirmed';
        target.decidedBy = state.who;
        target.decidedByName = PRESIDENT_NAME;
        target.decidedAt = zoned(f.today, 10, 20).toISOString();
        return json(route, { amendment: amendmentRow(target), budget: budgetRow(f) });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jc-confirm-amendment', async ({ page }) => {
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
  state.amendments = [f.entered];
  const today = dayKey(f.today);
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const queue = main.getByRole('list', { name: 'Pending amendments' });
  const queueRow = queue.getByRole('listitem').filter({ hasText: CATEGORY });
  const rowLabel = `amendment of +$1,200.00 on ${CATEGORY}`;
  const list = main.getByRole('list', { name: 'Amendments' });
  const lineRow = list.getByRole('listitem').filter({ hasText: /^\+\$1,200\.00/ });
  const lineLabel = `${shown(f.voteKey)} amendment of +$1,200.00`;
  const figure = (label: string) =>
    main
      .locator('dl div')
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator('dd');
  const pendingNotice = main.getByText(
    '1 amendment is awaiting confirmation by a second officer and is not yet in these figures.',
    { exact: true }
  );

  await page.goto('/finance/budget-amendments');
  await main.getByRole('heading', { name: 'Budget amendments awaiting confirmation' }).waitFor();
  await queueRow.waitFor();
  await settle(page);

  await recordShots(page, '8jc-confirm-amendment', async (shot) => {
    await shot('hook', async () => {
      await expect(queue.getByRole('listitem')).toHaveCount(1);
      await expect(queueRow).toContainText(f.fy.name);
      await expect(queueRow).toContainText('+$1,200.00');
      await expect(queueRow).toContainText(`Approved ${shown(f.voteKey)} by ${f.approvedBy}`);
      await expect(queueRow).toContainText(REASON);
      await page.waitForTimeout(1500);
      await centre(page, queueRow);
    });

    await shot(
      'own',
      async () => {
        await expect(queueRow).toContainText(`Entered by ${TREASURER_NAME} on`);
        const withdraw = queueRow.getByRole('button', { name: `Withdraw the ${rowLabel}` });
        await expect(withdraw).toBeVisible();
        await expect(queueRow.getByRole('button', { name: /^Confirm/ })).toHaveCount(0);
        await expect(queueRow.getByRole('button', { name: /^Reject/ })).toHaveCount(0);
        await centre(page, withdraw);
        await page.waitForTimeout(800);
      },
      async () => {
        // Off camera, after the still and the narration hold on the
        // Treasurer's queue: the President signs in and the queue loads afresh.
        state.who = PRESIDENT.id;
        await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, ...PRESIDENT }));
        await page.goto('/finance/budget-amendments');
        await main.getByRole('heading', { name: 'Budget amendments awaiting confirmation' }).waitFor();
        await queueRow.waitFor();
        await queueRow.getByRole('button', { name: `Confirm the ${rowLabel}` }).waitFor();
        await settle(page);
      }
    );

    await shot('reviewer', async () => {
      const confirmButton = queueRow.getByRole('button', { name: `Confirm the ${rowLabel}` });
      await expect(queueRow.getByRole('button', { name: `Reject the ${rowLabel}` })).toBeVisible();
      await expect(queueRow.getByRole('button', { name: /^Withdraw/ })).toHaveCount(0);
      await centre(page, confirmButton);
      await page.waitForTimeout(1200);
    });

    await shot('line', async () => {
      const link = queueRow.getByRole('link', { name: CATEGORY });
      await centre(page, link);
      await page.waitForTimeout(400);
      await tap(page, link);
      await expect(page).toHaveURL(new RegExp(`/finance/budgets/${LINE}$`));
      await main.getByRole('heading', { name: CATEGORY }).waitFor();
      await expect(pendingNotice).toBeVisible();
      // No confirmed amendment yet, so no Original / Current budget figures.
      await expect(main.getByText('Original budget', { exact: true })).toHaveCount(0);
      await expect(main.getByText('Budgeted', { exact: true })).toBeVisible();
      await expect(main.getByText('$18,000', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Add amendment' })).toHaveCount(0);
      await settle(page);
      await centre(page, pendingNotice);
      await page.waitForTimeout(1200);
      await expect(lineRow.getByText('Pending confirmation', { exact: true })).toBeVisible();
      await centre(page, lineRow);
    });

    await shot('check', async () => {
      await expect(lineRow).toContainText(`Approved ${shown(f.voteKey)} by ${f.approvedBy}`);
      await expect(lineRow).toContainText(REASON);
      await expect(lineRow).toContainText(`Entered by ${TREASURER_NAME} on`);
      await expect(lineRow.getByRole('button', { name: `Reject the ${lineLabel}` })).toBeVisible();
      await page.waitForTimeout(1600);
      const confirmButton = lineRow.getByRole('button', { name: `Confirm the ${lineLabel}` });
      await centre(page, confirmButton);
      await tap(page, confirmButton);
      await dialog.waitFor();
      await settle(page);
    });

    await shot('note', async () => {
      await expect(dialog.getByRole('heading', { name: 'Confirm amendment' })).toBeVisible();
      await expect(dialog).toContainText(
        `This raises the line's budget by $1,200.00. Confirm only if it matches what ${f.approvedBy} approved.`
      );
      await expect(dialog.getByRole('button', { name: 'Not yet' })).toBeVisible();
      await page.waitForTimeout(2200);
      await tap(page, dialog.getByRole('button', { name: 'Confirm amendment' }));
      await expect(toast).toHaveText('Amendment confirmed');
      await expect(dialog).toBeHidden();
      expect(state.posts).toEqual([
        {
          path: `/api/v1/finance/budgets/${LINE}/amendments/${AMENDMENT}/confirm`,
          body: null,
          who: PRESIDENT.id,
        },
      ]);
    });

    await shot('confirmed', async () => {
      await expect(figure('Original budget')).toHaveText('$18,000.00');
      await expect(figure('Current budget')).toHaveText('$19,200.00');
      await expect(figure('Amendments')).toHaveText('+$1,200.00 (1)');
      await expect(pendingNotice).toHaveCount(0);
      await centre(page, figure('Current budget'));
      await page.waitForTimeout(1800);
      const confirmedLine = lineRow.getByText(`Confirmed ${shown(today)} by ${PRESIDENT_NAME}`, { exact: true });
      await expect(confirmedLine).toBeVisible();
      await expect(lineRow.getByText('Pending confirmation', { exact: true })).toHaveCount(0);
      await expect(lineRow.getByRole('button')).toHaveCount(0);
      await centre(page, confirmedLine);
      await page.waitForTimeout(2000);
    });
  });

  // The confirmation, and nothing else.
  expect(state.writes).toEqual([`POST /api/v1/finance/budgets/${LINE}/amendments/${AMENDMENT}/confirm`]);
  expect([...state.unmocked]).toEqual([]);
});
