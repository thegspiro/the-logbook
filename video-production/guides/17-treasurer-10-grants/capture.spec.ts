import { expect, test } from '@playwright/test';

import type { PurchaseRequest } from '../../../frontend/src/modules/finance/types';
import type {
  FundraisingCampaign,
  GrantApplication,
  GrantBudgetItem,
  GrantExpenditure,
} from '../../../frontend/src/modules/grants-fundraising/types';
import { SCALE, centre, choose, recordShots, tap } from '../../lib/recorder';
import {
  JORDAN,
  TREASURER,
  VIEW,
  nameOf,
  oakville,
  open,
  openFinance,
  pendingRow,
  purchase,
  ring,
  serve,
  signedInAs,
  type,
  usd,
  LINE_GEAR,
} from '../../lib/treasurer';
import { reports } from '../../lib/treasurer-reports';

/**
 * Treasurer guide, Episode 10 — "Grants and Restricted Money", on a landscape tablet.
 *
 * Jordan charges two air packs to the grant that pays for them. Off camera the
 * session is the Treasurer's again: the grant's Budget tab shows the amount
 * reserved, then spent once Finance has paid it. A second request is over what
 * the line has left, which warns the approver and lets the requester name a
 * department line to cover the difference. Last, a memorial campaign becomes a
 * restricted fund. The grant, names and amounts are invented.
 */

const GRANT = '5f1293a4-e607-42b8-93b4-c5d6e7f8091a';
const GRANT_TITLE = 'Assistance to Firefighters Grant (AFG)';
const LINE = 'line-scba';
const LINE_NAME = 'Air packs';
const PR = '6a23a4b5-f718-43c9-84c5-d6e7f8091a2b';
const PACKS = 'Air packs, two';
const COST = 14200;
const NOW = '2026-10-14T15:00:00Z';

const dept = oakville();
const packs: PurchaseRequest = purchase(PR, 'PR-2026-0056', PACKS, 'Valley Fire Equipment', COST, {
  status: 'draft',
  budgetId: null,
  grantBudgetItemId: LINE,
});

/** Jordan's request on the grant: approved, then paid. */
let approved = false;
let paid = false;

const line = (
  id: string,
  category: GrantBudgetItem['category'],
  description: string,
  budgeted: number,
  spent: number,
  committed: number,
  sortOrder: number
): GrantBudgetItem => ({
  id,
  applicationId: GRANT,
  category,
  description,
  amountBudgeted: Number(usd(budgeted)),
  amountSpent: Number(usd(spent)),
  amountCommitted: Number(usd(committed)),
  amountRemaining: budgeted - spent - committed,
  federalShare: null,
  localMatch: null,
  notes: null,
  sortOrder,
  overspentBy: null,
  createdAt: '2026-05-01T15:00:00Z',
  updatedAt: NOW,
});

const expenditure = (
  id: string,
  budgetItemId: string,
  description: string,
  vendor: string,
  amount: number,
  expenditureDate: string,
  documentId: string,
  number: string
): GrantExpenditure => ({
  id,
  applicationId: GRANT,
  budgetItemId,
  description,
  amount,
  expenditureDate,
  vendor,
  invoiceNumber: null,
  receiptUrl: null,
  paymentMethod: null,
  approvedBy: null,
  approvalDate: null,
  notes: null,
  createdBy: TREASURER.id,
  createdAt: `${expenditureDate}T15:00:00Z`,
  updatedAt: `${expenditureDate}T15:00:00Z`,
  source: 'finance',
  financeEntityType: 'purchase_request',
  financeEntityId: documentId,
  financeDocumentId: documentId,
  financeDocumentNumber: number,
});

const grant = (): GrantApplication => ({
  id: GRANT,
  opportunityId: null,
  grantProgramName: GRANT_TITLE,
  grantAgency: 'FEMA',
  applicationStatus: 'active',
  amountRequested: 52000,
  amountAwarded: 48000,
  matchAmount: 2400,
  matchSource: 'General fund',
  applicationDeadline: '2026-02-14',
  submittedDate: '2026-02-10',
  awardDate: '2026-06-02',
  grantStartDate: '2026-07-01',
  grantEndDate: '2027-06-30',
  projectDescription: 'Air packs and Firefighter I training.',
  narrativeSummary: null,
  budgetSummary: null,
  keyContacts: null,
  federalAwardId: 'EMW-2026-FG-01942',
  nfirsCompliant: true,
  performancePeriodMonths: 12,
  reportingFrequency: 'semi_annual',
  nextReportDue: '2027-01-30',
  finalReportDue: '2027-09-28',
  assignedTo: null,
  priority: 'high',
  linkedCampaignId: null,
  notes: null,
  createdBy: TREASURER.id,
  createdAt: '2026-01-20T15:00:00Z',
  updatedAt: NOW,
  organizationId: 'org-oakville',
  budgetItems: [
    line(LINE, 'equipment', LINE_NAME, 42000, paid ? 21300 + COST : 21300, approved && !paid ? COST : 0, 0),
    line('line-ff1', 'training', 'Firefighter I course', 6000, 1250, 0, 1),
  ],
  expenditures: [
    ...(paid
      ? [expenditure('exp-2', LINE, PACKS, 'Valley Fire Equipment', COST, '2026-10-14', PR, 'PR-2026-0056')]
      : []),
    expenditure(
      'exp-1',
      LINE,
      'Air packs, three',
      'Valley Fire Equipment',
      21300,
      '2026-08-20',
      '7b34b5c6-0829-44da-95d6-e7f8091a2b3c',
      'PR-2026-0036'
    ),
    expenditure(
      'exp-0',
      'line-ff1',
      'Firefighter I course, first half',
      'County Fire Academy',
      1250,
      '2026-07-22',
      '8c45c6d7-193a-45eb-a6e7-f8091a2b3c4d',
      'PR-2026-0029'
    ),
  ],
  complianceTasks: [],
  grantNotes: [],
  allowedNextStatuses: ['reporting', 'closed'],
  totalExpended: paid ? 22550 + COST : 22550,
  overspentBy: null,
});

const campaign: FundraisingCampaign = {
  id: 'campaign-memorial',
  organizationId: 'org-oakville',
  name: 'Memorial Garden Fund',
  description: 'A garden at Station 1 for the members we have lost.',
  campaignType: 'general',
  goalAmount: 20000,
  currentAmount: 14250,
  startDate: '2026-03-01',
  endDate: null,
  status: 'active',
  publicPageEnabled: false,
  publicPageUrl: null,
  heroImageUrl: null,
  thankYouMessage: null,
  allowAnonymous: true,
  minimumDonation: null,
  suggestedAmounts: null,
  isRestricted: false,
  restrictionPurpose: null,
  createdBy: TREASURER.id,
  createdAt: '2026-03-01T15:00:00Z',
  updatedAt: NOW,
};

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-10-grants', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, NOW, {
    ...reports(dept, '2026-10-14'),
    'GET grant-lines': () => [
      {
        grantId: GRANT,
        grantTitle: GRANT_TITLE,
        lines: [
          { id: LINE, name: LINE_NAME, category: 'equipment' },
          { id: 'line-ff1', name: 'Firefighter I course', category: 'training' },
        ],
      },
    ],
    'POST grant-lines/:id/shortfall-check': ({ body }) => ({ short: Number(body.amount) > 6500 && paid }),
    'GET cover-lines': () => [
      { id: LINE_GEAR, name: 'Turnout Gear', categoryName: 'Turnout Gear' },
      { id: 'line-station', name: 'Station Supplies', categoryName: 'Station Supplies' },
    ],
    'GET approval-chains/route-preview': () => ({
      chainName: 'Purchases',
      manual: false,
      secondApproverRequired: false,
      steps: [
        {
          name: 'Treasurer review',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Treasurer',
          autoApproved: false,
        },
      ],
    }),
    'POST purchase-requests': () => packs,
    'PUT purchase-requests/:id': () => packs,
  });
  await serve(page, 'grants', {
    'GET applications/:id': grant,
    'GET campaigns': () => [campaign],
    'PUT campaigns/:id': ({ body }) => Object.assign(campaign, body),
    'PATCH campaigns/:id': ({ body }) => Object.assign(campaign, body),
  });

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const tab = (name: string) => main.getByRole('button', { name, exact: true });
  const grantSelect = main.locator('#pr-grantBudgetItemId');
  const lineSelect = main.locator('#pr-grantBudgetItemId-line');
  const row = main.getByRole('row').filter({ hasText: LINE_NAME });

  /** The top of a purchase request, already typed in when the shot opens. */
  const startRequest = async (title: string, amount: number) => {
    signedInAs(JORDAN);
    await open(page, '/finance/purchase-requests/new', main.locator('#pr-title'));
    await main.locator('#pr-title').fill(title);
    await main.locator('#pr-vendor').fill('Valley Fire Equipment');
    await main.locator('#pr-estimatedAmount').fill(usd(amount));
    await centre(page, grantSelect);
  };
  const openGrantBudget = async () => {
    approved = true;
    signedInAs(TREASURER);
    await open(page, `/grants/applications/${GRANT}`, main.getByRole('heading', { name: GRANT_TITLE }));
    await tab('Budget').click();
    await expect(row).toBeVisible();
    await centre(page, row);
  };

  await open(page, `/grants/applications/${GRANT}`, main.getByRole('heading', { name: GRANT_TITLE }));

  await recordShots(page, '17-treasurer-10-grants', async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(3000);
        await tap(page, tab('Budget'));
        await expect(row).toBeVisible();
      },
      () => startRequest(PACKS, COST)
    );

    await shot(
      'charge',
      async () => {
        await page.waitForTimeout(1800);
        await choose(page, grantSelect, GRANT);
        await expect(lineSelect).toBeVisible();
        await page.waitForTimeout(600);
        await choose(page, lineSelect, LINE);
      },
      openGrantBudget
    );

    await shot(
      'reserved',
      async () => {
        await ring(page, row, 3000);
      },
      async () => {
        paid = true;
        await openGrantBudget();
      }
    );

    await shot(
      'spent',
      async () => {
        await ring(page, row, 2200);
        await tap(page, tab('Expenditures'));
        const entry = main.getByRole('row').filter({ hasText: PACKS });
        await centre(page, entry);
        await ring(page, entry, 2600);
      },
      async () => {
        dept.pending = [
          pendingRow('purchase_request', 'pr-spare', 'Air pack, spare', 7100, nameOf(JORDAN), {
            grantWarnings: [`Budget line “${LINE_NAME}” would be $600.00 over its $42,000.00 budget.`],
          }),
        ];
        await open(page, '/finance/approvals', main.getByText('Air pack, spare').first());
      }
    );

    await shot(
      'warn',
      async () => {
        await page.waitForTimeout(1200);
        const notice = main.getByText(/would be \$600\.00 over/);
        await centre(page, notice);
        await ring(page, notice, 3400);
      },
      async () => {
        await startRequest('Air pack, spare', 7100);
        await grantSelect.selectOption(GRANT);
        await lineSelect.selectOption(LINE);
        await expect(main.getByLabel('Cover the difference from')).toBeVisible();
        await centre(page, main.getByLabel('Cover the difference from'));
      }
    );

    await shot(
      'cover',
      async () => {
        await page.waitForTimeout(1200);
        await choose(page, main.getByLabel('Cover the difference from'), LINE_GEAR);
      },
      async () => {
        signedInAs(TREASURER);
        await open(page, '/grants/campaigns', main.getByText(campaign.name).first());
        await centre(page, main.getByRole('button', { name: 'Mark as restricted fund' }));
      }
    );

    await shot(
      'fund',
      async () => {
        await page.waitForTimeout(1200);
        await tap(page, main.getByRole('button', { name: 'Mark as restricted fund' }));
        await type(page, dialog.getByLabel('What the donors gave for'), 'The memorial garden at Station 1', 28);
        await tap(page, dialog.getByRole('button', { name: 'Mark as restricted' }));
        await expect(main.getByText('Restricted fund', { exact: true })).toBeVisible();
      },
      async () => {
        await open(page, '/finance/reports?report=fund-balances', main.getByText(campaign.name).first());
      }
    );

    await shot('balance', async () => {
      const fund = main.getByRole('row').filter({ hasText: campaign.name });
      await centre(page, fund);
      await ring(page, fund, 3600);
    });
  });
});
