import { readFileSync } from 'node:fs';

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
 * Short 8JL — "Budget vs Actual for a Board Meeting", on a phone, as the
 * Treasurer (finance.view).
 *
 * Finance › Reports opens on Budget vs actual, for the active fiscal year and
 * through today, so it carries a Committed column. Through is set to the last
 * day of last month: the report is asked again for that day, and comes back
 * without Committed (commitments are not recorded by date) and with Training's
 * amendment left out, because it was confirmed this morning. Then Download
 * CSV fetches the same report as a file.
 *
 * The stand-in server applies the endpoint and
 * FinanceReportService.budget_vs_actual to the invented records below:
 * fiscal_year_id required (422) and the department's own (404 otherwise);
 * format json or csv (422 otherwise); as_of today when omitted; the day ends
 * at midnight on the department's calendar (ZONE); the original budget is the
 * line's amount less every confirmed amendment, and the amendments counted are
 * those confirmed (decided_at, else created_at) before the day ended, pending
 * ones never; spent is the payments dated through the day, a voided check
 * counting from its date until the day it was voided; Committed (the line's
 * encumbered amount) and the running total only on a report through today;
 * remaining is budget less spent less committed; percent used is spent plus
 * committed over the budget. The CSV is the endpoint's: its header, a row per
 * line, a Total row, amounts as plain numbers, and its descriptive filename.
 *
 * Asserted: every card's cells and the totals through today and through the
 * last day of last month; each report request's query, the CSV request's
 * query, the file's name and its content; that nothing writes; that no GET is
 * left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const REPORT_PATH = '/api/v1/finance/reports/budget-vs-actual';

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

/** Cents, so sums come out as the service's Decimals do. */
const cents = (n: number) => Math.round(n * 100);
const money = (c: number) => (c / 100).toFixed(2);

interface Line {
  id: string;
  category: string;
  /** Budget.amount_budgeted: the original plus every confirmed amendment. */
  budgeted: number;
  /** Budget.amount_encumbered: approved and not yet paid. */
  encumbered: number;
}

interface Amendment {
  budgetId: string;
  amount: number;
  status: 'pending' | 'confirmed' | 'rejected';
  createdAt: string;
  decidedAt: string | null;
}

interface Payment {
  budgetId: string;
  amount: number;
  /** paid_at, or a check's check_date. */
  at: string;
  /** A voided check's voided_at. */
  voidedAt?: string;
}

function fixtures() {
  const today = zoneDay(0);
  const lastEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
  const last = (d: number) => new Date(Date.UTC(lastEnd.getUTCFullYear(), lastEnd.getUTCMonth(), d));
  const at = (d: Date, h: number, m: number) => zoned(d, h, m).toISOString();
  const year = lastEnd.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();

  const lines: Line[] = [
    { id: 'b-apparatus', category: 'Apparatus Repairs', budgeted: 6500, encumbered: 350 },
    { id: 'b-fuel', category: 'Fuel', budgeted: 4800, encumbered: 0 },
    { id: 'b-hose', category: 'Hose & Nozzles', budgeted: 2500, encumbered: 0 },
    { id: 'b-training', category: 'Training', budgeted: 3400, encumbered: 250 },
  ];
  const amendments: Amendment[] = [
    {
      budgetId: 'b-apparatus',
      amount: 500,
      status: 'confirmed',
      createdAt: at(last(7), 14, 0),
      decidedAt: at(last(8), 16, 10),
    },
    // Entered last month, confirmed this morning: not yet in effect on the
    // last day of last month.
    {
      budgetId: 'b-training',
      amount: 400,
      status: 'confirmed',
      createdAt: at(last(27), 11, 30),
      decidedAt: at(today, 9, 15),
    },
    // Awaiting a second officer: counted on no report.
    { budgetId: 'b-fuel', amount: 300, status: 'pending', createdAt: at(last(28), 15, 0), decidedAt: null },
  ];
  const payments: Payment[] = [
    { budgetId: 'b-apparatus', amount: 1250, at: at(last(4), 13, 0) },
    // Written last month and voided this morning: spent through last month.
    { budgetId: 'b-apparatus', amount: 480, at: at(last(6), 11, 20), voidedAt: at(today, 8, 5) },
    { budgetId: 'b-apparatus', amount: 2450, at: at(last(18), 10, 0) },
    { budgetId: 'b-apparatus', amount: 600, at: at(today, 8, 30) },
    { budgetId: 'b-fuel', amount: 1800, at: at(last(2), 9, 0) },
    { budgetId: 'b-fuel', amount: 1815, at: at(last(16), 9, 0) },
    { budgetId: 'b-fuel', amount: 215, at: at(today, 8, 45) },
    { budgetId: 'b-hose', amount: 640, at: at(last(3), 14, 5) },
    { budgetId: 'b-hose', amount: 1000, at: at(last(20), 15, 40) },
    { budgetId: 'b-training', amount: 1100, at: at(last(9), 12, 0) },
    { budgetId: 'b-training', amount: 86.4, at: at(last(14), 15, 30) },
  ];
  return {
    today,
    lastEnd,
    now: zoned(today, 10, 0),
    lines,
    amendments,
    payments,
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

/** FinanceReportService.budget_vs_actual, amounts in cents. */
function budgetVsActual(f: Fixtures, asOf: string) {
  const isToday = asOf === dayKey(f.today);
  // `instant < through`, through being the start of the next day in ZONE.
  const byThen = (instant: string) => localDay(instant) <= asOf;
  const spentThrough = (budgetId: string, through: (i: string) => boolean) =>
    f.payments
      .filter((p) => p.budgetId === budgetId && through(p.at) && !(p.voidedAt && through(p.voidedAt)))
      .reduce((s, p) => s + cents(p.amount), 0);
  const confirmed = f.amendments.filter((a) => a.status === 'confirmed');
  const totals = { original: 0, amendments: 0, budget: 0, spent: 0, committed: 0, remaining: 0 };
  const rows = f.lines.map((line) => {
    const mine = confirmed.filter((a) => a.budgetId === line.id);
    const original = cents(line.budgeted) - mine.reduce((s, a) => s + cents(a.amount), 0);
    const amendments = mine.filter((a) => byThen(a.decidedAt ?? a.createdAt)).reduce((s, a) => s + cents(a.amount), 0);
    const budget = original + amendments;
    const spent = spentThrough(line.id, byThen);
    const committed = isToday ? cents(line.encumbered) : null;
    const remaining = budget - spent - (committed ?? 0);
    // Budget.amount_spent: every payment not voided, as of now.
    const running = isToday ? spentThrough(line.id, () => true) : null;
    totals.original += original;
    totals.amendments += amendments;
    totals.budget += budget;
    totals.spent += spent;
    totals.committed += committed ?? 0;
    totals.remaining += remaining;
    return {
      budgetId: line.id,
      categoryName: line.category,
      stationName: null,
      originalBudget: money(original),
      amendments: money(amendments),
      budget: money(budget),
      spent: money(spent),
      committed: committed === null ? null : money(committed),
      remaining: money(remaining),
      percentUsed: budget > 0 ? ((spent + (committed ?? 0)) / budget) * 100 : null,
      runningSpent: running === null ? null : money(running),
      runningSpentDiffers: running !== null && running !== spent,
    };
  });
  return {
    fiscalYearId: f.fy.id,
    fiscalYearName: f.fy.name,
    asOf,
    includesCommitted: isToday,
    rows,
    totals: {
      originalBudget: money(totals.original),
      amendments: money(totals.amendments),
      budget: money(totals.budget),
      spent: money(totals.spent),
      committed: isToday ? money(totals.committed) : null,
      remaining: money(totals.remaining),
    },
  };
}

/** The endpoint's format=csv body: a row per line, then Total. */
function budgetVsActualCsv(report: ReturnType<typeof budgetVsActual>): string {
  const rows: string[][] = [
    [
      'Budget line',
      'Station',
      'Original budget',
      'Amendments',
      'Budget',
      'Spent',
      'Committed',
      'Remaining',
      'Percent used',
    ],
  ];
  for (const r of report.rows) {
    rows.push([
      r.categoryName,
      r.stationName ?? '',
      r.originalBudget,
      r.amendments,
      r.budget,
      r.spent,
      r.committed ?? '',
      r.remaining,
      r.percentUsed === null ? '' : r.percentUsed.toFixed(1),
    ]);
  }
  const t = report.totals;
  rows.push(['Total', '', t.originalBudget, t.amendments, t.budget, t.spent, t.committed ?? '', t.remaining, '']);
  // Python's csv writer: CRLF line ends, no field here needs quoting.
  return rows.map((r) => `${r.join(',')}\r\n`).join('');
}

/** download_names.descriptive_filename("budget-vs-actual", FY name, as_of). */
const csvFilename = (report: ReturnType<typeof budgetVsActual>) =>
  `budget-vs-actual_${report.fiscalYearName.replace(/[^A-Za-z0-9]+/g, '-')}_${report.asOf}.csv`;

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
    (url) => url.pathname === REPORT_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const query = Object.fromEntries(new URL(req.url()).searchParams);
      state.queries.push(query);
      const { fiscal_year_id: fyId, as_of: asOfParam, format = 'json' } = query;
      if (!fyId) {
        return json(route, { detail: [{ loc: ['query', 'fiscal_year_id'], msg: 'Field required' }] }, 422);
      }
      if (!/^(json|csv)$/.test(format)) {
        return json(route, { detail: [{ loc: ['query', 'format'], msg: 'String should match pattern' }] }, 422);
      }
      if (asOfParam !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(asOfParam)) {
        return json(route, { detail: [{ loc: ['query', 'as_of'], msg: 'Input should be a valid date' }] }, 422);
      }
      if (fyId !== f.fy.id) return json(route, { detail: 'Fiscal year not found' }, 404);
      const report = budgetVsActual(f, asOfParam ?? dayKey(f.today));
      if (format !== 'csv') return json(route, report);
      return route.fulfill({
        status: 200,
        contentType: 'text/csv',
        headers: { 'Content-Disposition': `attachment; filename="${csvFilename(report)}"` },
        body: budgetVsActualCsv(report),
      });
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jl-budget-vs-actual', async ({ page }) => {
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
  const today = dayKey(f.today);
  const lastEnd = dayKey(f.lastEnd);
  const fmt = (key: string) =>
    new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: ['finance.view'] });
  await mock(page, f);

  const main = page.getByRole('main');
  const yearField = main.getByLabel('Fiscal year', { exact: true });
  const throughField = main.getByLabel('Through', { exact: true });
  const report = main.getByRole('region', { name: 'Budget lines' });
  const rows = report.locator('tbody tr');
  const totals = report.locator('tfoot tr');
  const headers = report.locator('thead th');
  const subtitle = main.locator('#report-title + p');
  const note = main.locator('section p.text-xs');
  const downloadButton = main.getByRole('button', { name: 'Download CSV' });
  const printButton = main.getByRole('button', { name: 'Print' });
  /** A card's labelled cells, as the card shows them. */
  const cells = (row: ReturnType<typeof rows.nth>) =>
    row.evaluate((tr) =>
      [...tr.querySelectorAll<HTMLElement>('td[data-label]')].map((td) => `${td.dataset.label}: ${td.innerText.trim()}`)
    );

  // Off camera, the page once, so the dev server has built its code before
  // the shots reach it.
  await page.goto('/finance/reports');
  await expect(rows).toHaveCount(4);
  await settle(page);

  await recordShots(page, '8jl-budget-vs-actual', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Finance reports' })).toBeVisible();
      await expect(main.getByRole('tab', { name: 'Budget vs actual' })).toHaveAttribute('aria-selected', 'true');
      // The active year, chosen for the Treasurer.
      await expect(yearField).toHaveValue(f.fy.id);
      await expect(yearField.locator('option:checked')).toHaveText(f.fy.name);
      await page.waitForTimeout(5200);
    });

    await shot('today', async () => {
      // It starts on today, and asks for it by date.
      await expect(throughField).toHaveValue(today);
      expect(distinct(state.queries)).toEqual([{ fiscal_year_id: f.fy.id, as_of: today }]);
      await expect(subtitle).toHaveText(`${f.fy.name}, through ${fmt(today)}`);
      await expect(headers).toHaveText(
        ['Budget line', 'Original', 'Amendments', 'Budget', 'Spent', 'Committed', 'Remaining', 'Used'],
        { ignoreCase: true }
      );
      expect(await cells(rows.nth(0))).toEqual([
        'Budget line: Apparatus Repairs',
        'Original: $6,000.00',
        'Amendments: $500.00',
        'Budget: $6,500.00',
        'Spent: $4,300.00',
        'Committed: $350.00',
        'Remaining: $1,850.00',
        'Used: 71.5%',
      ]);
      expect(await cells(rows.nth(3))).toEqual([
        'Budget line: Training',
        'Original: $3,000.00',
        'Amendments: $400.00',
        'Budget: $3,400.00',
        'Spent: $1,186.40',
        'Committed: $250.00',
        'Remaining: $1,963.60',
        'Used: 42.2%',
      ]);
      expect(await cells(totals)).toEqual([
        'Total: Total',
        'Original: $16,300.00',
        'Amendments: $900.00',
        'Budget: $17,200.00',
        'Spent: $10,956.40',
        'Committed: $600.00',
        'Remaining: $5,643.60',
      ]);
      await expect(note).toContainText('Committed is approved spending not yet paid, and comes off Remaining.');
      await centre(page, rows.nth(0).locator('td[data-label="Committed"]'));
      await page.waitForTimeout(4000);
    });

    await shot('through', async () => {
      await centre(page, throughField);
      await page.waitForTimeout(600);
      await tap(page, throughField);
      await throughField.fill(lastEnd);
      await expect(subtitle).toHaveText(`${f.fy.name}, through ${fmt(lastEnd)}`);
      expect(distinct(state.queries)).toEqual([
        { fiscal_year_id: f.fy.id, as_of: today },
        { fiscal_year_id: f.fy.id, as_of: lastEnd },
      ]);
      await settle(page);
      await centre(page, subtitle);
    });

    await shot('lines', async () => {
      expect(await cells(rows.nth(0))).toEqual([
        'Budget line: Apparatus Repairs',
        'Original: $6,000.00',
        'Amendments: $500.00',
        'Budget: $6,500.00',
        'Spent: $4,180.00',
        'Remaining: $2,320.00',
        'Used: 64.3%',
      ]);
      expect(await cells(rows.nth(1))).toEqual([
        'Budget line: Fuel',
        'Original: $4,800.00',
        'Amendments: $0.00',
        'Budget: $4,800.00',
        'Spent: $3,615.00',
        'Remaining: $1,185.00',
        'Used: 75.3%',
      ]);
      expect(await cells(rows.nth(2))).toEqual([
        'Budget line: Hose & Nozzles',
        'Original: $2,500.00',
        'Amendments: $0.00',
        'Budget: $2,500.00',
        'Spent: $1,640.00',
        'Remaining: $860.00',
        'Used: 65.6%',
      ]);
      await centre(page, rows.nth(0));
      await page.waitForTimeout(4500);
      await centre(page, rows.nth(1));
      await page.waitForTimeout(1500);
    });

    await shot('amendment', async () => {
      // Confirmed this morning: not in effect on the last day of last month.
      expect(await cells(rows.nth(3))).toEqual([
        'Budget line: Training',
        'Original: $3,000.00',
        'Amendments: $0.00',
        'Budget: $3,000.00',
        'Spent: $1,186.40',
        'Remaining: $1,813.60',
        'Used: 39.5%',
      ]);
      await centre(page, rows.nth(3));
      await page.waitForTimeout(3000);
    });

    await shot('same', async () => {
      await expect(headers).toHaveText(
        ['Budget line', 'Original', 'Amendments', 'Budget', 'Spent', 'Remaining', 'Used'],
        {
          ignoreCase: true,
        }
      );
      expect(await cells(totals)).toEqual([
        'Total: Total',
        'Original: $16,300.00',
        'Amendments: $500.00',
        'Budget: $16,800.00',
        'Spent: $10,621.40',
        'Remaining: $6,178.60',
      ]);
      await expect(note).toHaveText(
        `Spent is the payments dated on or before ${fmt(lastEnd)}, net of voided checks. Amendments count once ` +
          'confirmed. Commitments are shown only on a report through today, because they are not recorded by date.'
      );
      await centre(page, totals);
      await page.waitForTimeout(2500);
      await centre(page, note);
      await page.waitForTimeout(2000);
    });

    await shot('csv', async () => {
      await expect(printButton).toBeEnabled();
      await centre(page, downloadButton);
      await page.waitForTimeout(500);
      const asked = state.queries.length;
      const download = page.waitForEvent('download');
      await tap(page, downloadButton);
      const file = await download;
      expect(state.queries.slice(asked)).toEqual([{ fiscal_year_id: f.fy.id, format: 'csv', as_of: lastEnd }]);
      expect(file.suggestedFilename()).toBe(`budget-vs-actual_FY-${f.fy.name.slice(3)}_${lastEnd}.csv`);
      expect(readFileSync(await file.path(), 'utf8')).toBe(
        [
          'Budget line,Station,Original budget,Amendments,Budget,Spent,Committed,Remaining,Percent used',
          'Apparatus Repairs,,6000.00,500.00,6500.00,4180.00,,2320.00,64.3',
          'Fuel,,4800.00,0.00,4800.00,3615.00,,1185.00,75.3',
          'Hose & Nozzles,,2500.00,0.00,2500.00,1640.00,,860.00,65.6',
          'Training,,3000.00,0.00,3000.00,1186.40,,1813.60,39.5',
          'Total,,16300.00,500.00,16800.00,10621.40,,6178.60,',
          '',
        ].join('\r\n')
      );
      await page.waitForTimeout(1500);
    });
  });

  // A report: nothing writes.
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
