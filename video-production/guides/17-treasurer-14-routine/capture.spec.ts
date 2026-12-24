import { expect, test } from '@playwright/test';

import type { DuesSchedule, MemberDues } from '../../../frontend/src/modules/finance/types';
import { SCALE, centre, recordShots, tap } from '../../lib/recorder';
import {
  CASEY,
  FY26,
  JORDAN,
  PRESIDENT,
  SAM,
  TREASURER,
  VIEW,
  applyAmendments,
  check,
  fiscalYear,
  nameOf,
  oakville,
  open,
  openFinance,
  pendingRow,
  pickDate,
  ring,
  usd,
  LINE_APPARATUS,
} from '../../lib/treasurer';
import { reports } from '../../lib/treasurer-reports';

/**
 * Treasurer guide, Episode 14 — "Your Weekly, Monthly and Yearly Routine", on a landscape tablet.
 *
 * A tour of the screens the earlier episodes explained, in the order the
 * routine visits them. Nothing is changed on camera except one approval.
 * Every name and amount is invented.
 */

const NOW = '2026-10-14T23:30:00Z';

const dept = oakville();
dept.pending = [
  pendingRow('purchase_request', 'pr-saw', 'Chain saw blades', 184, nameOf(JORDAN)),
  pendingRow('expense_report', 'er-fuel', 'Fuel, Utility 1', 58.4, nameOf(CASEY)),
];
dept.checks = [
  check('cr-electric', 'CR-2026-0071', 'Oakville Electric', 'October electric service, Station 1', 1087.36, {
    receiptDocumentId: 'doc-electric',
  }),
  check('cr-water', 'CR-2026-0070', 'Oakville Water Authority', 'Third quarter water', 318.2, {
    receiptDocumentId: 'doc-water',
  }),
  check('cr-lastmonth', 'CR-2026-0068', 'Oakville Electric', 'September electric service', 1126.9, {
    status: 'issued',
    checkNumber: '2211',
    receiptDocumentId: 'doc-september',
  }),
];
dept.advances = [
  {
    id: 'advance-water',
    requestNumber: 'CR-2026-0047',
    memberId: SAM.id,
    memberName: nameOf(SAM),
    amount: '600.00',
    purpose: 'Water rescue course travel',
    checkNumber: '2164',
    issuedAt: '2026-06-08T15:00:00Z',
    dueAt: '2026-10-06T15:00:00Z',
    returnMethod: 'fixed_date',
    accounted: '415.25',
    returned: '0.00',
    outstanding: '184.75',
    overdue: true,
    reports: [],
    returns: [],
  },
];
dept.amendments = [
  {
    id: 'amendment-1',
    organizationId: 'org-oakville',
    budgetId: LINE_APPARATUS,
    amount: '6000.00',
    reason: 'Engine 2 brakes. The spring inspection found both front drums worn.',
    approvedBy: 'Board vote 5/6',
    approvedOn: '2026-05-06',
    createdBy: TREASURER.id,
    enteredByName: nameOf(TREASURER),
    createdAt: '2026-05-07T15:00:00Z',
    status: 'confirmed',
    decidedBy: PRESIDENT.id,
    decidedByName: nameOf(PRESIDENT),
    decidedAt: '2026-05-07T21:00:00Z',
  },
];

const schedule: DuesSchedule = {
  id: 'schedule-2026',
  organizationId: 'org-oakville',
  name: '2026 Annual Dues',
  amount: '85.00',
  frequency: 'annual',
  dueDate: '2026-10-31T17:00:00Z',
  gracePeriodDays: 30,
  lateFeeAmount: '10.00',
  fiscalYearId: FY26,
  termsEffectiveAt: '2026-01-06T16:00:00Z',
  isActive: true,
  createdBy: TREASURER.id,
  createdAt: '2026-01-06T16:00:00Z',
  updatedAt: '2026-01-06T16:00:00Z',
};
dept.dues = (
  [
    ['m-collins', 'Avery Collins', 0],
    ['m-hayes', 'Morgan Hayes', 0],
    ['m-santos', 'Drew Santos', 40],
    ['m-sullivan', 'Mike Sullivan', 85],
  ] as const
).map(([userId, memberName, paid]): MemberDues => ({
  id: `dues-${userId}`,
  organizationId: 'org-oakville',
  duesScheduleId: schedule.id,
  billingPeriod: '2026',
  userId,
  memberName,
  billingPeriod: '2026',
  amountDue: '85.00',
  amountPaid: usd(paid),
  status: paid === 85 ? 'paid' : paid > 0 ? 'partial' : 'pending',
  dueDate: schedule.dueDate,
  ...(paid === 85 ? { paidDate: '2026-10-02T15:00:00Z' } : {}),
  createdAt: '2026-01-06T16:00:00Z',
  updatedAt: '2026-01-06T16:00:00Z',
}));
applyAmendments(dept);

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-14-routine', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, NOW, {
    ...reports(dept, '2026-10-14'),
    'POST approvals/:id/approve': ({ params }) => {
      dept.pending = dept.pending.filter((p) => p.stepRecordId !== params.id);
      return {};
    },
    'GET dues-schedules': () => [schedule],
    'GET dues': () => dept.dues,
    'GET dues/summary': () => ({
      totalExpected: '3450.00',
      totalCollected: '3035.00',
      totalOutstanding: '415.00',
      totalWaived: '0.00',
      collectionRate: 88,
      membersPaid: 35,
      membersOverdue: 0,
      membersWaived: 0,
    }),
    'GET export/readiness': () => ({ categories: [], unmatchedMappingIds: [] }),
    'GET export/mappings': () => [],
    'GET export/chart-of-accounts': () => ({ uploadedAt: null, accounts: [] }),
    'GET export/logs': () => [
      {
        id: 'log-september',
        organizationId: 'org-oakville',
        exportType: 'transactions',
        dateRangeStart: '2026-09-01T05:00:00Z',
        dateRangeEnd: '2026-10-01T04:59:59Z',
        recordCount: 14,
        fileFormat: 'csv',
        exportedBy: TREASURER.id,
        exportedByName: nameOf(TREASURER),
        exportedAt: '2026-10-05T15:00:00Z',
        status: 'successful',
        importedAt: '2026-10-05T15:20:00Z',
        importedBy: TREASURER.id,
        importedByName: nameOf(TREASURER),
      },
    ],
  });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const dashboard = main.getByRole('heading', { name: 'Budget Health' });
  const report = (key: string, ready: string) =>
    open(page, `/finance/reports?report=${key}`, main.getByText(ready).first());
  await open(page, '/finance', dashboard, 'header');

  await recordShots(page, '17-treasurer-14-routine', async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(1500);
      },
      async () => {
        await open(page, '/finance/approvals', main.getByRole('button', { name: 'Approve Chain saw blades' }));
      }
    );

    await shot(
      'week',
      async () => {
        await page.waitForTimeout(900);
        await tap(page, main.getByRole('button', { name: 'Approve Chain saw blades' }));
        await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
        await expect(main.getByText('Chain saw blades')).toBeHidden();
      },
      async () => {
        await open(page, '/finance/check-requests', main.getByText('CR-2026-0071'));
      }
    );

    await shot(
      'pay',
      async () => {
        await centre(page, main.getByText('CR-2026-0071'));
      },
      async () => {
        await open(page, '/finance/dues', main.getByText('Avery Collins'));
      }
    );

    await shot(
      'dues',
      async () => {
        const record = main.getByRole('button', { name: /^Record payment for .*Collins/ });
        await centre(page, record);
        await ring(page, record, 1800);
      },
      async () => {
        await report('payments-register', 'Payments register');
        await main.locator('#register-start').fill('2026-09-01');
        await main.locator('#register-end').fill('2026-09-30');
        await expect(main.getByText('CR-2026-0061')).toBeVisible();
      }
    );

    await shot(
      'register',
      async () => {
        await centre(page, main.getByRole('row').filter({ hasText: 'CR-2026-0061' }));
      },
      () => report('advances', 'CR-2026-0047')
    );

    await shot(
      'advances',
      async () => {
        await ring(page, main.getByRole('row').filter({ hasText: 'CR-2026-0047' }), 2200);
      },
      async () => {
        const run = main.getByRole('heading', { name: 'Run an export' });
        await open(page, '/finance/settings/quickbooks', run);
        await centre(page, run);
      }
    );

    await shot(
      'export',
      async () => {
        await centre(page, main.getByText('Imported', { exact: true }));
      },
      () => report('budget-vs-actual', 'Apparatus Repairs')
    );

    await shot(
      'actual',
      async () => {
        await pickDate(page, main.locator('#report-as-of'), '2026-09-30');
        const low = main.getByRole('row').filter({ hasText: 'Apparatus Repairs' });
        await centre(page, low);
        await page.waitForTimeout(2200);
        await ring(page, low, 3800);
      },
      async () => {
        dept.years = [
          ...dept.years,
          fiscalYear(2027, { planningStage: 'requests', requestsOpen: true, requestDeadline: '2026-11-15' }),
        ];
        await open(page, '/finance/settings', main.getByText('FY 2027').first());
      }
    );

    await shot('year', async () => {
      await centre(page, main.getByText('FY 2027').first());
      await ring(page, main.getByText('Draft', { exact: true }).first(), 2600);
    });

    await shot(
      'start',
      async () => {
        const begin = main.getByRole('button', { name: 'Begin year-end close' });
        await centre(page, begin);
        await ring(page, begin, 2600);
      },
      () => report('amendment-log', 'Board vote 5/6')
    );

    await shot(
      'hand',
      async () => {
        await page.waitForTimeout(1200);
      },
      async () => {
        await report('amendment-log', 'Board vote 5/6');
        await centre(page, main.getByRole('row').filter({ hasText: 'Board vote 5/6' }));
      }
    );

    await shot(
      'written',
      async () => {
        await ring(page, main.getByRole('row').filter({ hasText: 'Board vote 5/6' }), 3400);
      },
      () => open(page, '/finance', dashboard, 'header')
    );

    await shot('done', async () => {
      await page.waitForTimeout(800);
    });
  });
});
