import { expect, test } from '@playwright/test';

import type { BudgetAmendment, PendingBudgetAmendment } from '../../../frontend/src/modules/finance/types';
import { SCALE, centre, recordShots, tap } from '../../lib/recorder';
import {
  CHIEF,
  FY26,
  PRESIDENT,
  Refusal,
  TREASURER,
  VIEW,
  nameOf,
  oakville,
  open,
  openFinance,
  pendingRow,
  pickDate,
  purchase,
  remaining,
  ring,
  signedInAs,
  step,
  type,
  usd,
  LINE_APPARATUS,
} from '../../lib/treasurer';
import { reports } from '../../lib/treasurer-reports';

/**
 * Treasurer guide, Episode 8 — "Change the Budget Mid-Year", on a landscape tablet.
 *
 * A $4,850 pump repair is refused on a line with $400 left
 * (`BudgetLimitExceededError`, a 409 with no override). The Treasurer records
 * an amendment, the President confirms it, and the same approval goes through.
 * Part of the amendment is then reversed. Nobody confirms their own entry, and
 * an amendment moves the line only once confirmed
 * (`FinanceService.confirm_budget_amendment`). The amounts are invented.
 */

const PR = 'f9bc3d4e-80a1-4cb2-9d5e-6f708192a3b4';
const REPAIR = 'Pump repair, Engine 2';
// Under $5,000, where a purchase would need a second approver as well.
const COST = 4850;

const dept = oakville();
dept.purchases = [
  purchase(PR, 'PR-2026-0053', REPAIR, 'Harbor Diesel', COST, {
    budgetId: LINE_APPARATUS,
    requestedBy: CHIEF.id,
    priority: 'urgent',
    status: 'pending_approval',
    description: 'The pump will not hold pressure. The quote is attached.',
    approvalSteps: [
      step('purchase_request', PR, 1, 'Treasurer review', 'Treasurer', { status: 'pending', canAct: true }),
    ],
  }),
];
dept.pending = [pendingRow('purchase_request', PR, REPAIR, COST, nameOf(CHIEF))];

const line = dept.budgets.find((b) => b.id === LINE_APPARATUS);
if (!line) throw new Error('the apparatus line is missing');

/** The line's totals, once its amendments have changed. */
const settleLine = () => {
  const confirmed = dept.amendments.filter((a) => a.status === 'confirmed');
  const net = confirmed.reduce((t, a) => t + Number(a.amount), 0);
  Object.assign(line, {
    amountBudgeted: usd(Number(line.originalAmount) + net),
    amendmentsTotal: usd(net),
    amendmentCount: confirmed.length,
    pendingAmendmentCount: dept.amendments.filter((a) => a.status === 'pending').length,
  });
};

let clock = '2026-10-08T15:00:00Z';
const enter = (id: string, amount: number, body: Record<string, unknown>, fields: Partial<BudgetAmendment> = {}) => {
  const made: BudgetAmendment = {
    id,
    organizationId: 'org-oakville',
    budgetId: line.id,
    amount: usd(amount),
    reason: String(body.reason),
    approvedBy: String(body.approvedBy),
    approvedOn: String(body.approvedOn),
    createdBy: TREASURER.id,
    enteredByName: nameOf(TREASURER),
    createdAt: clock,
    status: 'pending',
    ...fields,
  };
  dept.amendments = [made, ...dept.amendments];
  settleLine();
  return { amendment: made, budget: line };
};

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-08-amendments', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, clock, {
    ...reports(dept, '2026-10-30'),
    'POST approvals/:id/approve': ({ params }) => {
      if (remaining(line) < COST) return new Refusal(409, 'Insufficient available budget');
      dept.pending = [];
      line.amountEncumbered = usd(COST);
      return step('purchase_request', PR, 1, 'Treasurer review', 'Treasurer', { id: params.id ?? '' });
    },
    'POST budgets/:id/amendments': ({ body }) => enter('amendment-pump', Number(body.amount), body),
    'GET budget-amendments/pending': (): PendingBudgetAmendment[] =>
      dept.amendments
        .filter((a) => a.status === 'pending')
        .map((a) => ({
          ...a,
          categoryName: line.categoryName ?? null,
          stationName: null,
          fiscalYearId: FY26,
          fiscalYearName: 'FY 2026',
          yearLocked: false,
        })),
    'POST budgets/:id/amendments/:amendmentId/confirm': ({ params }) => {
      const amendment = dept.amendments.find((a) => a.id === params.amendmentId);
      if (!amendment) return new Refusal(404, 'Amendment not found');
      Object.assign(amendment, {
        status: 'confirmed',
        decidedBy: PRESIDENT.id,
        decidedByName: nameOf(PRESIDENT),
        decidedAt: clock,
      });
      settleLine();
      return { amendment, budget: line };
    },
    'POST budgets/:id/amendments/:amendmentId/reverse': ({ params, body }) => {
      const original = dept.amendments.find((a) => a.id === params.amendmentId);
      const made = enter('amendment-reversal', -Number(body.amount), body, {
        isReversal: true,
        reversesAmendmentId: params.amendmentId ?? null,
      });
      if (original) {
        Object.assign(original, {
          reversedByAmendmentId: 'amendment-reversal',
          reversedAt: clock,
          reversedByName: nameOf(TREASURER),
          reversalStatus: 'pending',
          reversedAmount: usd(Number(body.amount)),
        });
      }
      return made;
    },
  });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const amendments = main.getByRole('list', { name: 'Amendments' });
  const approve = main.getByRole('button', { name: `Approve ${REPAIR}` });
  await open(page, '/finance/approvals', approve);

  await recordShots(page, '17-treasurer-08-amendments', async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(3000);
        await tap(page, approve);
        await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
        await ring(page, page.getByText('Insufficient available budget'), 2600);
      },
      async () => {
        await open(page, '/finance/budgets', main.getByText('Apparatus Repairs').first());
      }
    );

    await shot('amend', async () => {
      await page.waitForTimeout(1500);
      await tap(page, main.getByText('Apparatus Repairs').first());
      const add = main.getByRole('button', { name: 'Add amendment' });
      await expect(add).toBeVisible();
      await tap(page, add);
      await expect(dialog.locator('#amendment-amount')).toBeVisible();
    });

    await shot('fields', async () => {
      await type(page, dialog.locator('#amendment-amount'), '6000', 120);
      await type(
        page,
        dialog.locator('#amendment-reason'),
        'Engine 2 pump repair. The pump failed its October test, and the line had $400 left.',
        22
      );
      await type(page, dialog.locator('#amendment-approved-by'), 'Board vote 10/7', 45);
      await pickDate(page, dialog.locator('#amendment-approved-on'), '2026-10-07');
    });

    await shot('writing', async () => {
      await ring(page, dialog.locator('#amendment-reason'), 2800);
    });

    await shot(
      'pending',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Record amendment' }));
        const badge = amendments.getByText('Pending confirmation');
        await centre(page, badge);
        await ring(page, badge, 2400);
      },
      async () => {
        signedInAs(PRESIDENT);
        await open(page, '/finance/budget-amendments', main.getByRole('button', { name: /^Confirm the/ }));
      }
    );

    await shot(
      'confirm',
      async () => {
        await tap(page, main.getByRole('button', { name: /^Confirm the/ }));
        await page.waitForTimeout(1800);
        await tap(page, dialog.getByRole('button', { name: 'Confirm amendment' }));
        await expect(main.getByText('No amendments are waiting for confirmation.')).toBeVisible();
      },
      async () => {
        signedInAs(TREASURER);
        await open(page, '/finance/approvals', approve);
      }
    );

    await shot(
      'through',
      async () => {
        await tap(page, approve);
        await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
        await expect(main.getByText('No approval step is waiting on you.')).toBeVisible();
      },
      async () => {
        clock = '2026-10-30T15:00:00Z';
        await page.clock.setFixedTime(new Date(clock));
        Object.assign(line, { amountEncumbered: '0.00', amountSpent: usd(Number(line.amountSpent) + 3920) });
        await open(page, `/finance/budgets/${LINE_APPARATUS}`, main.getByRole('button', { name: /^Reverse the/ }));
        await centre(page, main.getByRole('button', { name: /^Reverse the/ }));
      }
    );

    await shot('reverse', async () => {
      await tap(page, main.getByRole('button', { name: /^Reverse the/ }));
      const amount = dialog.locator('#reversal-amount');
      await ring(page, amount, 2000);
      await type(page, amount, '2000', 160);
    });

    await shot(
      'once',
      async () => {
        await type(page, dialog.locator('#reversal-reason'), 'The final bill was $3,920.', 30);
        const by = dialog.locator('#reversal-approved-by');
        await type(page, by, 'Board vote 10/28', 35);
        await pickDate(page, dialog.locator('#reversal-approved-on'), '2026-10-28');
        await tap(page, dialog.getByRole('button', { name: 'Record reversal' }));
        await centre(page, amendments.getByText('Pending confirmation'));
      },
      async () => {
        const reversal = dept.amendments.find((a) => a.isReversal);
        const original = dept.amendments.find((a) => !a.isReversal);
        Object.assign(reversal ?? {}, {
          status: 'confirmed',
          decidedByName: nameOf(PRESIDENT),
          decidedAt: '2026-10-30T18:00:00Z',
        });
        Object.assign(original ?? {}, { reversalStatus: 'confirmed' });
        settleLine();
        await open(page, '/finance/reports?report=amendment-log', main.getByText('Board vote 10/7').first());
      }
    );

    await shot('log', async () => {
      await page.waitForTimeout(3200);
      await ring(page, main.getByRole('row').filter({ hasText: 'Board vote 10/7' }), 3000);
      await ring(page, main.getByRole('button', { name: 'Print' }), 2200);
    });
  });
});
