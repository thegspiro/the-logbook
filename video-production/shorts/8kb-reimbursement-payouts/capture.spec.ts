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
 * Short 8KB — "Getting Paid on a Reimbursement Request", on a phone, as a
 * member holding only finance.request, then as a finance manager.
 *
 * The member (the E2E fixture's Alex Tester) reads the Payouts section
 * (ReimbursementPayoutsPanel on ReimbursementRequestDetailPage) of three of
 * their requests, all invented:
 *
 * - RR-<year>-0011, an approved paramedic program at the invented Lakeshore
 *   Paramedic Academy, whose type pays in four stages: Deposit, 10%, once
 *   approved, to the vendor (paid by check); Books, 10%, once approved, to
 *   the member (their own draft expense report under way); Tuition, 60%,
 *   once approved, to the vendor (ready); Certification, 20%, once
 *   completion is verified, to the member (waiting for the claim).
 * - RR-<next year>-0003, approved against next year's draft fiscal year: its
 *   type sets no plan, so its one default stage, Payment, waits for that
 *   year to start.
 * - RR-<year>-0004, lapsed: its Enrollment stage was paid before it lapsed
 *   and stays Paid; its Certification stage is Not payable.
 *
 * Off camera a finance manager (the invented Dana Whitfield) signs in on the
 * first request and taps Pay the vendor by check on Tuition. The app opens
 * the draft check request it raised; back on the request, Tuition is Being
 * paid with that check request's number. Off camera again the check is
 * issued (by another finance manager, as issue_check requires), and the
 * stage reads Paid with the date.
 *
 * The stand-in server applies the backend's rules (stage_amounts,
 * stage_state, assert_payable, pays_vendor, live_payment_for and
 * outstanding_hold in reimbursement_request_payouts.py; _stage and
 * pay_stage_to_vendor in reimbursement_request_service.py; _payout_views and
 * _may_open in endpoints/reimbursement_requests.py): a stage is Paid once
 * paid, Not payable on a request no longer approved, Being paid while a live
 * report or check pays it, Waits for its fiscal year to start while that
 * year is a draft, Waits for the verified completion claim when paid on
 * completion and the claim is not verified, else Ready to pay; only the
 * member is offered Claim this payment and only a finance manager Pay the
 * vendor by check, on a ready stage paid to the vendor of a request naming
 * one; a report's number is named to its submitter and finance managers, a
 * check's to its requester and finance readers. The check is raised to the
 * request's vendor for the stage's amount on the request's line, with the
 * memo and purpose the service writes.
 *
 * Asserted: exactly one write — POST .../payouts/3/check-request with no
 * query and no body, by the finance manager — and nothing else; the stage
 * labels, amounts, timings, payees and states for each viewer; the buttons
 * each is offered; the toast; the check request's payee, amount, purpose and
 * memo; no GET left unmocked. Every name, school and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const A_ID = 'd0000000-0000-4000-8000-000000000111';
const B_ID = 'd0000000-0000-4000-8000-000000000112';
const C_ID = 'd0000000-0000-4000-8000-000000000113';
const NEW_CHECK_ID = 'c0000000-0000-4000-8000-000000000134';
const DEPOSIT_CHECK_ID = 'c0000000-0000-4000-8000-000000000121';
const BOOKS_REPORT_ID = 'e0000000-0000-4000-8000-000000000142';
const HAZMAT_CHECK_ID = 'c0000000-0000-4000-8000-000000000108';
const LINE = 'bud-training';
const MEMBER_PERMISSIONS = ['finance.request'];
const MANAGER = {
  id: 'u-dwhitfield',
  username: 'dwhitfield',
  email: 'dwhitfield@example.com',
  first_name: 'Dana',
  last_name: 'Whitfield',
  permissions: ['finance.view', 'finance.manage', 'finance.request'],
};
const MEMBER_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const payPath = (id: string, position: number) =>
  `/api/v1/finance/reimbursement-requests/${id}/payouts/${String(position)}/check-request`;

/** The capture day's fixtures, read inside the test (never at import). */
function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return {
    year,
    now: zoned(today, 10, 0),
    issuedAt: zoned(today, 11, 15).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    nextFyId: `fy-${String(year + 1)}`,
    nextFyName: `FY ${String(year + 1)}`,
    aNumber: `RR-${String(year)}-0011`,
    bNumber: `RR-${String(year + 1)}-0003`,
    cNumber: `RR-${String(year)}-0004`,
    newCheckNumber: `CK-${String(year)}-0034`,
    depositCheckNumber: `CK-${String(year)}-0029`,
    booksReportNumber: `ER-${String(year)}-0042`,
    hazmatCheckNumber: `CK-${String(year)}-0017`,
    // A: the program started a month ago and runs for five more.
    aCreated: zoned(zoneDay(-47), 18, 5).toISOString(),
    aSubmitted: zoned(zoneDay(-46), 20, 10).toISOString(),
    aApproved: zoned(zoneDay(-41), 9, 30).toISOString(),
    aStarts: dayKey(zoneDay(-30)),
    aEnds: dayKey(zoneDay(150)),
    aDue: dayKey(zoneDay(210)),
    depositPaid: zoned(zoneDay(-34), 14, 0).toISOString(),
    depositCheckCreated: zoned(zoneDay(-38), 11, 0).toISOString(),
    booksReportCreated: zoned(zoneDay(-2), 19, 40).toISOString(),
    newCheckCreated: zoned(today, 10, 1).toISOString(),
    // B: next year's course, approved against its draft year.
    bCreated: zoned(zoneDay(-12), 17, 0).toISOString(),
    bSubmitted: zoned(zoneDay(-12), 17, 20).toISOString(),
    bApproved: zoned(zoneDay(-6), 8, 45).toISOString(),
    bStarts: `${String(year + 1)}-03-06`,
    bEnds: `${String(year + 1)}-04-24`,
    bDue: `${String(year + 1)}-06-23`,
    // C: a course that ended four months ago; no claim was sent by its day.
    cCreated: zoned(zoneDay(-190), 16, 0).toISOString(),
    cSubmitted: zoned(zoneDay(-190), 16, 30).toISOString(),
    cApproved: zoned(zoneDay(-186), 9, 10).toISOString(),
    cStarts: dayKey(zoneDay(-150)),
    cEnds: dayKey(zoneDay(-120)),
    cDue: dayKey(zoneDay(-60)),
    cExpired: zoned(zoneDay(-59), 6, 0).toISOString(),
    enrollmentPaid: zoned(zoneDay(-180), 13, 0).toISOString(),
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
/** formatDate: an instant, as a numeric day in the capture's zone. */
const shownDay = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: ZONE });

type After = 'approval' | 'completion';
type Payee = 'member' | 'vendor' | 'either';
interface PlanStage {
  label: string;
  share: string;
  after: After;
  payee: Payee;
}
/** A report or check paying a stage (payments_by_stage). */
interface Payment {
  kind: 'expense_report' | 'check_request';
  id: string;
  number: string;
  status: string;
  owner: string;
}
interface Stage {
  position: number;
  label: string;
  amount: string;
  after: After;
  payee: Payee;
  paidAt: string | null;
  payment: Payment | null;
}
interface Stored {
  id: string;
  number: string;
  typeName: string;
  title: string;
  description: string;
  vendor: string | null;
  fyId: string;
  fyName: string;
  yearStarted: boolean;
  yearLocked: boolean;
  status: 'approved' | 'expired' | 'paid';
  totalAmount: string;
  costLines: { label: string; amount: string }[];
  budgetHeldAt: string | null;
  completionState: null | 'claimed' | 'verified';
  completionDueOn: string;
  startDate: string;
  endDate: string;
  created: string;
  submitted: string;
  approved: string;
  expiredAt: string | null;
  questions: { label: string; kind: string; required: boolean; proof_required: boolean }[];
  stages: Stage[];
}

/** stage_amounts: each share to the cent, the last stage taking what rounding leaves. */
function stageAmounts(total: string, shares: string[]): string[] {
  const cents = Math.round(Number(total) * 100);
  const amounts = shares.slice(0, -1).map((s) => Math.round((cents * Number(s)) / 100));
  amounts.push(cents - amounts.reduce((a, b) => a + b, 0));
  return amounts.map((c) => (c / 100).toFixed(2));
}

/** set_out_payouts: the type's plan, or the one default stage when it sets none. */
function setOut(total: string, plan: PlanStage[]): Stage[] {
  const stages = plan.length > 0 ? plan : [{ label: 'Payment', share: '100.00', after: 'completion', payee: 'either' }];
  const amounts = stageAmounts(
    total,
    stages.map((s) => s.share)
  );
  return stages.map((s, i) => ({
    position: i + 1,
    label: s.label,
    amount: amounts[i] ?? '0.00',
    after: s.after as After,
    payee: s.payee as Payee,
    paidAt: null,
    payment: null,
  }));
}

const state = {
  who: TEST_USER.id as string,
  requests: [] as Stored[],
  checks: [] as {
    id: string;
    number: string;
    requestedBy: string;
    payeeName: string;
    amount: string;
    memo: string;
    purpose: string;
    budgetId: string;
    fiscalYearId: string;
    status: string;
    created: string;
    checkNumber: string | null;
    checkDate: string | null;
  }[],
  posts: [] as { path: string; query: Record<string, string>; body: string | null; who: string }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const viewerManages = () => state.who === MANAGER.id;

function seed(f: Fixtures) {
  const a: Stored = {
    id: A_ID,
    number: f.aNumber,
    typeName: 'Paramedic program',
    title: 'Paramedic program, spring cohort',
    description: 'Engine 3 needs a second paramedic on C shift.',
    vendor: 'Lakeshore Paramedic Academy',
    fyId: f.fyId,
    fyName: f.fyName,
    yearStarted: true,
    yearLocked: false,
    status: 'approved',
    totalAmount: '4800.00',
    costLines: [
      { label: 'Tuition', amount: '4200.00' },
      { label: 'Books', amount: '350.00' },
      { label: 'Fees', amount: '250.00' },
    ],
    budgetHeldAt: f.aApproved,
    completionState: null,
    completionDueOn: f.aDue,
    startDate: f.aStarts,
    endDate: f.aEnds,
    created: f.aCreated,
    submitted: f.aSubmitted,
    approved: f.aApproved,
    expiredAt: null,
    questions: [{ label: 'Passed the course', kind: 'yes_no', required: true, proof_required: false }],
    stages: setOut('4800.00', [
      { label: 'Deposit', share: '10', after: 'approval', payee: 'vendor' },
      { label: 'Books', share: '10', after: 'approval', payee: 'member' },
      { label: 'Tuition', share: '60', after: 'approval', payee: 'vendor' },
      { label: 'Certification', share: '20', after: 'completion', payee: 'member' },
    ]),
  };
  const [deposit, books] = a.stages;
  if (!deposit || !books) throw new Error('stages not set out');
  deposit.paidAt = f.depositPaid;
  deposit.payment = {
    kind: 'check_request',
    id: DEPOSIT_CHECK_ID,
    number: f.depositCheckNumber,
    status: 'issued',
    owner: MANAGER.id,
  };
  books.payment = {
    kind: 'expense_report',
    id: BOOKS_REPORT_ID,
    number: f.booksReportNumber,
    status: 'draft',
    owner: TEST_USER.id,
  };

  const b: Stored = {
    id: B_ID,
    number: f.bNumber,
    typeName: 'Officer course',
    title: 'Fire Officer I course',
    description: 'Required before the lieutenant promotional exam.',
    vendor: 'Example County Fire Academy',
    fyId: f.nextFyId,
    fyName: f.nextFyName,
    yearStarted: false,
    yearLocked: false,
    status: 'approved',
    totalAmount: '1150.00',
    costLines: [{ label: 'Tuition', amount: '1150.00' }],
    budgetHeldAt: null,
    completionState: null,
    completionDueOn: f.bDue,
    startDate: f.bStarts,
    endDate: f.bEnds,
    created: f.bCreated,
    submitted: f.bSubmitted,
    approved: f.bApproved,
    expiredAt: null,
    questions: [],
    stages: setOut('1150.00', []),
  };

  const c: Stored = {
    id: C_ID,
    number: f.cNumber,
    typeName: 'Hazmat course',
    title: 'Hazardous materials technician course',
    description: 'Station 1 hosts the regional hazmat trailer.',
    vendor: 'Example Hazmat Institute',
    fyId: f.fyId,
    fyName: f.fyName,
    yearStarted: true,
    yearLocked: false,
    status: 'expired',
    totalAmount: '1600.00',
    costLines: [{ label: 'Tuition', amount: '1600.00' }],
    budgetHeldAt: null,
    completionState: null,
    completionDueOn: f.cDue,
    startDate: f.cStarts,
    endDate: f.cEnds,
    created: f.cCreated,
    submitted: f.cSubmitted,
    approved: f.cApproved,
    expiredAt: f.cExpired,
    questions: [],
    stages: setOut('1600.00', [
      { label: 'Enrollment', share: '50', after: 'approval', payee: 'vendor' },
      { label: 'Certification', share: '50', after: 'completion', payee: 'member' },
    ]),
  };
  const [enrollment] = c.stages;
  if (!enrollment) throw new Error('stages not set out');
  enrollment.paidAt = f.enrollmentPaid;
  enrollment.payment = {
    kind: 'check_request',
    id: HAZMAT_CHECK_ID,
    number: f.hazmatCheckNumber,
    status: 'issued',
    owner: MANAGER.id,
  };
  state.requests = [a, b, c];
}

/** A live report or check pays it (LIVE_REPORT_STATUSES, LIVE_CHECK_STATUSES). */
const linked = (s: Stage) =>
  s.payment !== null &&
  ['draft', 'submitted', 'pending_approval', 'approved', 'paid', 'issued'].includes(s.payment.status);

/** stage_state. */
function stageState(r: Stored, s: Stage): string {
  if (s.paidAt !== null) return 'paid';
  if (r.status !== 'approved') return 'closed';
  if (linked(s)) return 'in_progress';
  if (!r.yearStarted || r.budgetHeldAt === null) return 'awaiting_budget';
  if (s.after === 'completion' && r.completionState !== 'verified') return 'awaiting_completion';
  return 'ready';
}

/** _may_open: a report to its submitter or a finance manager; a check to its requester or a finance reader. */
const mayOpen = (p: Payment) => p.owner === state.who || viewerManages();

/** _payout_views, for the viewer. */
function payouts(r: Stored) {
  const isMember = state.who === TEST_USER.id;
  const mayChange = isMember || viewerManages();
  return r.stages.map((s) => {
    const st = stageState(r, s);
    const shown = s.payment && mayOpen(s.payment) ? s.payment : null;
    const ready = st === 'ready' && mayChange;
    return {
      position: s.position,
      label: s.label,
      amount: s.amount,
      after: s.after,
      payee: s.payee,
      paidAt: s.paidAt,
      state: st,
      paymentKind: shown?.kind ?? null,
      paymentId: shown?.id ?? null,
      paymentNumber: shown?.number ?? null,
      paymentStatus: shown?.status ?? null,
      canPayMember: ready && isMember && (s.payee === 'member' || s.payee === 'either'),
      canPayVendor: ready && viewerManages() && Boolean(r.vendor) && (s.payee === 'vendor' || s.payee === 'either'),
    };
  });
}

/** outstanding_hold: the total less the stages paid. */
const outstanding = (r: Stored) =>
  Number(r.totalAmount) - r.stages.filter((s) => s.paidAt !== null).reduce((sum, s) => sum + Number(s.amount), 0);

/** any_paid_or_paying: a paid stage, or a submitted report or check paying one. */
const paidOrPaying = (r: Stored) =>
  r.stages.some((s) => s.paidAt !== null || (s.payment !== null && linked(s) && s.payment.status !== 'draft'));

/** _budget_hold. */
function budgetHold(r: Stored): 'held' | 'planned' | null {
  if (r.status !== 'approved') return null;
  if (r.budgetHeldAt !== null) return outstanding(r) > 0 ? 'held' : null;
  return r.yearStarted ? null : 'planned';
}

/** ReimbursementRequestResponse with _detail's fields, as the viewer gets it. */
function detail(r: Stored) {
  const mayChange = state.who === TEST_USER.id || viewerManages();
  const open = r.status === 'approved' && r.completionState === null;
  const hold = budgetHold(r);
  return {
    id: r.id,
    organizationId: ORG,
    requestNumber: r.number,
    requestTypeId: `rt-${r.typeName.toLowerCase().replace(/\s+/g, '-')}`,
    requestTypeName: r.typeName,
    fiscalYearId: r.fyId,
    fiscalYearName: r.fyName,
    requestedBy: TEST_USER.id,
    requesterName: MEMBER_NAME,
    title: r.title,
    description: r.description,
    vendor: r.vendor,
    vendorIsPreferred: false,
    startDate: r.startDate,
    endDate: r.endDate,
    costLines: r.costLines,
    totalAmount: r.totalAmount,
    budgetId: LINE,
    budgetName: 'Training & Certification',
    budgetHold: hold,
    budgetAmountHeld: hold === 'held' ? outstanding(r).toFixed(2) : null,
    budgetHeldAt: r.budgetHeldAt,
    status: r.status,
    gateWarnings: [],
    submittedAt: r.submitted,
    approvedBy: 'u-training-officer',
    approvedAt: r.approved,
    firstApprovedBy: null,
    firstApprovedAt: null,
    denialReason: null,
    completionState: r.completionState,
    completionAnswers: [],
    completionClaimedAt: null,
    completionClaimedBy: null,
    completionClaimNumber: 0,
    completionVerifiedAt: null,
    completionVerifiedBy: null,
    completionReturnReason: null,
    completionDueOn: r.completionDueOn,
    completionDueExtendedAt: null,
    completionDueExtensionReason: null,
    expiredAt: r.expiredAt,
    createdAt: r.created,
    updatedAt: r.expiredAt ?? r.approved,
    attachments: [],
    missingDocuments: [],
    retiredCostLines: [],
    missingCostLines: [],
    gateResults: [],
    otherRequestsThisYear: [],
    approvalSteps: [
      {
        id: `asr-${r.id.slice(-3)}`,
        chainId: 'ch-training',
        stepId: 'step-training-officer',
        entityType: 'reimbursement_request',
        entityId: r.id,
        status: 'approved',
        assignedTo: null,
        actedBy: 'u-training-officer',
        actedAt: r.approved,
        notes: null,
        stepName: 'Training officer review',
        stepOrder: 1,
        createdAt: r.submitted,
        assigneeLabel: 'Training Officer position',
        canAct: false,
        requiresOverride: false,
      },
    ],
    awaitingSecondApproval: false,
    completionQuestions: r.questions,
    // The deadline is months away (or, for the lapsed one, the request is
    // closed), so is_past_due never refuses here.
    missingProof: [],
    canClaim: open && mayChange,
    canVerify: false,
    // held_to_deadline, and never on your own request.
    canExtendDeadline: open && viewerManages() && state.who !== TEST_USER.id,
    payouts: payouts(r),
    // _takes_files: an approved request open to a claim takes completion proof.
    canAttach: mayChange && (viewerManages() ? r.status === 'approved' : open),
    canEdit: false,
    canSubmit: false,
    canCancel: r.status === 'approved' && mayChange && !paidOrPaying(r),
  };
}

/** The pay-to-vendor endpoint: finance.manage, then _stage and pay_stage_to_vendor. */
function payVendor(f: Fixtures, id: string, position: number): { status: number; body: unknown } {
  if (!viewerManages()) return { status: 403, body: { detail: 'Not authorized' } };
  const r = state.requests.find((x) => x.id === id);
  if (!r) return { status: 404, body: { detail: 'Reimbursement request not found' } };
  const s = r.stages.find((x) => x.position === position);
  if (!s) return { status: 404, body: { detail: 'Payout stage not found' } };
  // assert_payable
  if (s.paidAt !== null) return { status: 400, body: { detail: 'This payout stage is already paid.' } };
  if (r.status !== 'approved') {
    return { status: 400, body: { detail: 'Only an approved reimbursement request can be paid.' } };
  }
  if (!r.yearStarted || r.budgetHeldAt === null) {
    return {
      status: 400,
      body: {
        detail:
          'This request is planned against a fiscal year that has not started, so nothing is held to pay it from yet.',
      },
    };
  }
  if (s.after === 'completion' && r.completionState !== 'verified') {
    return { status: 400, body: { detail: `'${s.label}' is paid once the completion claim is verified.` } };
  }
  // require_year_accepts
  if (r.yearLocked)
    return { status: 400, body: { detail: `${r.fyName} is locked; its records can no longer change.` } };
  // live_payment_for
  if (linked(s)) return { status: 400, body: { detail: `${s.payment?.number ?? ''} is already paying '${s.label}'` } };
  if (s.payee === 'member') return { status: 400, body: { detail: `'${s.label}' is paid to the member` } };
  if (!r.vendor) return { status: 400, body: { detail: 'This request names no vendor to pay' } };
  state.checks.push({
    id: NEW_CHECK_ID,
    number: f.newCheckNumber,
    requestedBy: state.who,
    payeeName: r.vendor,
    amount: s.amount,
    memo: `${r.number} ${s.label}`,
    purpose: `Payout '${s.label}' of reimbursement request ${r.number}`,
    budgetId: LINE,
    fiscalYearId: r.fyId,
    status: 'draft',
    created: f.newCheckCreated,
    checkNumber: null,
    checkDate: null,
  });
  s.payment = {
    kind: 'check_request',
    id: NEW_CHECK_ID,
    number: f.newCheckNumber,
    status: 'draft',
    owner: state.who,
  };
  return { status: 200, body: { kind: 'check_request', id: NEW_CHECK_ID, number: f.newCheckNumber } };
}

/** CheckRequestResponse as the detail endpoint serves it. */
function checkRow(c: (typeof state.checks)[number]) {
  return {
    id: c.id,
    organizationId: ORG,
    requestNumber: c.number,
    requestedBy: c.requestedBy,
    fiscalYearId: c.fiscalYearId,
    budgetId: c.budgetId,
    functionalClass: null,
    effectiveFunctionalClass: 'program',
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
    isAdvance: false,
    raisedBy: null,
    raisedByName: null,
    advanceHolderName: null,
    canIssue: false,
    payeeName: c.payeeName,
    payeeAddress: null,
    amount: c.amount,
    memo: c.memo,
    purpose: c.purpose,
    status: c.status,
    approvedBy: null,
    approvedAt: null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    approveRefusal: null,
    denialReason: null,
    checkNumber: c.checkNumber,
    checkDate: c.checkDate,
    voidedAt: null,
    qbExportedAt: null,
    qbVoidExportedAt: null,
    expenseReportId: null,
    expenseReportNumber: null,
    notes: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    // check_request_needs_receipt: not an advance, not paying a report.
    receiptRequired: true,
    createdAt: c.created,
    updatedAt: c.created,
    approvalSteps: [],
  };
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
  // Never sent to QuickBooks: no posting to note.
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  // preview_request_route, for the new draft: the department's check-request chain.
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) =>
    json(route, {
      chainName: 'Check Requests',
      manual: false,
      steps: [
        {
          name: 'Treasurer Review',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Treasurer position',
          autoApproved: false,
        },
      ],
      secondApproverRequired: false,
    })
  );

  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance/reimbursement-requests/'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const rest = url.pathname.slice('/api/v1/finance/reimbursement-requests/'.length).split('/');
      const [id = '', ...sub] = rest;
      const r = state.requests.find((x) => x.id === id);
      if (sub.length === 0 && req.method() === 'GET') {
        return r ? json(route, detail(r)) : json(route, { detail: 'Reimbursement request not found' }, 404);
      }
      if (sub[0] === 'payouts' && sub[2] === 'check-request' && sub.length === 3 && req.method() === 'POST') {
        state.posts.push({
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          body: req.postData(),
          who: state.who,
        });
        const out = payVendor(f, id, Number(sub[1]));
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );

  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance/check-requests/'),
    (route) => {
      const req = route.request();
      const rest = new URL(req.url()).pathname.slice('/api/v1/finance/check-requests/'.length).split('/');
      const [id = ''] = rest;
      const c = state.checks.find((x) => x.id === id);
      // get_check_request: its requester, or a finance reader.
      if (rest.length === 1 && req.method() === 'GET') {
        return c && (viewerManages() || c.requestedBy === state.who)
          ? json(route, checkRow(c))
          : json(route, { detail: 'Check request not found' }, 404);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kb-reimbursement-payouts', async ({ page }) => {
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
  seed(f);
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page, f);
  const signInAs = async (user: Record<string, unknown>) => {
    await page.unroute('**/api/v1/auth/me');
    await page.route('**/api/v1/auth/me', (route) => json(route, user));
  };
  await signInAs({ ...TEST_USER, permissions: MEMBER_PERMISSIONS });

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const payoutsCard = main.locator('section', { has: page.getByRole('heading', { name: 'Payouts', exact: true }) });
  const stage = (label: string) => payoutsCard.locator('li', { hasText: label });
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) }).first();
  const open = async (id: string, title: string) => {
    await page.goto(`/finance/reimbursement-requests/${id}`);
    await main.getByRole('heading', { name: title, level: 1 }).waitFor();
    await payoutsCard.waitFor();
    await settle(page);
  };
  // Off camera, the router's own navigation: no reload, so the cut costs
  // the video no seconds of a frozen frame.
  const go = async (path: string, title: string) => {
    await page.evaluate((to) => {
      window.history.pushState(null, '', to);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
    await main.getByRole('heading', { name: title, level: 1 }).waitFor();
    await page.waitForTimeout(250);
  };
  const jump = async (target: ReturnType<typeof stage>) => {
    await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(200);
  };
  const [a, b, c] = state.requests;
  if (!a || !b || !c) throw new Error('no requests seeded');

  // Off camera, the check request page once, so the dev server has built
  // what it draws before the shot reaches it; then the member's request.
  await page.goto('/finance/check-requests/c0000000-0000-4000-8000-000000000999');
  await settle(page);
  await open(A_ID, a.title);
  await page.evaluate(() => window.scrollTo({ top: 0 }));
  await page.waitForTimeout(300);

  await recordShots(page, '8kb-reimbursement-payouts', async (shot) => {
    await shot('hook', async () => {
      await expect(badge('Approved')).toBeVisible();
      await expect(main.getByText(`${f.aNumber} · Paramedic program`, { exact: true })).toBeVisible();
      // Only the paid Deposit has released its amount from the hold.
      await expect(main.getByText('$4,320.00 is held on this line.', { exact: true })).toBeVisible();
      // A stage is paid, so the request can no longer be cancelled.
      await expect(main.getByRole('button', { name: 'Cancel Request' })).toHaveCount(0);
      await page.waitForTimeout(1600);
      await centre(page, payoutsCard.getByRole('heading', { name: 'Payouts', exact: true }));
      await expect(payoutsCard).toContainText(
        'Each stage is paid through an expense report to the member or a check request to the vendor.'
      );
      await expect(payoutsCard.locator('li')).toHaveCount(4);
    });

    await shot(
      'states',
      async () => {
        const deposit = stage('Deposit');
        await expect(deposit).toContainText('$480.00');
        await expect(deposit).toContainText('Once approved, to the vendor');
        await expect(deposit).toContainText(`Paid ${shownDay(f.depositPaid)}`);
        // The check was raised by the finance office: the member is not shown its number.
        await expect(deposit).not.toContainText(f.depositCheckNumber);
        const books = stage('Books');
        await expect(books).toContainText('$480.00');
        await expect(books).toContainText('Once approved, to the member');
        await expect(books).toContainText(`Being paid · ${f.booksReportNumber}`);
        await expect(books.getByRole('link', { name: f.booksReportNumber })).toHaveAttribute(
          'href',
          `/finance/expenses/${BOOKS_REPORT_ID}`
        );
        await expect(books.getByRole('button')).toHaveCount(0);
        const tuition = stage('Tuition');
        await expect(tuition).toContainText('$2,880.00');
        await expect(tuition).toContainText('Once approved, to the vendor');
        await expect(tuition).toContainText('Ready to pay');
        // Paid to the vendor: the member is offered no button.
        await expect(tuition.getByRole('button')).toHaveCount(0);
        const certification = stage('Certification');
        await expect(certification).toContainText('$960.00');
        await expect(certification).toContainText('Once completion is verified, to the member');
        await expect(certification).toContainText('Waits for the verified completion claim');
        await expect(certification.getByRole('button')).toHaveCount(0);
        await centre(page, deposit);
        await page.waitForTimeout(700);
        await centre(page, tuition);
        await page.waitForTimeout(600);
        await centre(page, certification);
      },
      async () => {
        await go(`/finance/reimbursement-requests/${B_ID}`, b.title);
        await payoutsCard.locator('li', { hasText: 'Payment' }).waitFor();
        await jump(main.getByText(`Planned for ${f.nextFyName}: held on this line when that year starts.`));
      }
    );

    await shot(
      'next-year',
      async () => {
        await expect(payoutsCard.locator('li')).toHaveCount(1);
        const payment = stage('Payment');
        await expect(payment).toContainText('$1,150.00');
        await expect(payment).toContainText('Once completion is verified, to member or vendor');
        await expect(payment).toContainText('Waits for its fiscal year to start');
        await expect(payment.getByRole('button')).toHaveCount(0);
        await expect(
          main.getByText(`Planned for ${f.nextFyName}: held on this line when that year starts.`, { exact: true })
        ).toBeVisible();
        await page.waitForTimeout(300);
        await centre(page, payment);
      },
      async () => {
        await go(`/finance/reimbursement-requests/${C_ID}`, c.title);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
      }
    );

    await shot(
      'lapsed',
      async () => {
        await expect(badge('Lapsed')).toBeVisible();
        await page.waitForTimeout(600);
        const note = main.getByText('This approval lapsed.', { exact: true });
        await expect(main.getByRole('note')).toContainText(
          `No completion claim was sent by ${calendar(f.cDue)}, so what was set aside for it on the budget was released. Anything already paid stays paid.`
        );
        await centre(page, note);
        await page.waitForTimeout(500);
        const enrollment = stage('Enrollment');
        await expect(enrollment).toContainText('$800.00');
        await expect(enrollment).toContainText(`Paid ${shownDay(f.enrollmentPaid)}`);
        const certification = stage('Certification');
        await expect(certification).toContainText('$800.00');
        await expect(certification).toContainText('Once completion is verified, to the member');
        await expect(certification).toContainText('Not payable');
        await expect(certification.getByRole('button')).toHaveCount(0);
        await centre(page, payoutsCard);
      },
      async () => {
        // Off camera, after the member's hold: the finance manager signs in.
        state.who = MANAGER.id;
        await signInAs({ ...TEST_USER, ...MANAGER });
        await page.goto(`/finance/reimbursement-requests/${A_ID}`);
        await stage('Tuition').getByRole('button', { name: 'Pay the vendor by check' }).waitFor();
        await page.waitForTimeout(300);
        await jump(stage('Tuition'));
      }
    );

    await shot(
      'pay',
      async () => {
        // A finance reader is named the checks the office raised.
        await expect(stage('Deposit')).toContainText(`Paid ${shownDay(f.depositPaid)} · ${f.depositCheckNumber}`);
        await expect(stage('Books')).toContainText(`Being paid · ${f.booksReportNumber}`);
        // Paid to the member: only the member may claim it.
        await expect(stage('Books').getByRole('button')).toHaveCount(0);
        await expect(stage('Certification').getByRole('button')).toHaveCount(0);
        const tuition = stage('Tuition');
        await expect(tuition).toContainText('Ready to pay');
        await expect(tuition.getByRole('button')).toHaveText(['Pay the vendor by check']);
        await page.waitForTimeout(400);
        expect(state.writes).toEqual([]);
        await tap(page, tuition.getByRole('button', { name: 'Pay the vendor by check' }));
        await expect(
          toast.filter({ hasText: `Check request ${f.newCheckNumber} started: attach the invoice and submit it` })
        ).toBeVisible();
        expect(state.posts).toEqual([{ path: payPath(A_ID, 3), query: {}, body: null, who: MANAGER.id }]);
        await expect(page).toHaveURL(new RegExp(`/finance/check-requests/${NEW_CHECK_ID}$`));
        await main.getByRole('heading', { name: 'Lakeshore Paramedic Academy', level: 1 }).waitFor();
        await expect(badge('Draft')).toBeVisible();
        await expect(main.getByText(f.newCheckNumber, { exact: true })).toBeVisible();
        const field = (label: string) =>
          main
            .locator('p.text-xs')
            .filter({ hasText: new RegExp(`^${label}$`) })
            .locator('xpath=following-sibling::*[1]');
        await expect(field('Amount')).toHaveText('$2,880.00');
        await expect(field('Purpose')).toHaveText(`Payout 'Tuition' of reimbursement request ${f.aNumber}`);
        await expect(field('Memo')).toHaveText(`${f.aNumber} Tuition`);
        await expect(main.getByText('Receipt or invoice', { exact: true })).toBeVisible();
        await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeVisible();
        await page.waitForTimeout(500);
        await centre(page, main.getByText('Receipt or invoice', { exact: true }));
      },
      async () => {
        await page.goBack();
        await main.getByRole('heading', { name: a.title, level: 1 }).waitFor();
        await expect(stage('Tuition')).toContainText('Being paid');
        await jump(stage('Tuition'));
      }
    );

    await shot(
      'being-paid',
      async () => {
        const tuition = stage('Tuition');
        await expect(tuition).toContainText(`Being paid · ${f.newCheckNumber}`);
        await expect(tuition.getByRole('link', { name: f.newCheckNumber })).toHaveAttribute(
          'href',
          `/finance/check-requests/${NEW_CHECK_ID}`
        );
        // One payment per stage at a time.
        await expect(tuition.getByRole('button')).toHaveCount(0);
        await page.waitForTimeout(800);
      },
      async () => {
        // Off camera: the check is submitted, approved and issued by another
        // finance manager (issue_check refuses whoever raised it). Issuing it
        // marks the stage paid and releases its amount from the hold.
        const check = state.checks[0];
        const tuition = a.stages[2];
        if (!check || !tuition?.payment) throw new Error('no check raised');
        check.status = 'issued';
        check.checkNumber = '1187';
        check.checkDate = f.issuedAt;
        tuition.payment.status = 'issued';
        tuition.paidAt = f.issuedAt;
        // Away and back, through the router, so the page reads it again.
        await go(`/finance/check-requests/${NEW_CHECK_ID}`, 'Lakeshore Paramedic Academy');
        await go(`/finance/reimbursement-requests/${A_ID}`, a.title);
        await expect(stage('Tuition')).toContainText('Paid');
        await jump(stage('Tuition'));
      }
    );

    await shot('paid', async () => {
      const tuition = stage('Tuition');
      await expect(tuition).toContainText(`Paid ${shownDay(f.issuedAt)} · ${f.newCheckNumber}`);
      await expect(tuition.getByRole('button')).toHaveCount(0);
      // Deposit and Tuition have now released theirs.
      await expect(main.getByText('$1,440.00 is held on this line.', { exact: true })).toHaveCount(1);
      await page.waitForTimeout(600);
    });
  });

  // The one check request raised, and nothing else.
  expect(state.writes).toEqual([`POST ${payPath(A_ID, 3)}`]);
  expect(state.posts).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
