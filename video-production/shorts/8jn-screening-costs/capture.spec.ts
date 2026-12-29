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
 * Short 8JN — "Forecasting Screening Costs", on a phone, as the Treasurer
 * (finance.view).
 *
 * Finance › Reports opens on Budget vs actual; the Treasurer taps the
 * Screening costs tab, which asks GET /finance/reports/screening-costs for
 * the active fiscal year and shows Expected, Booked / due and Budget, the
 * by-month table (Billed in, Booked, Due, Total, a row billed after the year
 * ends, Total for the year), the by-requirement table and the note that no
 * member's name or result reaches Finance.
 *
 * The stand-in server applies the endpoint and screening_cost_forecast to the
 * invented records below: fiscal_year_id required (422) and the department's
 * own (404 otherwise); the window is the year from today (a year already over
 * has no visits); each visit's price is visit_cost's (the highest of the
 * member's position prices that the requirement lists, else its cost per
 * visit); billing_date places it (per visit: the visit's day; monthly: the
 * first of the next month; quarterly: the first of the month after its
 * calendar quarter); a bill before the year starts or before this month is
 * dropped, an unpriced one counted in unpriced_visits, one after the year
 * ends listed by month but left out of the totals and the requirement rows;
 * requirements sorted by name; budgeted is the chosen category's lines in the
 * year, summed. The visits stand for what MedicalScreeningService
 * .expected_visits returns: booked ones and each member's next due screening.
 *
 * Asserted: the tab and the active year; the single report request's query;
 * every figure on screen (the summary, the after-year-end line, each month
 * card against the server's rows, the year's totals, each requirement card);
 * that the response the page read carries none of the members' names and no
 * key outside the endpoint's schema; that nothing writes; that no GET is left
 * unmocked. Every name, price and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const REPORT_PATH = '/api/v1/finance/reports/screening-costs';
const BVA_PATH = '/api/v1/finance/reports/budget-vs-actual';

const state = {
  queries: [] as Record<string, string>[],
  bodies: [] as string[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

type Cadence = 'per_visit' | 'monthly' | 'quarterly';

interface Requirement {
  id: string;
  name: string;
  /** standard_cost, in cents; null when unpriced. */
  standard: number | null;
  /** position_costs: a position's id and its price in cents. */
  positionCosts: { positionId: string; cost: number }[];
  cadence: Cadence;
}

interface Member {
  name: string;
  positions: string[];
}

interface Visit {
  member: Member;
  requirementId: string;
  on: Date;
  /** A scheduled record; otherwise the member's next due screening. */
  booked: boolean;
}

/** Queries in order, a repeat of the one before dropped (React's development double effect). */
const distinct = (queries: Record<string, string>[]) =>
  queries.filter((q, i) => i === 0 || JSON.stringify(q) !== JSON.stringify(queries[i - 1]));

const key = (d: Date) => d.toISOString().slice(0, 10);
const money = (c: number) => (c / 100).toFixed(2);

function fixtures() {
  const today = zoneDay(0);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  /** Day `d` of the month `k` months from this one. */
  const md = (k: number, d: number) => new Date(Date.UTC(y, m + k, d));
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();

  // A twelve-month year that started five months ago, as a July-to-June
  // year does in December, and the one before it, closed.
  const yearOf = (id: string, start: Date, end: Date, status: string) => ({
    id,
    organizationId: ORG,
    name: `FY ${start.getUTCFullYear()}-${String(end.getUTCFullYear()).slice(2)}`,
    startDate: key(start),
    endDate: key(end),
    status,
    isLocked: status === 'closed',
    closeDue: false,
    planningStage: null,
    requestDeadline: null,
    requestsOpen: false,
    createdBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
  });
  const fy = yearOf('fy-current', md(-5, 1), md(7, 0), 'active');
  const prior = yearOf('fy-prior', md(-17, 1), md(-5, 0), 'closed');

  const requirements: Requirement[] = [
    {
      id: 'req-physical',
      name: 'Annual Physical',
      standard: 24000,
      positionCosts: [{ positionId: 'pos-hazmat', cost: 38500 }],
      cadence: 'monthly',
    },
    { id: 'req-hearing', name: 'Hearing Test', standard: 5500, positionCosts: [], cadence: 'quarterly' },
    { id: 'req-fit', name: 'SCBA Fit Test', standard: 4000, positionCosts: [], cadence: 'per_visit' },
  ];
  const FF = 'pos-firefighter';
  const HAZ = 'pos-hazmat';
  const dana: Member = { name: 'Dana Whitlock', positions: [FF] };
  const marcus: Member = { name: 'Marcus Ferreira', positions: [FF, HAZ] };
  const priya: Member = { name: 'Priya Okafor', positions: [FF] };
  const lena: Member = { name: 'Lena Bergstrom', positions: [FF, HAZ] };
  const tomas: Member = { name: 'Tomas Reyes', positions: [FF] };
  const june: Member = { name: 'June Halvorsen', positions: [FF] };
  const members = [dana, marcus, priya, lena, tomas, june];

  // Quarterly visits sit no later than three months ahead, so their bill
  // falls inside the year whatever month the short is filmed in.
  const visits: Visit[] = [
    { member: dana, requirementId: 'req-physical', on: md(1, 10), booked: true },
    { member: marcus, requirementId: 'req-physical', on: md(1, 17), booked: true },
    { member: priya, requirementId: 'req-fit', on: md(1, 10), booked: true },
    { member: dana, requirementId: 'req-hearing', on: md(1, 10), booked: true },
    // Overdue: due today.
    { member: lena, requirementId: 'req-fit', on: today, booked: false },
    { member: tomas, requirementId: 'req-fit', on: md(2, 5), booked: false },
    { member: priya, requirementId: 'req-physical', on: md(3, 12), booked: false },
    { member: lena, requirementId: 'req-physical', on: md(4, 20), booked: false },
    { member: tomas, requirementId: 'req-hearing', on: md(3, 2), booked: false },
    { member: june, requirementId: 'req-fit', on: md(5, 14), booked: false },
    // In the year's last month, billed monthly: the bill falls after it.
    { member: tomas, requirementId: 'req-physical', on: md(6, 9), booked: false },
  ];
  return {
    today,
    now: zoned(today, 10, 0),
    fy,
    prior,
    requirements,
    members,
    visits,
    category: { id: 'cat-screening', name: 'Medical Screenings' },
    budgets: [
      { fiscalYearId: fy.id, categoryId: 'cat-screening', amount: 240000 },
      { fiscalYearId: prior.id, categoryId: 'cat-screening', amount: 220000 },
    ],
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** visit_cost: the highest matching position price, else the cost per visit. */
function visitCost(req: Requirement, positions: string[]): number | null {
  const matching = req.positionCosts.filter((p) => positions.includes(p.positionId)).map((p) => p.cost);
  return matching.length ? Math.max(...matching) : req.standard;
}

/** billing_date, as YYYY-MM-DD. */
function billingDate(on: Date, cadence: Cadence): string {
  if (cadence === 'per_visit') return key(on);
  const months = cadence === 'monthly' ? 1 : 3 - (on.getUTCMonth() % 3);
  return key(new Date(Date.UTC(on.getUTCFullYear(), on.getUTCMonth() + months, 1)));
}

/** screening_cost_forecast, amounts in cents until the response. */
function forecast(f: Fixtures, fyId: string) {
  const year = [f.fy, f.prior].find((y) => y.id === fyId);
  if (!year) return null;
  const today = dayKey(f.today);
  const thisMonth = `${today.slice(0, 7)}-01`;
  // expected_visits(today, year_end): nothing when the year is over.
  const visits = year.endDate < today ? [] : f.visits.filter((v) => key(v.on) <= year.endDate);
  const months = new Map<string, { bookedCount: number; bookedAmount: number; dueCount: number; dueAmount: number }>();
  const byRequirement = new Map<string, { req: Requirement; visits: number; amount: number }>();
  let unpriced = 0;
  for (const visit of visits) {
    const req = f.requirements.find((r) => r.id === visit.requirementId);
    if (!req) throw new Error(`no requirement ${visit.requirementId}`);
    const cost = visitCost(req, visit.member.positions);
    const billed = billingDate(visit.on, req.cadence);
    if (billed < year.startDate || billed < thisMonth) continue;
    const thisYear = billed <= year.endDate;
    if (cost === null) {
      unpriced += Number(thisYear);
      continue;
    }
    const bucketKey = `${billed.slice(0, 7)}|${thisYear ? 0 : 1}`;
    const bucket = months.get(bucketKey) ?? { bookedCount: 0, bookedAmount: 0, dueCount: 0, dueAmount: 0 };
    if (visit.booked) {
      bucket.bookedCount += 1;
      bucket.bookedAmount += cost;
    } else {
      bucket.dueCount += 1;
      bucket.dueAmount += cost;
    }
    months.set(bucketKey, bucket);
    if (!thisYear) continue;
    const row = byRequirement.get(req.id) ?? { req, visits: 0, amount: 0 };
    row.visits += 1;
    row.amount += cost;
    byRequirement.set(req.id, row);
  }
  const monthRows = [...months.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, b]) => ({ month: k.slice(0, 7), afterYearEnd: k.endsWith('|1'), ...b }));
  const inYear = monthRows.filter((r) => !r.afterYearEnd);
  const booked = inYear.reduce((s, r) => s + r.bookedAmount, 0);
  const due = inYear.reduce((s, r) => s + r.dueAmount, 0);
  const after = monthRows.filter((r) => r.afterYearEnd).reduce((s, r) => s + r.bookedAmount + r.dueAmount, 0);
  const budgeted = f.budgets
    .filter((b) => b.fiscalYearId === year.id && b.categoryId === f.category.id)
    .reduce((s, b) => s + b.amount, 0);
  return {
    fiscalYearId: year.id,
    fiscalYearName: year.name,
    windowStart: year.startDate > today ? year.startDate : today,
    windowEnd: year.endDate,
    budgetCategoryId: f.category.id,
    budgetCategoryName: f.category.name,
    budgeted: money(budgeted),
    bookedTotal: money(booked),
    dueTotal: money(due),
    total: money(booked + due),
    afterYearEndTotal: money(after),
    unpricedVisits: unpriced,
    months: monthRows.map((r) => ({
      month: r.month,
      afterYearEnd: r.afterYearEnd,
      bookedCount: r.bookedCount,
      bookedAmount: money(r.bookedAmount),
      dueCount: r.dueCount,
      dueAmount: money(r.dueAmount),
      total: money(r.bookedAmount + r.dueAmount),
    })),
    requirements: [...byRequirement.values()]
      .sort((a, b) => a.req.name.toLowerCase().localeCompare(b.req.name.toLowerCase()))
      .map((r) => ({
        requirementId: r.req.id,
        name: r.req.name,
        billingCadence: r.req.cadence,
        visits: r.visits,
        amount: money(r.amount),
      })),
  };
}

/** ScreeningCostForecastResponse's fields, and its month and requirement rows'. */
const SCHEMA_KEYS = [
  'fiscalYearId',
  'fiscalYearName',
  'windowStart',
  'windowEnd',
  'budgetCategoryId',
  'budgetCategoryName',
  'budgeted',
  'bookedTotal',
  'dueTotal',
  'total',
  'afterYearEndTotal',
  'unpricedVisits',
  'months',
  'requirements',
  'month',
  'afterYearEnd',
  'bookedCount',
  'bookedAmount',
  'dueCount',
  'dueAmount',
  'requirementId',
  'name',
  'billingCadence',
  'visits',
  'amount',
];

function keysOf(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, into));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      keysOf(v, into);
    }
  }
  return into;
}

/** The Budget vs actual tab the page opens on, through today. */
function budgetVsActual(f: Fixtures) {
  const line = (id: string, category: string, budget: number, spent: number) => ({
    budgetId: id,
    categoryName: category,
    stationName: null,
    originalBudget: money(budget),
    amendments: '0.00',
    budget: money(budget),
    spent: money(spent),
    committed: '0.00',
    remaining: money(budget - spent),
    percentUsed: (spent / budget) * 100,
    runningSpent: money(spent),
    runningSpentDiffers: false,
  });
  const rows = [
    line('b-apparatus', 'Apparatus Repairs', 650000, 310000),
    line('b-fuel', 'Fuel', 480000, 215000),
    line('b-screening', 'Medical Screenings', 240000, 118000),
  ];
  return {
    fiscalYearId: f.fy.id,
    fiscalYearName: f.fy.name,
    asOf: dayKey(f.today),
    includesCommitted: true,
    rows,
    totals: {
      originalBudget: money(1370000),
      amendments: '0.00',
      budget: money(1370000),
      spent: money(643000),
      committed: '0.00',
      remaining: money(727000),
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
    json(route, {
      configured: true,
      enabled_modules: ['events', 'training', 'finance', 'medical_screening'],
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
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy, f.prior]));
  await page.route(
    (url) => url.pathname === BVA_PATH,
    (route) => (route.request().method() === 'GET' ? json(route, budgetVsActual(f)) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === REPORT_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const query = Object.fromEntries(new URL(req.url()).searchParams);
      state.queries.push(query);
      const { fiscal_year_id: fyId, format = 'json' } = query;
      if (!fyId) {
        return json(route, { detail: [{ loc: ['query', 'fiscal_year_id'], msg: 'Field required' }] }, 422);
      }
      if (!/^(json|csv)$/.test(format)) {
        return json(route, { detail: [{ loc: ['query', 'format'], msg: 'String should match pattern' }] }, 422);
      }
      const report = forecast(f, fyId);
      if (!report) return json(route, { detail: 'Fiscal year not found' }, 404);
      // The short never downloads; a CSV request would be a step not filmed.
      if (format === 'csv') throw new Error('unexpected CSV request');
      return json(route, report);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jn-screening-costs', async ({ page }) => {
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
  // The signIn fixtures answer anything they do not know with `{}`; and the
  // report's body is kept, to show what reached the page.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
    if (new URL(res.url()).pathname === REPORT_PATH) state.bodies.push(text);
  });

  const f = fixtures();
  const today = dayKey(f.today);
  const fmt = (k: string) =>
    new Date(`${k}T00:00:00Z`).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  const monthName = (ym: string) =>
    new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', timeZone: 'UTC' });
  const expected = forecast(f, f.fy.id);
  if (!expected) throw new Error('no forecast');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: ['finance.view'] });
  await mock(page, f);

  const main = page.getByRole('main');
  const tab = main.getByRole('tab', { name: 'Screening costs' });
  const yearField = main.getByLabel('Fiscal year', { exact: true });
  const frame = main.locator('section[aria-labelledby="report-title"]');
  const subtitle = main.locator('#report-title + p');
  const summary = frame.locator('dl');
  const afterNote = frame.getByText('is billed after the year ends.');
  const monthTable = main.getByRole('region', { name: 'Screening costs by month' });
  const monthRows = monthTable.locator('tbody tr');
  const monthTotals = monthTable.locator('tfoot tr');
  const reqRows = main.getByRole('region', { name: 'Screening costs by requirement' }).locator('tbody tr');
  const note = frame.locator('p.text-xs').last();
  /** A card's labelled cells, as the card shows them. */
  const cells = (row: ReturnType<typeof monthRows.nth>) =>
    row.evaluate((tr) =>
      [...tr.querySelectorAll<HTMLElement>('td[data-label]')].map(
        (td) => `${td.dataset.label}: ${td.innerText.replace(/\s+/g, ' ').trim()}`
      )
    );
  const usd = (amount: string) =>
    Number(amount).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
  const visits = (n: number) => `${n} visit${n === 1 ? '' : 's'}`;

  // Off camera, the page once, so the dev server has built its code before
  // the shots reach it.
  await page.goto('/finance/reports');
  await expect(main.getByRole('region', { name: 'Budget lines' }).locator('tbody tr')).toHaveCount(3);
  await settle(page);

  await recordShots(page, '8jn-screening-costs', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Finance reports' })).toBeVisible();
      await page.waitForTimeout(2200);
      await tab.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }));
      await page.waitForTimeout(900);
      await tap(page, tab);
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(monthRows).toHaveCount(expected.months.length);
      await settle(page);
    });

    await shot('year', async () => {
      // The active year, chosen for the Treasurer, asked for by id alone.
      await expect(yearField).toHaveValue(f.fy.id);
      await expect(yearField.locator('option:checked')).toHaveText(f.fy.name);
      expect(distinct(state.queries)).toEqual([{ fiscal_year_id: f.fy.id }]);
      await expect(subtitle).toHaveText(`${f.fy.name}: ${fmt(today)} to ${fmt(f.fy.endDate)}`);
      await centre(page, yearField);
      await page.waitForTimeout(1500);
      await centre(page, subtitle);
    });

    await shot('expected', async () => {
      await expect(summary.locator('dt')).toHaveText(['Expected', 'Booked / due', 'Budget']);
      await expect(summary.locator('dd').nth(0)).toHaveText('$1,520.00');
      await expect(summary.locator('dd').nth(1)).toHaveText('$720.00 / $800.00');
      await centre(page, summary);
      await page.waitForTimeout(3000);
    });

    await shot('budget', async () => {
      await expect(summary.locator('dd').nth(2)).toHaveText('$2,400.00 in Medical Screenings');
      await expect(frame.getByText('Expected costs exceed the budget')).toHaveCount(0);
      await expect(frame.getByText('expected with no price')).toHaveCount(0);
      await page.waitForTimeout(2000);
    });

    await shot('months', async () => {
      await expect(monthTable.locator('thead th')).toHaveText(['Billed in', 'Booked', 'Due', 'Total'], {
        ignoreCase: true,
      });
      // Each card as the server's row has it.
      for (const [i, row] of expected.months.entries()) {
        expect(await cells(monthRows.nth(i))).toEqual([
          `Billed in: ${monthName(row.month)}${row.afterYearEnd ? " After the year ends, not in this year's total" : ''}`,
          `Booked: ${usd(row.bookedAmount)} ${visits(row.bookedCount)}`,
          `Due: ${usd(row.dueAmount)} ${visits(row.dueCount)}`,
          `Total: ${usd(row.total)}`,
        ]);
      }
      // This month's bill is the fit test due today; next month's the one
      // booked for then, billed per visit.
      expect(expected.months[0]).toMatchObject({ month: today.slice(0, 7), dueAmount: '40.00', bookedCount: 0 });
      await centre(page, monthRows.nth(0));
      await page.waitForTimeout(1200);
      await centre(page, monthRows.nth(2));
      await page.waitForTimeout(1200);
      await centre(page, monthRows.nth(4));
      await page.waitForTimeout(400);
    });

    await shot('after', async () => {
      const last = expected.months.at(-1);
      expect(last).toMatchObject({ afterYearEnd: true, dueCount: 1, dueAmount: '240.00', bookedCount: 0 });
      expect(expected.months.filter((r) => r.afterYearEnd)).toHaveLength(1);
      await expect(afterNote).toHaveText(
        "$240.00 is billed after the year ends. It is listed below but not counted here: next year's report counts it."
      );
      expect(await cells(monthTotals)).toEqual([
        'Total: Total for the year',
        'Booked: $720.00',
        'Due: $800.00',
        'Total: $1,520.00',
      ]);
      await centre(page, monthRows.last());
      await page.waitForTimeout(1800);
      await centre(page, monthTotals);
      await page.waitForTimeout(1000);
    });

    await shot('requirements', async () => {
      await expect(reqRows).toHaveCount(3);
      expect(await cells(reqRows.nth(0))).toEqual([
        'Requirement: Annual Physical',
        'Billing: Monthly',
        'Visits: 4',
        'Amount: $1,250.00',
      ]);
      expect(await cells(reqRows.nth(1))).toEqual([
        'Requirement: Hearing Test',
        'Billing: Quarterly',
        'Visits: 2',
        'Amount: $110.00',
      ]);
      expect(await cells(reqRows.nth(2))).toEqual([
        'Requirement: SCBA Fit Test',
        'Billing: Per visit',
        'Visits: 4',
        'Amount: $160.00',
      ]);
      await centre(page, reqRows.nth(0));
      await page.waitForTimeout(2000);
      await centre(page, reqRows.nth(2));
      await page.waitForTimeout(800);
    });

    await shot('private', async () => {
      await expect(note).toHaveText(
        "Booked is screenings already scheduled, or held and not yet billed; due is every current member's next " +
          'screening and renewal, on ' +
          'the date it falls due. Each is priced from its screening requirement, at the highest price among the ' +
          "member's positions, and placed in the month the clinic bills it. No member's name or result reaches " +
          'finance.'
      );
      // What reached the page: totals only, none of the members behind them.
      expect(state.bodies.length).toBeGreaterThan(0);
      for (const body of state.bodies) {
        for (const member of f.members) expect(body).not.toContain(member.name);
        expect([...keysOf(JSON.parse(body))].filter((k) => !SCHEMA_KEYS.includes(k))).toEqual([]);
      }
      await expect(main).not.toContainText(f.members[0]?.name ?? 'Dana Whitlock');
      await centre(page, note);
      await page.waitForTimeout(2500);
    });
  });

  // A report: nothing writes.
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
