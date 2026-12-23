import { expect, test } from '@playwright/test';

import { offCamera, SCALE, centre, recordShots, tap } from '../../lib/recorder';
import {
  CASEY,
  CHIEF,
  JORDAN,
  SAM,
  TAYLOR,
  VIEW,
  expense,
  nameOf,
  oakville,
  open,
  openFinance,
  pendingRow,
  purchase,
  ring,
  step,
  type,
  usd,
  LINE_GEAR,
  goTo,
} from '../../lib/treasurer';

/**
 * Treasurer guide, Episode 5 — "Work the Approvals List", on a landscape tablet.
 *
 * The Treasurer starts with `finance.configure_approvals`, which makes them an
 * approvals administrator: the list shows other people's steps too, and acting
 * on one needs an override reason (`requires_override`). Approving a purchase
 * commits its estimate to the budget line at once
 * (`FinanceService._encumber_budget`), so the line is shown straight after.
 * The names, vendors and amounts are invented.
 */

const NOZZLES = 'a4c7e1f2-3b58-4d69-8e07-1f2a3b4c5d6e';
const REPORT = 'b5d8f2a3-4c69-4e7a-9f18-2a3b4c5d6e7f';
const LATE = 'c6e9a3b4-5d7a-4f8b-8a29-3b4c5d6e7f80';
const PURCHASE = 'Hose nozzles, Engine 2';
const EXPENSE = 'Station cleaning supplies';
const BATTERIES = 'Thermal camera batteries';
const TELEVISION = 'Television for the day room';

const dept = oakville();
dept.purchases = [
  purchase(NOZZLES, 'PR-2026-0051', PURCHASE, 'Valley Fire Equipment', 1200, {
    status: 'pending_approval',
    budgetId: LINE_GEAR,
  }),
];
dept.expenses = [
  expense(
    REPORT,
    'ER-2026-0024',
    EXPENSE,
    SAM.id,
    [
      { description: 'Floor cleaner, two cases', amount: 58.4, type: 'general', on: '2026-10-06' },
      { description: 'Paper towels', amount: 27.95, type: 'general', on: '2026-10-06' },
    ],
    {
      status: 'pending_approval',
      approvalSteps: [
        step('expense_report', REPORT, 1, 'Treasurer review', 'Treasurer', { status: 'pending', canAct: true }),
      ],
    }
  ),
  expense(
    LATE,
    'ER-2026-0023',
    'Fuel, mutual aid in July',
    CASEY.id,
    [{ description: 'Diesel, Utility 1', amount: 64.15, type: 'general', on: '2026-07-18', label: 'Fuel' }],
    { status: 'pending_approval', lateLineCount: 1, awaitingLateAcknowledgement: true }
  ),
];
dept.pending = [
  pendingRow('expense_report', REPORT, EXPENSE, 86.35, nameOf(SAM)),
  pendingRow('purchase_request', NOZZLES, PURCHASE, 1200, nameOf(JORDAN)),
  pendingRow('purchase_request', 'pr-tv', TELEVISION, 899, nameOf(TAYLOR)),
  pendingRow('purchase_request', 'pr-batteries', BATTERIES, 640, nameOf(CASEY), {
    stepName: 'Chief approval',
    stepOrder: 2,
    submittedAt: '2026-10-05T15:00:00Z',
    assigneeLabel: 'Fire Chief',
    canAct: false,
    requiresOverride: true,
  }),
  pendingRow('check_request', 'cr-auxiliary', 'Auxiliary, open house supplies', 310, nameOf(TAYLOR), {
    stepName: 'Auxiliary sign-off',
    submittedAt: '2026-10-02T15:00:00Z',
    approverType: 'email',
    assigneeLabel: 'auxiliary@example.com',
    canAct: false,
    requiresOverride: true,
    emailDelivery: 'expired',
    canResendEmail: true,
    emailLinkVersion: 1,
  }),
];
dept.unrouted = [
  {
    entityType: 'expense_report',
    entityId: LATE,
    entityTitle: 'Fuel, mutual aid in July',
    entityAmount: '64.15',
    requesterName: nameOf(CASEY),
    submittedAt: '2026-10-09T15:00:00Z',
    lateLineCount: 1,
    awaitingLateAcknowledgement: true,
  },
  {
    entityType: 'purchase_request',
    entityId: 'pr-washer',
    entityTitle: 'Gear washer-extractor',
    entityAmount: '7950.00',
    requesterName: nameOf(SAM),
    submittedAt: '2026-10-07T15:00:00Z',
    awaitingSecondApproval: true,
    firstApprovedBy: CHIEF.id,
  },
];

const decide = (id: string | undefined) => {
  dept.pending = dept.pending.filter((r) => r.stepRecordId !== id);
  return step('purchase_request', id ?? '', 1, 'Treasurer review', 'Treasurer');
};

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-05-approvals', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, '2026-10-14T15:00:00Z', {
    'POST approvals/:id/approve': ({ params }) => {
      if (params.id === `${NOZZLES}-step-1`) {
        const line = dept.budgets.find((b) => b.id === LINE_GEAR);
        if (line) line.amountEncumbered = usd(Number(line.amountEncumbered) + 1200);
      }
      return decide(params.id);
    },
    'POST approvals/:id/deny': ({ params }) => decide(params.id),
    'POST approvals/:id/resend-email': ({ params }) => {
      const row = dept.pending.find((r) => r.stepRecordId === params.id);
      const now = '2026-10-14T15:00:00Z';
      if (row) Object.assign(row, { emailDelivery: 'sent', emailStatusAt: now, emailLinkVersion: 2 });
      return { stepRecordId: params.id, resent: true, emailDelivery: 'sent', emailStatusAt: now, emailLinkVersion: 2 };
    },
  });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const row = (title: string) => main.getByRole('row').filter({ hasText: title });
  await open(page, '/finance', main.getByRole('heading', { name: 'Budget Health' }), 'header');

  await recordShots(page, '17-treasurer-05-approvals', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1600);
      await goTo(page, 'Approvals');
      await expect(row(PURCHASE)).toBeVisible();
      await centre(page, row(PURCHASE));
    });

    await shot('row', async () => {
      await centre(page, row(EXPENSE));
      await ring(page, row(EXPENSE), 5200);
      await tap(page, main.getByRole('link', { name: EXPENSE }));
      await expect(main.getByRole('heading', { name: EXPENSE })).toBeVisible();
    });

    await shot(
      'check',
      async () => {
        await centre(page, main.getByRole('heading', { name: 'Line Items' }));
        await ring(page, main.getByText('Budget line: Station Supplies').first(), 2600);
        await centre(page, main.getByRole('heading', { name: 'Approval Timeline' }));
        await expect(main.getByRole('button', { name: /^Approve/ })).toBeVisible();
      },
      async () => {
        await open(page, '/finance/approvals', row(TELEVISION));
        await centre(page, row(TELEVISION));
      }
    );

    await shot(
      'deny',
      async () => {
        await tap(page, main.getByRole('button', { name: `Deny ${TELEVISION}` }));
        await type(
          page,
          dialog.getByLabel('Reason'),
          'Not in this year’s budget. Ask for it in the FY 2027 requests.',
          25
        );
        await tap(page, dialog.getByRole('button', { name: 'Deny', exact: true }));
        await expect(row(TELEVISION)).toBeHidden();
      },
      async () => {
        await centre(page, row(PURCHASE));
      }
    );

    await shot(
      'encumber',
      async () => {
        await tap(page, main.getByRole('button', { name: `Approve ${PURCHASE}` }));
        await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
        await expect(row(PURCHASE)).toBeHidden();
        await page.waitForTimeout(600);
        const committed = main.getByText('Committed', { exact: true }).first();
        // The reload's blank screen showed for most of a second.
        await offCamera(() => open(page, `/finance/budgets/${LINE_GEAR}`, committed));
        await ring(page, committed.locator('..'), 3600);
      },
      async () => {
        await open(page, '/finance/approvals', row(BATTERIES));
      }
    );

    await shot('waiting', async () => {
      await centre(page, row(BATTERIES));
      await ring(page, row(BATTERIES).locator('[data-label="Waiting on"]'), 3200);
    });

    await shot('email', async () => {
      await ring(page, row(BATTERIES).locator('[data-label="Submitted"]'), 2600);
    });

    await shot('resend', async () => {
      const mailed = row('Auxiliary, open house supplies');
      await centre(page, mailed);
      await ring(page, mailed.locator('[data-label="Waiting on"]'), 2600);
      await tap(page, mailed.getByRole('button', { name: /^Re-send the approval link/ }));
      await tap(page, dialog.getByRole('button', { name: 'Re-send link' }));
      await expect(mailed.getByText('Email sent Oct 14')).toBeVisible();
    });

    await shot('override', async () => {
      await tap(page, main.getByRole('button', { name: `Approve as admin: ${BATTERIES}` }));
      await expect(dialog.getByRole('heading', { name: 'Approve as approvals admin' })).toBeVisible();
      await type(
        page,
        dialog.locator('#approval-decision-override'),
        'The chief is away until the 20th, and the order closes tomorrow.',
        30
      );
    });

    await shot('glass', async () => {
      await page.waitForTimeout(2600);
      await tap(page, dialog.getByRole('button', { name: 'Approve as approvals admin' }));
      await expect(row(BATTERIES)).toBeHidden();
    });

    await shot('second', async () => {
      const lower = main.getByRole('heading', { name: 'Waiting for a decision on their own page' });
      await centre(page, main.locator('table').last());
      await expect(lower).toBeVisible();
      for (const title of ['Fuel, mutual aid in July', 'Gear washer-extractor']) {
        await ring(page, row(title).last().locator('[data-label="Needs"]'), 2200);
      }
    });

    await shot('own', async () => {
      await tap(page, main.getByRole('link', { name: 'Fuel, mutual aid in July' }));
      await expect(main.getByRole('heading', { name: 'Fuel, mutual aid in July' })).toBeVisible();
      await centre(page, main.getByRole('button', { name: 'Approve', exact: true }));
    });
  });
});
