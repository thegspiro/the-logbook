import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Fire Chief guide, Chapter 7 — "Grant Money Goes Through Finance", on a
 * landscape tablet.
 *
 * A member (Jordan Lee, holding the seeded Member position's finance.request)
 * raises a purchase request for a thermal imaging camera and charges it to a
 * line of the department's AFG grant with "Paid from grant" and "Grant budget
 * line". The picker is `GET /finance/grant-lines`, which names only the
 * awarded, active and reporting grants (`OPEN_GRANT_STATUSES` in
 * app/services/grant_charges.py) and carries no amounts. The draft is saved
 * as the member types and then submitted.
 *
 * Off camera the session becomes the chief's (the E2E fixture user, with
 * finance.approve and fundraising.view), who approves it on Finance ›
 * Approvals. The requester cannot approve their own request
 * (`assert_different_person` in FinanceService.approve_step), which is why the
 * film needs two people. Approval reserves the amount on the line
 * (`adjust_reserved`), so the grant's Budget tab shows it under Reserved. The
 * Expenditures tab holds two payments Finance already recorded, each linking
 * back to its purchase request, beside one entered by hand.
 *
 * Last, a second request for the same line reaches the chief's queue with the
 * server's overspend warning (`charge_warnings` in app/utils/grant_spending.py,
 * worded as it words it): spent 7,600 + reserved 9,400 + 2,150 asked is
 * $1,150 over the line's $18,000. Every name, amount and grant is invented.
 */

const SCREEN = { width: 1180, height: 820 };

/** The seeded Member position's grants (`DEFAULT_POSITIONS["member"]`), which include `finance.request`. */
const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'training.view',
  'scheduling.view',
  'scheduling.swap',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'events.view',
  'apparatus_events.signup',
  'forms.view',
  'minutes.view',
  'documents.view',
  'locations.view',
  'finance.request',
];
const CHIEF_PERMISSIONS = [...TEST_USER.permissions, 'finance.view', 'finance.approve', 'fundraising.view'];

const MEMBER = {
  ...TEST_USER,
  id: 'u-jordan',
  username: 'jlee',
  email: 'jordan.lee@example.com',
  first_name: 'Jordan',
  last_name: 'Lee',
  permissions: MEMBER_PERMISSIONS,
};
const CHIEF = { ...TEST_USER, permissions: CHIEF_PERMISSIONS };
let who: typeof MEMBER | typeof CHIEF = MEMBER;

const FY = 'e2e-fy-2026';
// UUID-shaped, as the API's ids are: the breadcrumb trail skips such a
// segment rather than printing it as a crumb.
const GRANT_ID = '0c5e7a1d-4b2f-4e8a-9d31-6f2a8b47c905';
const GRANT_TITLE = 'Assistance to Firefighters Grant (AFG)';
const LINE_ID = 'line-tic';
const LINE_NAME = 'Thermal imaging cameras';
const PR_ID = '7d4b9e02-58c1-4a6f-b3e9-1f0c62a8d417';
const TITLE = 'Thermal imaging camera, Engine 2';
const VENDOR = 'Valley Fire Equipment';
const WHY = 'Engine 2 is the only engine without a camera. The quote is from the state contract.';
const AMOUNT = '9400.00';
const OVER_WARNING = `Budget line “${LINE_NAME}” would be $1,150.00 over its $18,000.00 budget.`;

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const dayAgo = (n: number) => daysAgo(n).slice(0, 10);

/** What `GET /finance/grant-lines` sends: open grants only, names only. */
const GRANT_LINES = [
  {
    grantId: GRANT_ID,
    grantTitle: GRANT_TITLE,
    lines: [
      { id: LINE_ID, name: LINE_NAME, category: 'equipment' },
      { id: 'line-scba', name: 'SCBA cylinders', category: 'equipment' },
      { id: 'line-ff1', name: 'Firefighter I course', category: 'training' },
    ],
  },
  {
    grantId: 'e2e-app-3',
    grantTitle: 'State Volunteer Fire Assistance',
    lines: [{ id: 'line-wildland', name: 'Wildland hose and nozzles', category: 'equipment' }],
  },
];

// --- The member's purchase request -------------------------------------------

interface Request {
  exists: boolean;
  status: 'draft' | 'pending_approval' | 'approved';
  body: Record<string, unknown>;
}

const pr: Request = { exists: false, status: 'draft', body: {} };
const writes: { method: string; body: Record<string, unknown> }[] = [];

const step = (status: 'pending' | 'approved') => ({
  id: `${PR_ID}-step`,
  chainId: 'chain-purchases',
  stepId: 'chain-purchases-1',
  entityType: 'purchase_request',
  entityId: PR_ID,
  status,
  stepName: 'Chief approval',
  stepOrder: 1,
  assigneeLabel: 'Fire Chief',
  canAct: false,
  requiresOverride: false,
  createdAt: daysAgo(0),
  ...(status === 'approved' ? { actedAt: daysAgo(0) } : {}),
});

const prWire = () => ({
  id: PR_ID,
  organizationId: 'e2e-org',
  requestNumber: 'PR-2026-0047',
  fiscalYearId: FY,
  budgetId: null,
  fundCampaignId: null,
  requestedBy: MEMBER.id,
  title: TITLE,
  description: WHY,
  vendor: VENDOR,
  estimatedAmount: AMOUNT,
  priority: 'medium',
  ...pr.body,
  status: pr.status,
  grantBudgetItemId: LINE_ID,
  grantTitle: GRANT_TITLE,
  grantLineName: LINE_NAME,
  createdAt: daysAgo(0),
  updatedAt: daysAgo(0),
  approvalSteps: pr.status === 'draft' ? [] : [step(pr.status === 'approved' ? 'approved' : 'pending')],
});

const OLDER = {
  id: 'pr-hose',
  organizationId: 'e2e-org',
  requestNumber: 'PR-2026-0039',
  fiscalYearId: FY,
  budgetId: 'e2e-budget-1',
  requestedBy: MEMBER.id,
  title: 'Hose testing and repair',
  vendor: 'Northeast Hose Co.',
  estimatedAmount: '2350.00',
  status: 'paid',
  priority: 'medium',
  createdAt: daysAgo(40),
  updatedAt: daysAgo(30),
  approvalSteps: [],
};

// --- The chief's approvals queue ----------------------------------------------

let overRequestWaiting = false;
let overRequestApproved = false;
const approvals: { stepRecordId: string; body: unknown }[] = [];

const pendingRow = (fields: Record<string, unknown>) => ({
  entityType: 'purchase_request',
  stepName: 'Chief approval',
  stepOrder: 1,
  approverType: 'position',
  assigneeLabel: 'Fire Chief',
  canAct: true,
  requiresOverride: false,
  grantWarnings: [],
  ...fields,
});

const pending = () => [
  ...(overRequestWaiting && !overRequestApproved
    ? [
        pendingRow({
          stepRecordId: 'pr-mounts-step',
          entityId: 'pr-mounts',
          entityTitle: 'Camera mounts and spare batteries',
          entityAmount: '2150.00',
          requesterName: 'Riya Patel',
          submittedAt: daysAgo(0),
          grantWarnings: [OVER_WARNING],
        }),
      ]
    : []),
  ...(pr.status === 'pending_approval'
    ? [
        pendingRow({
          stepRecordId: `${PR_ID}-step`,
          entityId: PR_ID,
          entityTitle: TITLE,
          entityAmount: AMOUNT,
          requesterName: 'Jordan Lee',
          submittedAt: daysAgo(0),
        }),
      ]
    : []),
  pendingRow({
    stepRecordId: 'pr-bay-step',
    entityId: 'pr-bay',
    entityTitle: 'Station 1 bay door repair',
    entityAmount: '1275.00',
    requesterName: 'Taylor Brooks',
    submittedAt: daysAgo(2),
  }),
];

// --- The grant -----------------------------------------------------------------

const line = (id: string, category: string, description: string, budgeted: number, spent: number, committed = 0) => ({
  id,
  applicationId: GRANT_ID,
  category,
  description,
  amountBudgeted: budgeted.toFixed(2),
  amountSpent: spent.toFixed(2),
  amountCommitted: committed.toFixed(2),
  amountRemaining: (budgeted - spent - committed).toFixed(2),
  federalShare: null,
  localMatch: null,
  notes: null,
  sortOrder: 0,
  overspentBy: null,
  createdAt: '2026-05-01T15:00:00Z',
  updatedAt: daysAgo(0),
});

const expenditure = (
  id: string,
  budgetItemId: string,
  description: string,
  vendor: string,
  amount: string,
  date: string,
  finance: { number: string; documentId: string } | null
) => ({
  id,
  applicationId: GRANT_ID,
  budgetItemId,
  description,
  amount,
  expenditureDate: date,
  vendor,
  invoiceNumber: null,
  receiptUrl: null,
  paymentMethod: null,
  approvedBy: null,
  approvalDate: null,
  notes: null,
  createdBy: TEST_USER.id,
  createdAt: `${date}T15:00:00Z`,
  updatedAt: `${date}T15:00:00Z`,
  source: finance ? 'finance' : 'manual',
  financeEntityType: finance ? 'purchase_request' : null,
  financeEntityId: finance?.documentId ?? null,
  financeDocumentId: finance?.documentId ?? null,
  financeDocumentNumber: finance?.number ?? null,
});

const grantWire = () => ({
  id: GRANT_ID,
  opportunityId: 'e2e-opp-afg',
  grantProgramName: GRANT_TITLE,
  grantAgency: 'FEMA',
  applicationStatus: 'active',
  amountRequested: '52000.00',
  amountAwarded: '48000.00',
  matchAmount: '2400.00',
  matchSource: 'General fund',
  applicationDeadline: '2026-02-14',
  submittedDate: '2026-02-10',
  awardDate: '2026-06-02',
  grantStartDate: '2026-07-01',
  grantEndDate: '2027-06-30',
  projectDescription: 'Thermal imaging cameras, SCBA cylinders and Firefighter I training.',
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
  createdBy: TEST_USER.id,
  createdAt: '2026-01-20T15:00:00Z',
  updatedAt: daysAgo(0),
  organizationId: 'e2e-org',
  budgetItems: [
    line(LINE_ID, 'equipment', LINE_NAME, 18000, 7600, pr.status === 'approved' ? Number(AMOUNT) : 0),
    { ...line('line-scba', 'equipment', 'SCBA cylinders', 24000, 11250), sortOrder: 1 },
    { ...line('line-ff1', 'training', 'Firefighter I course', 6000, 1250), sortOrder: 2 },
  ],
  expenditures: [
    expenditure('exp-1', LINE_ID, 'Thermal imaging camera, Engine 1', VENDOR, '7600.00', dayAgo(26), {
      number: 'PR-2026-0038',
      documentId: 'a1e93c58-0f7d-4c2b-8e64-35b9d2f1c7a0',
    }),
    expenditure('exp-2', 'line-scba', 'SCBA cylinders (10)', 'MSA Safety', '11250.00', dayAgo(61), {
      number: 'PR-2026-0031',
      documentId: 'e58f0b37-9a2c-4d61-b7f8-0c4e1a9d6b23',
    }),
    expenditure(
      'exp-3',
      'line-ff1',
      'Firefighter I course fee',
      'County Fire Training Council',
      '1250.00',
      dayAgo(90),
      null
    ),
  ],
  complianceTasks: [],
  grantNotes: [],
  allowedNextStatuses: ['reporting', 'closed'],
  totalExpended: '20100.00',
  overspentBy: null,
});

// --- Routes --------------------------------------------------------------------

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockScreens(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, who));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, GRANT_LINES));
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) =>
    json(route, {
      chainName: 'Purchases',
      manual: false,
      secondApproverRequired: false,
      steps: [
        {
          name: 'Chief approval',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Fire Chief',
          autoApproved: false,
        },
      ],
    })
  );
  await page.route('**/api/v1/finance/purchase-requests**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    if (path === '/api/v1/finance/purchase-requests') {
      if (method === 'GET') return json(route, pr.exists ? [prWire(), OLDER] : [OLDER]);
      if (method === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        writes.push({ method, body });
        pr.exists = true;
        pr.body = body;
        return json(route, prWire(), 201);
      }
    }
    if (path === `/api/v1/finance/purchase-requests/${PR_ID}`) {
      if (method === 'GET') return json(route, prWire());
      if (method === 'PUT') {
        const body = req.postDataJSON() as Record<string, unknown>;
        writes.push({ method, body });
        pr.body = { ...pr.body, ...body };
        return json(route, prWire());
      }
    }
    if (path === `/api/v1/finance/purchase-requests/${PR_ID}/submit` && method === 'POST') {
      pr.status = 'pending_approval';
      return json(route, prWire());
    }
    return route.fallback();
  });
  await page.route('**/api/v1/finance/approvals/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/v1/finance/approvals/pending') return json(route, pending());
    if (path === '/api/v1/finance/approvals/unrouted') return json(route, []);
    const match = /^\/api\/v1\/finance\/approvals\/([^/]+)\/approve$/.exec(path);
    if (match && req.method() === 'POST') {
      approvals.push({ stepRecordId: match[1] ?? '', body: req.postDataJSON() as unknown });
      if (match[1] === `${PR_ID}-step`) pr.status = 'approved';
      if (match[1] === 'pr-mounts-step') overRequestApproved = true;
      return json(route, { ...step('approved'), canAct: true });
    }
    return route.fallback();
  });
  await page.route(`**/api/v1/grants/applications/${GRANT_ID}`, (route) => json(route, grantWire()));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-23-grant-finance', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  await mockScreens(page);
  await page.goto('/finance/purchase-requests');

  const main = page.getByRole('main');
  const grantSelect = main.locator('#pr-grantBudgetItemId');
  const lineSelect = main.locator('#pr-grantBudgetItemId-line');
  await expect(main.getByRole('link', { name: 'New Purchase Request' }).first()).toBeVisible();
  await settle(page);

  await recordShots(page, '04-chief-23-grant-finance', async (shot) => {
    await shot('form', async () => {
      await tap(page, main.getByRole('link', { name: 'New Purchase Request' }).first());
      await expect(main.getByRole('heading', { name: 'New Purchase Request' })).toBeVisible();
      await settle(page);
      await tap(page, main.locator('#pr-title'));
      await main.locator('#pr-title').pressSequentially(TITLE, { delay: 35 });
      await tap(page, main.locator('#pr-description'));
      await main.locator('#pr-description').pressSequentially(WHY, { delay: 12 });
      await tap(page, main.locator('#pr-vendor'));
      await main.locator('#pr-vendor').pressSequentially(VENDOR, { delay: 30 });
      await tap(page, main.locator('#pr-estimatedAmount'));
      await main.locator('#pr-estimatedAmount').fill('');
      await main.locator('#pr-estimatedAmount').pressSequentially('9400', { delay: 60 });
    });

    await shot('grant', async () => {
      await centre(page, grantSelect);
      await expect(grantSelect.locator('option')).toHaveText([
        'Not paid from a grant',
        GRANT_TITLE,
        'State Volunteer Fire Assistance',
      ]);
      await choose(page, grantSelect, GRANT_ID);
      await expect(lineSelect).toBeVisible();
    });

    await shot('line', async () => {
      await expect(main.locator('#pr-budgetId')).toBeVisible();
      await choose(page, lineSelect, LINE_ID);
      await expect(lineSelect.locator('option:checked')).toHaveText(`${LINE_NAME} (Equipment)`);
      await expect(main.locator('#pr-budgetId')).toHaveCount(0);
      await page.waitForTimeout(1200);
    });

    await shot('names', async () => {
      await centre(page, main.getByRole('heading', { name: 'Who will approve this' }));
      await expect(main.getByText('Draft saved at', { exact: false })).toBeVisible({ timeout: 10_000 });
      // The draft was created before the grant was picked, so the grant line
      // arrives on an update, beside an explicit null for the budget line and
      // the fund it replaces.
      expect(writes[0]).toMatchObject({ method: 'POST', body: { title: TITLE, fiscalYearId: FY } });
      expect(writes[0]?.body).not.toHaveProperty('grantBudgetItemId');
      expect(writes.at(-1)).toMatchObject({
        method: 'PUT',
        body: { grantBudgetItemId: LINE_ID, budgetId: null, fundCampaignId: null },
      });
    });

    await shot(
      'submit',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Save draft' }));
        await expect(main.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();
        await settle(page);
        await expect(main.getByText(`${GRANT_TITLE} — ${LINE_NAME}`)).toBeVisible();
        await tap(page, main.getByRole('button', { name: 'Submit for Approval' }));
        await expect(page.getByText('Purchase request submitted for approval')).toBeVisible();
        expect(pr.status).toBe('pending_approval');
        expect(pr.body).toMatchObject({
          title: TITLE,
          estimatedAmount: AMOUNT,
          vendor: VENDOR,
          grantBudgetItemId: LINE_ID,
        });
        await page.waitForTimeout(1500);
      },
      async () => {
        who = CHIEF;
        await page.goto('/finance/approvals');
        await expect(main.getByRole('heading', { name: 'Finance Administration', level: 1 })).toBeVisible();
        await expect(main.getByRole('link', { name: TITLE })).toBeVisible();
        await settle(page);
      }
    );

    await shot(
      'approve',
      async () => {
        await page.waitForTimeout(1200);
        await tap(page, main.getByRole('button', { name: `Approve ${TITLE}` }));
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByRole('heading', { name: 'Approve request' })).toBeVisible();
        await page.waitForTimeout(1500);
        await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
        await expect(dialog).toBeHidden();
        await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
        expect(approvals.at(-1)?.stepRecordId).toBe(`${PR_ID}-step`);
        await expect(main.getByRole('link', { name: TITLE })).toBeHidden();
        await page.waitForTimeout(1000);
      },
      async () => {
        await page.goto(`/grants/applications/${GRANT_ID}`);
        await expect(main.getByRole('heading', { name: GRANT_TITLE })).toBeVisible();
        await tap(page, main.getByRole('button', { name: 'Budget', exact: true }));
        await expect(main.getByText('Approved in Finance, not yet paid')).toBeVisible();
        await settle(page);
      }
    );

    await shot('budget', async () => {
      const card = main.locator('.card').filter({ hasText: 'Approved in Finance, not yet paid' });
      await expect(card).toContainText('$9,400.00');
      await page.waitForTimeout(1500);
      const row = main.getByRole('row').filter({ hasText: LINE_NAME });
      await centre(page, row);
    });

    await shot('spent', async () => {
      await centre(page, main.getByRole('button', { name: 'Expenditures', exact: true }));
      await tap(page, main.getByRole('button', { name: 'Expenditures', exact: true }));
      const row = main.getByRole('row').filter({ hasText: 'Thermal imaging camera, Engine 1' });
      await expect(row).toContainText('Finance');
      await expect(row.getByRole('link', { name: 'PR-2026-0038' })).toHaveAttribute(
        'href',
        '/finance/purchase-requests/a1e93c58-0f7d-4c2b-8e64-35b9d2f1c7a0'
      );
      await settle(page);
      await centre(page, row);
    });

    await shot(
      'trail',
      async () => {
        await page.waitForTimeout(500);
      },
      async () => {
        overRequestWaiting = true;
        await page.goto('/finance/approvals');
        await expect(main.getByRole('link', { name: 'Camera mounts and spare batteries' })).toBeVisible();
        await settle(page);
      }
    );

    await shot('over', async () => {
      const notice = main.getByText("Over a grant's budget. It can still be approved and paid.");
      await expect(notice).toBeVisible();
      await expect(main.getByText(OVER_WARNING)).toBeVisible();
      await centre(page, notice);
    });

    await shot('call', async () => {
      await tap(page, main.getByRole('button', { name: 'Approve Camera mounts and spare batteries' }));
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: 'Approve request' })).toBeVisible();
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
      await expect(dialog).toBeHidden();
      expect(approvals.at(-1)?.stepRecordId).toBe('pr-mounts-step');
      await expect(main.getByRole('link', { name: 'Camera mounts and spare batteries' })).toBeHidden();
      await settle(page);
    });
  });
});
