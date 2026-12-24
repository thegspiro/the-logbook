import { expect, test } from '@playwright/test';

import type {
  AdvanceDetail,
  AdvanceHolder,
  ReimbursementRequestRecord,
  ReimbursementRequestTypeRecord,
} from '../../../frontend/src/modules/finance/types';
import { SCALE, centre, choose, recordShots, tap } from '../../lib/recorder';
import {
  CASEY,
  FY26,
  JORDAN,
  SAM,
  TAYLOR,
  TRAINING_OFFICER,
  TREASURER,
  VIEW,
  check,
  expense,
  nameOf,
  oakville,
  open,
  openFinance,
  ring,
  step,
  type,
  usd,
} from '../../lib/treasurer';
import { reports } from '../../lib/treasurer-reports';

/**
 * Treasurer guide, Episode 7 — "Pay Members Back", on a landscape tablet.
 *
 * Three scenes: expense reports paid by check and marked paid, a reimbursement
 * type with a claim verified against it, and a cash advance raised and then
 * part returned. The officer who raises an advance may neither approve nor
 * issue it, so the open advance is one somebody else raised. The members,
 * vendors and amounts are invented.
 */

const MIXED = '0acd4e5f-91b2-4dc3-8e6f-708192a3b4c5';
const SMALL = '1bde5f60-a2c3-4ed4-9f70-8192a3b4c5d6';
const CLAIM = '2cef6071-b3d4-4fe5-a081-92a3b4c5d6e7';
const REPAYMENT = 'af67e8f9-3b5c-4700-a8a9-1a2b3c4d5e6f';
const ADVANCE = '3df07182-c4e5-40f6-b192-a3b4c5d6e7f8';
const CONFERENCE = 'Regional training conference';
const EMT = 'EMT class, fall term';
const NOW = '2026-10-14T15:00:00Z';

const dept = oakville();
const mixed = expense(
  MIXED,
  'ER-2026-0025',
  'October errands',
  JORDAN.id,
  [
    { description: 'Fuel, Utility 1', amount: 52.1, type: 'general', on: '2026-10-03', label: 'Fuel' },
    { description: 'Lunch, drill instructors', amount: 61.75, type: 'meals', on: '2026-10-04', label: 'Training' },
    { description: 'Hose washers, hardware store', amount: 14.6, type: 'general', on: '2026-10-05' },
  ],
  {
    status: 'pending_approval',
    amountOwed: '128.45',
    approvalSteps: [
      step('expense_report', MIXED, 1, 'Treasurer review', 'Treasurer', { status: 'pending', canAct: true }),
    ],
  }
);
const small = expense(
  SMALL,
  'ER-2026-0022',
  'Coffee and paper towels',
  CASEY.id,
  [{ description: 'Coffee and paper towels', amount: 38.2, type: 'general', on: '2026-10-01' }],
  { amountOwed: '38.20', approvedAt: '2026-10-09T15:00:00Z' }
);
dept.expenses = [mixed, small];

const advance: AdvanceDetail = {
  id: ADVANCE,
  requestNumber: 'CR-2026-0066',
  memberId: TRAINING_OFFICER.id,
  memberName: nameOf(TRAINING_OFFICER),
  amount: '900.00',
  purpose: CONFERENCE,
  checkNumber: '2207',
  issuedAt: '2026-09-21T15:00:00Z',
  dueAt: '2027-01-19T15:00:00Z',
  returnMethod: 'fixed_date',
  accounted: '782.40',
  returned: '0.00',
  outstanding: '117.60',
  overdue: false,
  reports: [
    {
      id: 'er-conference',
      reportNumber: 'ER-2026-0026',
      title: 'Conference hotel and meals',
      status: 'approved',
      totalAmount: '782.40',
      advanceApplied: '782.40',
      submittedAt: '2026-10-12T15:00:00Z',
    },
  ],
  returns: [],
};
dept.advances = [
  advance,
  {
    ...advance,
    id: 'advance-water',
    requestNumber: 'CR-2026-0047',
    memberId: SAM.id,
    memberName: nameOf(SAM),
    amount: '600.00',
    purpose: 'Water rescue course travel',
    issuedAt: '2026-06-08T15:00:00Z',
    dueAt: '2026-10-06T15:00:00Z',
    accounted: '415.25',
    outstanding: '184.75',
    overdue: true,
    reports: [],
  },
];
dept.checks = [
  check(ADVANCE, 'CR-2026-0066', nameOf(TRAINING_OFFICER), CONFERENCE, 900, {
    status: 'issued',
    isAdvance: true,
    receiptRequired: false,
    requestedBy: TRAINING_OFFICER.id,
    checkNumber: '2207',
    checkDate: '2026-09-21T15:00:00Z',
    createdAt: '2026-09-16T15:00:00Z',
  }),
];

const HOLDERS: AdvanceHolder[] = [CASEY, JORDAN, SAM, TAYLOR].map((p) => ({
  id: p.id,
  name: nameOf(p),
  legalName: nameOf(p),
}));

const types: ReimbursementRequestTypeRecord[] = [];

const request: ReimbursementRequestRecord = {
  id: CLAIM,
  organizationId: 'org-oakville',
  requestNumber: 'RR-2026-0007',
  requestTypeId: 'type-emt',
  requestTypeName: 'EMT class',
  fiscalYearId: FY26,
  fiscalYearName: 'FY 2026',
  requestedBy: TAYLOR.id,
  requesterName: nameOf(TAYLOR),
  title: EMT,
  vendor: 'Riverside Community College',
  vendorIsPreferred: false,
  startDate: '2026-08-24',
  endDate: '2026-10-09',
  costLines: [
    { label: 'Tuition', amount: '1200.00' },
    { label: 'Books', amount: '180.00' },
  ],
  totalAmount: '1380.00',
  budgetId: 'line-training',
  budgetName: 'Training',
  budgetHold: 'held',
  budgetAmountHeld: '690.00',
  status: 'approved',
  gateWarnings: [],
  submittedAt: '2026-08-03T15:00:00Z',
  approvedAt: '2026-08-06T15:00:00Z',
  completionState: 'claimed',
  completionAnswers: [{ label: 'Passed the course', kind: 'yes_no', value: 'yes' }],
  completionClaimedAt: '2026-10-12T15:00:00Z',
  completionClaimedBy: TAYLOR.id,
  completionClaimNumber: 1,
  createdAt: '2026-08-03T15:00:00Z',
  updatedAt: '2026-10-12T15:00:00Z',
  attachments: [
    ['att-outline', 'Course outline', 'emt-course-outline.pdf', false] as const,
    ['att-certificate', 'Passed the course', 'emt-certificate.pdf', true] as const,
  ].map(([id, label, fileName, forCompletion]) => ({
    id,
    label,
    fileName,
    forCompletion,
    documentId: `doc-${id}`,
    fileUrl: `/api/v1/finance/reimbursement-requests/${CLAIM}/documents/${id}`,
    uploadedBy: TAYLOR.id,
    createdAt: '2026-10-12T15:00:00Z',
    canRemove: false,
  })),
  missingDocuments: [],
  retiredCostLines: [],
  missingCostLines: [],
  gateResults: [],
  otherRequestsThisYear: [],
  approvalSteps: [
    step('reimbursement_request', CLAIM, 1, 'Training officer review', 'Training Officer', {
      actedAt: '2026-08-06T15:00:00Z',
    }),
  ],
  awaitingSecondApproval: false,
  completionQuestions: [{ label: 'Passed the course', kind: 'yes_no', required: true, proof_required: true }],
  missingProof: [],
  canClaim: false,
  completionPastDue: false,
  canVerify: true,
  canExtendDeadline: false,
  payouts: [
    {
      position: 1,
      label: 'On approval',
      amount: '690.00',
      after: 'approval',
      payee: 'member',
      paidAt: '2026-08-10T15:00:00Z',
      state: 'paid',
      canPayMember: false,
      canPayVendor: false,
    },
    {
      position: 2,
      label: 'After passing',
      amount: '690.00',
      after: 'completion',
      payee: 'member',
      state: 'awaiting_completion',
      canPayMember: false,
      canPayVendor: false,
    },
  ],
  canAttach: false,
  canEdit: false,
  canSubmit: false,
  canCancel: false,
  completionPastDue: false,
};

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-07-pay-members', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, NOW, {
    ...reports(dept, '2026-10-14'),
    'POST expense-reports/:id/reimbursement-check': ({ body }) => {
      Object.assign(mixed, {
        reimbursementCheckId: REPAYMENT,
        reimbursementCheckNumber: 'CR-2026-0072',
        reimbursementCheckStatus: 'pending_approval',
      });
      return check(REPAYMENT, 'CR-2026-0072', nameOf(JORDAN), 'Reimbursement ER-2026-0025', 128.45, {
        status: 'pending_approval',
        createdAt: NOW,
        requestedBy: TREASURER.id,
        expenseReportId: MIXED,
        expenseReportNumber: mixed.reportNumber,
        payeeAddress: String(body.payeeAddress),
        approvalSteps: [step('check_request', REPAYMENT, 1, 'President approval', 'President', { status: 'pending' })],
      });
    },
    [`GET check-requests/${REPAYMENT}`]: () =>
      check(REPAYMENT, 'CR-2026-0072', nameOf(JORDAN), 'Reimbursement ER-2026-0025', 128.45, {
        status: 'pending_approval',
        createdAt: NOW,
        requestedBy: TREASURER.id,
        expenseReportId: MIXED,
        expenseReportNumber: mixed.reportNumber,
        approvalSteps: [step('check_request', REPAYMENT, 1, 'President approval', 'President', { status: 'pending' })],
      }),
    'POST expense-reports/:id/mark-paid': () => Object.assign(small, { status: 'paid', paidAt: NOW }),
    'GET reimbursement-types': () => types,
    'GET reimbursement-requests': () => [request],
    'GET reimbursement-requests/:id': () => request,
    'POST reimbursement-requests/:id/verify-completion': () => request,
    'GET advances/holders': () => HOLDERS,
    'GET approval-chains/route-preview': () => ({
      chainName: 'Checks',
      manual: false,
      secondApproverRequired: false,
      steps: [
        {
          name: 'President approval',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'President',
          autoApproved: false,
        },
      ],
    }),
    'POST advances/:id/returns': ({ body }) => {
      const made = {
        id: 'return-1',
        amount: String(body.amount),
        returnedAt: NOW,
        paymentMethod: typeof body.paymentMethod === 'string' ? body.paymentMethod : null,
        createdAt: NOW,
      };
      advance.returns.push(made);
      advance.returned = made.amount;
      advance.outstanding = usd(Number(advance.outstanding) - Number(made.amount));
      return made;
    },
  });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  await open(page, '/finance/expenses', main.getByText('October errands').first());

  await recordShots(page, '17-treasurer-07-pay-members', async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(1000);
      },
      async () => {
        await open(page, '/finance/reimbursement-requests', main.getByText(EMT).first());
      }
    );

    await shot(
      'ways',
      async () => {
        await page.waitForTimeout(1500);
      },
      async () => {
        await open(page, `/finance/expenses/${MIXED}`, main.getByRole('heading', { name: 'October errands' }));
      }
    );

    await shot(
      'report',
      async () => {
        await centre(page, main.getByRole('heading', { name: 'Line Items' }));
        for (const item of mixed.lineItems) {
          await ring(page, main.getByRole('button', { name: `Download receipt for ${item.description}` }), 1700);
        }
      },
      async () => {
        Object.assign(mixed, { status: 'approved', approvedAt: '2026-10-13T15:00:00Z' });
        for (const s of mixed.approvalSteps) Object.assign(s, { status: 'approved', actedAt: mixed.approvedAt });
        await open(page, `/finance/expenses/${MIXED}`, button('Pay by Check'));
      }
    );

    await shot(
      'bycheck',
      async () => {
        await tap(page, button('Pay by Check'));
        await type(page, dialog.locator('#pay-by-check-address'), '14 Alder Court, Oakville', 40);
        await tap(page, dialog.getByRole('button', { name: 'Request check' }));
        await expect(dialog).toBeHidden();
      },
      async () => {
        await open(page, `/finance/expenses/${SMALL}`, button('Mark Paid'));
      }
    );

    await shot(
      'markpaid',
      async () => {
        await tap(page, button('Mark Paid'));
        await tap(page, dialog.getByRole('button', { name: 'Mark as paid' }));
        await expect(button('Mark Paid')).toBeHidden();
      },
      async () => {
        await open(page, '/finance/settings/reimbursement-types', button('Add type').first());
        await expect(button('Add type').first()).toBeEnabled();
      }
    );

    await shot('type', async () => {
      await tap(page, button('Add type').first());
      await type(page, dialog.getByRole('textbox', { name: /^Name/ }), 'EMT class', 60);
      await choose(page, dialog.getByLabel('Budget category'), 'cat-training');
      await type(page, dialog.getByLabel('What it covers'), 'Tuition and books for an EMT-Basic class.', 30);
    });

    await shot(
      'plan',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Add a cost line' }));
        await dialog.getByLabel('Cost line 1', { exact: true }).fill('Tuition');
        await tap(page, dialog.getByRole('button', { name: 'Add a document' }));
        await dialog.getByLabel('Document 1', { exact: true }).fill('Course outline');
        await tap(page, dialog.getByRole('button', { name: 'Add a stage' }));
        await dialog.getByLabel('Stage 1', { exact: true }).fill('On approval');
        await type(page, dialog.getByLabel(/^Share of the total for stage 1/), '50', 60);
        await choose(page, dialog.getByLabel('When stage 1 is paid'), 'approval');
        await tap(page, dialog.getByRole('button', { name: 'Add a stage' }));
        await dialog.getByLabel('Stage 2', { exact: true }).fill('After passing');
        await type(page, dialog.getByLabel(/^Share of the total for stage 2/), '50', 60);
      },
      async () => {
        await open(page, `/finance/reimbursement-requests/${CLAIM}`, main.getByRole('heading', { name: EMT }));
      }
    );

    await shot('before', async () => {
      await ring(page, main.getByText('Approved', { exact: true }).first(), 2600);
    });

    await shot(
      'verify',
      async () => {
        await centre(page, button('Verify claim'));
        await ring(
          page,
          main.getByRole('button', { name: /^Download .*Passed the course|emt-certificate/ }).first(),
          1500
        );
        await ring(page, button('Verify claim'), 1600);
        await ring(page, button('Send back'), 1600);
      },
      async () => {
        await open(page, '/finance/check-requests/new', main.locator('#isAdvance'));
      }
    );

    await shot(
      'advance',
      async () => {
        await page.waitForTimeout(3200);
        await tap(page, main.locator('#isAdvance'));
        await choose(page, main.locator('#advanceHolder'), JORDAN.id);
        await type(page, main.locator('#amount'), '1400', 90);
        await choose(page, main.locator('#fiscalYearId'), FY26);
        await type(page, main.locator('#purpose'), 'State conference, four hotel rooms', 30);
      },
      async () => {
        await open(page, `/finance/check-requests/${ADVANCE}`, button('Record returned cash'));
        await centre(page, main.getByRole('heading', { name: 'Accounting for this advance' }));
      }
    );

    await shot(
      'open',
      async () => {
        await ring(page, main.getByText('Accounted for by reports').locator('..'), 2200);
        await ring(page, main.getByText('Outstanding', { exact: true }).locator('..'), 1800);
        await tap(page, button('Record returned cash'));
        await type(page, dialog.locator('#advance-return-amount'), '117.60', 90);
        await choose(page, dialog.locator('#advance-return-method'), 'cash');
        await tap(page, dialog.getByRole('button', { name: 'Record return' }));
        await expect(main.getByText('Accounted for', { exact: true }).first()).toBeVisible();
      },
      async () => {
        await open(page, '/finance/reports?report=advances', main.getByText('CR-2026-0047'));
      }
    );

    await shot('chase', async () => {
      const owed = main.getByRole('row').filter({ hasText: 'CR-2026-0047' });
      await page.waitForTimeout(2500);
      await ring(page, owed, 3600);
    });
  });
});
