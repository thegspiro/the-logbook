import { expect, test } from '@playwright/test';

import type { BudgetRequest } from '../../../frontend/src/modules/finance/types';
import { SCALE, centre, choose, recordShots, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import {
  CHIEF,
  FY26,
  FY27,
  PRESIDENT,
  SAM,
  TRAINING_OFFICER,
  TREASURER,
  VIEW,
  budgetLine,
  fiscalYear,
  nameOf,
  oakville,
  open,
  openFinance,
  pickDate,
  ring,
  signedInAs,
  type,
  usd,
  LINE_APPARATUS,
  LINE_GEAR,
} from '../../lib/treasurer';

/**
 * Treasurer guide, Episode 3 — "Plan and Adopt Next Year's Budget", on a
 * landscape tablet.
 *
 * One draft year carried from September to New Year's Day: this year's lines
 * are copied in (`start-from`), a deadline is set, the Training Officer asks
 * for an amount, the Treasurer approves a different one with a note, and the
 * year moves through `leadership_review` and `board_review` to `adopted`
 * (`BudgetPlanningStage`). The President appears for the leadership step,
 * which needs `finance.budget_review`; no seeded position holds it, so the
 * department has granted it. The Approved total does not yet include
 * leadership's changes, so the film stops before one is recorded.
 *
 * The clock moves with the story, because `activate` refuses a year before
 * its start date, without an adoption, or while the old year is still active.
 * All people and amounts are invented.
 */

const dept = oakville();
const next = fiscalYear(2027, { planningStage: 'requests', requestsOpen: true });
dept.years.push(next);

const BUDGETED: Record<string, number> = { 'line-training': 22500, [LINE_APPARATUS]: 36000, [LINE_GEAR]: 64000 };
const SPENT: Record<string, string> = {
  'line-training': '15480.00',
  [LINE_APPARATUS]: '29860.00',
  [LINE_GEAR]: '41350.00',
};

const request = (
  id: string,
  line: string,
  lineLabel: string,
  owner: string,
  by: string,
  asked: number,
  justification: string,
  fields: Partial<BudgetRequest> = {}
): BudgetRequest => ({
  id,
  organizationId: 'org-oakville',
  fiscalYearId: FY27,
  fiscalYearName: 'FY 2027',
  budgetId: `next-${line}`,
  lineLabel,
  categoryName: lineLabel,
  isProposedLine: false,
  ownerPositionName: owner,
  requestedAmount: usd(asked),
  approvedAmount: null,
  status: 'submitted',
  justification,
  submittedByName: by,
  submittedAt: '2026-09-21T15:00:00Z',
  reviewAmount: null,
  lastYearFiscalYearName: 'FY 2026',
  lastYearBudgeted: usd(BUDGETED[line] ?? 0),
  lastYearSpent: SPENT[line] ?? null,
  createdAt: '2026-09-21T15:00:00Z',
  updatedAt: '2026-09-21T15:00:00Z',
  ...fields,
});

const TRAINING = 'Training · Department-wide';
const requests = dept.budgetRequests;
const others = () => [
  request(
    'req-apparatus',
    LINE_APPARATUS,
    'Apparatus Repairs · Department-wide',
    'Fire Chief',
    nameOf(CHIEF),
    48000,
    'Engine 2 is due for pump work, and the ladder needs its five-year inspection.'
  ),
  request(
    'req-gear',
    LINE_GEAR,
    'Turnout Gear · Department-wide',
    'Quartermaster',
    nameOf(SAM),
    70000,
    'Eight sets reach ten years old in 2027 and have to be replaced.'
  ),
];

const trainingLine = () => dept.budgets.find((b) => b.id === 'next-line-training');

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-03-plan-next-year', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, '2026-09-08T15:00:00Z', {
    'POST fiscal-years/:id/start-from/:source': () => {
      const copied = dept.budgets
        .filter((b) => b.fiscalYearId === FY26)
        .map((b) =>
          budgetLine(dept, `next-${b.id}`, b.categoryId, Number(b.amountBudgeted), 0, 0, {
            fiscalYearId: FY27,
            stationId: b.stationId ?? null,
          })
        );
      dept.budgets.push(...copied);
      return { created: copied.length, skipped: 0, retired: 0 };
    },
    'PUT fiscal-years/:id': ({ body }) => Object.assign(next, body),
    'POST fiscal-years/:id/planning-stage': ({ body }) =>
      Object.assign(next, { planningStage: body.stage, requestsOpen: false }),
    'POST fiscal-years/:id/adopt': ({ body }) => Object.assign(next, { ...body, planningStage: 'adopted' }),
    'POST fiscal-years/:id/activate': () => Object.assign(next, { status: 'active', planningStage: null }),
    'GET my-budgets/summary': () => ({ ownsAny: true, plansNextYear: true }),
    'GET budget-requests': () => requests,
    'GET budget-requests/proposal-options': () => ({ positions: [], categories: [], stations: [] }),
    'GET budget-requests/my-lines': () => ({
      fiscalYear: next,
      lines: [
        {
          budget: trainingLine(),
          request: requests.find((r) => r.lineLabel === TRAINING) ?? null,
          lastYearFiscalYearName: 'FY 2026',
          lastYearBudgeted: '22500.00',
          lastYearSpent: SPENT['line-training'],
        },
      ],
    }),
    'POST budget-requests': ({ body }) => {
      const made = request(
        'req-training',
        'line-training',
        TRAINING,
        'Training Officer',
        nameOf(TRAINING_OFFICER),
        Number(body.requestedAmount),
        String(body.justification),
        { status: 'draft', submittedAt: null }
      );
      requests.push(made);
      return made;
    },
    'POST budget-requests/:id/submit': ({ params }) =>
      Object.assign(requests.find((r) => r.id === params.id) ?? {}, {
        status: 'submitted',
        submittedAt: '2026-09-22T15:00:00Z',
      }),
    'POST budget-requests/:id/decide': ({ params, body }) =>
      Object.assign(requests.find((r) => r.id === params.id) ?? {}, {
        status: 'adjusted',
        approvedAmount: body.approvedAmount,
        decisionNote: body.decisionNote,
        decidedByName: nameOf(TREASURER),
      }),
  });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const settings = () => open(page, '/finance/settings', main.getByRole('heading', { name: 'Finance Administration' }));
  await settings();

  await recordShots(page, '17-treasurer-03-plan-next-year', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(500);
    });

    await shot('copy', async () => {
      await ring(page, main.getByText('Draft', { exact: true }), 1800);
      await tap(page, main.getByRole('button', { name: 'Copy lines' }));
      await expect(dialog.getByText('Copy every budget line', { exact: false })).toBeVisible();
      await page.waitForTimeout(2800);
      await tap(page, dialog.getByRole('button', { name: 'Copy lines' }));
      await expect(page.getByText('9 lines copied', { exact: false })).toBeVisible();
    });

    await shot(
      'deadline',
      async () => {
        await pickDate(page, main.locator(`#request-deadline-${FY27}`), '2026-10-16');
        await tap(page, main.getByRole('button', { name: 'Save deadline' }));
        await expect(page.getByText('Request deadline saved')).toBeVisible();
      },
      async () => {
        signedInAs(TRAINING_OFFICER);
        await open(page, '/finance/budget-requests', main.getByRole('button', { name: 'Request an amount' }));
      }
    );

    await shot(
      'officer',
      async () => {
        await ring(
          page,
          menuEntry(page.getByRole('navigation', { name: 'Side navigation' }), {
            name: "Next year's budget",
            exact: true,
          }),
          1500
        );
        await tap(page, main.getByRole('button', { name: 'Request an amount' }));
        await type(page, dialog.locator('#budget-request-amount'), '28000', 60);
        await type(
          page,
          dialog.locator('#budget-request-justification'),
          'Two members want EMT school, and four certifications come due in the spring.',
          16
        );
        await tap(page, dialog.getByRole('button', { name: 'Save draft' }));
        await expect(dialog).toBeHidden();
        await tap(page, main.getByRole('button', { name: 'Submit', exact: true }));
        await expect(main.getByText('Submitted', { exact: true })).toBeVisible();
      },
      async () => {
        requests.push(...others());
        signedInAs(TREASURER);
        await open(page, '/finance/budget-requests/review', main.getByRole('button', { name: `Review ${TRAINING}` }));
      }
    );

    await shot('review', async () => {
      await page.waitForTimeout(1200);
      await tap(page, main.getByRole('button', { name: `Review ${TRAINING}` }));
      await expect(dialog.getByRole('heading', { name: TRAINING })).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, dialog.locator('#budget-request-decision-adjust'));
      await type(page, dialog.locator('#budget-request-approved-amount'), '26000', 80);
    });

    await shot('note', async () => {
      await type(
        page,
        dialog.locator('#budget-request-note'),
        'This covers both EMT seats. Bring me the certification fees in March and we will find the rest.',
        22
      );
      await tap(page, dialog.getByRole('button', { name: 'Record decision' }));
      await expect(dialog).toBeHidden();
    });

    await shot(
      'own',
      async () => {
        await choose(page, main.locator('#review-status'), 'all');
        await page.waitForTimeout(1000);
      },
      async () => {
        for (const r of requests) {
          if (r.status === 'submitted') Object.assign(r, { status: 'approved', approvedAmount: r.requestedAmount });
        }
        await page.clock.setFixedTime(new Date('2026-10-19T15:00:00Z'));
        await settings();
      }
    );

    await shot(
      'leadership',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Start leadership review' }));
        await page.waitForTimeout(1600);
        await tap(page, dialog.getByRole('button', { name: 'Start leadership review' }));
        await expect(main.getByRole('button', { name: 'Send to the board' })).toBeVisible();
      },
      async () => {
        signedInAs(PRESIDENT);
        await open(
          page,
          '/finance/budget-requests/review',
          main.getByRole('button', { name: 'Change the amount for Turnout Gear', exact: false })
        );
      }
    );

    await shot(
      'president',
      async () => {
        await page.waitForTimeout(1200);
        await tap(page, main.getByRole('button', { name: 'Change the amount for Turnout Gear', exact: false }));
        await type(page, dialog.locator('#budget-request-review-amount'), '66000', 80);
      },
      async () => {
        signedInAs(TREASURER);
        await page.clock.setFixedTime(new Date('2026-11-16T16:00:00Z'));
        await settings();
      }
    );

    await shot(
      'board',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Send to the board' }));
        await page.waitForTimeout(2500);
        await tap(page, dialog.getByRole('button', { name: 'Send to the board' }));
        await expect(main.getByRole('button', { name: 'Record adoption' })).toBeVisible();
      },
      async () => {
        await page.clock.setFixedTime(new Date('2026-12-04T16:00:00Z'));
        await settings();
      }
    );

    await shot(
      'adopt',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Record adoption' }));
        await pickDate(page, dialog.locator('#adoption-date'), '2026-12-03');
        await type(page, dialog.locator('#adoption-reference'), 'Motion 12-3, December minutes', 40);
        await tap(page, dialog.getByRole('button', { name: 'Record adoption' }));
        await expect(dialog).toBeHidden();
      },
      async () => {
        const old = dept.years.find((y) => y.id === FY26);
        if (old) Object.assign(old, { status: 'closed', closingStartedAt: '2026-12-31T16:00:00Z' });
        await page.clock.setFixedTime(new Date('2027-01-01T16:00:00Z'));
        await settings();
      }
    );

    await shot('start', async () => {
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('button', { name: 'Start the year' }));
      await page.waitForTimeout(3500);
      await tap(page, dialog.getByRole('button', { name: 'Start the year' }));
      await expect(page.getByText('FY 2027 started')).toBeVisible();
    });

    await shot('record', async () => {
      const adopted = main.getByText('Adopted by the board Dec 3, 2026', { exact: false });
      await centre(page, adopted);
      await ring(page, adopted, 3500);
    });
  });
});
