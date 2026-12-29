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
 * Short 8JA — "Approving a Reimbursement Request", on a phone, as an
 * invented officer holding only finance.approve, then briefly as the member.
 *
 * The officer holds the Training Officer position, which the one step of the
 * department's chain for reimbursement requests ("Training officer review")
 * names. Finance › Approvals (ApprovalsPage) lists the member's pending
 * request for an invented rope rescue technician course under the Rescue
 * course type 8IY sets up (no eligibility limits, Default chain, a 60-day
 * completion window and a 50/50 Enrollment / Certification payout plan).
 * The officer opens it (ReimbursementRequestDetailPage), reads its costs,
 * reason, files and the member's other request this budget year, and
 * approves the step with a note through ApprovalStepActions and
 * ApprovalDecisionDialog. The reloaded page reads Approved, with the total
 * held on its budget line and the step Approved with the note. Off camera
 * the member signs in; their page shows the completion deadline and the two
 * payout stages.
 *
 * There is no way to change an amount while deciding: an approver approves
 * or denies (with a reason) the step as submitted.
 *
 * The stand-in server applies the backend's rules: who reads the request
 * (_readable_request: its member, or anyone a step names); the step flags
 * (canAct for the named approver only); approve_step (a pending step on a
 * pending request, the current step, named approver, not the requester,
 * notes stored as given); _finalize_approval for a reimbursement request
 * (approved_by/at, hold_on_approval on an active year's line with room,
 * set_out_payouts from the type's plan, set_due_on = end date + window)
 * below the department's second-approver threshold; the pending list
 * (get_pending_approvals: title, total, requester, step, the request's
 * created_at as submittedAt); and _detail / _payout_views / stage_state for
 * each viewer.
 *
 * Asserted: exactly one write, POST /finance/approvals/{step}/approve with
 * exactly {notes}; the dialog's wording; the toast; the page before and
 * after; the member's view; no GET left unmocked. Every name, school and
 * amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const RR_ID = 'd0000000-0000-4000-8000-000000000121';
const OTHER_ID = 'd0000000-0000-4000-8000-000000000104';
const STEP_RECORD = 'asr-rr-121-1';
const MEMBER_PERMISSIONS = ['finance.request'];
const OFFICER = {
  id: 'u-rhale',
  username: 'rhale',
  email: 'rhale@example.com',
  first_name: 'Robin',
  last_name: 'Hale',
  permissions: ['finance.approve'],
};
const MEMBER_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const TITLE = 'Rope rescue technician course';
const NOTE = 'Approved. Book the first class that has room.';
const QUESTIONS = [
  { label: 'Passed the course', kind: 'yes_no', required: true, proof_required: false },
  { label: 'Certificate date', kind: 'date', required: true, proof_required: true },
];
const WINDOW_DAYS = 60;
const PLAN = [
  { label: 'Enrollment', share: 50, after: 'approval', payee: 'vendor' },
  { label: 'Certification', share: 50, after: 'completion', payee: 'member' },
];
const TOTAL = 1150;
// The line's room before this request, and the department's second-approver
// threshold, which this request is under.
const LINE_AVAILABLE = 6400;
const DUAL_APPROVAL_THRESHOLD = 2500;

/** The capture day's fixtures, read inside the test (never at import). */
function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  // A July–June budget year holding the capture day.
  const fyStart = today.getUTCMonth() >= 6 ? year : year - 1;
  const ends = zoneDay(25);
  const due = new Date(ends);
  due.setUTCDate(due.getUTCDate() + WINDOW_DAYS);
  return {
    now: zoned(today, 9, 30),
    approvedAt: zoned(today, 9, 32).toISOString(),
    created: zoned(zoneDay(-3), 18, 5).toISOString(),
    submittedAt: zoned(zoneDay(-3), 18, 20).toISOString(),
    otherSubmitted: zoned(zoneDay(-70), 20, 0).toISOString(),
    fyId: `fy-${String(fyStart)}`,
    fyName: `FY ${String(fyStart)}-${String(fyStart + 1)}`,
    number: `RR-${String(year)}-0012`,
    otherNumber: `RR-${String(year)}-0004`,
    starts: dayKey(zoneDay(22)),
    ends: dayKey(ends),
    dueOn: dayKey(due),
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

const money = (n: number) => n.toFixed(2);

const state = {
  who: OFFICER.id as string,
  status: 'pending_approval' as 'pending_approval' | 'approved',
  step: {
    status: 'pending' as 'pending' | 'approved',
    actedBy: null as string | null,
    actedAt: null as string | null,
    notes: null as string | null,
  },
  approvedBy: null as string | null,
  approvedAt: null as string | null,
  heldAt: null as string | null,
  dueOn: null as string | null,
  payouts: [] as { position: number; label: string; amount: string; after: string; payee: string }[],
  updatedAt: '',
  writes: [] as string[],
  approvals: [] as unknown[],
  unmocked: new Set<string>(),
};

const isMember = () => state.who === TEST_USER.id;
/** step_actor_flags: the step names the Training Officer position, which only the officer holds. */
const named = () => state.who === OFFICER.id;

/** stage_state and _payout_views: an active year, the total held, no claim yet. */
function payouts() {
  if (state.status !== 'approved') return [];
  return state.payouts.map((p) => ({
    ...p,
    paidAt: null,
    state: p.after === 'approval' ? 'ready' : 'awaiting_completion',
    paymentKind: null,
    paymentId: null,
    paymentNumber: null,
    paymentStatus: null,
    // Paid to the vendor by a finance manager; neither viewer is one.
    canPayMember: false,
    canPayVendor: false,
  }));
}

/** ReimbursementRequestResponse with _detail's fields, as the viewer gets it. */
function detail(f: Fixtures) {
  const approved = state.status === 'approved';
  // may_change: the member themselves (a finance manager too, but neither viewer is one).
  const mayChange = isMember();
  const claimable = approved;
  return {
    id: RR_ID,
    organizationId: ORG,
    requestNumber: f.number,
    requestTypeId: 'rt-rescue',
    requestTypeName: 'Rescue course',
    fiscalYearId: f.fyId,
    fiscalYearName: f.fyName,
    requestedBy: TEST_USER.id,
    requesterName: MEMBER_NAME,
    title: TITLE,
    description:
      'Station 3 is the rope rescue company for the quarry district, and B shift has no certified rope technician.',
    vendor: 'Ridgeline Rescue Academy',
    // The Rescue course type lists no preferred vendors.
    vendorIsPreferred: false,
    startDate: f.starts,
    endDate: f.ends,
    costLines: [
      { label: 'Tuition', amount: '1050.00' },
      { label: 'Books', amount: '100.00' },
    ],
    totalAmount: money(TOTAL),
    budgetId: 'bud-training',
    budgetName: 'Training & Certification',
    budgetHold: approved && state.heldAt ? 'held' : null,
    budgetAmountHeld: approved && state.heldAt ? money(TOTAL) : null,
    budgetHeldAt: state.heldAt,
    status: state.status,
    gateWarnings: [],
    submittedAt: f.submittedAt,
    approvedBy: state.approvedBy,
    approvedAt: state.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    denialReason: null,
    completionState: null,
    completionAnswers: [],
    completionClaimedAt: null,
    completionClaimedBy: null,
    completionClaimNumber: 0,
    completionVerifiedAt: null,
    completionVerifiedBy: null,
    completionReturnReason: null,
    completionDueOn: state.dueOn,
    completionDueExtendedAt: null,
    completionDueExtensionReason: null,
    expiredAt: null,
    createdAt: f.created,
    updatedAt: state.updatedAt,
    attachments: [
      {
        id: 'att-syllabus',
        label: 'Course syllabus',
        documentId: 'doc-att-syllabus',
        fileName: 'ridgeline-rope-tech-syllabus.pdf',
        fileUrl: `/api/v1/finance/reimbursement-requests/${RR_ID}/documents/att-syllabus`,
        uploadedBy: TEST_USER.id,
        createdAt: f.created,
        forCompletion: false,
        // _file_removable: a submitted request keeps the files it was decided on.
        canRemove: false,
      },
    ],
    missingDocuments: [],
    retiredCostLines: [],
    missingCostLines: [],
    gateResults: [],
    otherRequestsThisYear: [
      {
        id: OTHER_ID,
        requestNumber: f.otherNumber,
        requestTypeName: 'EMT school',
        title: 'EMT refresher course',
        totalAmount: '400.00',
        status: 'paid',
        submittedAt: f.otherSubmitted,
      },
    ],
    approvalSteps: [
      {
        id: STEP_RECORD,
        chainId: 'ch-reimbursements',
        stepId: 'step-training-officer',
        entityType: 'reimbursement_request',
        entityId: RR_ID,
        status: state.step.status,
        assignedTo: null,
        actedBy: state.step.actedBy,
        actedAt: state.step.actedAt,
        notes: state.step.notes,
        stepName: 'Training officer review',
        stepOrder: 1,
        createdAt: f.submittedAt,
        assigneeLabel: 'Training Officer position',
        canAct: state.step.status === 'pending' && named(),
        requiresOverride: false,
      },
    ],
    awaitingSecondApproval: false,
    completionQuestions: QUESTIONS,
    // missing_proof, while it can be claimed: no proof is attached yet.
    missingProof: claimable ? ['Certificate date'] : [],
    // may_send_claim: always for the member.
    canClaim: claimable && mayChange,
    canVerify: false,
    // held_to_deadline and _manages: neither viewer manages finance.
    canExtendDeadline: false,
    payouts: payouts(),
    // _takes_files for the member: pending, or approved with no claim sent.
    canAttach: mayChange,
    canEdit: false,
    canSubmit: false,
    // OPEN_STATUSES and may_change, nothing paid.
    canCancel: mayChange,
  };
}

/** get_pending_approvals for the officer: the step that names them, while it waits. */
function pendingList(f: Fixtures) {
  if (state.who !== OFFICER.id || state.step.status !== 'pending' || state.status !== 'pending_approval') return [];
  return [
    {
      stepRecordId: STEP_RECORD,
      entityType: 'reimbursement_request',
      entityId: RR_ID,
      entityTitle: TITLE,
      entityAmount: money(TOTAL),
      requesterName: MEMBER_NAME,
      stepName: 'Training officer review',
      stepOrder: 1,
      // The query selects the request's created_at.
      submittedAt: f.created,
      approverType: 'position',
      approverValue: 'training_officer',
      assigneeLabel: 'Training Officer position',
      canAct: true,
      requiresOverride: false,
      lateLineCount: 0,
      fundShortfall: null,
      grantWarnings: [],
      emailDelivery: null,
      emailStatusAt: null,
      emailLinkVersion: 0,
      canResendEmail: false,
    },
  ];
}

/** approve_step, then _finalize_approval for a reimbursement request. */
function approve(f: Fixtures, body: { notes?: unknown } | null): { status: number; detail?: string } {
  if (!named()) return { status: 403, detail: 'Only the approver this step names can act on it.' };
  if (state.step.status !== 'pending') return { status: 400, detail: 'This step is not pending approval' };
  if (state.status !== 'pending_approval') {
    return { status: 400, detail: 'This reimbursement request is no longer awaiting approval' };
  }
  if (state.who === TEST_USER.id)
    return {
      status: 400,
      detail:
        'You cannot approve your own reimbursement request. Separation of duties requires a second person, so this must go to another authorized approver.',
    };
  const notes = typeof body?.notes === 'string' ? body.notes : null;
  state.step = { status: 'approved', actedBy: state.who, actedAt: f.approvedAt, notes };
  // The chain's one step is done. Under the second-approver threshold, so it is final.
  if (TOTAL >= DUAL_APPROVAL_THRESHOLD) return { status: 200 };
  // hold_on_approval: an active year's line, refused without room.
  if (TOTAL > LINE_AVAILABLE) return { status: 409, detail: 'Training & Certification does not have enough left' };
  state.status = 'approved';
  state.approvedBy = state.who;
  state.approvedAt = f.approvedAt;
  state.heldAt = f.approvedAt;
  state.dueOn = f.dueOn;
  state.payouts = PLAN.map((stage, i) => ({
    position: i + 1,
    label: stage.label,
    amount: money((TOTAL * stage.share) / 100),
    after: stage.after,
    payee: stage.payee,
  }));
  state.updatedAt = f.approvedAt;
  return { status: 200 };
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
  await page.route('**/api/v1/finance/approvals/unrouted', (route) => json(route, []));
  await page.route('**/api/v1/finance/cover-approvals/pending', (route) => json(route, []));
  await page.route('**/api/v1/finance/approvals/pending*', (route) => {
    // require_permission("finance.approve").
    if (state.who !== OFFICER.id) return json(route, { detail: 'Not authorized' }, 403);
    return json(route, pendingList(f));
  });
  await page.route(`**/api/v1/finance/approvals/${STEP_RECORD}/approve`, (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    const body = req.postDataJSON() as { notes?: unknown } | null;
    state.approvals.push(body);
    const result = approve(f, body);
    if (result.status !== 200) return json(route, { detail: result.detail }, result.status);
    return json(route, { ...detail(f).approvalSteps[0], canAct: false });
  });
  await page.route(
    (url) => url.pathname === `/api/v1/finance/reimbursement-requests/${RR_ID}`,
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      // _readable_request: the member's own, or one a step names the viewer on.
      if (!isMember() && !named()) return json(route, { detail: 'Reimbursement request not found' }, 404);
      return json(route, detail(f));
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ja-decide-reimbursement', async ({ page }) => {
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
  state.updatedAt = f.submittedAt;
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: OFFICER.permissions });
  await mock(page, f);
  const signInAs = async (user: Record<string, unknown>) => {
    await page.unroute('**/api/v1/auth/me');
    await page.route('**/api/v1/auth/me', (route) => json(route, user));
  };
  await signInAs({ ...TEST_USER, ...OFFICER });
  await page.goto('/finance/approvals');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const row = main.locator('tr', { has: page.getByRole('link', { name: TITLE }) });
  const heading = main.getByRole('heading', { name: TITLE });
  const badge = main.locator('h1 + span.rounded-full');
  const timeline = main.locator('.card', { has: page.getByRole('heading', { name: 'Approval Timeline' }) });
  const stepBox = timeline.locator('.split-row');
  const files = main.locator('section[aria-labelledby="rr-files-heading"]');
  const others = main.locator('section[aria-labelledby="rr-others-heading"]');
  const completion = main.locator('section', { has: page.getByRole('heading', { name: 'Completion', exact: true }) });
  const payoutsCard = main.locator('section', { has: page.getByRole('heading', { name: 'Payouts', exact: true }) });
  const stage = (label: string) => payoutsCard.locator('li', { hasText: label });
  const detailItem = (label: string) =>
    main.locator('div', { has: page.locator('> p', { hasText: new RegExp(`^${label}$`) }) }).last();
  const deadline = `Send the completion claim by ${calendar(f.dueOn)}, or the approval lapses.`;

  await main.getByRole('heading', { name: 'Approvals', exact: true }).waitFor();
  await row.waitFor();
  await settle(page);

  await recordShots(page, '8ja-decide-reimbursement', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText('Requests waiting on you.', { exact: true })).toBeVisible();
      await expect(row).toContainText('Reimbursement request');
      await expect(row).toContainText(MEMBER_NAME);
      await expect(row).toContainText('$1,150.00');
      await expect(row).toContainText('Training officer review');
      await expect(row).toContainText('Training Officer position');
      await expect(row.getByRole('button', { name: `Approve ${TITLE}` })).toBeVisible();
      await page.waitForTimeout(2600);
      await tap(page, row.getByRole('link', { name: TITLE }));
      await heading.waitFor();
      await settle(page);
    });

    await shot('read', async () => {
      await expect(badge).toHaveText('Pending approval');
      await expect(main.getByText(`${f.number} · Rescue course`, { exact: true })).toBeVisible();
      await expect(detailItem('Total')).toContainText('$1,150.00');
      await expect(detailItem('Requested by')).toContainText(MEMBER_NAME);
      await expect(detailItem('Vendor or school')).toContainText('Ridgeline Rescue Academy');
      await expect(detailItem('Starts')).toContainText(calendar(f.starts));
      await expect(detailItem('Ends')).toContainText(calendar(f.ends));
      // Nothing is held until it is approved.
      await expect(main.getByText(/is held on this line/)).toHaveCount(0);
      // The approver is not the member: no Edit, no Cancel.
      await expect(main.getByRole('button', { name: 'Cancel Request' })).toHaveCount(0);
      await page.waitForTimeout(1200);
      const costs = main.getByRole('heading', { name: 'Costs', exact: true });
      await centre(page, costs);
      await expect(main.locator('li', { hasText: 'Tuition' })).toContainText('$1,050.00');
      await expect(main.locator('li', { hasText: 'Books' })).toContainText('$100.00');
      await page.waitForTimeout(1200);
      await centre(page, main.getByRole('heading', { name: 'Why it is needed', exact: true }));
    });

    await shot('context', async () => {
      await expect(files.locator('li')).toHaveText([/Course syllabus · ridgeline-rope-tech-syllabus\.pdf/]);
      await expect(files.getByRole('button', { name: 'Download Course syllabus' })).toBeVisible();
      await expect(files.getByRole('button', { name: /^Remove / })).toHaveCount(0);
      await expect(files.getByText('Attach a file')).toHaveCount(0);
      await centre(page, files);
      await page.waitForTimeout(1800);
      await expect(others.getByRole('heading')).toHaveText(`${MEMBER_NAME}'s other requests in ${f.fyName}`);
      await expect(others.locator('li')).toHaveText([
        `EMT refresher course · ${f.otherNumber} · EMT school$400.00Paid`,
      ]);
      await centre(page, others);
    });

    await shot('approve', async () => {
      await expect(stepBox).toContainText('Waiting on Training Officer position.');
      await expect(stepBox).toContainText('You can approve or deny this step.');
      await expect(stepBox.getByRole('button', { name: 'Deny' })).toBeVisible();
      await centre(page, stepBox);
      await page.waitForTimeout(700);
      await tap(page, stepBox.getByRole('button', { name: 'Approve' }));
      const dialog = page.getByRole('dialog', { name: 'Approve request' });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(
        `Approve ${TITLE} (${f.number}) at the Training officer review step. If more steps follow, the request moves to the next one.`
      );
      await expect(dialog).toContainText('Shown on the request’s approval timeline.');
      const notes = dialog.getByLabel('Notes (optional)');
      await tap(page, notes);
      await notes.pressSequentially(NOTE, { delay: 30 });
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
      await expect(toast.filter({ hasText: 'Approved' })).toBeVisible();
      expect(state.approvals).toEqual([{ notes: NOTE }]);
      await expect(dialog).toHaveCount(0);
      await expect(badge).toHaveText('Approved');
    });

    await shot(
      'result',
      async () => {
        await expect(stepBox).toHaveCount(0);
        const step = timeline.locator('li', { hasText: 'Training officer review' });
        await expect(step).toContainText('Approved');
        await expect(step).toContainText(NOTE);
        await centre(page, step);
        await page.waitForTimeout(1500);
        await centre(page, heading);
        await expect(main.getByText('$1,150.00 is held on this line.', { exact: true })).toBeVisible();
        await expect(detailItem('Approved')).toBeVisible();
        await page.waitForTimeout(500);
      },
      async () => {
        // Off camera, after the officer's hold: the member signs in.
        state.who = TEST_USER.id;
        await signInAs({ ...TEST_USER, permissions: MEMBER_PERMISSIONS });
        await page.goto(`/finance/reimbursement-requests/${RR_ID}`);
        await heading.waitFor();
        await expect(completion.getByText(deadline, { exact: true })).toBeVisible();
        await settle(page);
        await centre(page, payoutsCard);
      }
    );

    await shot('member', async () => {
      await expect(badge).toHaveText('Approved');
      await expect(main.getByRole('button', { name: 'Cancel Request' })).toBeVisible();
      await expect(stage('Enrollment')).toContainText('$575.00');
      await expect(stage('Enrollment')).toContainText('Once approved, to the vendor');
      await expect(stage('Enrollment')).toContainText('Ready to pay');
      await expect(stage('Certification')).toContainText('$575.00');
      await expect(stage('Certification')).toContainText('Once completion is verified, to the member');
      await expect(stage('Certification')).toContainText('Waits for the verified completion claim');
      // Enrollment is paid to the vendor by a finance manager: the member is offered no button.
      await expect(payoutsCard.getByRole('button')).toHaveCount(0);
      await page.waitForTimeout(2800);
      const due = completion.getByText(deadline, { exact: true });
      await centre(page, due);
      await expect(completion.getByRole('button', { name: 'Send completion claim' })).toBeVisible();
      await page.waitForTimeout(500);
    });
  });

  // The one approval, and nothing else.
  expect(state.writes).toEqual([`POST /api/v1/finance/approvals/${STEP_RECORD}/approve`]);
  expect([...state.unmocked]).toEqual([]);
});
