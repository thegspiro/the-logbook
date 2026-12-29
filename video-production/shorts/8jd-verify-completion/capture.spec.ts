import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8JD — "Verifying a Completion Claim", on a phone, as a finance
 * manager who is not the member.
 *
 * An approved reimbursement request for an invented hazardous materials
 * technician course (ReimbursementRequestDetailPage with
 * ReimbursementCompletionPanel and ReimbursementPayoutsPanel). The member
 * sent the completion claim last night: "Passed the course" Yes, "Final exam
 * score" 88 and "Certificate date", with the certificate attached under
 * that label as Completion proof. The type pays the school in two stages:
 * Deposit, 25%, once approved (already paid by check) and Balance, 75%, once
 * completion is verified. The finance manager reads the answers and the
 * proof, opens Send back to show What needs fixing and keeps the claim
 * (no write), then selects Verify claim: Completion reads Verified, the
 * Balance stage reads Ready to pay with Pay the vendor by check (not
 * pressed), and the request stays Approved.
 *
 * The stand-in server applies the backend's rules (_claimed, verify_completion
 * and return_completion in reimbursement_request_service.py, may_review_claim
 * and awaiting_verification in reimbursement_request_completion.py, _detail
 * and _payout_views in endpoints/reimbursement_requests.py, stage_state and
 * close_if_settled in reimbursement_request_payouts.py): a decision needs
 * finance.manage, a claim waiting, the claim number the page read (else "This
 * claim was sent again after you opened it. ..."), and a reviewer who is
 * neither the member nor the claim's author; a completion stage is ready only
 * once the claim is verified, and a vendor stage is offered to a finance
 * manager; the request is Paid only once every stage is paid.
 *
 * Asserted: exactly one write, POST .../completion/verify with exactly
 * {claimNumber: 1}; the labels, dialog, toast and stage states on screen; no
 * GET left unmocked. Every name, school and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const RR_ID = 'd0000000-0000-4000-8000-000000000131';
const CHECK_ID = 'd0000000-0000-4000-8000-000000000134';
const BASE = `/api/v1/finance/reimbursement-requests/${RR_ID}`;
const MANAGER = {
  id: 'u-dhollis',
  username: 'dhollis',
  email: 'dhollis@example.com',
  first_name: 'Dana',
  last_name: 'Hollis',
  permissions: ['finance.view', 'finance.manage', 'finance.request'],
};
const MEMBER = { id: 'u-rquinlan', name: 'Riley Quinlan' };
const TITLE = 'Hazardous materials technician course';
const QUESTIONS = [
  { label: 'Passed the course', kind: 'yes_no', required: true, proof_required: false },
  { label: 'Final exam score', kind: 'number', required: true, proof_required: false },
  { label: 'Certificate date', kind: 'date', required: true, proof_required: true },
];
const CERTIFICATE = 'hazmat-tech-certificate.pdf';

/** The capture day's fixtures, read inside the test (never at import). */
function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const ends = zoneDay(-9);
  return {
    now: zoned(today, 10, 0),
    verifiedAt: zoned(today, 10, 6).toISOString(),
    claimedAt: zoned(zoneDay(-1), 19, 40).toISOString(),
    proofAt: zoned(zoneDay(-1), 19, 37).toISOString(),
    stamp: zoned(zoneDay(-50), 9, 0).toISOString(),
    submittedAt: zoned(zoneDay(-49), 18, 25).toISOString(),
    approvedAt: zoned(zoneDay(-46), 8, 15).toISOString(),
    depositPaidAt: zoned(zoneDay(-40), 13, 0).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    number: `RR-${String(year)}-0012`,
    checkNumber: `CK-${String(year)}-0042`,
    starts: dayKey(zoneDay(-19)),
    ends: dayKey(ends),
    dueOn: dayKey(zoneDay(51)),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** formatCalendarDate: the stored day, read as a calendar day. */
const calendar = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

const state = {
  who: MANAGER.id as string,
  status: 'approved' as 'approved' | 'paid',
  completionState: 'claimed' as 'claimed' | 'verified' | null,
  claimNumber: 1,
  claimedBy: MEMBER.id,
  verifiedAt: null as string | null,
  verifiedBy: null as string | null,
  returnReason: null as string | null,
  updatedAt: '',
  writes: [] as string[],
  verifies: [] as unknown[],
  returns: [] as unknown[],
  unmocked: new Set<string>(),
};

const viewerManages = () => state.who === MANAGER.id;
/** awaiting_verification. */
const awaiting = () => state.status === 'approved' && state.completionState === 'claimed';
/** may_review_claim: neither the member the claim pays nor whoever sent it. */
const mayReview = () => state.who !== MEMBER.id && state.who !== state.claimedBy;

/** stage_state and _payout_views, for the viewer. */
function payouts(f: Fixtures) {
  const balanceReady = state.status === 'approved' && state.completionState === 'verified';
  return [
    {
      position: 1,
      label: 'Deposit',
      amount: '300.00',
      after: 'approval',
      payee: 'vendor',
      paidAt: f.depositPaidAt,
      state: 'paid',
      // _may_open: a check is named to a finance reader.
      paymentKind: 'check_request',
      paymentId: CHECK_ID,
      paymentNumber: f.checkNumber,
      paymentStatus: 'issued',
      canPayMember: false,
      canPayVendor: false,
    },
    {
      position: 2,
      label: 'Balance',
      amount: '900.00',
      after: 'completion',
      payee: 'vendor',
      paidAt: null,
      state: balanceReady ? 'ready' : 'awaiting_completion',
      paymentKind: null,
      paymentId: null,
      paymentNumber: null,
      paymentStatus: null,
      // Paid to the school: never the member's to claim.
      canPayMember: false,
      canPayVendor: balanceReady && viewerManages(),
    },
  ];
}

/** ReimbursementRequestResponse with _detail's fields, as the finance manager gets it. */
function detail(f: Fixtures) {
  return {
    id: RR_ID,
    organizationId: ORG,
    requestNumber: f.number,
    requestTypeId: 'rt-hazmat',
    requestTypeName: 'Certification course',
    fiscalYearId: f.fyId,
    fiscalYearName: f.fyName,
    requestedBy: MEMBER.id,
    requesterName: MEMBER.name,
    title: TITLE,
    description: 'Engine 3 needs a second hazmat technician on C shift.',
    vendor: 'Brightwater Regional Fire School',
    vendorIsPreferred: true,
    startDate: f.starts,
    endDate: f.ends,
    costLines: [
      { label: 'Tuition', amount: '1100.00' },
      { label: 'Course manual', amount: '100.00' },
    ],
    totalAmount: '1200.00',
    budgetId: 'bud-training',
    budgetName: 'Training & Certification',
    budgetHold: 'held',
    // outstanding_hold: the total less the stages paid.
    budgetAmountHeld: '900.00',
    budgetHeldAt: f.approvedAt,
    status: state.status,
    gateWarnings: [],
    submittedAt: f.submittedAt,
    approvedBy: 'u-training-officer',
    approvedAt: f.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    denialReason: null,
    completionState: state.completionState,
    completionAnswers: [
      { label: 'Passed the course', kind: 'yes_no', value: 'yes' },
      { label: 'Final exam score', kind: 'number', value: '88' },
      { label: 'Certificate date', kind: 'date', value: f.ends },
    ],
    completionClaimedAt: f.claimedAt,
    completionClaimedBy: state.claimedBy,
    completionClaimNumber: state.claimNumber,
    completionVerifiedAt: state.verifiedAt,
    completionVerifiedBy: state.verifiedBy,
    completionReturnReason: state.returnReason,
    completionDueOn: f.dueOn,
    completionDueExtendedAt: null,
    completionDueExtensionReason: null,
    expiredAt: null,
    createdAt: f.stamp,
    updatedAt: state.updatedAt,
    attachments: [
      {
        id: 'att-outline',
        label: 'Course outline',
        documentId: 'doc-att-outline',
        fileName: 'brightwater-hazmat-outline.pdf',
        fileUrl: `${BASE}/documents/att-outline`,
        uploadedBy: MEMBER.id,
        createdAt: f.submittedAt,
        forCompletion: false,
        canRemove: false,
      },
      {
        id: 'att-certificate',
        label: 'Certificate date',
        documentId: 'doc-att-certificate',
        fileName: CERTIFICATE,
        fileUrl: `${BASE}/documents/att-certificate`,
        uploadedBy: MEMBER.id,
        createdAt: f.proofAt,
        forCompletion: true,
        // _file_removable: completion proof only until the claim is sent.
        canRemove: false,
      },
    ],
    missingDocuments: [],
    retiredCostLines: [],
    missingCostLines: [],
    gateResults: [],
    otherRequestsThisYear: [],
    approvalSteps: [
      {
        id: 'asr-rr-12',
        chainId: 'ch-training',
        stepId: 'step-training-officer',
        entityType: 'reimbursement_request',
        entityId: RR_ID,
        status: 'approved',
        assignedTo: null,
        actedBy: 'u-training-officer',
        actedAt: f.approvedAt,
        notes: null,
        stepName: 'Training officer review',
        stepOrder: 1,
        createdAt: f.submittedAt,
        assigneeLabel: 'Training Officer position',
        canAct: false,
        requiresOverride: false,
      },
    ],
    awaitingSecondApproval: false,
    completionQuestions: QUESTIONS,
    // Not open to a claim (one is waiting or verified), so nothing is missing.
    missingProof: [],
    canClaim: false,
    canVerify: awaiting() && viewerManages() && mayReview(),
    // held_to_deadline: only before the first claim.
    canExtendDeadline: false,
    payouts: payouts(f),
    // _takes_files: a finance manager, while the request is open.
    canAttach: viewerManages() && state.status === 'approved',
    canEdit: false,
    canSubmit: false,
    // any_paid_or_paying: the Deposit stage is paid.
    canCancel: false,
  };
}

/** _claimed: the checks a verify or send-back passes before it decides. */
function refusal(body: { claimNumber?: unknown } | null): { status: number; detail: string } | null {
  if (!viewerManages()) return { status: 403, detail: 'Not authorized' };
  if (!awaiting()) return { status: 400, detail: 'This request has no completion claim waiting' };
  if (body?.claimNumber !== state.claimNumber) {
    return {
      status: 400,
      detail: 'This claim was sent again after you opened it. Reload the request and review the new claim',
    };
  }
  if (!mayReview()) return { status: 400, detail: 'Someone else must review a completion claim you made' };
  return null;
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance GET that no route below
  // answered would otherwise get the signIn fixtures.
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

  await page.route(
    (url) => url.pathname.startsWith(BASE),
    (route) => {
      const req = route.request();
      const sub = new URL(req.url()).pathname.slice(BASE.length);
      const method = req.method();
      if (sub === '' && method === 'GET') return json(route, detail(f));

      if (sub === '/completion/verify' && method === 'POST') {
        const body = req.postDataJSON() as { claimNumber?: unknown } | null;
        state.verifies.push(body);
        const refused = refusal(body);
        if (refused) return json(route, { detail: refused.detail }, refused.status);
        state.completionState = 'verified';
        state.verifiedAt = f.verifiedAt;
        state.verifiedBy = state.who;
        state.updatedAt = f.verifiedAt;
        // close_if_settled: Paid only once every stage is paid.
        if (payouts(f).every((p) => p.paidAt !== null)) state.status = 'paid';
        return json(route, detail(f));
      }

      if (sub === '/completion/return' && method === 'POST') {
        const body = req.postDataJSON() as { claimNumber?: unknown; reason?: unknown } | null;
        state.returns.push(body);
        const refused = refusal(body);
        if (refused) return json(route, { detail: refused.detail }, refused.status);
        const reason = String(body?.reason ?? '').trim();
        if (!reason) return json(route, { detail: 'reason' }, 422);
        state.completionState = null;
        state.returnReason = reason;
        state.updatedAt = f.verifiedAt;
        return json(route, detail(f));
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jd-verify-completion', async ({ page }) => {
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
  state.updatedAt = f.claimedAt;
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MANAGER.permissions });
  await mock(page, f);
  await page.unroute('**/api/v1/auth/me');
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, ...MANAGER }));
  await page.goto(`/finance/reimbursement-requests/${RR_ID}`);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const completion = main.locator('section', { has: page.getByRole('heading', { name: 'Completion', exact: true }) });
  const files = main.locator('section[aria-labelledby="rr-files-heading"]');
  const payoutsCard = main.locator('section', { has: page.getByRole('heading', { name: 'Payouts', exact: true }) });
  const stage = (label: string) => payoutsCard.locator('li', { hasText: label });
  const badge = main.locator('span.rounded-full', { hasText: /^(Approved|Paid)$/ }).first();
  const verify = completion.getByRole('button', { name: 'Verify claim' });
  const sendBack = completion.getByRole('button', { name: 'Send back' });
  const waiting = completion.getByText(/^Claimed .+; waiting for the finance office to verify it\.$/);
  const verified = completion.getByText(/^Verified .+\.$/);

  await main.getByRole('heading', { name: TITLE }).waitFor();
  await settle(page);

  await recordShots(page, '8jd-verify-completion', async (shot) => {
    await shot('hook', async () => {
      await expect(badge).toHaveText('Approved');
      await expect(main.getByText(`${f.number} · Certification course`, { exact: true })).toBeVisible();
      await expect(main.getByText(MEMBER.name, { exact: true })).toBeVisible();
      await page.waitForTimeout(1800);
    });

    await shot('answers', async () => {
      await centre(page, completion.getByRole('heading', { name: 'Completion', exact: true }));
      await expect(waiting).toBeVisible();
      // The deadline is met once the claim is sent, so it is not shown.
      await expect(completion.getByText(/^Send the completion claim by/)).toHaveCount(0);
      await expect(completion.locator('dl > div')).toHaveText([
        'Passed the courseYes',
        'Final exam score88',
        `Certificate date${calendar(f.ends)}`,
      ]);
      await expect(verify).toBeVisible();
      await expect(sendBack).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('proof', async () => {
      const proof = files.locator('li', { hasText: CERTIFICATE });
      await centre(page, proof);
      await expect(proof).toContainText(`Certificate date · ${CERTIFICATE}`);
      await expect(proof).toContainText('Completion proof');
      await expect(proof.getByRole('button', { name: 'Download Certificate date' })).toBeVisible();
      // Sent with the claim, the proof stays.
      await expect(proof.getByRole('button', { name: 'Remove Certificate date' })).toHaveCount(0);
      await expect(files.locator('li', { hasText: 'Course outline' })).not.toContainText('Completion proof');
      await page.waitForTimeout(1200);
    });

    await shot('sendback', async () => {
      await centre(page, sendBack);
      await page.waitForTimeout(400);
      await tap(page, sendBack);
      const dialog = page.getByRole('dialog', { name: 'Send this claim back?' });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText('The member is emailed the reason and can fix their answers or proof, then claim again.', {
          exact: true,
        })
      ).toBeVisible();
      await expect(dialog.getByLabel('What needs fixing')).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Send back' })).toBeVisible();
      await page.waitForTimeout(2600);
      await tap(page, dialog.getByRole('button', { name: 'Keep it' }));
      await expect(dialog).toHaveCount(0);
      await expect(waiting).toBeVisible();
    });

    await shot('verify', async () => {
      await centre(page, verify);
      await page.waitForTimeout(500);
      await tap(page, verify);
      await expect(toast.filter({ hasText: 'Completion verified' })).toBeVisible();
      expect(state.verifies).toEqual([{ claimNumber: 1 }]);
      await expect(verified).toBeVisible();
      await expect(verify).toHaveCount(0);
      await expect(sendBack).toHaveCount(0);
      await expect(waiting).toHaveCount(0);
      await centre(page, verified);
    });

    await shot('paid', async () => {
      await page.waitForTimeout(1400);
      const balance = stage('Balance');
      await centre(page, balance);
      await expect(balance).toContainText('Once completion is verified, to the vendor');
      await expect(balance).toContainText('Ready to pay');
      await expect(balance.getByRole('button', { name: 'Pay the vendor by check' })).toBeVisible();
      await expect(balance.getByRole('button', { name: 'Claim this payment' })).toHaveCount(0);
      await expect(stage('Deposit')).toContainText('Once approved, to the vendor');
      await expect(stage('Deposit')).toContainText('Paid');
      await expect(stage('Deposit')).toContainText(f.checkNumber);
      await page.waitForTimeout(3000);
      // close_if_settled: the balance is unpaid, so the request stays Approved.
      await centre(page, main.getByRole('heading', { name: TITLE }));
      await expect(badge).toHaveText('Approved');
      await page.waitForTimeout(1200);
    });
  });

  // The verify, and nothing else: Send back was opened and kept.
  expect(state.writes).toEqual([`POST ${BASE}/completion/verify`]);
  expect(state.returns).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
