import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8JY — "A Member's Dues Payment History", on a phone.
 *
 * Finance → Dues as a Treasurer (finance.view + finance.manage). Dana
 * Whitfield's annual dues read Paid, with only the total and the last
 * payment's date on the row. The history icon ("Payment history for Dana
 * Whitfield") opens DuesLedgerDialog, which lists the three installments
 * oldest first — a check, a cash payment with a receipt number and a note,
 * and a second check — each with its method, reference, notes, received time
 * and "Recorded by" the officer who entered it: two by the previous treasurer,
 * one by the current one. Off camera Riya Patel, who holds finance.view but
 * not finance.manage, signs in: the Dues page lists only her own dues, with no
 * Record payment or Waive, and her own history opens.
 *
 * The stand-in server follows the backend. GET /finance/dues confines a
 * caller without finance.manage to their own dues (list_member_dues);
 * GET /finance/dues/{id}/payments does the same and answers 404 "Member dues
 * record not found" for anyone else's (list_dues_payments), returns the
 * ledger oldest first (the relationship's order_by received_at), and names
 * each recorder through recorder_names. The dues row's amount paid, paid date
 * and method are derived from the ledger as _apply_payment_totals does. The
 * dues summary is department-wide for both. Nothing is written: the short is
 * read-only, and the capture asserts no write is sent.
 *
 * "Recorded by a former member" is not filmed: recorded_by is ON DELETE SET
 * NULL, so a recorder whose account is deleted leaves no id behind, and the
 * dialog then shows no "Recorded by" line at all (see the production note).
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name, figure and number is invented.
 */

const ORG = 'org-1';
const SCHEDULE_ID = 'sched-annual-0001';
const DANA_DUES = 'dues-0001-dana';
const RIYA_DUES = 'dues-0002-riya';
const RIYA = {
  id: 'user-riya-0002',
  username: 'rpatel',
  email: 'rpatel@example.com',
  first_name: 'Riya',
  last_name: 'Patel',
};
/** The treasurer before Alex Tester; still on the roster. */
const JAMIE = { id: 'user-jamie-0009', name: 'Jamie Brooks' };
const NAMES: Record<string, string> = {
  [TEST_USER.id]: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  [JAMIE.id]: JAMIE.name,
};

type Wire = Record<string, unknown>;

interface Payment {
  id: string;
  amount: number;
  paymentMethod: string | null;
  transactionReference: string | null;
  notes: string | null;
  receivedAt: string;
  recordedBy: string | null;
}

interface Dues {
  id: string;
  userId: string;
  memberName: string;
  amountDue: number;
  payments: Payment[];
}

const money = (n: number) => n.toFixed(2);

function fixtures() {
  const now = zoned(zoneDay(0), 10, 0);
  const at = (offset: number, hour = 9, minute = 0) => zoned(zoneDay(offset), hour, minute).toISOString();
  // The schedule form sends local midnight of the chosen day.
  const due = zoned(zoneDay(-10), 0, 0);
  const schedule = {
    id: SCHEDULE_ID,
    organizationId: ORG,
    name: 'Annual Membership Dues',
    description: null,
    amount: '150.00',
    frequency: 'annual',
    dueDate: due.toISOString(),
    gracePeriodDays: 30,
    lateFeeAmount: null,
    fiscalYearId: null,
    isActive: true,
    createdBy: JAMIE.id,
    createdAt: at(-120),
    updatedAt: at(-120),
  };
  const pay = (
    id: string,
    amount: number,
    offset: number,
    hour: number,
    minute: number,
    fields: Partial<Payment>
  ): Payment => ({
    id,
    amount,
    paymentMethod: null,
    transactionReference: null,
    notes: null,
    receivedAt: at(offset, hour, minute),
    recordedBy: TEST_USER.id,
    ...fields,
  });
  const dues: Dues[] = [
    {
      id: DANA_DUES,
      userId: 'user-dana-0001',
      memberName: 'Dana Whitfield',
      amountDue: 150,
      payments: [
        pay('pay-dana-1', 50, -96, 19, 40, {
          paymentMethod: 'check',
          transactionReference: '2210',
          notes: 'First of three installments, as agreed at the board meeting.',
          recordedBy: JAMIE.id,
        }),
        pay('pay-dana-2', 50, -61, 20, 15, {
          paymentMethod: 'cash',
          transactionReference: 'R-0117',
          notes: 'Paid at the business meeting; receipt given.',
          recordedBy: JAMIE.id,
        }),
        pay('pay-dana-3', 50, -18, 11, 5, {
          paymentMethod: 'check',
          transactionReference: '2238',
        }),
      ],
    },
    {
      id: RIYA_DUES,
      userId: RIYA.id,
      memberName: 'Riya Patel',
      amountDue: 150,
      payments: [pay('pay-riya-1', 75, -40, 18, 30, { paymentMethod: 'card', transactionReference: 'C-0042' })],
    },
    { id: 'dues-0003-sam', userId: 'user-sam-0003', memberName: 'Sam Okafor', amountDue: 150, payments: [] },
    {
      id: 'dues-0004-jordan',
      userId: 'user-jordan-0004',
      memberName: 'Jordan Lee',
      amountDue: 150,
      payments: [pay('pay-jordan-1', 150, -30, 9, 20, { paymentMethod: 'bank_transfer' })],
    },
  ];
  return { now, at, due, schedule, dues };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  ledgers: [] as string[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, f: Fixtures) {
  const dues = f.dues;
  const stamp = f.at(-120);
  let me = TEST_USER.id;
  let manages = true;

  const paid = (d: Dues) => d.payments.reduce((s, p) => s + p.amount, 0);
  /** _apply_payment_totals: the row's paid fields project the newest payment. */
  const latest = (d: Dues) => [...d.payments].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).at(-1) ?? null;
  /** _apply_payment_totals, then effective_dues_status for unpaid dues past due. */
  const status = (d: Dues) => {
    const total = paid(d);
    if (total >= d.amountDue) return 'paid';
    if (total > 0) return 'partial';
    return f.due.getTime() <= f.now.getTime() ? 'overdue' : 'pending';
  };

  const wire = (d: Dues): Wire => {
    const last = latest(d);
    return {
      id: d.id,
      organizationId: ORG,
      duesScheduleId: SCHEDULE_ID,
      userId: d.userId,
      amountDue: money(d.amountDue),
      amountPaid: money(paid(d)),
      status: status(d),
      dueDate: f.due.toISOString(),
      paidDate: last?.receivedAt ?? null,
      paymentMethod: last?.paymentMethod ?? null,
      transactionReference: last?.transactionReference ?? null,
      lateFeeApplied: null,
      waivedBy: null,
      waivedAt: null,
      waiveReason: null,
      notes: last?.notes ?? null,
      memberName: d.memberName,
      createdAt: stamp,
      updatedAt: last?.receivedAt ?? stamp,
    };
  };

  /** get_dues_summary: department-wide, whoever asks. */
  const summary = () => {
    const expected = dues.reduce((s, d) => s + d.amountDue, 0);
    const collected = dues.reduce((s, d) => s + paid(d), 0);
    return {
      totalExpected: money(expected),
      totalCollected: money(collected),
      totalOutstanding: money(expected - collected),
      totalWaived: money(0),
      collectionRate: expected > 0 ? Math.round((collected / expected) * 10000) / 100 : 0,
      membersPaid: dues.filter((d) => status(d) === 'paid').length,
      membersOverdue: new Set(dues.filter((d) => status(d) === 'overdue').map((d) => d.userId)).size,
      membersWaived: 0,
    };
  };

  /** list_dues_payments + recorder_names, for the signed-in caller. */
  const ledger = (route: Route, id: string) => {
    const d = dues.find((x) => x.id === id && (manages || x.userId === me));
    if (!d) return json(route, { detail: 'Member dues record not found' }, 404);
    return json(
      route,
      [...d.payments]
        .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
        .map((p) => ({
          id: p.id,
          organizationId: ORG,
          memberDuesId: d.id,
          amount: money(p.amount),
          paymentMethod: p.paymentMethod,
          transactionReference: p.transactionReference,
          notes: p.notes,
          qbExportedAt: null,
          receivedAt: p.receivedAt,
          recordedBy: p.recordedBy,
          recordedByName: p.recordedBy ? (NAMES[p.recordedBy] ?? null) : null,
          createdAt: p.receivedAt,
          updatedAt: p.receivedAt,
        }))
    );
  };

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
    (url) => url.pathname === '/api/v1/finance/dues-schedules',
    (route) => json(route, [f.schedule])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues/summary',
    (route) => json(route, summary())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues',
    (route) =>
      json(
        route,
        // list_member_dues: without finance.manage, only the caller's own.
        dues.filter((d) => manages || d.userId === me).map(wire)
      )
  );
  await page.route(
    (url) => /^\/api\/v1\/finance\/dues\/[^/]+\/payments$/.test(url.pathname),
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const id = new URL(req.url()).pathname.split('/')[5] ?? '';
      state.ledgers.push(id);
      return ledger(route, id);
    }
  );

  return {
    signInAs: async (user: typeof RIYA) => {
      me = user.id;
      manages = false;
      await page.route('**/api/v1/auth/me', (route) =>
        json(route, { ...TEST_USER, ...user, permissions: ['events.view', 'finance.view'] })
      );
    },
  };
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jy-dues-payment-history', async ({ page }) => {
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
      const path = new URL(r.url()).pathname;
      if (!path.startsWith('/api/v1/auth/')) state.writes.push(`${r.method()} ${path}`);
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
  await signIn(page, { permissions: [...TEST_USER.permissions, 'finance.view', 'finance.manage'] });
  const server = await mock(page, f);
  await page.goto('/finance/dues');

  const main = page.getByRole('main');
  const row = (name: string) => main.locator('tbody tr').filter({ hasText: name });
  const cell = (name: string, label: string) => row(name).locator(`td[data-label="${label}"]`);
  const dialog = page.getByRole('dialog', { name: 'Payment history' });
  const entries = dialog.locator('li');
  const dana = row('Dana Whitfield');

  await dana.waitFor();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  await recordShots(page, '8jy-dues-payment-history', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Dues', exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, cell('Dana Whitfield', 'Status'));
      await expect(cell('Dana Whitfield', 'Status')).toHaveText('Paid');
      await expect(cell('Dana Whitfield', 'Amount Paid')).toHaveText('$150.00');
      await expect(cell('Dana Whitfield', 'Paid Date')).not.toHaveText('--');
      // Paid dues owe nothing: the history icon is the row's only button.
      await expect(dana.getByRole('button')).toHaveCount(1);
      await page.waitForTimeout(800);
    });

    await shot('open', async () => {
      const history = dana.getByRole('button', { name: 'Payment history for Dana Whitfield' });
      await centre(page, history);
      await page.waitForTimeout(500);
      await tap(page, history);
      await dialog.waitFor();
      await expect(dialog).toContainText('Dana Whitfield: $150.00 paid of $150.00.');
      await expect(entries).toHaveCount(3);
      // The dev build's StrictMode runs the dialog's effect twice; one ledger is read.
      expect([...new Set(state.ledgers)]).toEqual([DANA_DUES]);
      await page.waitForTimeout(400);
    });

    await shot('list', async () => {
      const first = entries.nth(0);
      await expect(first).toContainText('$50.00');
      await expect(first).toContainText('Check · Ref. 2210');
      await expect(first).toContainText('First of three installments, as agreed at the board meeting.');
      await centre(page, first);
      await page.waitForTimeout(2600);
      const second = entries.nth(1);
      await expect(second).toContainText('Cash · Ref. R-0117');
      await expect(second).toContainText('Paid at the business meeting; receipt given.');
      await centre(page, second);
    });

    await shot('who', async () => {
      await expect(entries.nth(0)).toContainText(`Recorded by ${JAMIE.name}`);
      await expect(entries.nth(1)).toContainText(`Recorded by ${JAMIE.name}`);
      const third = entries.nth(2);
      await expect(third).toContainText('$50.00');
      await expect(third).toContainText('Check · Ref. 2238');
      await expect(third).toContainText(`Recorded by ${TEST_USER.first_name} ${TEST_USER.last_name}`);
      await centre(page, third);
      await page.waitForTimeout(800);
    });

    await shot(
      'bank',
      async () => {
        await expect(entries.nth(0)).toContainText('Ref. 2210');
        await centre(page, entries.nth(0));
        // Read-only: the dialog offers nothing but Close.
        await expect(dialog.getByRole('button')).toHaveCount(2);
        await expect(dialog.getByRole('button', { name: 'Close modal', exact: true })).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
        await page.waitForTimeout(1500);
      },
      async () => {
        // Off camera, after the still and the hold on the Treasurer's page:
        // Riya, a finance viewer, signs in on her own phone and opens Dues.
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        await server.signInAs(RIYA);
        await page.goto('/finance/dues');
        await row('Riya Patel').waitFor();
        await settle(page);
        await page.evaluate(() => window.scrollTo(0, 0));
      }
    );

    await shot('viewer', async () => {
      const riya = row('Riya Patel');
      await expect(main.locator('tbody tr')).toHaveCount(1);
      await expect(cell('Riya Patel', 'Status')).toHaveText('Partial');
      await expect(riya.getByRole('button')).toHaveCount(1);
      await expect(
        main.getByRole('button', {
          name: /^(Record payment|Waive the dues|Reverse waiver|Generate dues|New schedule|Edit schedule)/,
        })
      ).toHaveCount(0);
      await centre(page, cell('Riya Patel', 'Status'));
      await page.waitForTimeout(1200);
      await tap(page, riya.getByRole('button', { name: 'Payment history for Riya Patel' }));
      await dialog.waitFor();
      await expect(dialog).toContainText('Riya Patel: $75.00 paid of $150.00.');
      await expect(entries).toHaveCount(1);
      await expect(entries.nth(0)).toContainText('Card · Ref. C-0042');
      await expect(entries.nth(0)).toContainText(`Recorded by ${TEST_USER.first_name} ${TEST_USER.last_name}`);
      await page.waitForTimeout(1500);
    });
  });

  // Two ledgers read, each the caller's to read, and nothing written.
  expect([...new Set(state.ledgers)]).toEqual([DANA_DUES, RIYA_DUES]);
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
