import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { hubSummary, oakville } from '../../lib/treasurer';
import type { MemberDues } from '../../../frontend/src/modules/finance/types';

/**
 * Short 8N — "Recording a Dues Payment Twice Won't Charge Twice".
 *
 * On a phone, as a treasurer: Finance → Dues, a member who has paid half in
 * cash. The treasurer records the other half by check, with the check number
 * in Reference. The first save reaches the server, but the connection drops
 * before the answer arrives, so the page reports a failure and the treasurer
 * presses Record payment again. The payment history then lists the check once.
 *
 * The PUT mock follows `FinanceService.record_dues_payment`: a payment whose
 * reference is already in the ledger returns the record untouched; one with
 * no reference is always appended; totals and status are re-derived from the
 * ledger.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DUE = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 2, 1, 6)).toISOString();
const SCHEDULE_ID = 'sched-annual';
const TARGET = 'dues-jordan';
const TARGET_NAME = 'Jordan Lee';
const CHECK = 'Check 3318';

const SCHEDULE = {
  id: SCHEDULE_ID,
  organizationId: 'org-1',
  name: 'Annual Membership Dues',
  amount: '150.00',
  frequency: 'annual',
  dueDate: DUE,
  gracePeriodDays: 30,
  lateFeeAmount: '10.00',
  isActive: true,
  createdAt: '2026-11-02T15:00:00Z',
  updatedAt: '2026-11-02T15:00:00Z',
};

interface Payment {
  id: string;
  amount: number;
  paymentMethod: string | null;
  transactionReference: string | null;
  notes: string | null;
  receivedAt: string;
}

interface Row {
  id: string;
  memberName: string;
  status: string;
  payments: Payment[];
}

const rows: Row[] = [
  {
    id: 'dues-alex',
    memberName: 'Alex Tester',
    status: 'paid',
    payments: [
      {
        id: 'p-alex',
        amount: 150,
        paymentMethod: 'check',
        transactionReference: 'Check 2207',
        notes: null,
        receivedAt: '2026-11-20T15:00:00Z',
      },
    ],
  },
  {
    id: TARGET,
    memberName: TARGET_NAME,
    status: 'partial',
    payments: [
      {
        id: 'p-jordan-1',
        amount: 75,
        paymentMethod: 'cash',
        transactionReference: null,
        notes: 'Paid at the December business meeting',
        receivedAt: '2026-12-01T23:30:00Z',
      },
    ],
  },
  { id: 'dues-riya', memberName: 'Riya Patel', status: 'pending', payments: [] },
];

const paidOf = (row: Row) => row.payments.reduce((sum, p) => sum + p.amount, 0);

const wire = (row: Row) => {
  const latest = row.payments[row.payments.length - 1];
  return {
    id: row.id,
    organizationId: 'org-1',
    duesScheduleId: SCHEDULE_ID,
    userId: `${row.id}-member`,
    amountDue: '150.00',
    amountPaid: paidOf(row).toFixed(2),
    status: row.status,
    dueDate: DUE,
    ...(latest
      ? {
          paidDate: latest.receivedAt,
          paymentMethod: latest.paymentMethod,
          transactionReference: latest.transactionReference,
        }
      : {}),
    memberName: row.memberName,
    createdAt: '2026-11-02T15:00:00Z',
    updatedAt: '2026-12-03T15:00:00Z',
  };
};

const ledger = (row: Row) =>
  row.payments.map((p) => ({
    ...p,
    amount: p.amount.toFixed(2),
    organizationId: 'org-1',
    memberDuesId: row.id,
    recordedBy: 'e2e-user-id',
    recordedByName: 'Alex Tester',
    createdAt: p.receivedAt,
    updatedAt: p.receivedAt,
  }));

function summary() {
  const collected = rows.reduce((sum, r) => sum + paidOf(r), 0);
  const expected = rows.length * 150;
  return {
    totalExpected: expected.toFixed(2),
    totalCollected: collected.toFixed(2),
    totalOutstanding: (expected - collected).toFixed(2),
    totalWaived: '0.00',
    collectionRate: Math.round((collected / expected) * 1000) / 10,
    membersPaid: rows.filter((r) => r.status === 'paid').length,
    membersOverdue: 0,
    membersWaived: 0,
  };
}

let puts = 0;

async function mockDues(page: Page) {
  await page.route('**/api/v1/admin-hub/finance/summary**', (route) =>
    json(route, hubSummary({ ...oakville(), dues: rows.map(wire) as MemberDues[] }, new Date().toISOString()))
  );
  await page.route('**/api/v1/finance/dues**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/v1/finance/dues') return json(route, rows.map(wire));
    if (path === '/api/v1/finance/dues/summary') return json(route, summary());
    const match = /^\/api\/v1\/finance\/dues\/([^/]+)(?:\/(\w+))?$/.exec(path);
    const row = rows.find((r) => r.id === match?.[1]);
    if (!row) return route.fallback();
    if (match?.[2] === 'payments') return json(route, ledger(row));
    if (!match?.[2] && req.method() === 'PUT') {
      puts += 1;
      const body = req.postDataJSON() as {
        amountPaid: string;
        paymentMethod?: string;
        transactionReference?: string;
        notes?: string;
      };
      const reference = body.transactionReference ?? null;
      if (!reference || !row.payments.some((p) => p.transactionReference === reference)) {
        row.payments.push({
          id: `p-${row.id}-${String(row.payments.length + 1)}`,
          amount: Number(body.amountPaid),
          paymentMethod: body.paymentMethod ?? null,
          transactionReference: reference,
          notes: body.notes ?? null,
          receivedAt: new Date().toISOString(),
        });
        const paid = paidOf(row);
        row.status = paid >= 150 ? 'paid' : paid > 0 ? 'partial' : 'pending';
      }
      // The first save is committed, and then the answer is lost on the way
      // back: the page sees a dropped connection, not a refusal.
      if (puts === 1) {
        await new Promise((resolve) => setTimeout(resolve, 2_500));
        return route.abort('connectionreset');
      }
      return json(route, wire(row));
    }
    return route.fallback();
  });
  await page.route('**/api/v1/finance/dues-schedules**', (route) => json(route, [SCHEDULE]));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8n-duplicate-payment', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['finance.view', 'finance.manage'] });
  await mockDues(page);
  await page.goto('/finance/dues');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const targetRow = seen(main.getByRole('row').filter({ hasText: TARGET_NAME }));
  const dialog = page.getByRole('dialog');

  await recordShots(page, '8n-duplicate-payment', async (shot) => {
    await shot('hook', async () => {
      await centre(page, targetRow);
      await tap(page, targetRow.getByRole('button', { name: `Record payment for ${TARGET_NAME}` }));
      await dialog.getByLabel('Amount received').waitFor();
      await page.waitForTimeout(400);
      await choose(page, dialog.getByLabel(/^Method/), 'check');
      const reference = dialog.getByLabel(/^Reference/);
      await tap(page, reference);
      await reference.pressSequentially(CHECK, { delay: 45 });
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: 'Record payment', exact: true }));
      await page
        .getByText(/Could not record the payment|Network|connection/i)
        .first()
        .waitFor();
      await page.waitForTimeout(500);
    });
    await shot('again', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Record payment', exact: true }));
      await page.getByText('Payment recorded').waitFor();
      await dialog.waitFor({ state: 'hidden' });
    });
    await shot('same', async () => {
      await targetRow.getByText('Paid', { exact: true }).waitFor();
      // The failure stays up until it is dismissed, over the history's title.
      await tap(page, page.getByRole('button', { name: 'Close this notice' }).first());
      await centre(page, targetRow);
    });
    await shot('history', async () => {
      await tap(page, targetRow.getByRole('button', { name: `Payment history for ${TARGET_NAME}` }));
      await dialog.getByText(`Ref. ${CHECK}`).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('ledger', async () => {
      await page.waitForTimeout(400);
    });
    await shot('cash', async () => {
      await page.waitForTimeout(400);
    });
  });
});
