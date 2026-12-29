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
 * Short 8HU — "Correcting a Mistaken Amendment", on a phone.
 *
 * Turnout Gear carries a confirmed +$2,500.00 amendment that the board
 * approved as $250: the Treasurer (finance.view, finance.manage) entered it,
 * the President confirmed it, and the line reads Original budget $42,000.00,
 * Current budget $44,500.00. The Treasurer taps Reverse on it
 * (ReverseAmendmentDialog: Amount to reverse, prefilled with the whole
 * amendment, Reason, Approved by, Approval date; Record reversal) and takes
 * back only the $2,250.00 entered by mistake. The reversal is entered pending:
 * the card still reads $44,500, the original reads "Reversal of $2,250.00
 * entered … awaiting confirmation", and the Treasurer's own reversal offers
 * Withdraw but no Confirm. Signed in again as the President (finance.view,
 * finance.budget_review) the reversal offers Confirm; once confirmed the card
 * reads $42,000.00 / $42,250.00 / +$250.00 (2), the reversal "Confirmed … by
 * Jordan Avery" and the original, not struck through because $250 of it
 * stands, "Reduced by $2,250.00 on … by Alex Tester".
 *
 * The stand-in server applies FinanceService's rules:
 * reverse_budget_amendment (an amount above zero and no more than the
 * amendment's, or none for the whole of it; a reason and an approver; no
 * future approval date; only a confirmed amendment that is not itself a
 * reversal and has no reversal yet; the year not locked; the lower budget
 * still covering spent plus committed; entered pending as a negative row) and
 * confirm_budget_amendment (pending only; assert_different_person refuses
 * whoever entered it; a reversal is checked against spent plus committed
 * again; then amount_budgeted moves). _budget_row and list_budget_amendments'
 * reversal join supply the figures and the reversed* fields.
 *
 * Asserted: exactly two writes, the POST of the reversal with its body field
 * for field, made by the Treasurer, and the POST of the confirmation with no
 * body, made by the President; no GET is left unmocked. Every name and amount
 * is invented.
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
const ORIGINAL = 'a0000000-0000-4000-8000-000000000007';
const REVERSAL = 'a0000000-0000-4000-8000-000000000008';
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
const ORIGINAL_REASON = 'Replacement hoods for the spring recruit class.';
const REASON = 'Entered $2,500 instead of the $250 the board approved.';
const SPENT = 15600;
const COMMITTED = 3200;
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
  reversesAmendmentId: string | null;
  reversesAmendmentRef: string | null;
  status: 'pending' | 'confirmed' | 'rejected';
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
}

const state = {
  who: TEST_USER.id as string,
  budgeted: 44500,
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
  const voteDay = zoneDay(-9);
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
  // Entered with an extra zero, and confirmed by the President, a week ago.
  const original: Amendment = {
    id: ORIGINAL,
    amount: '2500.00',
    reason: ORIGINAL_REASON,
    approvedBy,
    approvedOn: dayKey(voteDay),
    createdBy: TEST_USER.id,
    enteredByName: TREASURER_NAME,
    createdAt: zoned(zoneDay(-8), 14, 5).toISOString(),
    reversesAmendmentId: null,
    reversesAmendmentRef: null,
    status: 'confirmed',
    decidedBy: PRESIDENT.id,
    decidedByName: PRESIDENT_NAME,
    decidedAt: zoned(zoneDay(-7), 9, 40).toISOString(),
  };
  return {
    today,
    fy,
    stamp,
    original,
    approvedBy,
    voteKey: dayKey(voteDay),
    now: zoned(today, 10, 0),
  };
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
    categoryId: GEAR,
    amountBudgeted: money(state.budgeted),
    amountSpent: money(SPENT),
    amountEncumbered: money(COMMITTED),
    notes: null,
    categoryName: 'Turnout Gear',
    fiscalYearName: f.fy.name,
    fiscalYearStatus: 'active',
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: `pos-${GEAR}`,
    effectiveOwnerPositionName: 'Quartermaster',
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

/** BudgetAmendmentResponse, with list_budget_amendments' reversal join. */
const amendmentRow = (a: Amendment) => {
  const reversal = state.amendments.find((r) => r.reversesAmendmentId === a.id);
  return {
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
    reversesAmendmentId: a.reversesAmendmentId,
    isReversal: a.reversesAmendmentId !== null || Number(a.amount) < 0,
    reversedByAmendmentId: reversal?.id ?? null,
    reversedAt: reversal?.createdAt ?? null,
    reversedByName: reversal?.enteredByName ?? null,
    reversalStatus: reversal?.status ?? null,
    reversedAmount: reversal ? money(Math.abs(Number(reversal.amount))) : null,
    reversesAmendmentRef: a.reversesAmendmentRef,
    status: a.status,
    decidedBy: a.decidedBy,
    decidedByName: a.decidedByName,
    decidedAt: a.decidedAt,
    decisionNote: null,
  };
};

const categoryRow = (f: Fixtures) => ({
  id: GEAR,
  organizationId: ORG,
  name: 'Turnout Gear',
  description: null,
  parentCategoryId: null,
  sortOrder: 0,
  isActive: true,
  qbAccountName: null,
  ownerPositionId: `pos-${GEAR}`,
  ownerPositionName: 'Quartermaster',
  functionalClass: null,
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [],
  path: ['Turnout Gear'],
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
  await page.route('**/api/v1/finance/budget-categories', (route) => json(route, [categoryRow(f)]));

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

      const reverse = /^\/amendments\/([^/]+)\/reverse$/.exec(sub);
      if (reverse && method === 'POST') {
        state.posts.push({ path: url.pathname, body: req.postData(), who: state.who });
        // BudgetAmendmentReverse, then FinanceService.reverse_budget_amendment.
        const body = req.postDataJSON() as {
          amount?: string;
          reason: string;
          approvedBy: string;
          approvedOn: string;
        };
        const asked = body.amount === undefined ? null : Math.round(Number(body.amount) * 100) / 100;
        if (asked !== null && !(asked > 0)) {
          return json(route, { detail: 'The amount reversed must be greater than zero.' }, 400);
        }
        if (!body.reason.trim()) return json(route, { detail: 'Give a reason for the reversal.' }, 400);
        if (!body.approvedBy.trim()) return json(route, { detail: 'Say who approved the reversal.' }, 400);
        if (body.approvedOn > dayKey(f.today)) {
          return json(route, { detail: 'The approval date cannot be in the future.' }, 400);
        }
        const target = state.amendments.find((a) => a.id === reverse[1]);
        if (!target) return json(route, { detail: 'Amendment not found' }, 404);
        if (target.reversesAmendmentId !== null || Number(target.amount) <= 0) {
          return json(route, { detail: 'A reversal cannot itself be reversed. Record a new amendment instead.' }, 400);
        }
        if (target.status !== 'confirmed') {
          return json(
            route,
            { detail: 'Only a confirmed amendment can be reversed; a pending one is rejected instead.' },
            400
          );
        }
        if (state.amendments.some((a) => a.reversesAmendmentId === target.id)) {
          return json(route, { detail: 'This amendment has already been reversed.' }, 409);
        }
        if (state.locked) {
          return json(
            route,
            { detail: 'This fiscal year is locked. Budget amounts can no longer be changed or amended.' },
            400
          );
        }
        const takesBack = asked ?? Number(target.amount);
        if (takesBack > Number(target.amount)) {
          return json(
            route,
            { detail: `A reversal can take back at most the amendment's $${Number(target.amount).toFixed(2)}.` },
            400
          );
        }
        if (state.budgeted - takesBack < SPENT + COMMITTED) {
          return json(route, { detail: 'Insufficient available budget' }, 409);
        }
        const entered: Amendment = {
          id: REVERSAL,
          amount: money(-takesBack),
          reason: body.reason.trim(),
          approvedBy: body.approvedBy.trim(),
          approvedOn: body.approvedOn,
          createdBy: state.who,
          enteredByName: TREASURER_NAME,
          createdAt: zoned(f.today, 10, 0).toISOString(),
          reversesAmendmentId: target.id,
          reversesAmendmentRef: target.id,
          status: 'pending',
          decidedBy: null,
          decidedByName: null,
          decidedAt: null,
        };
        state.amendments.push(entered);
        return json(route, { amendment: amendmentRow(entered), budget: budgetRow(f) }, 201);
      }

      const confirm = /^\/amendments\/([^/]+)\/confirm$/.exec(sub);
      if (confirm && method === 'POST') {
        state.posts.push({ path: url.pathname, body: req.postData(), who: state.who });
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

test('capture 8hu-reverse-amendment', async ({ page }) => {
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
  state.amendments = [f.original];
  const today = dayKey(f.today);
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const list = main.getByRole('list', { name: 'Amendments' });
  const figure = (label: string) =>
    main
      .locator('dl div')
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator('dd');
  const rowOf = (text: string | RegExp) => list.getByRole('listitem').filter({ hasText: text });
  const originalRow = rowOf(/^\+\$2,500\.00/);
  const reversalRow = rowOf(/^\u2212\$2,250\.00/);
  const reverseButton = list.getByRole('button', {
    name: `Reverse the ${shown(f.voteKey)} amendment of +$2,500.00`,
  });

  await page.goto(`/finance/budgets/${LINE}`);
  await main.getByRole('heading', { name: 'Turnout Gear' }).waitFor();
  await reverseButton.waitFor();
  await settle(page);

  await recordShots(page, '8hu-reverse-amendment', async (shot) => {
    await shot('hook', async () => {
      await expect(figure('Original budget')).toHaveText('$42,000.00');
      await expect(figure('Current budget')).toHaveText('$44,500.00');
      await expect(figure('Amendments')).toHaveText('+$2,500.00 (1)');
      await centre(page, figure('Current budget'));
      await page.waitForTimeout(1800);
      await expect(originalRow).toContainText(`Approved ${shown(f.voteKey)} by ${f.approvedBy}`);
      await expect(originalRow).toContainText(`Confirmed ${shown(dayKey(zoneDay(-7)))} by ${PRESIDENT_NAME}`);
      await centre(page, list);
      await page.waitForTimeout(800);
    });

    await shot('reverse', async () => {
      await expect(list.getByRole('button', { name: /^(Confirm|Reject|Withdraw) / })).toHaveCount(0);
      await page.waitForTimeout(600);
      await tap(page, reverseButton);
      await dialog.waitFor();
      await expect(dialog.getByRole('heading', { name: 'Reverse amendment' })).toBeVisible();
      await expect(dialog.locator('#reversal-form-description')).toHaveText(
        `Reversing the +$2,500.00 amendment approved ${shown(f.voteKey)} by ${f.approvedBy}.` +
          'Once a second officer confirms it, this lowers the current budget by $2,500.00. The original amendment stays on record.' +
          'A reversal cannot be undone. If the money is needed again, record a new amendment.'
      );
      await settle(page);
    });

    await shot('form', async () => {
      const amount = dialog.getByRole('textbox', { name: 'Amount to reverse' });
      await expect(amount).toHaveValue('2500.00');
      await tap(page, amount);
      await amount.fill('');
      await amount.pressSequentially('2250', { delay: 60 });
      await expect(dialog.locator('#reversal-form-description')).toContainText(
        'Once a second officer confirms it, this lowers the current budget by $2,250.00. $250.00 of the amendment stays, and the original amendment stays on record.'
      );
      await page.waitForTimeout(700);
      const reason = dialog.getByRole('textbox', { name: 'Reason' });
      await centre(page, reason);
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 10 });
      const approvedBy = dialog.getByRole('textbox', { name: 'Approved by' });
      await centre(page, approvedBy);
      await tap(page, approvedBy);
      await approvedBy.pressSequentially(f.approvedBy, { delay: 30 });
      const approvedOn = dialog.getByLabel('Approval date');
      await expect(approvedOn).toHaveValue(today);
      await centre(page, approvedOn);
      await page.waitForTimeout(500);
    });

    await shot('record', async () => {
      const record = dialog.getByRole('button', { name: 'Record reversal' });
      await centre(page, record);
      await tap(page, record);
      await expect(toast).toHaveText('Reversal recorded — awaiting confirmation by a second officer');
      await expect(dialog).toBeHidden();
      expect(state.posts).toHaveLength(1);
      expect(state.posts[0]?.path).toBe(`/api/v1/finance/budgets/${LINE}/amendments/${ORIGINAL}/reverse`);
      expect(state.posts[0]?.who).toBe(TEST_USER.id);
      expect(JSON.parse(state.posts[0]?.body ?? 'null')).toEqual({
        reason: REASON,
        approvedBy: f.approvedBy,
        approvedOn: today,
        amount: '2250.00',
      });
      await settle(page);
    });

    await shot(
      'pending',
      async () => {
        await expect(
          main.getByText('1 amendment is awaiting confirmation by a second officer and is not yet in these figures.', {
            exact: true,
          })
        ).toBeVisible();
        await expect(figure('Current budget')).toHaveText('$44,500.00');
        await expect(reversalRow).toContainText(
          `\u2212$2,250.00 · Reverses the ${shown(f.voteKey)} amendment of +$2,500.00`
        );
        await expect(reversalRow.getByText('Pending confirmation', { exact: true })).toBeVisible();
        await expect(reversalRow.getByRole('button', { name: 'Withdraw the reversal of $2,250.00' })).toBeVisible();
        await expect(list.getByRole('button', { name: /^Confirm/ })).toHaveCount(0);
        await expect(list.getByRole('button', { name: /^Reverse/ })).toHaveCount(0);
        const note = originalRow.getByText(
          `Reversal of $2,250.00 entered ${shown(today)} by ${TREASURER_NAME}, awaiting confirmation`,
          { exact: true }
        );
        await expect(note).toBeVisible();
        await centre(page, list);
        await page.waitForTimeout(800);
        await centre(page, note);
        await page.waitForTimeout(600);
      },
      async () => {
        // Off camera, after the still and the narration hold on the
        // Treasurer's list: the President signs in and the line loads afresh.
        state.who = PRESIDENT.id;
        await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, ...PRESIDENT }));
        await page.goto(`/finance/budgets/${LINE}`);
        await main.getByRole('heading', { name: 'Turnout Gear' }).waitFor();
        await expect(reversalRow.getByText('Pending confirmation', { exact: true })).toBeVisible();
        await expect(main.getByRole('button', { name: 'Add amendment' })).toHaveCount(0);
        await expect(list.getByRole('button', { name: /^Reverse/ })).toHaveCount(0);
        await settle(page);
      }
    );

    await shot('second', async () => {
      const confirmButton = list.getByRole('button', { name: 'Confirm the reversal of $2,250.00' });
      await centre(page, confirmButton);
      await page.waitForTimeout(900);
      await tap(page, confirmButton);
      await dialog.waitFor();
      await expect(dialog).toContainText(
        "This lowers the line's budget by $2,250.00. Confirm only if the reversal matches what was approved."
      );
      await page.waitForTimeout(1600);
      await tap(page, dialog.getByRole('button', { name: 'Confirm amendment' }));
      await expect(toast).toHaveText('Amendment confirmed');
      expect(state.posts).toHaveLength(2);
      expect(state.posts[1]).toEqual({
        path: `/api/v1/finance/budgets/${LINE}/amendments/${REVERSAL}/confirm`,
        body: null,
        who: PRESIDENT.id,
      });
    });

    await shot('confirmed', async () => {
      await expect(figure('Current budget')).toHaveText('$42,250.00');
      await expect(figure('Original budget')).toHaveText('$42,000.00');
      await expect(figure('Amendments')).toHaveText('+$250.00 (2)');
      await expect(main.getByText(/awaiting confirmation by a second officer/)).toHaveCount(0);
      await expect(reversalRow).toContainText(`Confirmed ${shown(today)} by ${PRESIDENT_NAME}`);
      const reduced = originalRow.getByText(`Reduced by $2,250.00 on ${shown(today)} by ${TREASURER_NAME}`, {
        exact: true,
      });
      await expect(reduced).toBeVisible();
      // $250 of it still stands, so it is not struck through.
      await expect(originalRow.locator('.line-through')).toHaveCount(0);
      await centre(page, list);
      await page.waitForTimeout(1800);
      await centre(page, figure('Current budget'));
      await page.waitForTimeout(2200);
    });
  });

  // The reversal and its confirmation, and nothing else.
  expect(state.writes).toEqual([
    `POST /api/v1/finance/budgets/${LINE}/amendments/${ORIGINAL}/reverse`,
    `POST /api/v1/finance/budgets/${LINE}/amendments/${REVERSAL}/confirm`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
