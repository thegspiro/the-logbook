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
 * Short 8HP — "A Budget Amendment Needs a Second Officer", on a phone.
 *
 * The Treasurer (finance.view, finance.manage) opens Turnout Gear from
 * Finance › Budgets and records an amendment on its page (AmendmentDialog:
 * Amount added, Reason, Approved by, Approval date; Record amendment). It is
 * entered pending: the list marks it Pending confirmation, the card says one
 * amendment is awaiting a second officer, the budget still reads $42,000, and
 * the Treasurer is offered Withdraw on their own entry but no Confirm
 * (asserted). Signed in again as the President (finance.view,
 * finance.budget_review), the same line offers Confirm; the confirmation's
 * wording is BudgetDetailPage's own, and once confirmed the card shows
 * Original budget, Current budget and Amendments: +$2,500.00 (1).
 *
 * The stand-in server applies FinanceService's rules: add_budget_amendment
 * (amount above zero, a reason and an approver, an approval date not after
 * the department's today, the year not locked, the total within the
 * column's limit; entered pending, the line unmoved) and
 * confirm_budget_amendment (pending only; assert_different_person refuses
 * whoever entered it with its own message; then amount_budgeted rises).
 * _budget_row's figures follow: amendments_total and amendment_count count
 * confirmed amendments only, pending ones apart, and original_amount is the
 * current amount less the confirmed total.
 *
 * Asserted: exactly two writes, the POST of the amendment with its body
 * field for field, and the POST of the confirmation with no body, made by the
 * President; no GET is left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const LINE = 'b0000000-0000-4000-8000-000000000042';
const GEAR = 'cat-turnout-gear';
const AMENDMENT = 'a0000000-0000-4000-8000-000000000007';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];
const PRESIDENT = {
  id: 'u-javery',
  username: 'javery',
  email: 'javery@example.com',
  first_name: 'Jordan',
  last_name: 'Avery',
  permissions: ['finance.view', 'finance.budget_review', 'finance.request'],
};
const REASON = 'Four more sets for the spring recruit class.';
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
  budgeted: 42000,
  amendments: [] as Amendment[],
  posts: [] as { path: string; body: string | null; who: string }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  const approvedDay = zoneDay(-6);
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
  const categories = [
    { id: 'cat-fuel', name: 'Fuel', owner: 'Fleet Officer' },
    {
      id: 'cat-station-supplies',
      name: 'Station Supplies',
      owner: 'Station Captain',
    },
    { id: GEAR, name: 'Turnout Gear', owner: 'Quartermaster' },
  ];
  const lines = [
    {
      id: 'bud-fuel',
      categoryId: 'cat-fuel',
      budgeted: 18000,
      spent: 8920.5,
      encumbered: 500,
    },
    {
      id: 'bud-station-supplies',
      categoryId: 'cat-station-supplies',
      budgeted: 6500,
      spent: 2210.75,
      encumbered: 0,
    },
    {
      id: LINE,
      categoryId: GEAR,
      budgeted: 42000,
      spent: 15600,
      encumbered: 3200,
    },
  ];
  return {
    today,
    fy,
    categories,
    lines,
    stamp,
    approvedOn: dayKey(approvedDay),
    approvedBy: `Board vote ${String(approvedDay.getUTCMonth() + 1)}/${String(approvedDay.getUTCDate())}`,
    now: zoned(today, 10, 0),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const money = (n: number) => n.toFixed(2);

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures, line: Fixtures['lines'][number]) {
  const cat = f.categories.find((c) => c.id === line.categoryId);
  const own = line.id === LINE ? state.amendments : [];
  const confirmed = own.filter((a) => a.status === 'confirmed');
  const total = confirmed.reduce((s, a) => s + Number(a.amount), 0);
  const budgeted = line.id === LINE ? state.budgeted : line.budgeted;
  return {
    id: line.id,
    organizationId: ORG,
    fiscalYearId: f.fy.id,
    categoryId: line.categoryId,
    amountBudgeted: money(budgeted),
    amountSpent: money(line.spent),
    amountEncumbered: money(line.encumbered),
    notes: null,
    categoryName: cat?.name ?? null,
    fiscalYearName: f.fy.name,
    fiscalYearStatus: 'active',
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: `pos-${line.categoryId}`,
    effectiveOwnerPositionName: cat?.owner ?? null,
    ownerInherited: true,
    originalAmount: money(budgeted - total),
    amendmentsTotal: money(total),
    amendmentCount: confirmed.length,
    pendingAmendmentCount: own.filter((a) => a.status === 'pending').length,
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

/** BudgetAmendmentResponse. */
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
  isReversal: false,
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

const categoryRow = (f: Fixtures, c: Fixtures['categories'][number], i: number) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: null,
  parentCategoryId: null,
  sortOrder: i,
  isActive: true,
  qbAccountName: null,
  ownerPositionId: `pos-${c.id}`,
  ownerPositionName: c.owner,
  functionalClass: null,
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [],
  path: [c.name],
  inactiveThrough: null,
  createdAt: f.stamp,
  updatedAt: f.stamp,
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
  await page.route('**/api/v1/finance/budget-categories', (route) =>
    json(
      route,
      f.categories.map((c, i) => categoryRow(f, c, i))
    )
  );

  const base = '/api/v1/finance/budgets';
  await page.route(
    (url) => url.pathname === base || url.pathname.startsWith(`${base}/`),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(base.length);
      const method = req.method();

      if (path === '' && method === 'GET') {
        expect(url.searchParams.get('fiscal_year_id')).toBe(f.fy.id);
        return json(
          route,
          f.lines.map((line) => budgetRow(f, line))
        );
      }
      const line = f.lines.find((l) => path === `/${l.id}` || path.startsWith(`/${l.id}/`));
      if (!line) return route.fallback();
      const sub = path.slice(`/${line.id}`.length);

      if (sub === '' && method === 'GET') return json(route, budgetRow(f, line));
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
        const own = line.id === LINE ? [...state.amendments].reverse() : [];
        return json(route, own.map(amendmentRow));
      }
      if (sub === '/amendments' && method === 'POST' && line.id === LINE) {
        state.posts.push({
          path: url.pathname,
          body: req.postData(),
          who: state.who,
        });
        // BudgetAmendmentCreate, then FinanceService.add_budget_amendment.
        const body = req.postDataJSON() as {
          amount: string;
          reason: string;
          approvedBy: string;
          approvedOn: string;
        };
        const amount = Math.round(Number(body.amount) * 100) / 100;
        if (!(amount > 0)) return json(route, { detail: 'The amount added must be greater than zero.' }, 400);
        if (!body.reason.trim()) return json(route, { detail: 'Give a reason for the amendment.' }, 400);
        if (!body.approvedBy.trim()) return json(route, { detail: 'Say who approved the amendment.' }, 400);
        if (body.approvedOn > dayKey(f.today)) {
          return json(route, { detail: 'The approval date cannot be in the future.' }, 400);
        }
        if (f.fy.isLocked) {
          return json(
            route,
            {
              detail: 'This fiscal year is locked. Budget amounts can no longer be changed or amended.',
            },
            400
          );
        }
        if (state.budgeted + amount > MAX_BUDGET) {
          return json(route, { detail: 'That amendment would take the budget past its limit.' }, 400);
        }
        const entered: Amendment = {
          id: AMENDMENT,
          amount: money(amount),
          reason: body.reason.trim(),
          approvedBy: body.approvedBy.trim(),
          approvedOn: body.approvedOn,
          createdBy: state.who,
          enteredByName: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
          createdAt: zoned(f.today, 10, 0).toISOString(),
          status: 'pending',
          decidedBy: null,
          decidedByName: null,
          decidedAt: null,
        };
        state.amendments.push(entered);
        return json(route, { amendment: amendmentRow(entered), budget: budgetRow(f, line) }, 201);
      }
      const confirm = /^\/amendments\/([^/]+)\/confirm$/.exec(sub);
      if (confirm && method === 'POST') {
        state.posts.push({
          path: url.pathname,
          body: req.postData(),
          who: state.who,
        });
        const target = state.amendments.find((a) => a.id === confirm[1]);
        if (!target) return json(route, { detail: 'Amendment not found' }, 404);
        if (target.status !== 'pending') {
          return json(
            route,
            {
              detail: 'This amendment has already been confirmed or rejected.',
            },
            409
          );
        }
        // assert_different_person: never whoever entered it.
        if (target.createdBy === state.who) return json(route, { detail: SELF_CONFIRM }, 400);
        state.budgeted += Number(target.amount);
        target.status = 'confirmed';
        target.decidedBy = state.who;
        target.decidedByName = `${PRESIDENT.first_name} ${PRESIDENT.last_name}`;
        target.decidedAt = zoned(f.today, 10, 20).toISOString();
        return json(route, {
          amendment: amendmentRow(target),
          budget: budgetRow(f, line),
        });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hp-budget-amendment', async ({ page }) => {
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
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  // Off camera, the line's page once, so the dev server has built its code
  // before the shots reach it.
  await page.goto(`/finance/budgets/${LINE}`);
  await page.getByRole('main').getByRole('button', { name: 'Add amendment' }).waitFor();
  await page.goto('/finance/budgets');

  const main = page.getByRole('main');
  const lineLink = main.getByRole('link', {
    name: 'Turnout Gear',
    exact: true,
  });
  await lineLink.waitFor();
  await settle(page);

  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const list = main.getByRole('list', { name: 'Amendments' });

  await recordShots(page, '8hp-budget-amendment', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(700);
      await centre(page, lineLink);
      await page.waitForTimeout(900);
      await tap(page, lineLink);
      await page.waitForURL(`**/finance/budgets/${LINE}`);
      await main.getByRole('heading', { name: 'Turnout Gear' }).waitFor();
      await main.getByRole('button', { name: 'Add amendment' }).waitFor();
      await expect(main.getByText('No amendments have been recorded for this line.')).toBeVisible();
      await settle(page);
    });

    await shot('form', async () => {
      await tap(page, main.getByRole('button', { name: 'Add amendment' }));
      await dialog.waitFor();
      await expect(dialog.getByRole('heading', { name: 'Add amendment' })).toBeVisible();
      await expect(dialog.locator('#amendment-form-description')).toHaveText(
        'Extra money approved for Turnout Gear. The budget goes up by this amount once a second officer confirms it. An amendment is kept as a record and cannot be edited or removed later; a mistaken one is corrected by reversing it.'
      );
      await settle(page);
      const amount = dialog.getByRole('spinbutton', { name: 'Amount added' });
      await tap(page, amount);
      await amount.pressSequentially('2500', { delay: 50 });
      const reason = dialog.getByRole('textbox', { name: 'Reason' });
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 10 });
      const approvedBy = dialog.getByRole('textbox', { name: 'Approved by' });
      await centre(page, approvedBy);
      await tap(page, approvedBy);
      await approvedBy.pressSequentially(f.approvedBy, { delay: 30 });
      const approvedOn = dialog.getByLabel('Approval date');
      await expect(approvedOn).toHaveValue(dayKey(f.today));
      await centre(page, approvedOn);
      await tap(page, approvedOn);
      await approvedOn.fill(f.approvedOn);
      await page.waitForTimeout(500);
    });

    await shot('record', async () => {
      const record = dialog.getByRole('button', { name: 'Record amendment' });
      await centre(page, record);
      await tap(page, record);
      await expect(toast).toHaveText('Amendment recorded — awaiting confirmation by a second officer');
      await expect(dialog).toBeHidden();
      expect(state.posts).toHaveLength(1);
      expect(state.posts[0]?.path).toBe(`/api/v1/finance/budgets/${LINE}/amendments`);
      expect(state.posts[0]?.who).toBe(TEST_USER.id);
      expect(JSON.parse(state.posts[0]?.body ?? 'null')).toEqual({
        amount: '2500.00',
        reason: REASON,
        approvedBy: f.approvedBy,
        approvedOn: f.approvedOn,
      });
      await settle(page);
    });

    await shot(
      'pending',
      async () => {
        const waiting = main.getByText(
          '1 amendment is awaiting confirmation by a second officer and is not yet in these figures.',
          { exact: true }
        );
        await expect(waiting).toBeVisible();
        // The card's first figure is still the budget as set, under "Budgeted".
        await expect(main.getByText('Budgeted', { exact: true })).toBeVisible();
        await expect(main.getByText('$42,000', { exact: true })).toBeVisible();
        await expect(main.getByText('Original budget', { exact: true })).toHaveCount(0);
        await centre(page, waiting);
        await page.waitForTimeout(1000);
        await expect(list.getByText('Pending confirmation', { exact: true })).toBeVisible();
        await expect(
          list.getByRole('button', {
            name: /^Withdraw the .* amendment of \+\$2,500\.00$/,
          })
        ).toBeVisible();
        await expect(list.getByRole('button', { name: /^Confirm/ })).toHaveCount(0);
        await centre(page, list);
        await page.waitForTimeout(600);
      },
      async () => {
        // Off camera, after the still and the narration hold on the
        // Treasurer's list: the President signs in and the same line loads
        // afresh.
        state.who = PRESIDENT.id;
        await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, ...PRESIDENT }));
        await page.goto(`/finance/budgets/${LINE}`);
        await main.getByRole('heading', { name: 'Turnout Gear' }).waitFor();
        await expect(list.getByText('Pending confirmation', { exact: true })).toBeVisible();
        await expect(main.getByRole('button', { name: 'Add amendment' })).toHaveCount(0);
        await settle(page);
      }
    );

    await shot('second', async () => {
      const confirmButton = list.getByRole('button', { name: /^Confirm the / });
      await expect(confirmButton).toHaveAccessibleName(/^Confirm the .* amendment of \+\$2,500\.00$/);
      await centre(page, confirmButton);
      await page.waitForTimeout(800);
      await tap(page, confirmButton);
      await dialog.waitFor();
      await expect(dialog).toContainText(
        `This raises the line's budget by $2,500.00. Confirm only if it matches what ${f.approvedBy} approved.`
      );
      await page.waitForTimeout(1600);
      await tap(page, dialog.getByRole('button', { name: 'Confirm amendment' }));
      await expect(toast).toHaveText('Amendment confirmed');
      expect(state.posts).toHaveLength(2);
      expect(state.posts[1]).toEqual({
        path: `/api/v1/finance/budgets/${LINE}/amendments/${AMENDMENT}/confirm`,
        body: null,
        who: PRESIDENT.id,
      });
    });

    await shot('confirmed', async () => {
      const original = main.getByText('Original budget', { exact: true });
      await original.waitFor();
      const figure = (label: string) =>
        main
          .locator('dl div')
          .filter({ has: page.getByText(label, { exact: true }) })
          .locator('dd');
      await expect(figure('Original budget')).toHaveText('$42,000.00');
      await expect(figure('Current budget')).toHaveText('$44,500.00');
      await expect(figure('Amendments')).toHaveText('+$2,500.00 (1)');
      await expect(main.getByText(/awaiting confirmation by a second officer/)).toHaveCount(0);
      await expect(list.getByText(/^Confirmed .* by Jordan Avery$/)).toBeVisible();
      await expect(list.getByText('Pending confirmation', { exact: true })).toHaveCount(0);
      await centre(page, original);
      await page.waitForTimeout(3000);
    });
  });

  // The amendment and its confirmation, and nothing else.
  expect(state.writes).toEqual([
    `POST /api/v1/finance/budgets/${LINE}/amendments`,
    `POST /api/v1/finance/budgets/${LINE}/amendments/${AMENDMENT}/confirm`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
