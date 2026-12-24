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
 * Short 8JJ — "Reconciling the Check Register with the Bank", on a phone, as
 * the Treasurer (finance.view).
 *
 * Finance › Reports opens on Budget vs actual; the Payments register tab
 * starts on this month so far (From the 1st, To today, usePeriod). From and
 * To are set to last month, the bank statement's period. Last month holds a
 * paid purchase request, check 2101 to Example Pump Service Co. (written on
 * the 6th, voided on the 20th), a reimbursement paid by check 2103, and check
 * 2104 replacing 2101. The voided check is listed twice: its check date as a
 * Check of $480.00, its void date as a Check voided of -$480.00. The total,
 * $1,206.40, is what the invented bank statement shows paid out. Then From is
 * moved back a year, and the page refuses the 395-day period before asking
 * the server: "Choose a period of at most 366 days."
 *
 * The stand-in server applies the endpoint and
 * FinanceReportService.payments_register: start and end required (422
 * otherwise); end before start, or more than 366 days inclusive, refused with
 * the service's messages (400); days on the department's calendar (ZONE);
 * paid purchase requests by paid_at; issued and voided checks by check_date,
 * and a negative check_void row for each check whose voided_at falls in the
 * period; a check that paid an expense report listed as the report, under
 * its number; rows sorted by (day, number, kind); the total their sum.
 *
 * Asserted: every row and the total, before and after the period change; the
 * request's query each time; that the 395-day period sends no request; that
 * nothing writes; no GET is left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const REGISTER_PATH = '/api/v1/finance/reports/payments-register';
const MAX_REGISTER_DAYS = 366;
const PUMP_SHOP = 'Example Pump Service Co.';

const money = (n: number) => n.toFixed(2);

const state = {
  queries: [] as Record<string, string>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** Queries in order, a repeat of the one before dropped. */
const distinct = (queries: Record<string, string>[]) =>
  queries.filter((q, i) => i === 0 || JSON.stringify(q) !== JSON.stringify(queries[i - 1]));

/** The calendar day in ZONE an instant falls on, as YYYY-MM-DD. */
const localDay = (instant: string) => new Date(instant).toLocaleDateString('en-CA', { timeZone: ZONE });

interface Purchase {
  id: string;
  number: string;
  vendor: string;
  title: string;
  line: string;
  amount: number;
  paidAt: string;
}

interface Check {
  id: string;
  number: string;
  payee: string;
  memo: string | null;
  purpose: string;
  line: string;
  amount: number;
  checkNumber: string;
  status: 'issued' | 'voided';
  checkDate: string;
  voidedAt: string | null;
  /** The expense report this check paid, listed under the report's number. */
  report?: { id: string; number: string; title: string; line: string };
}

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  // Last month, the statement's period.
  const day = (monthOffset: number, d: number) => new Date(Date.UTC(year, today.getUTCMonth() + monthOffset, d));
  const last = (d: number) => day(-1, d);
  const statementStart = last(1);
  const statementEnd = day(0, 0);
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  const fyYear = statementStart.getUTCFullYear();
  const at = (d: Date, h: number, m: number) => zoned(d, h, m).toISOString();

  const purchases: Purchase[] = [
    {
      id: 'pr-attack-hose',
      number: `PR-${fyYear}-0041`,
      vendor: 'Example Hose Supply',
      title: 'Two attack hose lengths',
      line: 'Hose & Nozzles',
      amount: 640,
      paidAt: at(last(3), 14, 5),
    },
  ];
  const checks: Check[] = [
    {
      id: 'cr-pump-seal',
      number: `CK-${fyYear}-0052`,
      payee: PUMP_SHOP,
      memo: null,
      purpose: 'Pump seal replacement on Engine 3',
      line: 'Apparatus Repairs',
      amount: 480,
      checkNumber: '2101',
      status: 'voided',
      checkDate: at(last(6), 11, 20),
      voidedAt: at(last(20), 9, 40),
    },
    {
      id: 'cr-mileage',
      number: `CK-${fyYear}-0054`,
      payee: 'Jordan Pike',
      memo: null,
      purpose: 'Reimbursement',
      line: 'Training',
      amount: 86.4,
      checkNumber: '2103',
      status: 'issued',
      checkDate: at(last(14), 15, 30),
      voidedAt: null,
      report: { id: 'er-mileage', number: `ER-${fyYear}-0019`, title: 'Fire officer course mileage', line: 'Training' },
    },
    {
      id: 'cr-pump-seal-again',
      number: `CK-${fyYear}-0057`,
      payee: PUMP_SHOP,
      memo: 'Replaces voided check 2101',
      purpose: 'Pump seal replacement on Engine 3',
      line: 'Apparatus Repairs',
      amount: 480,
      checkNumber: '2104',
      status: 'issued',
      checkDate: at(last(21), 10, 15),
      voidedAt: null,
    },
    // This month's, so the register's opening period is not empty.
    {
      id: 'cr-diesel',
      number: `CK-${today.getUTCFullYear()}-0061`,
      payee: 'Example Fuel Co.',
      memo: null,
      purpose: 'Diesel for the apparatus',
      line: 'Fuel',
      amount: 215,
      checkNumber: '2107',
      status: 'issued',
      checkDate: at(day(0, 1), 8, 30),
      voidedAt: null,
    },
  ];
  return {
    today,
    now: zoned(today, 10, 0),
    stamp,
    statementStart,
    statementEnd,
    purchases,
    checks,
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
      createdBy: TEST_USER.id,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface Row {
  paidOn: string;
  kind: string;
  entityId: string;
  number: string;
  payee: string;
  description: string;
  budgetLine: string | null;
  checkNumber: string | null;
  amount: number;
}

/** FinanceReportService.payments_register, for the records above. */
function register(f: Fixtures, start: string, end: string): { status: number; body: unknown } {
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { status: 400, body: { detail: "The period's end must be on or after its start." } };
  if (days + 1 > MAX_REGISTER_DAYS) {
    return {
      status: 400,
      body: {
        detail: `The payments register covers at most ${MAX_REGISTER_DAYS} days; choose a shorter period.`,
      },
    };
  }
  const inPeriod = (instant: string | null) => {
    if (!instant) return false;
    const d = localDay(instant);
    return d >= start && d <= end;
  };
  const rows: Row[] = [];
  for (const pr of f.purchases) {
    if (!inPeriod(pr.paidAt)) continue;
    rows.push({
      paidOn: localDay(pr.paidAt),
      kind: 'purchase_request',
      entityId: pr.id,
      number: pr.number,
      payee: pr.vendor,
      description: pr.title,
      budgetLine: pr.line,
      checkNumber: null,
      amount: pr.amount,
    });
  }
  for (const cr of f.checks) {
    const voided = cr.status === 'voided' && inPeriod(cr.voidedAt);
    if (cr.report) {
      if (inPeriod(cr.checkDate)) {
        rows.push({
          paidOn: localDay(cr.checkDate),
          kind: 'expense_report',
          entityId: cr.report.id,
          number: cr.report.number,
          payee: cr.payee,
          description: cr.report.title,
          budgetLine: cr.report.line,
          checkNumber: cr.checkNumber,
          amount: cr.amount,
        });
      }
      if (voided && cr.voidedAt) {
        rows.push({
          paidOn: localDay(cr.voidedAt),
          kind: 'check_void',
          entityId: cr.id,
          number: cr.number,
          payee: cr.payee,
          description: `Reimbursement check for ${cr.report.number} voided`,
          budgetLine: cr.report.line,
          checkNumber: cr.checkNumber,
          amount: -cr.amount,
        });
      }
      continue;
    }
    if (inPeriod(cr.checkDate)) {
      rows.push({
        paidOn: localDay(cr.checkDate),
        kind: 'check_request',
        entityId: cr.id,
        number: cr.number,
        payee: cr.payee,
        description: cr.memo || cr.purpose,
        budgetLine: cr.line,
        checkNumber: cr.checkNumber,
        amount: cr.amount,
      });
    }
    if (voided && cr.voidedAt) {
      rows.push({
        paidOn: localDay(cr.voidedAt),
        kind: 'check_void',
        entityId: cr.id,
        number: cr.number,
        payee: cr.payee,
        description: 'Check voided',
        budgetLine: cr.line,
        checkNumber: cr.checkNumber,
        amount: -cr.amount,
      });
    }
  }
  const key = (r: Row) => [r.paidOn, r.number, r.kind];
  rows.sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < x.length; i += 1) {
      const [p, q] = [x[i] ?? '', y[i] ?? ''];
      if (p !== q) return p < q ? -1 : 1;
    }
    return 0;
  });
  // In cents, as the service's Decimals add up.
  const total = rows.reduce((sum, r) => sum + Math.round(r.amount * 100), 0) / 100;
  return {
    status: 200,
    body: {
      start,
      end,
      rows: rows.map((r) => ({ ...r, amount: money(r.amount) })),
      total: money(total),
    },
  };
}

/** BudgetVsActualReport for today, the page's opening tab. */
function budgetVsActual(f: Fixtures) {
  const lines = [
    { id: 'b-apparatus', name: 'Apparatus Repairs', budget: 6000, spent: 2790, committed: 0 },
    { id: 'b-fuel', name: 'Fuel', budget: 4800, spent: 3615, committed: 0 },
    { id: 'b-hose', name: 'Hose & Nozzles', budget: 2500, spent: 1640, committed: 0 },
    { id: 'b-training', name: 'Training', budget: 3000, spent: 1186.4, committed: 250 },
  ];
  const rows = lines.map((l) => ({
    budgetId: l.id,
    categoryName: l.name,
    stationName: null,
    originalBudget: money(l.budget),
    amendments: '0.00',
    budget: money(l.budget),
    spent: money(l.spent),
    committed: money(l.committed),
    remaining: money(l.budget - l.spent - l.committed),
    percentUsed: Math.round((l.spent / l.budget) * 1000) / 10,
    runningSpent: money(l.spent),
    runningSpentDiffers: false,
  }));
  const sum = (pick: (l: (typeof lines)[number]) => number) => money(lines.reduce((s, l) => s + pick(l), 0));
  return {
    fiscalYearId: f.fy.id,
    fiscalYearName: f.fy.name,
    asOf: dayKey(f.today),
    includesCommitted: true,
    rows,
    totals: {
      originalBudget: sum((l) => l.budget),
      amendments: '0.00',
      budget: sum((l) => l.budget),
      spent: sum((l) => l.spent),
      committed: sum((l) => l.committed),
      remaining: sum((l) => l.budget - l.spent - l.committed),
    },
  };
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
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/reports/budget-vs-actual',
    (route) => (route.request().method() === 'GET' ? json(route, budgetVsActual(f)) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === REGISTER_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const query = Object.fromEntries(new URL(req.url()).searchParams);
      state.queries.push(query);
      const { start, end } = query;
      const valid = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
      if (!valid(start) || !valid(end)) {
        return json(route, { detail: [{ loc: ['query', 'start'], msg: 'Field required', type: 'missing' }] }, 422);
      }
      const outcome = register(f, start, end);
      return json(route, outcome.body, outcome.status);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jj-reconcile-register', async ({ page }) => {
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
  const monthStart = `${dayKey(f.today).slice(0, 8)}01`;
  const from = dayKey(f.statementStart);
  const to = dayKey(f.statementEnd);
  const fmt = (key: string) =>
    new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  const lastDay = (d: number) => fmt(`${from.slice(0, 8)}${String(d).padStart(2, '0')}`);
  const fyYear = f.statementStart.getUTCFullYear();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: ['finance.view'] });
  await mock(page, f);

  const main = page.getByRole('main');
  const registerTab = main.getByRole('tab', { name: 'Payments register', exact: true });
  const fromField = main.getByLabel('From', { exact: true });
  const toField = main.getByLabel('To', { exact: true });
  const report = main.getByRole('region', { name: 'Transactions' });
  const rows = report.locator('tbody tr');
  const totalCell = report.locator('tfoot td[data-label="Total"]');
  const subtitle = main.locator('#report-title + p');
  /** A row's cells, by their data-label, joined as the card shows them. */
  const rowText = (index: number) =>
    rows
      .nth(index)
      .evaluate((tr) =>
        [...tr.querySelectorAll('td')].map((td) => `${td.dataset.label}: ${(td as HTMLElement).innerText.trim()}`)
      );

  // Off camera, the page once, so the dev server has built its code before
  // the shots reach it.
  await page.goto('/finance/reports');
  await main.getByRole('heading', { name: 'Budget vs actual', level: 2 }).waitFor();
  await settle(page);

  await recordShots(page, '8jj-reconcile-register', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Finance reports' })).toBeVisible();
      await expect(main.getByRole('tab', { name: 'Budget vs actual' })).toHaveAttribute('aria-selected', 'true');
      await page.waitForTimeout(3800);
      expect(state.queries).toEqual([]);
      await tap(page, registerTab);
      await expect(registerTab).toHaveAttribute('aria-selected', 'true');
      await expect(rows).toHaveCount(1);
      await settle(page);
    });

    await shot('period', async () => {
      // usePeriod: this month so far.
      // React's development double effect asks twice; the same query each time.
      expect(distinct(state.queries)).toEqual([{ start: monthStart, end: dayKey(f.today) }]);
      await expect(fromField).toHaveValue(monthStart);
      await expect(toField).toHaveValue(dayKey(f.today));
      await expect(subtitle).toHaveText(`${fmt(monthStart)} to ${fmt(dayKey(f.today))}`);
      expect(await rowText(0)).toEqual([
        `Date: ${fmt(monthStart)}`,
        'Type: Check',
        `Number: CK-${f.today.getUTCFullYear()}-0061\nCheck 2107`,
        'Payee: Example Fuel Co.',
        'Description: Diesel for the apparatus',
        'Budget line: Fuel',
        'Amount: $215.00',
      ]);
      await page.waitForTimeout(1800);
      await tap(page, fromField);
      await fromField.fill(from);
      await page.waitForTimeout(700);
      await tap(page, toField);
      await toField.fill(to);
      await expect(subtitle).toHaveText(`${fmt(from)} to ${fmt(to)}`);
      await expect(rows).toHaveCount(5);
      await settle(page);
      await centre(page, subtitle);
      await page.waitForTimeout(1200);
    });

    await shot('rows', async () => {
      expect(distinct(state.queries)).toEqual([
        { start: monthStart, end: dayKey(f.today) },
        { start: from, end: dayKey(f.today) },
        { start: from, end: to },
      ]);
      expect(await rowText(0)).toEqual([
        `Date: ${lastDay(3)}`,
        'Type: Purchase',
        `Number: PR-${fyYear}-0041`,
        'Payee: Example Hose Supply',
        'Description: Two attack hose lengths',
        'Budget line: Hose & Nozzles',
        'Amount: $640.00',
      ]);
      expect(await rowText(2)).toEqual([
        `Date: ${lastDay(14)}`,
        'Type: Reimbursement',
        `Number: ER-${fyYear}-0019\nCheck 2103`,
        'Payee: Jordan Pike',
        'Description: Fire officer course mileage',
        'Budget line: Training',
        'Amount: $86.40',
      ]);
      await centre(page, rows.nth(0));
      await page.waitForTimeout(3000);
      await centre(page, rows.nth(2));
      await page.waitForTimeout(2500);
    });

    await shot('void', async () => {
      expect(await rowText(1)).toEqual([
        `Date: ${lastDay(6)}`,
        'Type: Check',
        `Number: CK-${fyYear}-0052\nCheck 2101`,
        `Payee: ${PUMP_SHOP}`,
        'Description: Pump seal replacement on Engine 3',
        'Budget line: Apparatus Repairs',
        'Amount: $480.00',
      ]);
      expect(await rowText(3)).toEqual([
        `Date: ${lastDay(20)}`,
        'Type: Check voided',
        `Number: CK-${fyYear}-0052\nCheck 2101`,
        `Payee: ${PUMP_SHOP}`,
        'Description: Check voided',
        'Budget line: Apparatus Repairs',
        'Amount: -$480.00',
      ]);
      await centre(page, rows.nth(1));
      await page.waitForTimeout(3800);
      await centre(page, rows.nth(3));
      await page.waitForTimeout(3500);
    });

    await shot('total', async () => {
      expect(await rowText(4)).toEqual([
        `Date: ${lastDay(21)}`,
        'Type: Check',
        `Number: CK-${fyYear}-0057\nCheck 2104`,
        `Payee: ${PUMP_SHOP}`,
        'Description: Replaces voided check 2101',
        'Budget line: Apparatus Repairs',
        'Amount: $480.00',
      ]);
      await expect(totalCell).toHaveText('$1,206.40');
      await centre(page, rows.nth(4));
      await page.waitForTimeout(2200);
      await centre(page, totalCell);
      await page.waitForTimeout(3000);
    });

    await shot('limit', async () => {
      const asked = state.queries.length;
      const yearEarlier = `${Number(from.slice(0, 4)) - 1}${from.slice(4)}`;
      await centre(page, fromField);
      await page.waitForTimeout(600);
      await tap(page, fromField);
      await fromField.fill(yearEarlier);
      const alert = main.getByRole('alert');
      await expect(alert).toHaveText(`Choose a period of at most ${MAX_REGISTER_DAYS} days.`);
      await expect(main.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
      await settle(page);
      await centre(page, alert);
      await page.waitForTimeout(2500);
      // Refused on the page, before the server is asked.
      expect(state.queries).toHaveLength(asked);
    });
  });

  // A report: nothing writes.
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
