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
 * Short 8KL — "What a Dues Status Means", on a phone, in a Central-time
 * department.
 *
 * Finance → Dues as a Treasurer (finance.view + finance.manage). Two
 * schedules: the Apparatus Fund Assessment falls due today, the Annual
 * Membership Dues fell due yesterday. The page reads each record's status as
 * the backend reports it:
 *
 * - Jordan Lee's assessment, due today and unpaid, is Pending;
 * - Sam Okafor's annual dues, due yesterday, unpaid and still stored Pending
 *   (the daily mark_overdue_dues task has not persisted it), read Overdue;
 * - Morgan Diaz's annual dues, part paid and past due, stay Partial, with
 *   Record payment still offered for the rest;
 * - Riya Patel's annual dues are Waived, with no Record payment button;
 * - the Overdue tab lists Sam alone: Jordan's record, due today, is not on it.
 *
 * The rule is owner decision FIN2-6: dues_overdue_from (finance_service.py) is
 * the start of today on the department's calendar, and effective_dues_status
 * turns a stored-Pending record with less paid than due into Overdue when its
 * due date falls before that instant. The browser's clock is fixed at 9:30 PM
 * in ZONE, which is already the next day in UTC, so the record due today
 * reading Pending is the department's midnight at work, not UTC's. The
 * stand-in applies exactly that rule, the list's Overdue and Pending filters
 * (dues_overdue_clause; Pending less dues_past_due_unpaid_clause), and its
 * ordering, and the capture checks that nothing is written.
 *
 * Exempt is a tab on the page but no code path sets a dues record to Exempt,
 * so none is filmed (see the production note).
 *
 * Every date is built inside the test from zoneDay(). Every name and figure is
 * invented.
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
  /** As stored. */
  stored: Status;
  waiveReason?: string;
}

const money = (n: number) => n.toFixed(2);

function fixtures() {
  // 9:30 PM on the department's calendar: 03:30 tomorrow in UTC.
  const now = zoned(zoneDay(0), 21, 30);
  const at = (offset: number, hour = 9) => zoned(zoneDay(offset), hour, 0).toISOString();
  // The schedule form sends local midnight of the chosen day, and generated
  // dues copy the schedule's due date.
  const dueOf: Record<string, Date> = {
    [ANNUAL]: zoned(zoneDay(-1), 0, 0),
    [APPARATUS]: zoned(zoneDay(0), 0, 0),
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
    createdAt: at(-60),
    updatedAt: at(-60),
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
  const MORGAN: [string, string] = ['user-morgan-0006', 'Morgan Diaz'];
  const dues: Dues[] = [
    d(1, APPARATUS, JORDAN, 40, 0, 'pending'),
    d(2, APPARATUS, DANA, 40, 40, 'paid'),
    d(3, ANNUAL, SAM, 120, 0, 'pending'),
    d(4, ANNUAL, MORGAN, 120, 60, 'partial'),
    d(5, ANNUAL, RIYA, 120, 0, 'waived', 'Hardship waiver for this year, approved by the board.'),
    d(6, ANNUAL, DANA, 120, 120, 'paid'),
  ];
  return { now, at, dueOf, schedules, dues };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  listReads: [] as string[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function rules(f: Fixtures) {
  const due = (x: Dues) => f.dueOf[x.scheduleId] ?? f.now;
  /** dues_overdue_from: the start of today on the department's calendar. */
  const overdueFrom = () => {
    const key = f.now.toLocaleDateString('en-CA', { timeZone: ZONE });
    return zoned(new Date(`${key}T00:00:00Z`), 0, 0);
  };
  /** effective_dues_status. */
  const status = (x: Dues): Status =>
    x.stored === 'pending' && due(x).getTime() < overdueFrom().getTime() && x.amountPaid < x.amountDue
      ? 'overdue'
      : x.stored;
  const totals = (rows: Dues[]) => {
    const waived = (x: Dues) => (x.stored === 'waived' ? Math.max(x.amountDue - x.amountPaid, 0) : 0);
    const expected = rows.reduce((s, x) => s + x.amountDue, 0);
    const collected = rows.reduce((s, x) => s + x.amountPaid, 0);
    const waivedTotal = rows.reduce((s, x) => s + waived(x), 0);
    return { expected, collected, waived: waivedTotal, outstanding: expected - collected - waivedTotal };
  };
  /** get_dues_summary. */
  const summary = (rows: Dues[]) => {
    const t = totals(rows);
    return {
      totalExpected: money(t.expected),
      totalCollected: money(t.collected),
      totalOutstanding: money(t.outstanding),
      totalWaived: money(t.waived),
      collectionRate: t.expected > 0 ? Math.round((t.collected / t.expected) * 10000) / 100 : 0,
      membersPaid: rows.filter((x) => x.stored === 'paid').length,
      membersOverdue: new Set(rows.filter((x) => status(x) === 'overdue').map((x) => x.userId)).size,
      membersWaived: rows.filter((x) => x.stored === 'waived').length,
    };
  };
  return { due, overdueFrom, status, summary };
}

async function mock(page: Page, f: Fixtures, r: ReturnType<typeof rules>) {
  const stamp = f.at(-60);
  const wire = (x: Dues): Wire => ({
    id: x.id,
    organizationId: ORG,
    duesScheduleId: x.scheduleId,
    userId: x.userId,
    amountDue: money(x.amountDue),
    amountPaid: money(x.amountPaid),
    status: r.status(x),
    dueDate: r.due(x).toISOString(),
    paidDate: x.amountPaid > 0 ? f.at(-10) : null,
    paymentMethod: x.amountPaid > 0 ? 'check' : null,
    transactionReference: null,
    lateFeeApplied: null,
    waivedBy: x.stored === 'waived' ? TEST_USER.id : null,
    waivedAt: x.stored === 'waived' ? f.at(-5) : null,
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
      state.listReads.push(status ?? '');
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
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kl-dues-statuses', async ({ page }) => {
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
  // The department's evening is already tomorrow in UTC, so a rule read on
  // UTC's calendar would call the record due today overdue.
  expect(f.now.toISOString().slice(0, 10)).toBe(dayKey(zoneDay(1)));
  expect(r.overdueFrom().toISOString()).toBe(zoned(zoneDay(0), 0, 0).toISOString());
  expect(f.dues.map((x) => `${x.memberName}:${r.status(x)}`)).toEqual([
    'Jordan Lee:pending',
    'Dana Whitfield:paid',
    'Sam Okafor:overdue',
    'Morgan Diaz:partial',
    'Riya Patel:waived',
    'Dana Whitfield:paid',
  ]);

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'finance.view', 'finance.manage'] });
  await mock(page, f, r);
  await page.goto('/finance/dues');

  const main = page.getByRole('main');
  const rows = main.locator('tbody tr');
  const row = (name: string, schedule: string) =>
    rows.filter({ hasText: name }).filter({ has: page.locator('td[data-label="Amount Due"]', { hasText: schedule }) });
  const statusOf = (loc: ReturnType<typeof row>) => loc.locator('td[data-label="Status"]');
  const dueOf = (loc: ReturnType<typeof row>) => loc.locator('td[data-label="Due Date"]');
  const shownDay = (offset: number) =>
    new Intl.DateTimeFormat('en-US', { timeZone: ZONE }).format(zoned(zoneDay(offset), 12, 0));

  const jordan = row('Jordan Lee', '$40.00');
  const sam = row('Sam Okafor', '$120.00');
  const morgan = row('Morgan Diaz', '$120.00');
  const riya = row('Riya Patel', '$120.00');

  await jordan.waitFor();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  await recordShots(page, '8kl-dues-statuses', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Dues', exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(rows).toHaveCount(f.dues.length);
      await page.waitForTimeout(1200);
      await centre(page, main.getByRole('button', { name: 'Overdue', exact: true }));
      await page.waitForTimeout(1200);
    });

    await shot('pending', async () => {
      await centre(page, jordan);
      await expect(statusOf(jordan)).toHaveText('Pending');
      await expect(dueOf(jordan)).toHaveText(shownDay(0));
      await expect(jordan.getByRole('button', { name: 'Record payment for Jordan Lee' })).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('overdue', async () => {
      await centre(page, sam);
      await expect(statusOf(sam)).toHaveText('Overdue');
      await expect(dueOf(sam)).toHaveText(shownDay(-1));
      await expect(sam.locator('td[data-label="Amount Paid"]')).toHaveText('$0.00');
      await page.waitForTimeout(2500);
    });

    await shot('partial', async () => {
      await centre(page, morgan);
      await expect(statusOf(morgan)).toHaveText('Partial');
      await expect(dueOf(morgan)).toHaveText(shownDay(-1));
      await expect(morgan.locator('td[data-label="Amount Paid"]')).toHaveText('$60.00');
      await expect(morgan.getByRole('button', { name: 'Record payment for Morgan Diaz' })).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('waived', async () => {
      await centre(page, riya);
      await expect(statusOf(riya)).toHaveText('Waived');
      await expect(riya.getByRole('button', { name: /^Record payment/ })).toHaveCount(0);
      await expect(riya.getByRole('button', { name: 'Reverse waiver for Riya Patel' })).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('tab', async () => {
      const tab = main.getByRole('button', { name: 'Overdue', exact: true });
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await centre(page, tab);
      await page.waitForTimeout(400);
      await tap(page, tab);
      await expect(tab).toHaveAttribute('aria-pressed', 'true');
      await expect(rows).toHaveCount(1);
      await expect(statusOf(sam)).toHaveText('Overdue');
      await expect(rows.filter({ hasText: 'Jordan Lee' })).toHaveCount(0);
      await settle(page);
      await centre(page, sam);
      await page.waitForTimeout(2500);
    });
  });

  // The list was read unfiltered, then with the Overdue filter; nothing written.
  expect(state.listReads.at(0)).toBe('');
  expect(state.listReads.at(-1)).toBe('overdue');
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
