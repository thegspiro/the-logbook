import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  bottomMost,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Short 8JO — "Checking Your Own Dues", on a phone.
 *
 * An ordinary member: finance.request, which every member holds, and no
 * finance.view or finance.manage. From My Purchase Requests the tab bar's
 * More opens the side navigation; Finance offers "My Dues" to everyone who
 * sees the group (financeNavigation.ts). MyDuesPage reads
 * GET /finance/my-dues and shows "Total still owed", then one card per dues
 * record with its status badge (STATUS_LABELS: Overdue, Partly paid, Paid),
 * Due, Amount, Paid and Still owed, "Includes a late fee of …" for a fee
 * already charged, the warning "A late fee of … is added if the balance is
 * still unpaid after …" for one still to come, and the Payments list.
 *
 * The stand-in server applies list_my_dues (services/my_dues.py): newest due
 * date first; the status by effective_dues_status (stored Pending past its
 * due date and unpaid reads Overdue; Partial stays Partial); the balance only
 * while owing; a coming fee only while owing, with no fee yet charged, on a
 * schedule whose terms apply, at late_fee_deadline (due date plus the grace
 * period). The charged fee is what apply_late_fees stores: added to
 * amount_due and recorded in late_fee_applied, once the grace period ended.
 *
 * The page only reads, so the assertion on writes is that there are none, and
 * no GET is left unmocked. Every date is built inside the test from
 * zoneDay(); the browser's clock is fixed at 10 AM on the render day. Every
 * name and figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const PERMISSIONS = ['finance.request', 'events.view'];
const DAY_MS = 86_400_000;

const state = {
  writes: [] as string[],
  unmocked: new Set<string>(),
  myDuesReads: 0,
};

const money = (n: number) => n.toFixed(2);

interface Schedule {
  name: string;
  gracePeriodDays: number;
  lateFeeAmount: number;
  /** DuesSchedule.terms_effective_at is set: saved since 2026-11-01. */
  termsApply: boolean;
}

interface Payment {
  id: string;
  amount: number;
  paymentMethod: string;
  receivedAt: Date;
}

interface Dues {
  id: string;
  schedule: Schedule;
  /** As stored, before any late fee. */
  baseAmount: number;
  status: 'pending' | 'partial' | 'paid' | 'waived';
  dueDate: Date;
  payments: Payment[];
}

/** The department's calendar year of an instant. */
const yearOf = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: ZONE, year: 'numeric' }).format(d);

function fixtures() {
  const now = zoned(zoneDay(0), 10, 0);
  // The schedule form sends the department's midnight of the chosen day.
  const quarterlyDue = zoned(zoneDay(-5), 0, 0);
  const annualDue = zoned(zoneDay(-45), 0, 0);
  const lastYearDue = zoned(zoneDay(-410), 0, 0);
  const quarterly: Schedule = { name: 'Quarterly Dues', gracePeriodDays: 14, lateFeeAmount: 5, termsApply: true };
  const annual: Schedule = {
    name: `${yearOf(annualDue)} Annual Dues`,
    gracePeriodDays: 30,
    lateFeeAmount: 15,
    termsApply: true,
  };
  const lastYear: Schedule = {
    name: `${yearOf(lastYearDue)} Annual Dues`,
    gracePeriodDays: 30,
    lateFeeAmount: 0,
    termsApply: false,
  };
  const dues: Dues[] = [
    // Out of order on purpose: the server sorts, newest due date first.
    {
      id: 'dues-0002-annual',
      schedule: annual,
      baseAmount: 150,
      status: 'partial',
      dueDate: annualDue,
      payments: [{ id: 'pay-0021', amount: 50, paymentMethod: 'cash', receivedAt: zoned(zoneDay(-60), 19, 40) }],
    },
    {
      id: 'dues-0003-last-year',
      schedule: lastYear,
      baseAmount: 140,
      status: 'paid',
      dueDate: lastYearDue,
      payments: [
        { id: 'pay-0031', amount: 70, paymentMethod: 'check', receivedAt: zoned(zoneDay(-440), 19, 15) },
        { id: 'pay-0032', amount: 70, paymentMethod: 'check', receivedAt: zoned(zoneDay(-414), 19, 25) },
      ],
    },
    {
      id: 'dues-0001-quarterly',
      schedule: quarterly,
      baseAmount: 45,
      status: 'pending',
      dueDate: quarterlyDue,
      payments: [],
    },
  ];
  return { now, dues, quarterly, annual, lastYear, quarterlyDue };
}

type Fixtures = ReturnType<typeof fixtures>;

/** late_fee_deadline: the due date plus the grace period, as an instant. */
const deadline = (d: Dues) => new Date(d.dueDate.getTime() + Math.max(d.schedule.gracePeriodDays, 0) * DAY_MS);

const paidOf = (d: Dues) => d.payments.reduce((s, p) => s + p.amount, 0);
const owingStatus = (s: string) => ['pending', 'overdue', 'partial'].includes(s);

/**
 * apply_late_fees, as the daily task has already run it: a record still owing
 * whose grace period ended before now is charged the schedule's fee once.
 */
function lateFeeApplied(d: Dues, now: Date): number | null {
  const s = d.schedule;
  if (!s.termsApply || !(s.lateFeeAmount > 0) || !owingStatus(d.status)) return null;
  if (paidOf(d) >= d.baseAmount || d.dueDate >= now || deadline(d) >= now) return null;
  return s.lateFeeAmount;
}

/** list_my_dues, for the signed-in member. */
function myDues(f: Fixtures) {
  return [...f.dues]
    .sort((a, b) => b.dueDate.getTime() - a.dueDate.getTime() || a.id.localeCompare(b.id))
    .map((d) => {
      const fee = lateFeeApplied(d, f.now);
      const amountDue = d.baseAmount + (fee ?? 0);
      const amountPaid = paidOf(d);
      // effective_dues_status
      const status = d.status === 'pending' && d.dueDate < f.now && amountPaid < amountDue ? 'overdue' : d.status;
      const owing = owingStatus(status);
      const balance = owing ? Math.max(amountDue - amountPaid, 0) : 0;
      const comingFee = owing && balance > 0 && fee === null && d.schedule.termsApply && d.schedule.lateFeeAmount > 0;
      return {
        id: d.id,
        scheduleName: d.schedule.name,
        amountDue: money(amountDue),
        amountPaid: money(amountPaid),
        balance: money(balance),
        status,
        dueDate: d.dueDate.toISOString(),
        paidDate: status === 'paid' ? (d.payments.at(-1)?.receivedAt.toISOString() ?? null) : null,
        lateFeeApplied: fee === null ? null : money(fee),
        lateFeeAmount: comingFee ? money(d.schedule.lateFeeAmount) : null,
        lateFeeAfter: comingFee ? deadline(d).toISOString() : null,
        waiveReason: null,
        payments: d.payments.map((p) => ({
          id: p.id,
          amount: money(p.amount),
          paymentMethod: p.paymentMethod,
          receivedAt: p.receivedAt.toISOString(),
        })),
      };
    });
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance GET nothing below answers
  // would otherwise get the signIn fixtures' own finance data.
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
    json(route, { configured: true, enabled_modules: ['events', 'finance'], module_settings: {} })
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
    json(route, { ownsAny: false, plansNextYear: false })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/purchase-requests',
    (route) => (route.request().method() === 'GET' ? json(route, []) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/my-dues',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      state.myDuesReads += 1;
      return json(route, myDues(f));
    }
  );
}

interface TapWindow {
  __videoTap: (x: number, y: number) => void;
  __videoRelease: () => void;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jo-my-dues', async ({ page }) => {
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
  // Off camera, My Dues once, so the dev server has built it before the cut.
  await page.goto('/finance/my-dues');
  await page.getByRole('heading', { name: 'My Dues', exact: true }).waitFor();
  await page.goto('/finance/purchase-requests');

  const main = page.getByRole('main');
  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  await main.getByRole('heading', { name: 'My Purchase Requests', exact: true }).waitFor();
  await settle(page);
  const readsBefore = state.myDuesReads;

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

  const card = (name: string) =>
    main.locator('li.card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const dd = (scope: Locator, term: string) =>
    scope.locator('dl > div', { has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) }).locator('dd');
  const day = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: ZONE }).format(d);
  const stamp = (d: Date) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: ZONE,
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  const [quarterly, annual, lastYear] = [f.quarterly.name, f.annual.name, f.lastYear.name].map(card) as [
    Locator,
    Locator,
    Locator,
  ];
  const fixture = (id: string) => f.dues.find((d) => d.id === id) as Dues;

  await recordShots(page, '8jo-my-dues', async (shot) => {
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
      // No finance.view: the request lists are the member's own, and the
      // Treasurer's Dues screen is not offered.
      await expect(menuEntry(menu, { name: 'My Purchase Requests', exact: true })).toBeVisible();
      await expect(menuEntry(menu, { name: 'Dues', exact: true })).toHaveCount(0);
      await centre(page, menuEntry(menu, { name: 'My Dues', exact: true }));
      await page.waitForTimeout(900);
    });

    await shot('open', async () => {
      await tap(page, menuEntry(menu, { name: 'My Dues', exact: true }));
      await page.waitForURL('**/finance/my-dues');
      await expect(main.getByRole('heading', { name: 'My Dues', exact: true, level: 1 })).toBeVisible();
      await expect(main.getByText('Total still owed: $160.00', { exact: true })).toBeVisible();
      // Newest due date first.
      await expect(main.locator('li.card h2')).toHaveText([f.quarterly.name, f.annual.name, f.lastYear.name]);
      await settle(page);
      await page.waitForTimeout(800);
    });

    await shot('due', async () => {
      await centre(page, quarterly);
      await expect(quarterly.locator('h2 + span')).toHaveText('Overdue');
      await expect(dd(quarterly, 'Due')).toHaveText(day(f.quarterlyDue));
      await expect(dd(quarterly, 'Amount')).toHaveText('$45.00');
      await expect(dd(quarterly, 'Paid')).toHaveText('$0.00');
      await expect(dd(quarterly, 'Still owed')).toHaveText('$45.00');
      await expect(quarterly.getByText(/^Includes a late fee/)).toHaveCount(0);
      await expect(quarterly.locator('p.alert-warning')).toHaveText(
        `A late fee of $5.00 is added if the balance is still unpaid after ${day(deadline(fixture('dues-0001-quarterly')))}.`
      );
      await expect(quarterly.getByRole('heading', { name: 'Payments' })).toHaveCount(0);
      await page.waitForTimeout(1200);
      await centre(page, quarterly.locator('p.alert-warning'));
      await page.waitForTimeout(800);
    });

    await shot('fee', async () => {
      await centre(page, annual);
      await expect(annual.locator('h2 + span')).toHaveText('Partly paid');
      await expect(dd(annual, 'Amount')).toHaveText('$165.00');
      await expect(dd(annual, 'Paid')).toHaveText('$50.00');
      await expect(dd(annual, 'Still owed')).toHaveText('$115.00');
      await expect(annual.getByText('Includes a late fee of $15.00.', { exact: true })).toBeVisible();
      // Charged already, so no second fee is announced.
      await expect(annual.locator('p.alert-warning')).toHaveCount(0);
      const payments = annual.locator('h3 + ul > li');
      await expect(payments).toHaveCount(1);
      await expect(payments.first()).toHaveText(
        `$50.00 · Cash${stamp(fixture('dues-0002-annual').payments[0]?.receivedAt ?? f.now)}`
      );
      await page.waitForTimeout(1500);
      await centre(page, annual.getByRole('heading', { name: 'Payments', exact: true }));
      await page.waitForTimeout(800);
    });

    await shot('paid', async () => {
      await centre(page, lastYear);
      await expect(lastYear.locator('h2 + span')).toHaveText('Paid');
      await expect(dd(lastYear, 'Amount')).toHaveText('$140.00');
      await expect(dd(lastYear, 'Paid')).toHaveText('$140.00');
      await expect(dd(lastYear, 'Still owed')).toHaveText('$0.00');
      await expect(lastYear.getByText(/late fee/)).toHaveCount(0);
      const payments = lastYear.locator('h3 + ul > li');
      await expect(payments).toHaveText(
        fixture('dues-0003-last-year').payments.map((p) => `$${money(p.amount)} · Check${stamp(p.receivedAt)}`)
      );
      await page.waitForTimeout(1800);
    });

    await shot('treasurer', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(700);
      await expect(
        main.getByText(
          'What you owe the department, what you have paid, and when each is due. Payments are recorded by the Treasurer, so one you have just made may take a little while to appear.',
          { exact: true }
        )
      ).toBeVisible();
      await page.waitForTimeout(2200);
    });
  });

  // The member's own dues were read on camera (twice under the dev server's
  // StrictMode), and nothing was written.
  expect(state.myDuesReads - readsBefore).toBeGreaterThan(0);
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
