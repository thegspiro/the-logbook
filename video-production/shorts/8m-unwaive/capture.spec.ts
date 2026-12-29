import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { hubSummary, oakville } from '../../lib/treasurer';
import type { MemberDues } from '../../../frontend/src/modules/finance/types';

/**
 * Short 8M — "You Waived Dues by Mistake? Undo It".
 *
 * On a phone, as a treasurer (finance.view + finance.manage): Finance → Dues,
 * a waived member whose row offers Reverse waiver and no Record payment, the
 * reversal with its required reason, the row back to Pending, then the
 * payment recorded against it.
 *
 * The mocks follow `FinanceService`: a reversal clears the waiver and derives
 * the status from the payment ledger (nothing paid and not yet due reads
 * Pending), and a payment appends to the ledger and re-derives the totals.
 * The due date is in the future so that "nothing paid" is Pending rather than
 * Overdue, as the narration says.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DUE = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 2, 1, 6)).toISOString();
const SCHEDULE_ID = 'sched-annual';
const TARGET = 'dues-morgan';
const TARGET_NAME = 'Morgan Reyes';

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

interface Row {
  id: string;
  memberName: string;
  amountPaid: number;
  status: string;
  paidDate?: string;
  paymentMethod?: string;
  waivedAt?: string;
  waiveReason?: string;
}

const rows: Row[] = [
  {
    id: 'dues-alex',
    memberName: 'Alex Tester',
    amountPaid: 150,
    status: 'paid',
    paidDate: '2026-11-20T15:00:00Z',
    paymentMethod: 'check',
  },
  {
    id: 'dues-jordan',
    memberName: 'Jordan Lee',
    amountPaid: 75,
    status: 'partial',
    paidDate: '2026-12-01T15:00:00Z',
    paymentMethod: 'cash',
  },
  {
    id: TARGET,
    memberName: TARGET_NAME,
    amountPaid: 0,
    status: 'waived',
    waivedAt: '2026-12-03T15:00:00Z',
    waiveReason: 'Entered on the wrong member',
  },
  { id: 'dues-riya', memberName: 'Riya Patel', amountPaid: 0, status: 'pending' },
];

const wire = (row: Row) => ({
  id: row.id,
  organizationId: 'org-1',
  duesScheduleId: SCHEDULE_ID,
  userId: `${row.id}-member`,
  amountDue: '150.00',
  amountPaid: row.amountPaid.toFixed(2),
  status: row.status,
  dueDate: DUE,
  ...(row.paidDate ? { paidDate: row.paidDate, paymentMethod: row.paymentMethod } : {}),
  ...(row.waivedAt ? { waivedAt: row.waivedAt, waiveReason: row.waiveReason } : {}),
  memberName: row.memberName,
  createdAt: '2026-11-02T15:00:00Z',
  updatedAt: '2026-12-03T15:00:00Z',
});

function summary() {
  const waived = rows.filter((r) => r.status === 'waived');
  const billed = rows.filter((r) => r.status !== 'waived');
  const collected = billed.reduce((sum, r) => sum + r.amountPaid, 0);
  const expected = billed.length * 150;
  return {
    totalExpected: expected.toFixed(2),
    totalCollected: collected.toFixed(2),
    totalOutstanding: (expected - collected).toFixed(2),
    totalWaived: (waived.length * 150).toFixed(2),
    collectionRate: expected ? Math.round((collected / expected) * 1000) / 10 : 0,
    membersPaid: rows.filter((r) => r.status === 'paid').length,
    membersOverdue: 0,
    membersWaived: waived.length,
  };
}

const settleStatus = (row: Row) => {
  row.status = row.amountPaid >= 150 ? 'paid' : row.amountPaid > 0 ? 'partial' : 'pending';
};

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
    if (match?.[2] === 'unwaive' && req.method() === 'POST') {
      delete row.waivedAt;
      delete row.waiveReason;
      settleStatus(row);
      return json(route, wire(row));
    }
    if (match?.[2] === 'payments') return json(route, []);
    if (!match?.[2] && req.method() === 'PUT') {
      const body = req.postDataJSON() as { amountPaid: string; paymentMethod?: string };
      row.amountPaid += Number(body.amountPaid);
      row.paidDate = new Date().toISOString();
      if (body.paymentMethod) row.paymentMethod = body.paymentMethod;
      settleStatus(row);
      return json(route, wire(row));
    }
    return route.fallback();
  });
  await page.route('**/api/v1/finance/dues-schedules**', (route) => json(route, [SCHEDULE]));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8m-unwaive', async ({ page }) => {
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

  await recordShots(page, '8m-unwaive', async (shot) => {
    await shot('hook', async () => {
      await centre(page, targetRow);
    });
    await shot('blocked', async () => {
      await page.waitForTimeout(400);
    });
    await shot('reverse', async () => {
      await tap(page, targetRow.getByRole('button', { name: `Reverse waiver for ${TARGET_NAME}` }));
      const dialog = page.getByRole('dialog');
      const why = dialog.getByLabel(/Why are you reversing it\?/);
      await why.waitFor();
      await page.waitForTimeout(500);
      await why.pressSequentially('Waived the wrong member.', { delay: 40 });
      await page.waitForTimeout(400);
      await tap(page, dialog.getByRole('button', { name: 'Reverse waiver', exact: true }));
      await page.getByText(/Waiver reversed/).waitFor();
    });
    await shot('status', async () => {
      await targetRow.getByText('Pending', { exact: true }).waitFor();
      await centre(page, targetRow);
    });
    await shot('kept', async () => {
      await page.waitForTimeout(400);
    });
    await shot('pay', async () => {
      await tap(page, targetRow.getByRole('button', { name: `Record payment for ${TARGET_NAME}` }));
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Amount received').waitFor();
      await page.waitForTimeout(500);
      await choose(page, dialog.getByLabel(/^Method/), 'check');
      const reference = dialog.getByLabel(/^Reference/);
      await tap(page, reference);
      await reference.pressSequentially('Check 2041', { delay: 45 });
      await page.waitForTimeout(400);
      await tap(page, dialog.getByRole('button', { name: 'Record payment', exact: true }));
      await page.getByText('Payment recorded').waitFor();
      await targetRow.getByText('Paid', { exact: true }).waitFor();
      await centre(page, targetRow);
      await page.waitForTimeout(600);
    });
  });
});
