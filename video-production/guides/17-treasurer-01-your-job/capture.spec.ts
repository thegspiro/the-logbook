import { expect, test } from '@playwright/test';

import { attentionButton, openAttention } from '../../lib/adminHub';
import { SCALE, centre, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import {
  CHIEF,
  JORDAN,
  SAM,
  TREASURER,
  VIEW,
  areaCard,
  check,
  expense,
  goTo,
  nameOf,
  oakville,
  openFinance,
  pendingRow,
  purchase,
  ring,
  signedInAs,
  step,
} from '../../lib/treasurer';

/**
 * Treasurer guide, Episode 1 — "Your Job in Finance", on a landscape tablet.
 *
 * Finance Administration: the line of figures, the queue its button opens,
 * Budget Health, the Finance menu and the area tabs. The two budget figures cover
 * the active fiscal year only and the approvals count every year
 * (`_finance_pending_requests` in admin_hub_service.py).
 *
 * Then the Treasurer's own expense report, with no approve button although
 * its step waits on somebody, and the same report opened by the chief, who
 * has one. `assert_different_person` in FinanceService refuses a requester
 * who decides, pays or issues their own request, and the API reports that as
 * `canAct: false` on the step. All names and amounts are invented.
 */

const ER = '5f2c9a71-3d84-4b6e-9c15-7a0e4d2b8f36';
const TITLE = 'Coffee and supplies for the business meeting';

const dept = oakville();
const waiting = (canAct: boolean) =>
  step('expense_report', ER, 1, 'Chief approval', 'Fire Chief', {
    status: 'pending',
    canAct,
  });

dept.expenses = [
  expense(
    ER,
    'ER-2026-0044',
    TITLE,
    TREASURER.id,
    [
      {
        description: 'Coffee, creamer and cups',
        amount: 46.18,
        type: 'meals',
        on: '2026-10-06',
        merchant: 'Oak Street Market',
      },
      {
        description: 'Printer paper, 5 reams',
        amount: 31.95,
        type: 'general',
        on: '2026-10-06',
        merchant: 'Main Street Office Supply',
      },
    ],
    { status: 'pending_approval', approvalSteps: [waiting(false)] }
  ),
];
dept.purchases = [
  purchase('pr-hose', 'PR-2026-0051', 'Hose nozzles, Engine 2', 'Valley Fire Equipment', 1200, {
    status: 'pending_approval',
  }),
];
dept.checks = [
  check('cr-power', 'CR-2026-0033', 'Oakville Power & Light', 'September electric, Station 1', 812.4, {
    status: 'pending_approval',
  }),
];
dept.pending = [
  pendingRow('purchase_request', 'pr-hose', 'Hose nozzles, Engine 2', 1200, nameOf(JORDAN)),
  pendingRow('check_request', 'cr-power', 'September electric, Station 1', 812.4, nameOf(SAM)),
];

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-01-your-job', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, '2026-10-14T15:00:00Z', {
    'POST approvals/:id/approve': () => {
      const [report] = dept.expenses;
      const done = step('expense_report', ER, 1, 'Chief approval', 'Fire Chief', {
        actedBy: CHIEF.id,
        actedAt: '2026-10-14T15:00:00Z',
      });
      if (report)
        Object.assign(report, {
          status: 'approved',
          approvedAt: '2026-10-14T15:00:00Z',
          approvalSteps: [done],
        });
      return done;
    },
  });
  await page.goto('/finance');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Budget Health' })).toBeVisible();
  await settle(page);

  const metrics = main.getByRole('list', { name: 'Headline metrics' });
  const figure = (label: string) => metrics.getByRole('listitem').filter({ hasText: label });
  const bar = (label: string) =>
    main.locator('.card').filter({ hasText: 'Budget Health' }).getByText(label, { exact: true }).locator('xpath=../..');

  await recordShots(page, '17-treasurer-01-your-job', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(500);
    });

    await shot('tiles', async () => {
      for (const label of ['Total budgeted', 'Total spent', 'Pending approvals']) {
        await ring(page, figure(label), 1500);
      }
      await ring(page, attentionButton(page), 2500);
    });

    await shot('years', async () => {
      await ring(page, figure('Total spent'), 2200);
      await ring(page, figure('Pending approvals'), 2200);
    });

    await shot('queue', async () => {
      const queue = await openAttention(page);
      await expect(queue).toContainText('Review approvals');
      await ring(page, queue, 3200);
    });

    for (const label of ['Spent', 'Encumbered', 'Remaining'] as const) {
      await shot(label.toLowerCase(), async () => {
        if (label === 'Spent') await centre(page, bar('Encumbered'));
        await ring(page, bar(label), 3000);
      });
    }

    const nav = page.getByRole('navigation', { name: 'Side navigation' });
    await shot('menu', async () => {
      // The dashboard is Finance Administration's page, so the member's Finance
      // group is still shut here.
      const group = menuEntry(nav, { name: 'Finance', exact: true });
      await expect(group).toHaveAttribute('aria-expanded', 'false');
      await tap(page, group);
      await centre(page, menuEntry(nav, { name: 'Expense Reports', exact: true }));
      for (const label of ['Purchase Requests', 'Expense Reports', 'Check Requests', 'Reimbursement Requests']) {
        await ring(page, menuEntry(nav, { name: label, exact: true }), 1000);
      }
    });

    await shot(
      'links',
      async () => {
        await centre(page, areaCard(page, 'Reports'));
        for (const label of ['Approvals', 'Budgets', 'Dues', 'Reports'] as const) {
          await ring(page, areaCard(page, label), 1000);
        }
        await goTo(page, 'Settings');
        await ring(page, main.getByRole('navigation', { name: 'Settings pages' }), 3200);
      },
      async () => {
        await page.goto(`/finance/expenses/${ER}`);
        await expect(main.getByRole('heading', { name: TITLE })).toBeVisible();
        await settle(page);
      }
    );

    await shot(
      'own',
      async () => {
        await expect(main.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
        await page.waitForTimeout(6000);
        await centre(page, main.getByText('Waiting on', { exact: false }).first());
        await ring(page, main.locator('.split-row').filter({ hasText: 'Waiting on' }), 3000);
      },
      async () => {
        const [report] = dept.expenses;
        if (report) report.approvalSteps = [waiting(true)];
        signedInAs(CHIEF);
        await page.goto(`/finance/expenses/${ER}`);
        await expect(main.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
        await settle(page);
        await centre(page, main.getByRole('button', { name: 'Approve', exact: true }));
      }
    );

    await shot('officer', async () => {
      await page.waitForTimeout(3500);
      await ring(page, main.getByRole('button', { name: 'Approve', exact: true }), 2500);
    });

    await shot(
      'audit',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Approve', exact: true }));
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await page.waitForTimeout(1500);
        await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
        await expect(dialog).toBeHidden();
        await expect(main.getByText('Approved', { exact: true }).first()).toBeVisible();
      },
      async () => {
        signedInAs(TREASURER);
        await page.goto('/finance');
        await expect(main.getByRole('heading', { name: 'Budget Health' })).toBeVisible();
        await settle(page);
      }
    );

    await shot('next', async () => {
      await page.waitForTimeout(300);
    });
  });
});
