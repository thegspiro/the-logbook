import { expect, test, type Page } from '@playwright/test';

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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8KG — "Reading the Dues Summary", on a phone.
 *
 * Finance → Dues as a Treasurer (finance.view + finance.manage), for a roster
 * of six members billed on two schedules. The page's four cards are the dues
 * summary's Expected, Collected, Outstanding and Collection Rate
 * (DuesManagementPage's SummaryCards). Two members are waived, one after
 * paying part, so Outstanding is less than Expected less Collected by the
 * waived amount, and the Collection Rate still divides by everything expected.
 * The Overdue tab lists one row per overdue record: Sam Okafor owes on both
 * schedules and appears twice. Off camera the Treasurer opens Finance reports →
 * Dues delinquency for a period holding every record, whose Waived figure and
 * "Total (2 members)" footer show what the summary's total_waived and
 * members_overdue count. The summary's Total Waived and its three member counts
 * are not shown on the Dues page itself; the report is where the screen shows
 * them (see the production note).
 *
 * The stand-in server applies the backend's own rules: get_dues_summary
 * (waived_portion for the waived figure, outstanding as expected less collected
 * less waived, the rate rounded to two places, members_overdue as distinct
 * members under effective_dues_status); list_member_dues' effective status and
 * dues_overdue_clause for the Overdue filter (a stored-Pending record past due
 * and not fully paid; a Partial one is not overdue); and
 * FinanceReportService.dues_delinquency (records due in the period, the same
 * collection totals, one row per member with their overdue records counted,
 * sorted by amount overdue). The capture checks each figure on screen against
 * those computations, and that nothing is written.
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name and figure is invented.
 */

const ORG = 'org-1';
const ANNUAL = 'sched-annual-0001';
const APPARATUS = 'sched-apparatus-0002';

type Wire = Record<string, unknown>;
type Status = 'pending' | 'partial' | 'paid' | 'overdue' | 'waived';

interface Dues {
  id: string;
  scheduleId: string;
  userId: string;
  memberName: string;
  amountDue: number;
  amountPaid: number;
  /** As stored. Pending past its due date reads Overdue (effective_dues_status). */
  stored: Status;
  waiveReason?: string;
}

const money = (n: number) => n.toFixed(2);
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function fixtures() {
  const now = zoned(zoneDay(0), 10, 0);
  const at = (offset: number, hour = 9) => zoned(zoneDay(offset), hour, 0).toISOString();
  // The schedule form sends local midnight of the chosen day.
  const dueOf: Record<string, Date> = {
    [ANNUAL]: zoned(zoneDay(-45), 0, 0),
    [APPARATUS]: zoned(zoneDay(-12), 0, 0),
  };
  const schedule = (id: string, name: string, amount: number) => ({
    id,
    organizationId: ORG,
    name,
    description: null,
    amount: money(amount),
    frequency: 'annual',
    dueDate: dueOf[id]?.toISOString() ?? '',
    gracePeriodDays: 30,
    lateFeeAmount: null,
    fiscalYearId: null,
    membershipTypes: [],
    isActive: true,
    createdBy: TEST_USER.id,
    createdAt: at(-90),
    updatedAt: at(-90),
  });
  const schedules = [
    schedule(ANNUAL, 'Annual Membership Dues', 120),
    schedule(APPARATUS, 'Apparatus Fund Assessment', 40),
  ];
  const d = (
    n: number,
    scheduleId: string,
    member: [string, string],
    amountDue: number,
    amountPaid: number,
    stored: Status,
    waiveReason?: string
  ): Dues => ({
    id: `dues-${String(n).padStart(4, '0')}`,
    scheduleId,
    userId: member[0],
    memberName: member[1],
    amountDue,
    amountPaid,
    stored,
    ...(waiveReason ? { waiveReason } : {}),
  });
  const DANA: [string, string] = ['user-dana-0001', 'Dana Whitfield'];
  const RIYA: [string, string] = ['user-riya-0002', 'Riya Patel'];
  const SAM: [string, string] = ['user-sam-0003', 'Sam Okafor'];
  const JORDAN: [string, string] = ['user-jordan-0004', 'Jordan Lee'];
  const CASEY: [string, string] = ['user-casey-0005', 'Casey Morgan'];
  const MORGAN: [string, string] = ['user-morgan-0006', 'Morgan Diaz'];
  const dues: Dues[] = [
    d(1, ANNUAL, DANA, 120, 120, 'paid'),
    d(2, ANNUAL, RIYA, 120, 0, 'waived', 'Hardship waiver for this year, approved by the board.'),
    d(3, ANNUAL, SAM, 120, 0, 'pending'),
    d(4, ANNUAL, JORDAN, 120, 0, 'pending'),
    d(5, ANNUAL, CASEY, 120, 50, 'waived', 'Balance waived on moving away, approved by the board.'),
    d(6, ANNUAL, MORGAN, 120, 60, 'partial'),
    d(7, APPARATUS, DANA, 40, 40, 'paid'),
    d(8, APPARATUS, RIYA, 40, 40, 'paid'),
    d(9, APPARATUS, SAM, 40, 0, 'pending'),
    d(10, APPARATUS, JORDAN, 40, 40, 'paid'),
    d(11, APPARATUS, CASEY, 40, 40, 'paid'),
    d(12, APPARATUS, MORGAN, 40, 40, 'paid'),
  ];
  return { now, at, dueOf, schedules, dues };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  reports: [] as string[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function rules(f: Fixtures) {
  const due = (x: Dues) => f.dueOf[x.scheduleId] ?? f.now;
  /** effective_dues_status. */
  const status = (x: Dues): Status =>
    x.stored === 'pending' && due(x).getTime() < f.now.getTime() && x.amountPaid < x.amountDue ? 'overdue' : x.stored;
  /** waived_portion: only the part a waiver forgave. */
  const waived = (x: Dues) => (x.stored === 'waived' ? Math.max(x.amountDue - x.amountPaid, 0) : 0);
  const totals = (rows: Dues[]) => {
    const expected = rows.reduce((s, x) => s + x.amountDue, 0);
    const collected = rows.reduce((s, x) => s + x.amountPaid, 0);
    const waivedTotal = rows.reduce((s, x) => s + waived(x), 0);
    return { expected, collected, waived: waivedTotal, outstanding: expected - collected - waivedTotal };
  };
  /** get_dues_summary, over every record (no schedule selected). */
  const summary = (rows: Dues[]) => {
    const t = totals(rows);
    return {
      totalExpected: money(t.expected),
      totalCollected: money(t.collected),
      totalOutstanding: money(t.outstanding),
      totalWaived: money(t.waived),
      collectionRate: t.expected > 0 ? Math.round((t.collected / t.expected) * 10000) / 100 : 0,
      // Paid and Waived count records; Overdue counts members, once each.
      membersPaid: rows.filter((x) => x.stored === 'paid').length,
      membersOverdue: new Set(rows.filter((x) => status(x) === 'overdue').map((x) => x.userId)).size,
      membersWaived: rows.filter((x) => x.stored === 'waived').length,
    };
  };
  /** FinanceReportService.dues_delinquency for [start, end] in ZONE. */
  const delinquency = (start: string, end: string) => {
    const from = zoned(new Date(`${start}T00:00:00Z`), 0, 0).getTime();
    const endDay = new Date(`${end}T00:00:00Z`);
    endDay.setUTCDate(endDay.getUTCDate() + 1);
    const until = zoned(endDay, 0, 0).getTime();
    const inPeriod = f.dues.filter((x) => due(x).getTime() >= from && due(x).getTime() < until);
    const t = totals(inPeriod);
    const today = dayKey(zoneDay(0));
    const byMember = new Map<string, Wire & { amount: number; records: number; oldest: string }>();
    for (const x of inPeriod.filter((r) => status(r) === 'overdue')) {
      const day = due(x).toLocaleDateString('en-CA', { timeZone: ZONE });
      const entry = byMember.get(x.userId) ?? {
        memberId: x.userId,
        memberName: x.memberName,
        amount: 0,
        records: 0,
        oldest: day,
      };
      entry.amount += x.amountDue - x.amountPaid;
      entry.records += 1;
      if (day < entry.oldest) entry.oldest = day;
      byMember.set(x.userId, entry);
    }
    const rows = [...byMember.values()]
      .sort((a, b) => b.amount - a.amount || String(a.memberName).localeCompare(String(b.memberName)))
      .map((e) => ({
        memberId: e.memberId,
        memberName: e.memberName,
        overdueRecords: e.records,
        amountOverdue: money(e.amount),
        lateFees: money(0),
        oldestDue: e.oldest,
        daysOverdue: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${e.oldest}T00:00:00Z`)) / 86_400_000),
      }));
    return {
      start,
      end,
      asOf: today,
      expected: money(t.expected),
      collected: money(t.collected),
      waived: money(t.waived),
      outstanding: money(t.outstanding),
      membersOverdue: rows.length,
      rows,
      totalOverdue: money(rows.reduce((s, r) => s + Number(r.amountOverdue), 0)),
    };
  };
  return { due, status, waived, totals, summary, delinquency };
}

async function mock(page: Page, f: Fixtures, r: ReturnType<typeof rules>) {
  const stamp = f.at(-90);
  const wire = (x: Dues): Wire => ({
    id: x.id,
    organizationId: ORG,
    duesScheduleId: x.scheduleId,
    userId: x.userId,
    amountDue: money(x.amountDue),
    amountPaid: money(x.amountPaid),
    status: r.status(x),
    dueDate: r.due(x).toISOString(),
    paidDate: x.amountPaid > 0 ? f.at(-20) : null,
    paymentMethod: x.amountPaid > 0 ? 'check' : null,
    transactionReference: null,
    lateFeeApplied: null,
    waivedBy: x.stored === 'waived' ? TEST_USER.id : null,
    waivedAt: x.stored === 'waived' ? f.at(-15) : null,
    waiveReason: x.waiveReason ?? null,
    notes: null,
    memberName: x.memberName,
    createdAt: stamp,
    updatedAt: stamp,
  });

  // Registered first, so consulted last: a finance GET nothing below answers
  // would otherwise get the signIn fixtures' own data.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(`GET ${new URL(req.url()).pathname}`);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['finance'], module_settings: {} })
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
  await page.route(
    (url) => url.pathname === '/api/v1/finance/fiscal-years',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues-schedules',
    (route) => json(route, f.schedules)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues/summary',
    (route) => {
      const scheduleId = new URL(route.request().url()).searchParams.get('schedule_id');
      return json(route, r.summary(f.dues.filter((x) => !scheduleId || x.scheduleId === scheduleId)));
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues',
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      const scheduleId = params.get('schedule_id');
      const status = params.get('status');
      const rows = f.dues
        .filter((x) => !scheduleId || x.scheduleId === scheduleId)
        // list_member_dues: Overdue is dues_overdue_clause, Pending excludes
        // past-due unpaid records, any other status is the stored column.
        .filter((x) =>
          !status
            ? true
            : status === 'overdue'
              ? r.status(x) === 'overdue'
              : status === 'pending'
                ? r.status(x) === 'pending'
                : x.stored === status
        )
        // Ordered by due date, newest first, then id.
        .sort((a, b) => r.due(b).getTime() - r.due(a).getTime() || a.id.localeCompare(b.id));
      return json(route, rows.map(wire));
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/reports/dues-delinquency',
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      const start = params.get('start') ?? '';
      const end = params.get('end') ?? '';
      state.reports.push(`${start}..${end}`);
      return json(route, r.delinquency(start, end));
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kg-dues-summary', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (req) => {
      if (req.url().includes('/api/v1/')) console.log('REQ', req.method(), req.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/') && req.method() !== 'GET') {
      const path = new URL(req.url()).pathname;
      if (!path.startsWith('/api/v1/auth/')) state.writes.push(`${req.method()} ${path}`);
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
  const r = rules(f);
  const all = r.totals(f.dues);
  const summary = r.summary(f.dues);
  // The roster is built to show both rules: waivers open a gap between
  // Expected less Collected and Outstanding, and one member owes twice.
  expect(all).toEqual({ expected: 960, collected: 430, waived: 190, outstanding: 340 });
  expect(summary.collectionRate).toBe(44.79);
  expect(summary.membersOverdue).toBe(2);
  expect(f.dues.filter((x) => r.status(x) === 'overdue').map((x) => x.memberName)).toEqual([
    'Sam Okafor',
    'Jordan Lee',
    'Sam Okafor',
  ]);

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'finance.view', 'finance.manage'] });
  await mock(page, f, r);
  await page.goto('/finance/dues');

  const main = page.getByRole('main');
  const card = (label: string) => main.locator('.card').filter({ hasText: new RegExp(`^${label}`) });
  const rows = main.locator('tbody tr');
  const row = (name: string) => rows.filter({ hasText: name });

  await card('Collection Rate').waitFor();
  await row('Dana Whitfield').first().waitFor();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  await recordShots(page, '8kg-dues-summary', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Dues', exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'All Schedules' })).toHaveAttribute('aria-pressed', 'true');
      await expect(card('Expected')).toHaveText(`Expected${usd(all.expected)}`);
      await expect(card('Collected')).toHaveText(`Collected${usd(all.collected)}`);
      await expect(card('Outstanding')).toHaveText(`Outstanding${usd(all.outstanding)}`);
      await expect(card('Collection Rate')).toHaveText(`Collection Rate${summary.collectionRate.toFixed(1)}%`);
      await page.waitForTimeout(1500);
    });

    await shot('collected', async () => {
      await centre(page, row('Casey Morgan').filter({ hasText: 'Waived' }));
      const casey = row('Casey Morgan').filter({ hasText: 'Waived' });
      await expect(casey.locator('td[data-label="Amount Paid"]')).toHaveText('$50.00');
      await expect(casey.locator('td[data-label="Status"]')).toHaveText('Waived');
      await page.waitForTimeout(2500);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(800);
    });

    await shot('outstanding', async () => {
      // Expected less Collected is 530.00; Outstanding is 340.00, the 190.00
      // between them being the unpaid part of the two waived records.
      await expect(card('Outstanding')).toContainText(usd(all.expected - all.collected - all.waived));
      expect(all.expected - all.collected).toBe(530);
      await page.waitForTimeout(1500);
      const riya = row('Riya Patel').filter({ hasText: 'Waived' });
      await centre(page, riya);
      await expect(riya.locator('td[data-label="Amount Paid"]')).toHaveText('$0.00');
      await page.waitForTimeout(1500);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(800);
    });

    await shot('rate', async () => {
      await expect(card('Collection Rate')).toContainText('44.8%');
      await page.waitForTimeout(1200);
    });

    await shot(
      'overdue',
      async () => {
        const tab = main.getByRole('button', { name: 'Overdue', exact: true });
        await centre(page, tab);
        await page.waitForTimeout(400);
        await tap(page, tab);
        await expect(tab).toHaveAttribute('aria-pressed', 'true');
        await expect(rows).toHaveCount(3);
        await expect(row('Sam Okafor')).toHaveCount(2);
        await expect(row('Jordan Lee')).toHaveCount(1);
        for (const name of ['Sam Okafor', 'Jordan Lee']) {
          for (const status of await row(name).locator('td[data-label="Status"]').allTextContents()) {
            expect(status).toBe('Overdue');
          }
        }
        await settle(page);
        await centre(page, rows.nth(0));
        await page.waitForTimeout(1500);
        await centre(page, rows.nth(2));
        await page.waitForTimeout(800);
      },
      async () => {
        // Off camera: Finance reports → Dues delinquency, for a period
        // reaching back past both schedules' due dates.
        await page.goto('/finance/reports?report=dues-delinquency');
        await page.locator('#register-start').waitFor();
        await page.locator('#register-start').fill(dayKey(zoneDay(-90)));
        await page.locator('#register-start').blur();
        await main.getByRole('region', { name: 'Members overdue' }).waitFor();
        await settle(page);
        await page.evaluate(() => window.scrollTo(0, 0));
      }
    );

    await shot('report', async () => {
      const report = r.delinquency(dayKey(zoneDay(-90)), dayKey(zoneDay(0)));
      // Every record falls due in the period, so the totals are the summary's.
      expect([report.expected, report.collected, report.waived, report.outstanding]).toEqual([
        summary.totalExpected,
        summary.totalCollected,
        summary.totalWaived,
        summary.totalOutstanding,
      ]);
      expect(report.membersOverdue).toBe(summary.membersOverdue);
      await expect(main.getByRole('heading', { name: 'Dues delinquency' })).toBeVisible();
      const figure = (label: string) =>
        main.locator('dl > div').filter({ has: page.locator('dt', { hasText: label }) });
      await expect(figure('Expected').locator('dd')).toHaveText(usd(all.expected));
      await expect(figure('Collected').locator('dd')).toHaveText(usd(all.collected));
      await expect(figure('Waived').locator('dd')).toHaveText(usd(all.waived));
      await expect(figure('Outstanding').locator('dd')).toHaveText(usd(all.outstanding));
      await centre(page, figure('Waived'));
      await page.waitForTimeout(1200);
      const sam = row('Sam Okafor');
      await expect(sam).toHaveCount(1);
      await expect(sam.locator('td[data-label="Records"]')).toHaveText('2');
      await expect(sam.locator('td[data-label="Overdue"]')).toHaveText('$160.00');
      await expect(row('Jordan Lee').locator('td[data-label="Records"]')).toHaveText('1');
      await centre(page, sam.locator('td[data-label="Records"]'));
      await page.waitForTimeout(1500);
      const total = main.locator('tfoot tr');
      await expect(total).toContainText('Total (2 members)');
      await expect(total.locator('td[data-label="Total"]')).toHaveText('$280.00');
      await centre(page, total);
      await page.waitForTimeout(1500);
    });
  });

  // One report read, for the period chosen (the default month first, if it
  // loaded before the date was changed), and nothing written.
  expect(state.reports.at(-1)).toBe(`${dayKey(zoneDay(-90))}..${dayKey(zoneDay(0))}`);
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
