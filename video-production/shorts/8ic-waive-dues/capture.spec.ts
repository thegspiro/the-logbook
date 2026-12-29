import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8IC — "Waiving a Member's Dues", on a phone.
 *
 * Finance → Dues as a Treasurer (finance.view + finance.manage). Riya Patel's
 * annual dues, due twenty days ago and unpaid, read Overdue and offer Record
 * payment and Waive (DuesManagementPage shows both only for Pending, Partial
 * and Overdue). Waive opens the "Waive dues" dialog; Waive dues pressed with
 * the Reason empty shows "Reason is required." and sends nothing; the reason
 * is typed and the one POST /finance/dues/{id}/waive body is asserted
 * exactly. The row then reads Waived with only Reverse waiver, and the
 * Outstanding card drops by the $150 forgiven. Casey Morgan's dues, $60 paid
 * and then waived, show what a waiver does to a partly paid charge: Amount
 * Paid stays $60.00 and no Record payment is offered. Off camera, Riya signs
 * in, and My Dues shows the record Waived, nothing still owed, and the reason.
 *
 * The stand-in server follows FinanceService: waive_dues refuses the
 * officer's own dues (assert_different_person) and dues already waived, and
 * stores the waiver; the list derives Overdue as effective_dues_status does;
 * get_dues_summary counts only the unpaid part of a waived record as waived
 * (waived_portion); list_my_dues zeroes the balance of dues no longer owing
 * and returns the reason only while Waived.
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name and figure is invented.
 */

const ORG = 'org-1';
const SCHEDULE_ID = 'sched-annual-0001';
const TARGET = 'dues-0001-riya';
const RIYA = {
  id: 'user-riya-0001',
  username: 'rpatel',
  email: 'rpatel@example.com',
  first_name: 'Riya',
  last_name: 'Patel',
};
const REASON = 'Hardship waiver for this year, approved by the board.';
const WAIVE_PATH = `/api/v1/finance/dues/${TARGET}/waive`;

type Wire = Record<string, unknown>;

interface Dues {
  id: string;
  userId: string;
  memberName: string;
  amountDue: number;
  amountPaid: number;
  /** As stored: Overdue is derived from Pending, never stored. */
  status: 'pending' | 'partial' | 'paid' | 'waived';
  paidDate: string | null;
  paymentMethod: string | null;
  waivedBy: string | null;
  waivedAt: string | null;
  waiveReason: string | null;
}

const money = (n: number) => n.toFixed(2);

function fixtures() {
  const now = zoned(zoneDay(0), 10, 0);
  const at = (offset: number) => zoned(zoneDay(offset), 9, 0).toISOString();
  // The schedule form sends local midnight of the chosen day.
  const due = zoned(zoneDay(-20), 0, 0);
  const schedule = {
    id: SCHEDULE_ID,
    organizationId: ORG,
    name: 'Annual Membership Dues',
    description: null,
    amount: '150.00',
    frequency: 'annual',
    dueDate: due.toISOString(),
    gracePeriodDays: 30,
    lateFeeAmount: '10.00',
    fiscalYearId: null,
    isActive: true,
    createdBy: TEST_USER.id,
    createdAt: at(-60),
    updatedAt: at(-60),
  };
  const row = (id: string, userId: string, memberName: string, fields: Partial<Dues>): Dues => ({
    id,
    userId,
    memberName,
    amountDue: 150,
    amountPaid: 0,
    status: 'pending',
    paidDate: null,
    paymentMethod: null,
    waivedBy: null,
    waivedAt: null,
    waiveReason: null,
    ...fields,
  });
  const dues: Dues[] = [
    row(TARGET, RIYA.id, 'Riya Patel', {}),
    row('dues-0002-sam', 'user-sam-0002', 'Sam Okafor', {
      amountPaid: 75,
      status: 'partial',
      paidDate: at(-25),
      paymentMethod: 'cash',
    }),
    row('dues-0003-casey', 'user-casey-0003', 'Casey Morgan', {
      amountPaid: 60,
      status: 'waived',
      paidDate: at(-40),
      paymentMethod: 'check',
      waivedBy: 'user-officer-0009',
      waivedAt: at(-12),
      waiveReason: 'Moved away mid-year; board approved waiving the rest.',
    }),
    row('dues-0004-jordan', 'user-jordan-0004', 'Jordan Lee', {
      amountPaid: 150,
      status: 'paid',
      paidDate: at(-30),
      paymentMethod: 'check',
    }),
  ];
  return { now, at, due, schedule, dues };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  waives: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, f: Fixtures) {
  const dues = f.dues;
  const stamp = f.at(-60);

  /** effective_dues_status: unpaid Pending dues past their due date read Overdue. */
  const effective = (d: Dues) =>
    d.status === 'pending' && f.due.getTime() < f.now.getTime() && d.amountPaid < d.amountDue ? 'overdue' : d.status;
  const owing = (d: Dues) => ['pending', 'partial', 'overdue'].includes(effective(d));

  const wire = (d: Dues, withName: boolean): Wire => ({
    id: d.id,
    organizationId: ORG,
    duesScheduleId: SCHEDULE_ID,
    userId: d.userId,
    amountDue: money(d.amountDue),
    amountPaid: money(d.amountPaid),
    status: effective(d),
    dueDate: f.due.toISOString(),
    paidDate: d.paidDate,
    paymentMethod: d.paymentMethod,
    transactionReference: null,
    lateFeeApplied: null,
    waivedBy: d.waivedBy,
    waivedAt: d.waivedAt,
    waiveReason: d.waiveReason,
    notes: null,
    // Only the list endpoint names the member.
    ...(withName ? { memberName: d.memberName } : {}),
    createdAt: stamp,
    updatedAt: d.waivedAt ?? stamp,
  });

  /** get_dues_summary, with waived_portion for Total Waived. */
  const summary = () => {
    const expected = dues.reduce((s, d) => s + d.amountDue, 0);
    const collected = dues.reduce((s, d) => s + d.amountPaid, 0);
    const waived = dues
      .filter((d) => d.status === 'waived')
      .reduce((s, d) => s + Math.max(d.amountDue - d.amountPaid, 0), 0);
    return {
      totalExpected: money(expected),
      totalCollected: money(collected),
      totalOutstanding: money(expected - collected - waived),
      totalWaived: money(waived),
      collectionRate: expected > 0 ? Math.round((collected / expected) * 10000) / 100 : 0,
      membersPaid: dues.filter((d) => d.status === 'paid').length,
      membersOverdue: new Set(dues.filter((d) => effective(d) === 'overdue').map((d) => d.userId)).size,
      membersWaived: dues.filter((d) => d.status === 'waived').length,
    };
  };

  /** FinanceService.waive_dues, for the signed-in officer. */
  const waive = (route: Route, id: string) => {
    const d = dues.find((x) => x.id === id);
    if (!d) return json(route, { detail: 'Member dues record not found' }, 400);
    if (d.userId === TEST_USER.id) {
      return json(
        route,
        {
          detail:
            'You cannot waive your own dues. Separation of duties requires a second person, so this must go to another authorized approver.',
        },
        400
      );
    }
    if (d.status === 'waived') return json(route, { detail: 'These dues are already waived.' }, 400);
    const body = route.request().postDataJSON() as { reason?: unknown };
    if (typeof body.reason !== 'string' || body.reason.length < 1) {
      return json(route, { detail: [{ loc: ['body', 'reason'], msg: 'Field required', type: 'missing' }] }, 422);
    }
    d.status = 'waived';
    d.waivedBy = TEST_USER.id;
    d.waivedAt = f.now.toISOString();
    d.waiveReason = body.reason;
    return json(route, wire(d, false));
  };

  /** list_my_dues, for whoever is signed in. */
  const mine = (userId: string) =>
    dues
      .filter((d) => d.userId === userId)
      .map((d) => {
        const status = effective(d);
        return {
          id: d.id,
          scheduleName: f.schedule.name,
          amountDue: money(d.amountDue),
          amountPaid: money(d.amountPaid),
          balance: money(owing(d) ? Math.max(d.amountDue - d.amountPaid, 0) : 0),
          status,
          dueDate: f.due.toISOString(),
          paidDate: d.paidDate,
          lateFeeApplied: null,
          // Grace runs thirty days past the due date, so no fee is charged yet;
          // one is announced only while the dues still owe money.
          lateFeeAmount: owing(d) ? f.schedule.lateFeeAmount : null,
          lateFeeAfter: owing(d) ? zoned(zoneDay(10), 0, 0).toISOString() : null,
          waiveReason: status === 'waived' ? d.waiveReason : null,
          payments: d.amountPaid
            ? [
                {
                  id: `${d.id}-pay-1`,
                  amount: money(d.amountPaid),
                  paymentMethod: d.paymentMethod,
                  receivedAt: d.paidDate,
                },
              ]
            : [],
        };
      });

  let me = TEST_USER.id;

  // Registered first, so consulted last: a finance GET nothing below answers
  // would otherwise get the signIn fixtures' own dues data.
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
        dues.map((d) => wire(d, true))
      )
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/my-dues',
    (route) => json(route, mine(me))
  );
  await page.route(
    (url) => /^\/api\/v1\/finance\/dues\/[^/]+\/waive$/.test(url.pathname),
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      state.waives.push(req.postDataJSON());
      const id = new URL(req.url()).pathname.split('/')[5] ?? '';
      return waive(route, id);
    }
  );

  return {
    signInAs: async (user: typeof RIYA) => {
      me = user.id;
      await page.route('**/api/v1/auth/me', (route) =>
        json(route, { ...TEST_USER, ...user, permissions: ['events.view', 'finance.request'] })
      );
    },
  };
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ic-waive-dues', async ({ page }) => {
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
  // Off camera, My Dues once, so the dev server has built it before the cut.
  await page.goto('/finance/my-dues');
  await page.getByRole('heading', { name: 'My Dues', exact: true }).waitFor();
  await page.goto('/finance/dues');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const row = (name: string) => main.locator('tbody tr').filter({ hasText: name });
  const cell = (name: string, label: string) => row(name).locator(`td[data-label="${label}"]`);
  const card = (label: string) => main.locator('.card').filter({ has: page.getByText(label, { exact: true }) });
  const riya = row('Riya Patel');
  const dialog = page.getByRole('dialog', { name: 'Waive dues' });

  await riya.waitFor();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  await recordShots(page, '8ic-waive-dues', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Dues', exact: true })).toBeVisible();
      await expect(card('Outstanding')).toContainText('$225.00');
      await expect(card('Collected')).toContainText('$285.00');
      await page.waitForTimeout(1500);
      await centre(page, card('Outstanding'));
    });

    await shot('find', async () => {
      await centre(page, cell('Riya Patel', 'Status'));
      await expect(cell('Riya Patel', 'Status')).toHaveText('Overdue');
      await expect(cell('Riya Patel', 'Amount Paid')).toHaveText('$0.00');
      await expect(riya.getByRole('button', { name: 'Record payment for Riya Patel' })).toBeVisible();
      await expect(riya.getByRole('button', { name: 'Waive the dues for Riya Patel' })).toBeVisible();
      // Paid dues owe nothing, so they offer neither.
      await expect(row('Jordan Lee').getByRole('button', { name: /^Waive/ })).toHaveCount(0);
      await page.waitForTimeout(1200);
      await centre(page, riya.getByRole('button', { name: 'Waive the dues for Riya Patel' }));
    });

    await shot('reason', async () => {
      await tap(page, riya.getByRole('button', { name: 'Waive the dues for Riya Patel' }));
      await dialog.waitFor();
      await expect(dialog).toContainText(
        'Riya Patel will no longer owe $150.00 on this schedule. Payments cannot be recorded against waived dues until the waiver is reversed.'
      );
      await expect(dialog.getByText('Kept on the dues record.', { exact: true })).toBeVisible();
      await page.waitForTimeout(900);
      const save = dialog.getByRole('button', { name: 'Waive dues', exact: true });
      await tap(page, save);
      await expect(dialog.getByRole('alert')).toHaveText('Reason is required.');
      expect(state.waives).toEqual([]);
      await page.waitForTimeout(900);
      const reason = dialog.getByLabel('Reason', { exact: true });
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 35 });
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await page.waitForTimeout(400);
    });

    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Waive dues', exact: true }));
      await expect.poll(() => state.waives.length).toBe(1);
      expect(state.waives[0]).toEqual({ reason: REASON });
      await expect(toast).toHaveText('Dues waived');
      await expect(dialog).toBeHidden();
      await expect(cell('Riya Patel', 'Status')).toHaveText('Waived');
      await expect(riya.getByRole('button', { name: 'Reverse waiver for Riya Patel' })).toBeVisible();
      await expect(riya.getByRole('button', { name: /^(Record payment|Waive) / })).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      await centre(page, cell('Riya Patel', 'Status'));
      await page.waitForTimeout(1600);
      await expect(card('Outstanding')).toContainText('$75.00');
      await expect(card('Collected')).toContainText('$285.00');
      await centre(page, card('Outstanding'));
    });

    await shot(
      'partial',
      async () => {
        const casey = row('Casey Morgan');
        await centre(page, cell('Casey Morgan', 'Amount Paid'));
        await expect(cell('Casey Morgan', 'Amount Paid')).toHaveText('$60.00');
        await expect(cell('Casey Morgan', 'Status')).toHaveText('Waived');
        await expect(casey.getByRole('button', { name: 'Reverse waiver for Casey Morgan' })).toBeVisible();
        await expect(casey.getByRole('button', { name: /^Record payment/ })).toHaveCount(0);
        await page.waitForTimeout(1500);
      },
      async () => {
        // Off camera, after the still and the hold on the Treasurer's page:
        // Riya signs in on her own phone and opens My Dues.
        await server.signInAs(RIYA);
        await page.goto('/finance/my-dues');
        await main.getByRole('heading', { name: 'Annual Membership Dues' }).waitFor();
        await settle(page);
      }
    );

    await shot('member', async () => {
      const mine = main.locator('li.card').filter({ hasText: 'Annual Membership Dues' });
      await expect(mine.getByText('Waived', { exact: true })).toBeVisible();
      await expect(mine.getByText(`Waived: ${REASON}`, { exact: true })).toBeVisible();
      await expect(mine.locator('dd').nth(3)).toHaveText('$0.00');
      await expect(main.getByText('You are paid up.', { exact: true })).toBeVisible();
      await expect(mine.getByText(/late fee/)).toHaveCount(0);
      await centre(page, mine);
      await page.waitForTimeout(2500);
    });
  });

  // The one waiver, and nothing else.
  expect(state.waives).toEqual([{ reason: REASON }]);
  expect(state.writes).toEqual([`POST ${WAIVE_PATH}`]);
  expect([...state.unmocked]).toEqual([]);
});
