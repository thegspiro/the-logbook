import { test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';
import { TABLE_FIT_VIEWPORTS, expectTableFitsItsCard } from './tableFit';

const DONOR_NAMES: [string, string][] = [
  ['Alexandra', 'Ayala-Montgomery'],
  ['Christopher', 'Fitzgerald-Whitaker'],
  ['Maximiliana', 'Rodriguez-Vandenberg'],
  ['Bartholomew', 'Okonkwo-Henderson'],
];

const PLEDGE_STATUSES = ['pending', 'partial', 'fulfilled', 'cancelled'];

const donors = DONOR_NAMES.map(([firstName, lastName], i) => ({
  id: `donor-${i}`,
  organizationId: 'org-1',
  userId: null,
  firstName,
  lastName,
  email: null,
  phone: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
  donorType: 'individual',
  companyName: 'Montgomery Family Charitable Foundation',
  totalDonated: 0,
  donationCount: 0,
  firstDonationDate: null,
  lastDonationDate: null,
  notes: null,
  tags: null,
  communicationPreferences: null,
  isAnonymous: false,
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}));

const campaigns = DONOR_NAMES.map((_, i) => ({
  id: `campaign-${i}`,
  organizationId: 'org-1',
  name: 'New Tanker and Rescue Apparatus Replacement Capital Campaign 2026',
  description: null,
  campaignType: 'equipment',
  goalAmount: 950000,
  currentAmount: 123456,
  startDate: '2026-01-01',
  endDate: null,
  status: 'active',
  publicPageEnabled: false,
  publicPageUrl: null,
  heroImageUrl: null,
  thankYouMessage: null,
  allowAnonymous: true,
  minimumDonation: null,
  suggestedAmounts: null,
  createdBy: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}));

const pledges = DONOR_NAMES.map((_, i) => ({
  id: `pledge-${i}`,
  organizationId: 'org-1',
  campaignId: `campaign-${i}`,
  donorId: `donor-${i}`,
  pledgedAmount: '987654.32',
  fulfilledAmount: '123456.78',
  pledgeDate: '2026-02-14',
  dueDate: '2026-12-31',
  status: PLEDGE_STATUSES[i] ?? 'pending',
  paymentSchedule: null,
  reminderEnabled: false,
  notes: null,
  createdBy: null,
  createdAt: '2026-02-14T00:00:00Z',
  updatedAt: '2026-02-14T00:00:00Z',
}));

// The pledges list: donor with company and pledge date, campaign, three
// six-digit amounts, due date, status and an edit action. Wide enough to
// overflow its card on a tablet with the side navigation open.
test.describe('Pledges table fits its card', () => {
  for (const viewport of [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]) {
    test(`/grants/pledges — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, {
        permissions: [
          ...TEST_USER.permissions,
          'fundraising.view',
          'fundraising.manage',
          'grants.view',
          'grants.manage',
        ],
      });
      await page.route('**/api/v1/grants/pledges**', (route) => void route.fulfill(json(pledges)));
      await page.route('**/api/v1/grants/donors**', (route) => void route.fulfill(json(donors)));
      await page.route('**/api/v1/grants/campaigns**', (route) => void route.fulfill(json(campaigns)));
      await page.goto('/grants/pledges');

      const table = page
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader', { includeHidden: true, name: 'Remaining', exact: true }) });
      await table.waitFor();
      await expectTableFitsItsCard(table, 'Pledges table');
    });
  }
});

const GRANT_BUDGET_CATEGORIES = ['equipment', 'personnel', 'training', 'contractual'];

const grantApplication = {
  id: 'grant-1',
  organizationId: 'org-1',
  opportunityId: null,
  grantProgramName: 'Assistance to Firefighters Grant (AFG) — Operations and Safety',
  grantAgency: 'Federal Emergency Management Agency',
  applicationStatus: 'awarded',
  amountRequested: 845000,
  amountAwarded: 812500,
  matchAmount: 81250,
  matchSource: null,
  applicationDeadline: '2026-02-01',
  submittedDate: '2026-01-20',
  awardDate: '2026-06-01',
  grantStartDate: '2026-07-01',
  grantEndDate: '2027-06-30',
  projectDescription: null,
  narrativeSummary: null,
  budgetSummary: null,
  keyContacts: null,
  federalAwardId: 'EMW-2026-FG-01234',
  nfirsCompliant: true,
  performancePeriodMonths: 12,
  reportingFrequency: null,
  nextReportDue: null,
  finalReportDue: null,
  assignedTo: null,
  priority: 'high',
  linkedCampaignId: null,
  notes: null,
  createdBy: null,
  createdAt: '2026-01-20T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
  allowedNextStatuses: [],
  // $120,500 more than the lines hold, so the Uncharged row shows too.
  totalExpended: '813503.00',
  overspentBy: null,
  budgetItems: GRANT_BUDGET_CATEGORIES.map((category, i) => ({
    id: `budget-item-${i}`,
    applicationId: 'grant-1',
    category,
    description: 'Self-contained breathing apparatus packs, spare cylinders and RIT bags for all front-line engines',
    amountBudgeted: '284500.00',
    amountSpent: '173250.75',
    amountCommitted: '108420.50',
    amountRemaining: '2828.75',
    qbAccountName: 'Grant Expense:Self-Contained Breathing Apparatus',
    qbOffsetAccountName: 'Operating Checking',
    functionalClass: 'management_general',
    federalShare: null,
    localMatch: null,
    notes: null,
    sortOrder: i,
    createdAt: '2026-06-01T00:00:00Z',
    updatedAt: '2026-06-01T00:00:00Z',
    overspentBy: null,
  })),
  expenditures: [],
  complianceTasks: [],
  grantNotes: [],
};

// A grant's Budget tab: category, a long line description, four six-digit
// amounts, a progress bar, and for a finance manager the line's class control
// and posting, edit and delete actions, over a totals footer.
test.describe('Grant budget table fits its card', () => {
  for (const viewport of [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]) {
    test(`/grants/applications/:id Budget tab — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, {
        permissions: [
          ...TEST_USER.permissions,
          'fundraising.view',
          'fundraising.manage',
          'grants.view',
          'grants.manage',
          'finance.view',
          'finance.manage',
        ],
      });
      await page.route('**/api/v1/grants/applications/grant-1', (route) => void route.fulfill(json(grantApplication)));
      await page.goto('/grants/applications/grant-1');
      await page.getByRole('button', { name: 'Budget', exact: true }).click();

      const table = page
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader', { includeHidden: true, name: 'Progress', exact: true }) });
      await table.waitFor();
      await expectTableFitsItsCard(table, 'Grant budget table');
    });
  }
});

const zeffyPayments = [
  {
    state: 'needs_review',
    stateDetail:
      'Changed in Zeffy after $1,250.00 was credited to dues; it now stands at $900.00. ' +
      'It was last marked as handled at $1,000.00. Reverse the payment in Finance > Dues, under its payment history, then mark this as handled.',
    handledAt: '2026-10-05T12:00:00Z',
    handledByName: 'Maximiliana Rodriguez-Vandenberg',
    handledNote: 'Partial refund agreed with the member, reference RFND-2026-000184223-ANNUAL-DUES.',
  },
  { state: 'unmatched', stateDetail: null, awaitingDuesConfirmation: true },
  { state: 'applied', stateDetail: null, appliedTargetType: 'fundraising_campaign' },
].map((overrides, i) => ({
  id: `zeffy-${i}`,
  zeffyPaymentId: `pay_${i}`,
  zeffyCampaignId: 'camp-1',
  campaignTitle: 'Annual Membership and Apparatus Replacement Drive 2026',
  campaignCategory: 'membership',
  paymentType: 'online',
  zeffyStatus: 'succeeded',
  refundStatus: 'partial',
  amount: '12500.00',
  refundedAmount: '1350.00',
  currency: 'CAD',
  ticketCount: 12,
  paidAt: '2026-09-23T18:30:00Z',
  payerName: 'Bartholomew Okonkwo-Henderson',
  receiptUrl: 'https://zeffy.example/r/1',
  appliedTargetType: 'dues_schedule',
  donationId: null,
  fundraisingEventId: null,
  memberDuesId: null,
  appliedAmount: '1250.00',
  updatedAt: '2026-10-05T12:00:00Z',
  ...overrides,
}));

test.describe('Zeffy payments table fits its card', () => {
  for (const viewport of [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]) {
    test(`/grants/zeffy — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, {
        permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage', 'finance.manage'],
      });
      await page.route(
        '**/api/v1/grants/zeffy/payments**',
        (route) => void route.fulfill(json({ items: zeffyPayments, total: zeffyPayments.length }))
      );
      await page.goto('/grants/zeffy');

      const table = page
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader', { includeHidden: true, name: 'Zeffy campaign', exact: true }) });
      await table.waitFor();
      await expectTableFitsItsCard(table, 'Zeffy payments table');
    });
  }
});
