import { expect, test } from '@playwright/test';

import { SCALE, centre, recordShots, tap } from '../../lib/recorder';
import {
  CHIEF,
  PRESIDENT,
  TREASURER,
  VIEW,
  applyAmendments,
  nameOf,
  oakville,
  open,
  openFinance,
  pickDate,
  ring,
  usd,
  LINE_GEAR,
  goTo,
} from '../../lib/treasurer';
import { reports } from '../../lib/treasurer-reports';

/**
 * Treasurer guide, Episode 11 — "The Reports Your Board Will Ask For", on a landscape tablet.
 *
 * The reports page in mid October 2026, dated to the end of September. The
 * payments register shows a lost check beside the row that took it back.
 * Print is pointed at, not pressed, because it opens the browser's own
 * dialog, which cannot be filmed. Every amount, vendor and member is invented.
 */

const dept = oakville();
dept.amendments = [
  {
    id: 'amendment-1',
    organizationId: 'org-oakville',
    budgetId: LINE_GEAR,
    amount: '4000.00',
    reason: 'Two extra sets of gear for the spring recruits.',
    approvedBy: 'Motion 4-2, April minutes',
    approvedOn: '2026-04-09',
    createdBy: TREASURER.id,
    enteredByName: nameOf(TREASURER),
    createdAt: '2026-04-10T15:00:00Z',
    status: 'confirmed',
    decidedBy: PRESIDENT.id,
    decidedByName: nameOf(PRESIDENT),
    decidedAt: '2026-04-11T15:00:00Z',
  },
  {
    id: 'amendment-2',
    organizationId: 'org-oakville',
    budgetId: 'line-fuel',
    amount: '1500.00',
    reason: 'Diesel went up in June and stayed up.',
    approvedBy: 'Motion 7-1, July minutes',
    approvedOn: '2026-07-09',
    createdBy: TREASURER.id,
    enteredByName: nameOf(TREASURER),
    createdAt: '2026-07-10T15:00:00Z',
    status: 'confirmed',
    decidedBy: CHIEF.id,
    decidedByName: nameOf(CHIEF),
    decidedAt: '2026-07-10T21:00:00Z',
  },
];
// The same three members the dues report lists, for the header's queue.
dept.dues = (
  [
    ['m-1', 'Avery Collins', 85],
    ['m-2', 'Morgan Hayes', 85],
    ['m-3', 'Drew Santos', 45],
  ] as const
).map(([userId, memberName, amount]) => ({
  id: `dues-${userId}`,
  organizationId: 'org-oakville',
  duesScheduleId: 'schedule-2026',
  billingPeriod: '2026',
  userId,
  memberName,
  billingPeriod: '2026',
  amountDue: usd(amount),
  amountPaid: '0.00',
  status: 'overdue',
  dueDate: '2026-03-31T17:00:00Z',
  createdAt: '2026-01-06T16:00:00Z',
  updatedAt: '2026-01-06T16:00:00Z',
}));
applyAmendments(dept);

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-11-reports', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, '2026-10-14T22:50:00Z', reports(dept, '2026-10-14'));
  const main = page.getByRole('main');
  const tab = (name: string) => main.getByRole('tab', { name, exact: true });
  await open(page, '/finance', main.getByRole('heading', { name: 'Budget Health' }), 'header');

  await recordShots(page, '17-treasurer-11-reports', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(3200);
      await goTo(page, 'Reports');
      await expect(tab('Budget vs actual')).toBeVisible();
      await centre(page, main.locator('#report-fiscal-year'));
    });

    await shot('actual', async () => {
      await ring(page, main.locator('#report-fiscal-year'), 1800);
      await pickDate(page, main.locator('#report-as-of'), '2026-09-30');
      await page.waitForTimeout(800);
      await centre(page, main.getByRole('row').filter({ hasText: 'Fuel' }));
    });

    await shot('date', async () => {
      await centre(page, main.locator('#report-as-of'));
      await ring(page, main.locator('#report-as-of'), 2800);
    });

    await shot('register', async () => {
      await tap(page, tab('Payments register'));
      await pickDate(page, main.locator('#register-start'), '2026-09-01');
      await pickDate(page, main.locator('#register-end'), '2026-09-30');
      await expect(main.getByText('CR-2026-0061')).toBeVisible();
      await centre(page, main.getByRole('row').filter({ hasText: 'CR-2026-0061' }));
    });

    await shot('twice', async () => {
      const rows = main.getByRole('row').filter({ hasText: 'CR-2026-0063' });
      await centre(page, rows.last());
      await ring(page, rows.first(), 2000);
      await ring(page, rows.last(), 2000);
    });

    await shot('dues', async () => {
      await centre(page, tab('Dues delinquency'));
      await tap(page, tab('Dues delinquency'));
      await expect(main.getByRole('heading', { name: 'Dues delinquency' })).toBeVisible();
      await pickDate(page, main.locator('#register-start'), '2026-01-01');
      await expect(main.getByText('Avery Collins')).toBeVisible();
    });

    await shot('rest', async () => {
      await tap(page, tab('Functional expenses'));
      await expect(main.getByRole('heading', { name: 'Functional expenses' })).toBeVisible();
      await pickDate(page, main.locator('#register-start'), '2026-01-01');
      await expect(main.getByText('Turnout Gear').first()).toBeVisible();
    });

    await shot('vendor', async () => {
      await tap(page, tab('Purchases by vendor'));
      await expect(main.getByText('Harbor Diesel').first()).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, tab('Amendment log'));
      await expect(main.getByText('Motion 4-2, April minutes')).toBeVisible();
    });

    await shot('out', async () => {
      await ring(page, main.getByRole('button', { name: 'Print' }), 2200);
      await ring(page, main.getByRole('button', { name: 'Download CSV' }), 2600);
    });
  });
});
