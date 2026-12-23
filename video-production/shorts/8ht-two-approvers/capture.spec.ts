import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8HT — "Large Requests Need Two Approvers", on a phone.
 *
 * The Treasurer (finance.view, finance.approve, finance.configure_approvals,
 * finance.request) reads the department's rule on Finance › Settings ›
 * Approval Chains: the card "Second approver for large requests" says
 * requests of $1,000.00 or more need two different approvers, and, without
 * settings.manage, that only a settings administrator can change it. On the
 * Approvals screen, under "Waiting for a decision on their own page", a
 * $2,400 purchase request no chain applies to is opened and approved
 * (ManualApprovalPanel: Approve, then the "Approve request" dialog). It stays
 * Pending Approval: the panel says it needs a second approval, the Treasurer
 * is told they gave the first and is offered Deny but no Approve. Signed in
 * again as the Chief (finance.view, finance.approve, finance.request), the
 * same request is listed as needing "A second approver"; the Chief opens it
 * and approves, and it reads Approved.
 *
 * The stand-in server applies FinanceService.manual_approve: the request must
 * be waiting for approval with no pending step; assert_different_person
 * refuses its requester; anyone in _approvers_so_far is refused with its own
 * message; then _finalize_approval, where _held_for_second_approver holds a
 * request at or over threshold_for(purchase_request) until two different
 * people have approved it (no office named), recording first_approved_by.
 * The detail's awaiting_second_approval follows is_awaiting_second_approval,
 * and the unrouted listing follows get_unrouted_approvals.
 *
 * Asserted: exactly two writes, both POSTs to the manual approve endpoint
 * with the body {} (no note), the first made by the Treasurer, the second by
 * the Chief; no GET is left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const PR_ID = 'c0000000-0000-4000-8000-000000000024';
const REQUESTER = { id: 'u-dwhitlock', first_name: 'Dana', last_name: 'Whitlock' };
const TREASURER_PERMISSIONS = ['finance.view', 'finance.approve', 'finance.configure_approvals', 'finance.request'];
const CHIEF = {
  id: 'u-mreyes',
  username: 'mreyes',
  email: 'mreyes@example.com',
  first_name: 'Morgan',
  last_name: 'Reyes',
  permissions: ['finance.view', 'finance.approve', 'finance.request'],
};
const THRESHOLD = 1000;
const AMOUNT = '2400.00';
const APPROVE_PATH = `/api/v1/finance/approvals/manual/purchase_request/${PR_ID}/approve`;

const state = {
  who: TEST_USER.id as string,
  status: 'pending_approval',
  firstApprovedBy: null as string | null,
  firstApprovedAt: null as string | null,
  approvedBy: null as string | null,
  approvedAt: null as string | null,
  posts: [] as { path: string; body: string | null; who: string }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return {
    year,
    now: zoned(today, 10, 0),
    created: zoned(zoneDay(-2), 15, 20).toISOString(),
    stamp: zoned(zoneDay(-200), 9, 0).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** PurchaseRequestResponse, as the detail endpoint builds it. */
function purchaseRequest(f: Fixtures) {
  return {
    id: PR_ID,
    organizationId: ORG,
    requestNumber: `PR-${f.year}-0057`,
    fiscalYearId: `fy-${f.year}`,
    budgetId: null,
    functionalClass: null,
    effectiveFunctionalClass: null,
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    fundShortfall: null,
    grantWarnings: [],
    coverBudgetId: null,
    coverBudgetName: null,
    grantPortion: null,
    coverPortion: null,
    coverApproval: null,
    requestedBy: REQUESTER.id,
    title: 'Thermal imaging camera for Engine 2',
    description: 'Replaces the camera that failed its annual check.',
    vendor: 'Example Fire Equipment Co.',
    estimatedAmount: AMOUNT,
    actualAmount: null,
    paidDifference: null,
    status: state.status,
    priority: 'high',
    approvedBy: state.approvedBy,
    approvedAt: state.approvedAt,
    firstApprovedBy: state.firstApprovedBy,
    firstApprovedAt: state.firstApprovedAt,
    // FinanceService.is_awaiting_second_approval: waiting, no step pending,
    // and a chain that has run or a first approval recorded.
    awaitingSecondApproval: state.status === 'pending_approval' && state.firstApprovedBy !== null,
    denialReason: null,
    orderedAt: null,
    receivedAt: null,
    paidAt: null,
    qbExportedAt: null,
    notes: null,
    receiptUrl: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    apparatusId: null,
    facilityId: null,
    reimbursementReportId: null,
    reimbursementReportNumber: null,
    reimbursementReportStatus: null,
    createdAt: f.created,
    updatedAt: f.created,
    approvalSteps: [],
  };
}

/** UnroutedApprovalResponse rows, as get_unrouted_approvals lists them. */
function unrouted(f: Fixtures) {
  if (state.status !== 'pending_approval') return [];
  return [
    {
      entityType: 'purchase_request',
      entityId: PR_ID,
      entityTitle: 'Thermal imaging camera for Engine 2',
      entityAmount: AMOUNT,
      requesterName: `${REQUESTER.first_name} ${REQUESTER.last_name}`,
      submittedAt: f.created,
      awaitingSecondApproval: state.firstApprovedBy !== null,
      firstApprovedBy: state.firstApprovedBy,
      lateLineCount: 0,
      awaitingLateAcknowledgement: false,
      fundShortfall: null,
      grantWarnings: [],
    },
  ];
}

const step = (id: string, order: number, name: string, slug: string) => ({
  id,
  chainId: 'ch-checks',
  stepOrder: order,
  name,
  stepType: 'approval',
  approverType: 'position',
  approverValue: slug,
  allowSelfApproval: false,
  required: true,
  createdAt: '2026-03-01T15:00:00Z',
});

// The department routes check requests through a chain; no chain covers
// purchase requests, so the camera is decided on its own page.
const CHAINS = [
  {
    id: 'ch-checks',
    organizationId: ORG,
    name: 'Check requests',
    appliesTo: 'check_request',
    isDefault: false,
    isActive: true,
    createdBy: TEST_USER.id,
    createdAt: '2026-03-01T15:00:00Z',
    updatedAt: '2026-03-01T15:00:00Z',
    steps: [step('st-check-treasurer', 1, 'Treasurer review', 'treasurer')],
  },
];

const COVERAGE = [
  {
    chainId: 'ch-checks',
    chainName: 'Check requests',
    chainIsActive: true,
    stepId: 'st-check-treasurer',
    stepName: 'Treasurer review',
    stepOrder: 1,
    approverType: 'position',
    approverValue: 'treasurer',
    assigneeLabel: 'Treasurer',
    eligibleActiveCount: 1,
    problem: null,
    pendingRequestCount: 0,
  },
];

/** FinanceSettingsResponse: one department figure every type follows. */
const SETTINGS = {
  dualApprovalThreshold: String(THRESHOLD),
  dualApprovalThresholds: ['purchase_request', 'check_request', 'expense_report', 'reimbursement_request'].map(
    (entityType) => ({ entityType, threshold: String(THRESHOLD), followsDefault: true })
  ),
  secondApproverPosition: null,
  secondApproverPositionName: null,
  substantiationMode: 'off',
  substantiationDays: 60,
  fundOverspendMode: 'warn',
  mileageRate: null,
  advanceReturnMethod: 'fixed_date',
};

/** FinanceService.manual_approve for this request, as the signed-in person. */
function manualApprove(): { status: number; detail?: string } {
  if (state.status !== 'pending_approval') {
    return { status: 409, detail: 'This purchase request is not waiting for approval' };
  }
  // assert_different_person: never the requester.
  if (state.who === REQUESTER.id) {
    return {
      status: 400,
      detail:
        'You cannot approve your own purchase request. Separation of duties requires a second person, so this must go to another authorized approver.',
    };
  }
  // _approvers_so_far: no chain, so only the first approval on the request.
  const people = new Set(state.firstApprovedBy ? [state.firstApprovedBy] : []);
  if (people.has(state.who)) {
    return {
      status: 400,
      detail: 'You have already approved this request. It needs a second approval from someone else.',
    };
  }
  const at = zoned(zoneDay(0), 10, state.firstApprovedBy ? 25 : 5).toISOString();
  // _held_for_second_approver: at or over the threshold, fewer than two people.
  people.add(state.who);
  if (Number(AMOUNT) >= THRESHOLD && people.size < 2) {
    if (!state.firstApprovedBy) {
      state.firstApprovedBy = state.who;
      state.firstApprovedAt = at;
    }
    return { status: 204 };
  }
  state.status = 'approved';
  state.approvedBy = state.who;
  state.approvedAt = at;
  return { status: 204 };
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance request that no route
  // below answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training', 'finance'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/finance/settings', (route) => json(route, SETTINGS));
  await page.route('**/api/v1/finance/budget-categories**', (route) => json(route, []));
  await page.route('**/api/v1/finance/approval-chains/approver-coverage**', (route) => json(route, COVERAGE));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) => json(route, CHAINS)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) =>
      json(route, [
        { id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer' },
        { id: 'r-chief', name: 'Fire Chief', slug: 'fire_chief' },
      ])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles/permissions',
    (route) => json(route, [{ name: 'finance.approve' }, { name: 'finance.manage' }])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) =>
      json(route, [
        { id: TEST_USER.id, username: TEST_USER.username, first_name: 'Alex', last_name: 'Tester', status: 'active' },
        {
          id: CHIEF.id,
          username: CHIEF.username,
          first_name: CHIEF.first_name,
          last_name: CHIEF.last_name,
          status: 'active',
        },
      ])
  );
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  await page.route('**/api/v1/finance/approvals/pending**', (route) => json(route, []));
  await page.route('**/api/v1/finance/cover-approvals/pending**', (route) => json(route, []));
  await page.route('**/api/v1/finance/approvals/unrouted**', (route) => json(route, unrouted(f)));
  await page.route(`**${APPROVE_PATH}`, (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    state.posts.push({ path: new URL(req.url()).pathname, body: req.postData(), who: state.who });
    const outcome = manualApprove();
    if (outcome.status === 204) return route.fulfill({ status: 204, body: '' });
    return json(route, { detail: outcome.detail }, outcome.status);
  });
  await page.route(
    (url) => url.pathname === `/api/v1/finance/purchase-requests/${PR_ID}`,
    (route) => (route.request().method() === 'GET' ? json(route, purchaseRequest(f)) : route.fallback())
  );
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ht-two-approvers', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  // Off camera, the request's page once, so the dev server has built its
  // code before the shots reach it.
  await page.goto(`/finance/purchase-requests/${PR_ID}`);
  await page.getByRole('main').getByRole('heading', { name: 'Approval Timeline' }).waitFor();
  await page.goto('/finance/settings/approval-chains');

  const main = page.getByRole('main');
  const card = main.getByRole('region', { name: 'Second approver for large requests' });
  await card.waitFor();
  await settle(page);

  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const approveDialog = page.getByRole('dialog', { name: 'Approve request' });
  const panelText = 'This request needs a second approval from someone who has not approved it yet.';
  const requestLink = main.getByRole('link', { name: 'Thermal imaging camera for Engine 2' });
  const statusBadge = (label: string) => main.getByText(label, { exact: true }).first();
  const seen = (loc: Locator) => loc.locator('visible=true').first();

  const approveTwice = async () => {
    const approve = main.getByRole('button', { name: 'Approve', exact: true });
    await centre(page, approve);
    await page.waitForTimeout(500);
    await tap(page, approve);
    await approveDialog.waitFor();
    await expect(approveDialog).toContainText('The request will be marked approved.');
    await page.waitForTimeout(900);
    await tap(page, approveDialog.getByRole('button', { name: 'Approve', exact: true }));
    await expect(toast).toHaveText('Approval recorded');
    await expect(approveDialog).toBeHidden();
  };

  await recordShots(page, '8ht-two-approvers', async (shot) => {
    await shot('hook', async () => {
      await expect(card.getByText('Requests of $1,000.00 or more need two different approvers.')).toBeVisible();
      await expect(
        card.getByText(
          'Only a settings administrator can change this, because it applies to the finance officers themselves.'
        )
      ).toBeVisible();
      await expect(card.getByText('Purchase requests: $1,000.00 or more (same as above)')).toBeVisible();
      await expect(
        card.getByText('Any finance approver other than the first may give the second approval.')
      ).toBeVisible();
      await page.waitForTimeout(600);
      await centre(page, card.getByRole('heading', { name: 'Second approver for large requests' }));
      await page.waitForTimeout(1200);
    });

    await shot('open', async () => {
      await goInApp(page, '/finance/approvals');
      const section = main.getByRole('region', { name: 'Waiting for a decision on their own page' });
      await section.waitFor();
      await expect(seen(section.getByText('An approver (no chain applies)'))).toBeVisible();
      await expect(seen(section.getByText('$2,400.00'))).toBeVisible();
      await centre(page, section);
      await page.waitForTimeout(1500);
      await tap(page, requestLink);
      await page.waitForURL(`**/finance/purchase-requests/${PR_ID}`);
      await main.getByRole('heading', { name: 'Thermal imaging camera for Engine 2' }).waitFor();
      await expect(statusBadge('Pending Approval')).toBeVisible();
      await expect(main.getByText('No approval chain applies to this request. Approve or deny it here.')).toBeVisible();
      await settle(page);
    });

    await shot('approve', async () => {
      await approveTwice();
      expect(state.posts).toEqual([{ path: APPROVE_PATH, body: '{}', who: TEST_USER.id }]);
    });

    await shot(
      'held',
      async () => {
        const held = main.getByText(panelText, { exact: true });
        await expect(held).toBeVisible();
        await expect(statusBadge('Pending Approval')).toBeVisible();
        await expect(
          main.getByText('You gave the first approval, so someone else has to give the second. You can still deny it.')
        ).toBeVisible();
        await expect(main.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
        await expect(main.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
        expect(state.status).toBe('pending_approval');
        expect(state.firstApprovedBy).toBe(TEST_USER.id);
        await centre(page, held);
        await page.waitForTimeout(1500);
      },
      async () => {
        // Off camera, after the still and the narration hold on the
        // Treasurer's page: the Chief signs in and opens Approvals afresh.
        state.who = CHIEF.id;
        await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, ...CHIEF }));
        await page.goto('/finance/approvals');
        await main.getByRole('region', { name: 'Waiting for a decision on their own page' }).waitFor();
        await settle(page);
      }
    );

    await shot('queue', async () => {
      const section = main.getByRole('region', { name: 'Waiting for a decision on their own page' });
      const needs = seen(section.getByText('A second approver', { exact: true }));
      await expect(needs).toBeVisible();
      await centre(page, section);
      await page.waitForTimeout(1500);
    });

    await shot('second', async () => {
      await tap(page, requestLink);
      await page.waitForURL(`**/finance/purchase-requests/${PR_ID}`);
      await expect(main.getByText(panelText, { exact: true })).toBeVisible();
      await expect(main.getByText(/You gave the first approval/)).toHaveCount(0);
      await settle(page);
      await approveTwice();
      expect(state.posts).toHaveLength(2);
      expect(state.posts[1]).toEqual({ path: APPROVE_PATH, body: '{}', who: CHIEF.id });
    });

    await shot('approved', async () => {
      await expect(statusBadge('Approved')).toBeVisible();
      await expect(main.getByText(panelText, { exact: true })).toHaveCount(0);
      await expect(main.getByText('Pending Approval', { exact: true })).toHaveCount(0);
      expect(state.status).toBe('approved');
      expect(state.approvedBy).toBe(CHIEF.id);
      await centre(page, main.getByRole('heading', { name: 'Thermal imaging camera for Engine 2' }));
      await page.waitForTimeout(3000);
    });
  });

  // The two approvals, and nothing else.
  expect(state.writes).toEqual([`POST ${APPROVE_PATH}`, `POST ${APPROVE_PATH}`]);
  expect([...state.unmocked]).toEqual([]);
});
