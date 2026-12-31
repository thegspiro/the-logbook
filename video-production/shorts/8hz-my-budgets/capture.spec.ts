import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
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
 * Short 8HZ — "My Budgets for Line Owners", on a phone.
 *
 * The Training Officer holds no finance permission but finance.request, which
 * every member has. The Treasurer made the Training Officer position the
 * owner of the department's Training lines, so GET /finance/my-budgets/summary
 * answers ownsAny and the Finance menu offers "My Budgets"
 * (financeNavigation.ts; useOwnsBudgets). MyBudgetsPage lists the lines from
 * GET /finance/my-budgets, grouped by fiscal year (groupByFiscalYear: the
 * active year, "Current year", first, then the closed one), each card with
 * "Owner: Training Officer", Budget (and "Original …" once amended), Spent,
 * Committed, Remaining and "…% used". Tapping the Station 2 line opens
 * BudgetDetailPage read-only: "Back to My Budgets", no Add amendment or Edit
 * (finance.manage only), the confirmed amendment with no Confirm, Reject or
 * Reverse, and the Transaction History with no links to other members'
 * requests. A link to a line the member does not own is answered 404 by
 * _authorize_budget_view, which the page shows as "Budget not found".
 *
 * The stand-in server applies the backend's rules: list_my_budgets'
 * amount_remaining (budgeted less spent and encumbered) and percent_used
 * (rounded to one place), newest year first; get_budget / amendments /
 * transactions open only to the owner (404 "Budget not found" otherwise);
 * charge-access lists no category, since the position owns the lines
 * themselves and no category.
 *
 * The feature only reads, so the assertion on writes is that there are none.
 * Asserted too: no GET is left unmocked. Every name and figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const LINE_DEPT = 'b0000000-0000-4000-8000-000000000021';
const LINE_STATION = 'b0000000-0000-4000-8000-000000000022';
const LINE_LAST_YEAR = 'b0000000-0000-4000-8000-000000000011';
/** The Quartermaster's turnout gear line: real, but not the Training Officer's. */
const NOT_MINE = 'b0000000-0000-4000-8000-000000000031';
const AMENDMENT = 'a0000000-0000-4000-8000-000000000023';
const TRAINING = 'cat-training';
const OWNER = { id: 'pos-training-officer', name: 'Training Officer' };
const PERMISSIONS = ['finance.request', 'training.view', 'events.view'];

const state = {
  writes: [] as string[],
  unmocked: new Set<string>(),
  notFound: [] as string[],
};

const money = (n: number) => n.toFixed(2);

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-330), 9, 0).toISOString();
  const voteDay = zoneDay(-96);
  return {
    today,
    year,
    stamp,
    voteDay,
    now: zoned(today, 10, 0),
    thisYear: { id: `fy-${year}`, name: `FY ${String(year)}`, status: 'active' },
    lastYear: { id: `fy-${year - 1}`, name: `FY ${String(year - 1)}`, status: 'closed' },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface Line {
  id: string;
  fy: { id: string; name: string; status: string };
  stationId: string | null;
  stationName: string | null;
  notes: string | null;
  budgeted: number;
  amended: number;
  amendments: number;
  spent: number;
  committed: number;
}

function lines(f: Fixtures): Line[] {
  // list_my_budgets' order: newest fiscal year first, then category, then
  // station (department-wide, a NULL station, sorts first).
  return [
    {
      id: LINE_DEPT,
      fy: f.thisYear,
      stationId: null,
      stationName: null,
      notes: 'Department drills, books and certification fees.',
      budgeted: 18000,
      amended: 0,
      amendments: 0,
      spent: 6240,
      committed: 1850,
    },
    {
      id: LINE_STATION,
      fy: f.thisYear,
      stationId: 'fac-station-2',
      stationName: 'Station 2',
      notes: 'Live-fire props and drill-ground supplies.',
      budgeted: 4500,
      amended: 500,
      amendments: 1,
      spent: 3120,
      committed: 600,
    },
    {
      id: LINE_LAST_YEAR,
      fy: f.lastYear,
      stationId: null,
      stationName: null,
      notes: null,
      budgeted: 16500,
      amended: 0,
      amendments: 0,
      spent: 16020.75,
      committed: 0,
    },
  ];
}

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures, l: Line) {
  return {
    id: l.id,
    organizationId: ORG,
    fiscalYearId: l.fy.id,
    categoryId: TRAINING,
    amountBudgeted: money(l.budgeted),
    amountSpent: money(l.spent),
    amountEncumbered: money(l.committed),
    notes: l.notes,
    categoryName: 'Training',
    fiscalYearName: l.fy.name,
    fiscalYearStatus: l.fy.status,
    stationId: l.stationId,
    stationName: l.stationName,
    // The position owns the line itself, so nothing is inherited.
    ownerPositionId: OWNER.id,
    ownerPositionName: OWNER.name,
    effectiveOwnerPositionId: OWNER.id,
    effectiveOwnerPositionName: OWNER.name,
    ownerInherited: false,
    originalAmount: money(l.budgeted - l.amended),
    amendmentsTotal: money(l.amended),
    amendmentCount: l.amendments,
    pendingAmendmentCount: 0,
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: 'u-pnakamura',
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

/** MyBudgetResponse: the detail row plus list_my_budgets' two figures. */
function myBudgetRow(f: Fixtures, l: Line) {
  const used = l.spent + l.committed;
  return {
    ...budgetRow(f, l),
    amountRemaining: money(l.budgeted - used),
    percentUsed: l.budgeted > 0 ? Math.round((used / l.budgeted) * 1000) / 10 : 0,
  };
}

/** The Station 2 line's one amendment, confirmed in the spring. */
function amendments(f: Fixtures) {
  const approved = f.voteDay;
  const approvedBy = `Board vote ${String(approved.getUTCMonth() + 1)}/${String(approved.getUTCDate())}`;
  return [
    {
      id: AMENDMENT,
      organizationId: ORG,
      budgetId: LINE_STATION,
      amount: '500.00',
      reason: 'A second live-fire weekend for the recruit class.',
      approvedBy,
      approvedOn: dayKey(approved),
      createdBy: 'u-pnakamura',
      enteredByName: 'Priya Nakamura',
      createdAt: zoned(zoneDay(-95), 14, 5).toISOString(),
      reversesAmendmentId: null,
      reversesAmendmentRef: null,
      isReversal: false,
      reversedByAmendmentId: null,
      reversedAt: null,
      reversedByName: null,
      reversalStatus: null,
      reversedAmount: null,
      status: 'confirmed',
      decidedBy: 'u-javery',
      decidedByName: 'Jordan Avery',
      decidedAt: zoned(zoneDay(-94), 9, 40).toISOString(),
      decisionNote: null,
    },
  ];
}

/**
 * list_budget_transactions for the Station 2 line: the spent rows add to
 * $3,120.00 and the committed one is the $600.00 above them.
 */
function transactions(f: Fixtures) {
  const year = String(f.year);
  const items = [
    {
      id: 'pr-0141',
      kind: 'purchase_request',
      entityId: 'pr-0141',
      number: `PR-${year}-0141`,
      description: 'Smoke fluid and replacement pallets',
      counterparty: 'Ridgeline Fire Supply',
      requesterName: 'Alex Tester',
      status: 'approved',
      amount: '600.00',
      effect: 'encumbered',
      occurredAt: zoned(zoneDay(-6), 11, 20).toISOString(),
    },
    {
      id: 'ck-0057',
      kind: 'check_request',
      entityId: 'ck-0057',
      number: `CK-${year}-0057`,
      description: 'Live-fire instructor stipend',
      counterparty: 'Dana Whitlock',
      requesterName: 'Alex Tester',
      status: 'issued',
      amount: '1870.00',
      effect: 'spent',
      occurredAt: zoned(zoneDay(-41), 15, 0).toISOString(),
    },
    {
      id: 'pr-0098',
      kind: 'purchase_request',
      entityId: 'pr-0098',
      number: `PR-${year}-0098`,
      description: 'Forcible entry prop door parts',
      counterparty: 'Example Hardware Co.',
      requesterName: 'Owen Calloway',
      status: 'paid',
      amount: '1250.00',
      effect: 'spent',
      occurredAt: zoned(zoneDay(-88), 10, 30).toISOString(),
    },
  ];
  return { items, total: items.length, limit: 25, offset: 0 };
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
  await page.route('**/api/v1/finance/my-budgets/summary', (route) =>
    json(route, { ownsAny: true, plansNextYear: false })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/my-budgets',
    (route) =>
      json(
        route,
        lines(f).map((l) => myBudgetRow(f, l))
      )
  );
  await page.route('**/api/v1/finance/my-dues', (route) => json(route, []));
  // list_charge_access_categories: the position owns lines, not a category.
  await page.route('**/api/v1/finance/charge-access', (route) => json(route, { categories: [], positions: [] }));
  await page.route(
    (url) => /^\/api\/v1\/finance\/budgets\/[^/]+(\/amendments|\/transactions)?$/.test(url.pathname),
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const path = new URL(req.url()).pathname;
      const [, id = '', sub = ''] = /^\/api\/v1\/finance\/budgets\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
      const line = lines(f).find((l) => l.id === id);
      // _authorize_budget_view: no finance.view, and not the owner — 404.
      if (!line) {
        state.notFound.push(path);
        return json(route, { detail: 'Budget not found' }, 404);
      }
      if (sub === 'amendments') return json(route, line.id === LINE_STATION ? amendments(f) : []);
      if (sub === 'transactions') {
        return json(route, line.id === LINE_STATION ? transactions(f) : { items: [], total: 0, limit: 25, offset: 0 });
      }
      return json(route, budgetRow(f, line));
    }
  );
}

interface TapWindow {
  __videoTap: (x: number, y: number) => void;
  __videoRelease: () => void;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hz-my-budgets', async ({ page }) => {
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

  const card = (label: string) => main.getByRole('link', { name: new RegExp(`^Training · ${label}`) });
  const yearSection = (name: string) => main.getByRole('region', { name: new RegExp(`^${name}`) });
  const dd = (scope: ReturnType<typeof card>, term: string) =>
    scope.locator('div', { has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) }).locator('dd');

  await recordShots(page, '8hz-my-budgets', async (shot) => {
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
      const entry = menuEntry(menu, { name: 'My Budgets', exact: true });
      await centre(page, entry);
      await page.waitForTimeout(1600);
      await tap(page, entry);
      await page.waitForURL('**/finance/my-budgets');
      await expect(main.getByRole('heading', { name: 'My Budgets', exact: true, level: 1 })).toBeVisible();
      await expect(
        main.getByText(
          'The budget lines your position owns, in every fiscal year. Committed is money approved for purchases that have not been paid yet.',
          { exact: true }
        )
      ).toBeVisible();
      await expect(main.getByText('Who can charge your lines')).toHaveCount(0);
      await settle(page);
      await page.waitForTimeout(800);
    });

    await shot('years', async () => {
      const current = yearSection(f.thisYear.name);
      const closed = yearSection(f.lastYear.name);
      await expect(current.getByRole('heading', { level: 2 })).toHaveText(`${f.thisYear.name}Current year`);
      await expect(closed.getByRole('heading', { level: 2 })).toHaveText(`${f.lastYear.name}Closed`);
      await expect(current.getByRole('link')).toHaveCount(2);
      await expect(closed.getByRole('link')).toHaveCount(1);
      // The current year sits above the closed one.
      const [a, b] = await Promise.all([current.boundingBox(), closed.boundingBox()]);
      expect((a?.y ?? 0) < (b?.y ?? 0)).toBe(true);
      await centre(page, current.getByRole('heading', { level: 2 }));
      await page.waitForTimeout(1500);
      await centre(page, closed.getByRole('heading', { level: 2 }));
      await expect(card('Department-wide').last()).toContainText('$479.25');
      await page.waitForTimeout(1800);
    });

    await shot('figures', async () => {
      const station = card('Station 2');
      await expect(station).toContainText('Owner: Training Officer');
      await expect(dd(station, 'Budget')).toHaveText('$4,500.00Original $4,000.00');
      await expect(dd(station, 'Spent')).toHaveText('$3,120.00');
      await expect(dd(station, 'Committed')).toHaveText('$600.00');
      await expect(dd(station, 'Remaining')).toHaveText('$780.00');
      await expect(station).toContainText('82.7% used');
      const dept = card('Department-wide').first();
      await expect(dd(dept, 'Budget')).toHaveText('$18,000.00');
      await expect(dd(dept, 'Remaining')).toHaveText('$9,910.00');
      await centre(page, station);
      await page.waitForTimeout(1500);
    });

    await shot('detail', async () => {
      await tap(page, card('Station 2'));
      await page.waitForURL(`**/finance/budgets/${LINE_STATION}`);
      await expect(main.getByRole('heading', { name: 'Training', exact: true, level: 2 })).toBeVisible();
      await expect(main.getByRole('link', { name: 'Back to My Budgets' })).toBeVisible();
      // Read-only: the Treasurer's buttons are not drawn for an owner.
      for (const name of ['Add amendment', 'Edit', 'Confirm', 'Reject', 'Reverse', 'Withdraw']) {
        await expect(main.getByRole('button', { name, exact: true })).toHaveCount(0);
      }
      await expect(main.getByText('Owner', { exact: true }).locator('xpath=..')).toContainText('Training Officer');
      await settle(page);
      await page.waitForTimeout(1200);
      const amendmentsCard = main.locator('.card').filter({ has: page.getByRole('heading', { name: 'Amendments' }) });
      await expect(amendmentsCard).toContainText('+$500.00');
      await expect(amendmentsCard).toContainText('Confirmed');
      await centre(page, amendmentsCard);
      await page.waitForTimeout(1400);
      const history = main.getByRole('list', { name: 'Transactions' });
      await expect(history.getByRole('listitem')).toHaveCount(3);
      // An owner reads the rows but is not linked into other members' requests.
      await expect(history.getByRole('link')).toHaveCount(0);
      await centre(page, main.getByRole('heading', { name: 'Transaction History' }));
      await page.waitForTimeout(1800);
    });

    await shot('other', async () => {
      // Followed in the app, as a shared link opened in it would be: a reload
      // would put the app's loading screen on camera for a second.
      await page.evaluate((path) => {
        window.history.pushState({}, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
        // A new page opens at its top, as a link followed in a fresh tab does.
        for (const el of [document.scrollingElement, ...document.querySelectorAll('*')]) {
          if (el && el.scrollTop > 0) el.scrollTop = 0;
        }
      }, `/finance/budgets/${NOT_MINE}`);
      await page.waitForURL(`**/finance/budgets/${NOT_MINE}`);
      await expect(main.getByRole('heading', { name: 'Budget not found', exact: true, level: 1 })).toBeVisible();
      await expect(
        main.getByText('The budget you are looking for does not exist, has been removed, or is not one of yours.', {
          exact: true,
        })
      ).toBeVisible();
      expect(state.notFound).toContain(`/api/v1/finance/budgets/${NOT_MINE}`);
      await expect(main.getByRole('link', { name: 'Back to My Budgets' })).toBeInViewport();
      await settle(page);
      await page.waitForTimeout(2500);
    });
  });

  // The page only reads: nothing is written.
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
