import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8KK — "Meeting a Reimbursement Request's Completion Deadline", on a
 * phone, as a member holding only finance.request (the E2E fixture's Alex
 * Tester).
 *
 * Two of the member's requests, both invented:
 *
 * - RR-<year>-0021, an approved fire officer course at the invented
 *   Ridgeview Fire Academy. Its type sets a 21-day completion deadline, so
 *   the Completion section (ReimbursementCompletionPanel) says "Send the
 *   completion claim by <end date + 21 days>, or the approval lapses." The
 *   member answers "Passed the course" and "Certificate date" (its proof is
 *   already attached under Files) and sends the claim. Off camera the
 *   finance office sends it back and the clock moves two days past the
 *   deadline; the member's page offers the claim again, with no deadline.
 * - RR-<year>-0009, a swiftwater course whose claim was never sent: it
 *   lapsed the morning after its deadline. The page shows Lapsed and "This
 *   approval lapsed." with no Send completion claim.
 *
 * The stand-in server applies the backend's rules (held_to_deadline,
 * is_past_due and due_on_for in reimbursement_request_expiry.py; open_to_claim,
 * read_answers and missing_proof in reimbursement_request_completion.py;
 * claim_completion in reimbursement_request_service.py; _detail's can_claim,
 * can_attach, can_extend_deadline and _file_removable in
 * endpoints/reimbursement_requests.py): a claim is open only on an approved
 * request with none waiting or verified, and refused past a deadline the
 * request is still held to, which it is only until its first claim is sent
 * (completion_claim_number); answers are read against the questions' kinds
 * and a required one may not be blank; proof is needed for a question that
 * asks for it.
 *
 * Asserted: exactly one write, POST .../completion with exactly the two
 * answers; the labels, toast and notes on screen; no GET left unmocked.
 * Every name, school and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const A_ID = 'd0000000-0000-4000-8000-000000000211';
const B_ID = 'd0000000-0000-4000-8000-000000000209';
const API = '/api/v1/finance/reimbursement-requests';
const MEMBER_PERMISSIONS = ['finance.request'];
const MEMBER_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const A_TITLE = 'Fire officer one course';
const B_TITLE = 'Swiftwater rescue technician course';
const WINDOW_DAYS = 21;
const QUESTIONS = [
  { label: 'Passed the course', kind: 'yes_no', required: true, proof_required: false },
  { label: 'Certificate date', kind: 'date', required: true, proof_required: true },
];
const CERTIFICATE = 'fire-officer-1-certificate.pdf';
const RETURN_REASON = 'The certificate date should be the date printed on the certificate, not the last class.';

/** due_on_for: the end date plus the type's window. */
const plusDays = (key: string, days: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return dayKey(d);
};

/** The capture day's fixtures, read inside the test (never at import). */
function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const aEnds = dayKey(zoneDay(-12));
  const aDue = plusDays(aEnds, WINDOW_DAYS);
  const bEnds = dayKey(zoneDay(-80));
  const bDue = plusDays(bEnds, WINDOW_DAYS);
  // Two days past A's deadline, for the sent-back claim.
  const later = new Date(`${plusDays(aDue, 2)}T00:00:00Z`);
  return {
    now: zoned(today, 18, 30),
    later: zoned(later, 9, 10),
    claimedAt: zoned(today, 18, 32).toISOString(),
    returnedAt: zoned(zoneDay(10), 11, 5).toISOString(),
    aStamp: zoned(zoneDay(-60), 9, 0).toISOString(),
    aSubmitted: zoned(zoneDay(-58), 20, 10).toISOString(),
    aApproved: zoned(zoneDay(-55), 8, 40).toISOString(),
    proofAt: zoned(zoneDay(-2), 19, 15).toISOString(),
    bStamp: zoned(zoneDay(-130), 9, 0).toISOString(),
    bSubmitted: zoned(zoneDay(-128), 19, 0).toISOString(),
    bApproved: zoned(zoneDay(-125), 8, 30).toISOString(),
    bDepositPaid: zoned(zoneDay(-118), 13, 0).toISOString(),
    bExpired: zoned(new Date(`${plusDays(bDue, 1)}T00:00:00Z`), 6, 0).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    aNumber: `RR-${String(year)}-0021`,
    bNumber: `RR-${String(year)}-0009`,
    aStarts: dayKey(zoneDay(-26)),
    aEnds,
    aDue,
    bStarts: dayKey(zoneDay(-84)),
    bEnds,
    bDue,
    todayKey: dayKey(today),
    laterKey: plusDays(aDue, 2),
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
  // The department's today (org_today), as the server reads it.
  today: '',
  aCompletionState: null as 'claimed' | null,
  aClaimNumber: 0,
  aAnswers: [] as { label: string; kind: string; value: string | null }[],
  aClaimedAt: null as string | null,
  aReturnReason: null as string | null,
  aUpdatedAt: '',
  writes: [] as string[],
  claims: [] as unknown[],
  unmocked: new Set<string>(),
};

/** open_to_claim. */
const aOpen = () => state.aCompletionState === null;
/** held_to_deadline, then is_past_due. */
const aHeld = (f: Fixtures) => (state.aClaimNumber === 0 ? f.aDue : null);
const aPastDue = (f: Fixtures) => {
  const due = aHeld(f);
  return due !== null && state.today > due;
};
/** missing_proof: the proof for Certificate date is attached. */
const aMissingProof = (): string[] => [];

const approvalStep = (id: string, entityId: string, actedAt: string, createdAt: string) => ({
  id,
  chainId: 'ch-training',
  stepId: 'step-training-officer',
  entityType: 'reimbursement_request',
  entityId,
  status: 'approved',
  assignedTo: null,
  actedBy: 'u-training-officer',
  actedAt,
  notes: null,
  stepName: 'Training officer review',
  stepOrder: 1,
  createdAt,
  assigneeLabel: 'Training Officer position',
  canAct: false,
  requiresOverride: false,
});

const common = (f: Fixtures) => ({
  organizationId: ORG,
  requestTypeId: 'rt-cert',
  requestTypeName: 'Certification course',
  fiscalYearId: f.fyId,
  fiscalYearName: f.fyName,
  requestedBy: TEST_USER.id,
  requesterName: MEMBER_NAME,
  vendorIsPreferred: false,
  budgetId: 'bud-training',
  budgetName: 'Training & Certification',
  gateWarnings: [],
  approvedBy: 'u-training-officer',
  firstApprovedBy: null,
  firstApprovedAt: null,
  denialReason: null,
  completionVerifiedAt: null,
  completionVerifiedBy: null,
  completionDueExtendedAt: null,
  completionDueExtensionReason: null,
  missingDocuments: [],
  retiredCostLines: [],
  missingCostLines: [],
  gateResults: [],
  otherRequestsThisYear: [],
  awaitingSecondApproval: false,
  completionQuestions: QUESTIONS,
  canVerify: false,
  // can_extend_deadline: finance.manage only.
  canExtendDeadline: false,
  canEdit: false,
  canSubmit: false,
});

/** ReimbursementRequestResponse with _detail's fields, as the member gets the open request. */
function detailA(f: Fixtures) {
  const claimable = aOpen() && !aPastDue(f);
  return {
    ...common(f),
    id: A_ID,
    requestNumber: f.aNumber,
    title: A_TITLE,
    description: 'Needed to act as company officer on B shift.',
    vendor: 'Ridgeview Fire Academy',
    startDate: f.aStarts,
    endDate: f.aEnds,
    costLines: [
      { label: 'Tuition', amount: '780.00' },
      { label: 'Course manual', amount: '65.00' },
    ],
    totalAmount: '845.00',
    budgetHold: 'held',
    budgetAmountHeld: '845.00',
    budgetHeldAt: f.aApproved,
    status: 'approved',
    submittedAt: f.aSubmitted,
    approvedAt: f.aApproved,
    completionState: state.aCompletionState,
    completionAnswers: state.aAnswers,
    completionClaimedAt: state.aClaimedAt,
    completionClaimedBy: state.aClaimNumber ? TEST_USER.id : null,
    completionClaimNumber: state.aClaimNumber,
    completionReturnReason: state.aReturnReason,
    completionDueOn: f.aDue,
    expiredAt: null,
    createdAt: f.aStamp,
    updatedAt: state.aUpdatedAt,
    attachments: [
      {
        id: 'att-a-outline',
        label: 'Course outline',
        documentId: 'doc-a-outline',
        fileName: 'ridgeview-officer-1-outline.pdf',
        fileUrl: `${API}/${A_ID}/documents/att-a-outline`,
        uploadedBy: TEST_USER.id,
        createdAt: f.aSubmitted,
        forCompletion: false,
        canRemove: false,
      },
      {
        id: 'att-a-certificate',
        label: 'Certificate date',
        documentId: 'doc-a-certificate',
        fileName: CERTIFICATE,
        fileUrl: `${API}/${A_ID}/documents/att-a-certificate`,
        uploadedBy: TEST_USER.id,
        createdAt: f.proofAt,
        forCompletion: true,
        // _file_removable: completion proof only until the claim is sent.
        canRemove: aOpen(),
      },
    ],
    missingProof: claimable ? aMissingProof() : [],
    canClaim: claimable,
    approvalSteps: [approvalStep('asr-rr-21', A_ID, f.aApproved, f.aSubmitted)],
    payouts: [
      {
        position: 1,
        label: 'Tuition',
        amount: '845.00',
        after: 'completion',
        payee: 'member',
        paidAt: null,
        state: 'awaiting_completion',
        paymentKind: null,
        paymentId: null,
        paymentNumber: null,
        paymentStatus: null,
        canPayMember: false,
        canPayVendor: false,
      },
    ],
    // _takes_files: a member attaches after approval only while open to a claim.
    canAttach: aOpen(),
    // Approved, nothing paid or paying.
    canCancel: true,
  };
}

/** The lapsed request: never claimed, its hold released the morning after its deadline. */
function detailB(f: Fixtures) {
  return {
    ...common(f),
    id: B_ID,
    requestNumber: f.bNumber,
    title: B_TITLE,
    description: 'Water rescue cover for the river district.',
    vendor: 'Blue Heron Rescue School',
    startDate: f.bStarts,
    endDate: f.bEnds,
    costLines: [{ label: 'Tuition', amount: '960.00' }],
    totalAmount: '960.00',
    // lapse: the hold is released, so the request holds nothing.
    budgetHold: null,
    budgetAmountHeld: null,
    budgetHeldAt: null,
    status: 'expired',
    submittedAt: f.bSubmitted,
    approvedAt: f.bApproved,
    completionState: null,
    completionAnswers: [],
    completionClaimedAt: null,
    completionClaimedBy: null,
    completionClaimNumber: 0,
    completionReturnReason: null,
    completionDueOn: f.bDue,
    expiredAt: f.bExpired,
    createdAt: f.bStamp,
    updatedAt: f.bExpired,
    attachments: [
      {
        id: 'att-b-outline',
        label: 'Course outline',
        documentId: 'doc-b-outline',
        fileName: 'blue-heron-swiftwater-outline.pdf',
        fileUrl: `${API}/${B_ID}/documents/att-b-outline`,
        uploadedBy: TEST_USER.id,
        createdAt: f.bSubmitted,
        forCompletion: false,
        canRemove: false,
      },
    ],
    missingProof: [],
    canClaim: false,
    approvalSteps: [approvalStep('asr-rr-09', B_ID, f.bApproved, f.bSubmitted)],
    payouts: [
      {
        position: 1,
        label: 'Deposit',
        amount: '240.00',
        after: 'approval',
        payee: 'vendor',
        paidAt: f.bDepositPaid,
        state: 'paid',
        paymentKind: null,
        paymentId: null,
        paymentNumber: null,
        paymentStatus: null,
        canPayMember: false,
        canPayVendor: false,
      },
      {
        position: 2,
        label: 'Balance',
        amount: '720.00',
        after: 'completion',
        payee: 'vendor',
        paidAt: null,
        state: 'closed',
        paymentKind: null,
        paymentId: null,
        paymentNumber: null,
        paymentStatus: null,
        canPayMember: false,
        canPayVendor: false,
      },
    ],
    canAttach: false,
    canCancel: false,
  };
}

/** read_answers: one entry per question, read against its kind. */
function readAnswers(body: unknown): { stored?: typeof state.aAnswers; refusal?: string } {
  const answers = (body as { answers?: { label?: unknown; value?: unknown }[] } | null)?.answers ?? [];
  const given = new Map<string, string>();
  for (const answer of answers) {
    const label = String(answer.label ?? '');
    const question = QUESTIONS.find((q) => q.label.toLowerCase() === label.toLowerCase());
    if (!question) return { refusal: `'${label}' is not one of this type's questions` };
    if (given.has(question.label)) return { refusal: `'${label}' is answered twice` };
    if (answer.value === null || answer.value === undefined) continue;
    const raw = String(answer.value);
    if (question.kind === 'yes_no') {
      if (!['yes', 'no'].includes(raw.toLowerCase())) return { refusal: `Answer '${label}' with yes or no` };
      given.set(question.label, raw.toLowerCase());
    } else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { refusal: `Answer '${label}' with a date` };
      given.set(question.label, raw);
    }
  }
  const stored = [];
  for (const q of QUESTIONS) {
    const value = given.get(q.label) ?? null;
    if (value === null && q.required) return { refusal: `Answer '${q.label}' before you send the claim` };
    stored.push({ label: q.label, kind: q.kind, value });
  }
  return { stored };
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
    (url) => url.pathname.startsWith(`${API}/`),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const method = req.method();
      if (path === `${API}/${A_ID}` && method === 'GET') return json(route, detailA(f));
      if (path === `${API}/${B_ID}` && method === 'GET') return json(route, detailB(f));

      if (path === `${API}/${A_ID}/completion` && method === 'POST') {
        const body: unknown = req.postDataJSON();
        state.claims.push(body);
        // claim_completion, in its order.
        if (!aOpen()) {
          return json(route, { detail: 'Only an approved request with no claim waiting can be claimed' }, 400);
        }
        if (aPastDue(f)) {
          return json(
            route,
            {
              detail: 'The deadline to send the completion claim has passed. Ask the finance office to extend it',
            },
            400
          );
        }
        const { stored, refusal } = readAnswers(body);
        if (refusal || !stored) return json(route, { detail: refusal }, 400);
        if (aMissingProof().length) return json(route, { detail: 'Attach proof before you send the claim' }, 400);
        state.aAnswers = stored;
        state.aCompletionState = 'claimed';
        state.aClaimedAt = f.claimedAt;
        state.aClaimNumber += 1;
        state.aReturnReason = null;
        state.aUpdatedAt = f.claimedAt;
        return json(route, detailA(f));
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kk-completion-deadline', async ({ page }) => {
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
  state.today = f.todayKey;
  state.aUpdatedAt = f.proofAt;
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page, f);
  await page.unroute('**/api/v1/auth/me');
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: MEMBER_PERMISSIONS }));

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const completion = main.locator('section', { has: page.getByRole('heading', { name: 'Completion', exact: true }) });
  const files = main.locator('section[aria-labelledby="rr-files-heading"]');
  const badge = main.locator('span.rounded-full', { hasText: /^(Approved|Lapsed)$/ }).first();
  const deadlineLine = (key: string) =>
    completion.getByText(`Send the completion claim by ${calendar(key)}, or the approval lapses.`, { exact: true });
  const anyDeadline = completion.getByText(/^Send the completion claim by/);
  const sendClaim = completion.getByRole('button', { name: 'Send completion claim' });
  const passed = completion.getByLabel('Passed the course');
  const certDate = completion.getByLabel('Certificate date');
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');
  const go = async (path: string, title: string) => {
    await page.evaluate((to) => {
      window.history.pushState(null, '', to);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
    await main.getByRole('heading', { name: title, level: 1 }).waitFor();
    await page.waitForTimeout(250);
  };

  await page.goto(`/finance/reimbursement-requests/${A_ID}`);
  await main.getByRole('heading', { name: A_TITLE, level: 1 }).waitFor();
  await settle(page);

  await recordShots(page, '8kk-completion-deadline', async (shot) => {
    await shot('hook', async () => {
      await expect(badge).toHaveText('Approved');
      await expect(main.getByText(`${f.aNumber} · Certification course`, { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, completion.getByRole('heading', { name: 'Completion', exact: true }));
      await expect(deadlineLine(f.aDue)).toBeVisible();
      // A member may not extend their own deadline.
      await expect(completion.getByRole('button', { name: 'Extend deadline' })).toHaveCount(0);
    });

    await shot('date', async () => {
      await page.waitForTimeout(400);
      await centre(page, field('Ends'));
      await expect(field('Ends')).toHaveText(calendar(f.aEnds));
      await expect(field('Approved')).toBeVisible();
      await page.waitForTimeout(2600);
      await centre(page, deadlineLine(f.aDue));
    });

    await shot(
      'claim',
      async () => {
        const proof = files.locator('li', { hasText: CERTIFICATE });
        await centre(page, proof);
        await expect(proof).toContainText(`Certificate date · ${CERTIFICATE}`);
        await expect(proof).toContainText('Completion proof');
        await page.waitForTimeout(200);
        await centre(page, passed);
        await expect(completion.getByText('Attach proof for this under Files.', { exact: true })).toBeVisible();
        await choose(page, passed, 'yes');
        await tap(page, certDate);
        await certDate.fill(f.aEnds);
        await page.waitForTimeout(200);
        await expect(completion.getByText('Before you can send the claim:')).toHaveCount(0);
        await expect(sendClaim).toBeEnabled();
        expect(state.writes).toEqual([]);
        await tap(page, sendClaim);
        await expect(toast.filter({ hasText: 'Completion claim sent' })).toBeVisible();
        expect(state.claims).toEqual([
          {
            answers: [
              { label: 'Passed the course', value: 'yes' },
              { label: 'Certificate date', value: f.aEnds },
            ],
          },
        ]);
        const waiting = completion.getByText(/^Claimed .+; waiting for the finance office to verify it\.$/);
        await expect(waiting).toBeVisible();
        // A claim sent meets the deadline, so it is no longer shown.
        await expect(anyDeadline).toHaveCount(0);
        await expect(completion.locator('dl > div')).toHaveText([
          'Passed the courseYes',
          `Certificate date${calendar(f.aEnds)}`,
        ]);
        await centre(page, waiting);
      },
      async () => {
        // Off camera: the finance office sends the claim back (return_completion),
        // and two days pass beyond the deadline before the member looks again.
        state.aCompletionState = null;
        state.aReturnReason = RETURN_REASON;
        state.aUpdatedAt = f.returnedAt;
        state.today = f.laterKey;
        await page.clock.setFixedTime(f.later);
        await page.reload();
        await main.getByRole('heading', { name: A_TITLE, level: 1 }).waitFor();
        await settle(page);
        await completion.getByRole('note').evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(300);
      }
    );

    await shot(
      'sentback',
      async () => {
        const note = completion.getByRole('note');
        await expect(note).toHaveText(`Your last claim was sent back:${RETURN_REASON}`);
        await centre(page, note);
        // Past the date, but a claim was sent in time: no deadline, and the claim is offered.
        expect(state.today > f.aDue).toBe(true);
        await expect(anyDeadline).toHaveCount(0);
        await expect(passed).toHaveValue('yes');
        await expect(certDate).toHaveValue(f.aEnds);
        await page.waitForTimeout(2200);
        await centre(page, sendClaim);
        await expect(sendClaim).toBeEnabled();
      },
      async () => {
        await go(`/finance/reimbursement-requests/${B_ID}`, B_TITLE);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
      }
    );

    await shot('lapsed', async () => {
      await expect(badge).toHaveText('Lapsed');
      await expect(main.getByText(`${f.bNumber} · Certification course`, { exact: true })).toBeVisible();
      // The hold was released, so the line names no amount held.
      await expect(field('Budget line')).toHaveText('Training & Certification');
      await page.waitForTimeout(1000);
      const note = completion.getByRole('note');
      await centre(page, note);
      await expect(note).toHaveText(
        `This approval lapsed.No completion claim was sent by ${calendar(f.bDue)}, so what was set aside for it on the budget was released. Anything already paid stays paid.`
      );
    });

    await shot('noclaim', async () => {
      await expect(sendClaim).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Send completion claim' })).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Claim this payment' })).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Cancel Request' })).toHaveCount(0);
      await expect(files.getByText('Attach a file')).toHaveCount(0);
      await page.waitForTimeout(700);
      await centre(page, main.getByRole('heading', { name: B_TITLE, level: 1 }));
    });
  });

  // The one claim, and nothing else.
  expect(state.writes).toEqual([`POST ${API}/${A_ID}/completion`]);
  expect(state.claims).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
