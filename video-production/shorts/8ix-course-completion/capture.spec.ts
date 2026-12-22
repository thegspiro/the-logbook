import { deflateSync } from 'node:zlib';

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
 * Short 8IX — "Claiming a Course Is Done", on a phone, as a member holding
 * only finance.request, then briefly as a finance manager.
 *
 * The member's approved reimbursement request for an invented swift water
 * rescue course (ReimbursementRequestDetailPage with
 * ReimbursementCompletionPanel and ReimbursementPayoutsPanel). Its type asks
 * two completion questions, "Passed the course" (yes or no) and
 * "Certificate date" (a date, needing proof), sets a 60-day completion
 * window, and pays in two stages: Enrollment, 50%, once approved, to the
 * vendor (already paid by check) and Certification, 50%, once completion is
 * verified, to the member. The member answers both questions, attaches a
 * stand-in certificate photo (an 8x8 grey PNG made below, never shown) as
 * proof for the date, and sends the claim. Off camera a finance manager
 * signs in and verifies it; off camera again the member signs back in and
 * the Certification stage reads Ready to pay with Claim this payment, which
 * is not pressed.
 *
 * The stand-in server applies the backend's rules
 * (reimbursement_request_completion.py, the claim and verify paths in
 * reimbursement_request_service.py, _detail and _payout_views in
 * endpoints/reimbursement_requests.py, stage_state in
 * reimbursement_request_payouts.py, reimbursement_request_expiry.py):
 * a file attached after approval is completion proof (for_completion) and
 * removable until the claim is sent; missing proof is each proof question
 * with no completion file under its label; a claim needs an approved
 * request with no claim waiting, today on or before completion_due_on, every
 * required question answered with a value of its kind and no proof missing;
 * the deadline shows only until the first claim; verify needs finance.manage,
 * the claim number read, and a reviewer who is neither the member nor the
 * claim's author; a completion stage is ready only once the claim is
 * verified, and only the member is offered Claim this payment; the paid
 * check's number is shown to a finance reader only.
 *
 * Asserted: exactly three writes, in order — the multipart upload with
 * exactly the file and label "Certificate date", POST .../completion with
 * exactly the two answers, POST .../completion/verify with exactly
 * {claimNumber: 1} — and nothing else; the labels, lists, toasts and stage
 * states on screen; no GET left unmocked. Every name, school and amount is
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const RR_ID = 'd0000000-0000-4000-8000-000000000091';
const CHECK_ID = 'd0000000-0000-4000-8000-000000000094';
const MEMBER_PERMISSIONS = ['finance.request'];
const MANAGER = {
  id: 'u-cmarlowe',
  username: 'cmarlowe',
  email: 'cmarlowe@example.com',
  first_name: 'Casey',
  last_name: 'Marlowe',
  permissions: ['finance.view', 'finance.manage', 'finance.request'],
};
const MEMBER_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const QUESTIONS = [
  { label: 'Passed the course', kind: 'yes_no', required: true, proof_required: false },
  { label: 'Certificate date', kind: 'date', required: true, proof_required: true },
];
const WINDOW_DAYS = 60;
const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic'];
const CERTIFICATE = 'sample-certificate.png';

/** The capture day's fixtures, read inside the test (never at import). */
function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const ends = zoneDay(-8);
  const due = new Date(ends);
  due.setUTCDate(due.getUTCDate() + WINDOW_DAYS);
  return {
    today: dayKey(today),
    now: zoned(today, 10, 0),
    claimedAt: zoned(today, 10, 4).toISOString(),
    verifiedAt: zoned(today, 10, 9).toISOString(),
    stamp: zoned(zoneDay(-45), 9, 0).toISOString(),
    submittedAt: zoned(zoneDay(-44), 19, 12).toISOString(),
    approvedAt: zoned(zoneDay(-41), 8, 40).toISOString(),
    enrollmentPaidAt: zoned(zoneDay(-35), 14, 0).toISOString(),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    number: `RR-${String(year)}-0007`,
    checkNumber: `CK-${String(year)}-0031`,
    starts: dayKey(zoneDay(-12)),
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

/** An 8x8 grey PNG: a stand-in certificate photo, made here so nothing real is uploaded. */
function fakeCertificatePng(): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = (table[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(8, 0);
  header.writeUInt32BE(8, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // greyscale
  const rows = Buffer.alloc(8 * 9, 0xbb);
  for (let row = 0; row < 8; row += 1) rows[row * 9] = 0; // filter: none
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

interface Attachment {
  id: string;
  label: string | null;
  fileName: string;
  forCompletion: boolean;
  uploadedBy: string;
  createdAt: string;
}

const state = {
  who: TEST_USER.id as string,
  completionState: null as 'claimed' | 'verified' | null,
  answers: [] as { label: string; kind: string; value: string | null }[],
  claimNumber: 0,
  claimedAt: null as string | null,
  claimedBy: null as string | null,
  verifiedAt: null as string | null,
  verifiedBy: null as string | null,
  updatedAt: '',
  attachments: [] as Attachment[],
  writes: [] as string[],
  uploads: [] as { contentType: string; body: Buffer }[],
  claims: [] as unknown[],
  verifies: [] as unknown[],
  unmocked: new Set<string>(),
};

const viewerManages = () => state.who === MANAGER.id;
const openToClaim = () => state.completionState === null;
/** is_past_due: the deadline holds until the first claim is sent. */
const pastDue = (f: Fixtures) => state.claimNumber === 0 && f.today > f.dueOn;
/** missing_proof. */
const missingProof = () => {
  const attached = new Set(state.attachments.filter((a) => a.forCompletion).map((a) => (a.label ?? '').toLowerCase()));
  return QUESTIONS.filter((q) => q.proof_required && !attached.has(q.label.toLowerCase())).map((q) => q.label);
};

/** stage_state and _payout_views, for the viewer. */
function payouts(f: Fixtures) {
  const isMember = state.who === TEST_USER.id;
  const certificationReady = state.completionState === 'verified';
  return [
    {
      position: 1,
      label: 'Enrollment',
      amount: '450.00',
      after: 'approval',
      payee: 'vendor',
      paidAt: f.enrollmentPaidAt,
      state: 'paid',
      // _may_open: a check is named to its requester, a finance reader or its approver.
      paymentKind: viewerManages() ? 'check_request' : null,
      paymentId: viewerManages() ? CHECK_ID : null,
      paymentNumber: viewerManages() ? f.checkNumber : null,
      paymentStatus: viewerManages() ? 'issued' : null,
      canPayMember: false,
      canPayVendor: false,
    },
    {
      position: 2,
      label: 'Certification',
      amount: '450.00',
      after: 'completion',
      payee: 'member',
      paidAt: null,
      state: certificationReady ? 'ready' : 'awaiting_completion',
      paymentKind: null,
      paymentId: null,
      paymentNumber: null,
      paymentStatus: null,
      canPayMember: certificationReady && isMember,
      canPayVendor: false,
    },
  ];
}

/** ReimbursementRequestResponse with _detail's fields, as the viewer gets it. */
function detail(f: Fixtures) {
  const claimable = openToClaim() && !pastDue(f);
  const mayChange = state.who === TEST_USER.id || viewerManages();
  const reviewer = state.who !== TEST_USER.id && state.who !== state.claimedBy;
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
    title: 'Swift water rescue technician course',
    description: 'Station 2 covers the river district and has no swift water technician on B shift.',
    vendor: 'Lakeshore Rescue Academy',
    vendorIsPreferred: true,
    startDate: f.starts,
    endDate: f.ends,
    costLines: [
      { label: 'Tuition', amount: '820.00' },
      { label: 'Books', amount: '80.00' },
    ],
    totalAmount: '900.00',
    budgetId: 'bud-training',
    budgetName: 'Training & Certification',
    budgetHold: 'held',
    // outstanding_hold: the total less the stages paid.
    budgetAmountHeld: '450.00',
    budgetHeldAt: f.approvedAt,
    status: 'approved',
    gateWarnings: [],
    submittedAt: f.submittedAt,
    approvedBy: 'u-training-officer',
    approvedAt: f.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    denialReason: null,
    completionState: state.completionState,
    completionAnswers: state.answers,
    completionClaimedAt: state.claimedAt,
    completionClaimedBy: state.claimedBy,
    completionClaimNumber: state.claimNumber,
    completionVerifiedAt: state.verifiedAt,
    completionVerifiedBy: state.verifiedBy,
    completionReturnReason: null,
    completionDueOn: f.dueOn,
    completionDueExtendedAt: null,
    completionDueExtensionReason: null,
    expiredAt: null,
    createdAt: f.stamp,
    updatedAt: state.updatedAt,
    attachments: state.attachments.map((a) => ({
      id: a.id,
      label: a.label,
      documentId: `doc-${a.id}`,
      fileName: a.fileName,
      fileUrl: `/api/v1/finance/reimbursement-requests/${RR_ID}/documents/${a.id}`,
      uploadedBy: a.uploadedBy,
      createdAt: a.createdAt,
      forCompletion: a.forCompletion,
      // _file_removable: completion proof, until the claim is sent.
      canRemove: mayChange && a.forCompletion && openToClaim(),
    })),
    missingDocuments: [],
    retiredCostLines: [],
    missingCostLines: [],
    gateResults: [],
    otherRequestsThisYear: [],
    approvalSteps: [
      {
        id: 'asr-rr-1',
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
    missingProof: claimable ? missingProof() : [],
    canClaim: claimable && mayChange,
    canVerify: state.completionState === 'claimed' && viewerManages() && reviewer,
    // held_to_deadline, and never on your own request.
    canExtendDeadline: state.claimNumber === 0 && viewerManages(),
    payouts: payouts(f),
    // _takes_files: the member's own approved request with no claim sent.
    canAttach: mayChange && (viewerManages() || openToClaim()),
    canEdit: false,
    canSubmit: false,
    // any_paid_or_paying: the Enrollment stage is paid.
    canCancel: false,
  };
}

/** read_answers: one entry per question, in its order, read against its kind. */
function readAnswers(body: unknown): { error: string } | { stored: typeof state.answers } {
  const answers = (body as { answers?: { label?: unknown; value?: unknown }[] } | null)?.answers;
  if (!Array.isArray(answers)) return { error: 'answers' };
  const given = new Map<string, string>();
  for (const answer of answers) {
    const label = String(answer.label ?? '');
    const question = QUESTIONS.find((q) => q.label.toLowerCase() === label.toLowerCase());
    if (!question) return { error: `'${label}' is not one of this type's questions` };
    if (given.has(question.label)) return { error: `'${label}' is answered twice` };
    if (answer.value === null || answer.value === undefined) continue;
    const raw = String(answer.value);
    if (question.kind === 'yes_no') {
      const value = { yes: 'yes', no: 'no', true: 'yes', false: 'no' }[raw.toLowerCase()];
      if (!value) return { error: `Answer '${question.label}' with yes or no` };
      given.set(question.label, value);
    } else if (question.kind === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
        return { error: `Answer '${question.label}' with a date` };
      }
      given.set(question.label, raw);
    }
  }
  const stored = [];
  for (const q of QUESTIONS) {
    const value = given.get(q.label) ?? null;
    if (value === null && q.required) return { error: `Answer '${q.label}' before you send the claim` };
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
    (url) => url.pathname.startsWith(`/api/v1/finance/reimbursement-requests/${RR_ID}`),
    (route) => {
      const req = route.request();
      const sub = new URL(req.url()).pathname.slice(`/api/v1/finance/reimbursement-requests/${RR_ID}`.length);
      const method = req.method();
      if (sub === '' && method === 'GET') return json(route, detail(f));

      if (sub === '/documents' && method === 'POST') {
        const body = req.postDataBuffer() ?? Buffer.alloc(0);
        state.uploads.push({ contentType: req.headers()['content-type'] ?? '', body });
        if (!viewerManages() && !openToClaim()) {
          return json(route, { detail: "A file can't be attached to a request in this status" }, 400);
        }
        const text = body.toString('latin1');
        const part = /name="file"; filename="[^"]*"\r\nContent-Type: ([\w/.+-]+)/.exec(text)?.[1] ?? '';
        if (!RECEIPT_TYPES.includes(part)) return json(route, { detail: 'Upload a PDF or a photo' }, 400);
        const label = (/name="label"\r\n\r\n([^\r]*)\r\n/.exec(text)?.[1] ?? '').trim() || null;
        const fileName = /name="file"; filename="([^"]*)"/.exec(text)?.[1] ?? 'file';
        // After approval a file can only be for the completion claim. The
        // request's own row is not written, so its updated_at stands.
        state.attachments.push({
          id: `att-${String(state.attachments.length + 1)}`,
          label,
          fileName,
          forCompletion: true,
          uploadedBy: state.who,
          createdAt: zoned(zoneDay(0), 10, 2).toISOString(),
        });
        return json(route, detail(f));
      }

      if (sub === '/completion' && method === 'POST') {
        const body = req.postDataJSON() as unknown;
        state.claims.push(body);
        if (!openToClaim()) {
          return json(route, { detail: 'Only an approved request with no claim waiting can be claimed' }, 400);
        }
        if (pastDue(f)) {
          return json(
            route,
            {
              detail: 'The deadline to send the completion claim has passed. Ask the finance office to extend it',
            },
            400
          );
        }
        const read = readAnswers(body);
        if ('error' in read) return json(route, { detail: read.error }, 400);
        const missing = missingProof();
        if (missing.length > 0) {
          return json(route, { detail: `Attach proof for ${missing.join(', ')} before you send the claim` }, 400);
        }
        state.answers = read.stored;
        state.completionState = 'claimed';
        state.claimedAt = f.claimedAt;
        state.claimedBy = state.who;
        state.claimNumber += 1;
        state.updatedAt = f.claimedAt;
        return json(route, detail(f));
      }

      if (sub === '/completion/verify' && method === 'POST') {
        const body = req.postDataJSON() as { claimNumber?: unknown } | null;
        state.verifies.push(body);
        if (!viewerManages()) return json(route, { detail: 'Not authorized' }, 403);
        if (state.completionState !== 'claimed') {
          return json(route, { detail: 'This request has no completion claim waiting' }, 400);
        }
        if (body?.claimNumber !== state.claimNumber) {
          return json(
            route,
            { detail: 'This claim was sent again after you opened it. Reload the request and review the new claim' },
            400
          );
        }
        if (state.who === TEST_USER.id || state.who === state.claimedBy) {
          return json(route, { detail: 'Someone else must review a completion claim you made' }, 400);
        }
        state.completionState = 'verified';
        state.verifiedAt = f.verifiedAt;
        state.verifiedBy = state.who;
        state.updatedAt = f.verifiedAt;
        return json(route, detail(f));
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ix-course-completion', async ({ page }) => {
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
  state.updatedAt = f.approvedAt;
  state.attachments = [
    {
      id: 'att-syllabus',
      label: 'Course syllabus',
      fileName: 'lakeshore-swiftwater-syllabus.pdf',
      forCompletion: false,
      uploadedBy: TEST_USER.id,
      createdAt: f.submittedAt,
    },
  ];
  expect(f.today <= f.dueOn).toBe(true);
  const png = fakeCertificatePng();
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page, f);
  const signInAs = async (user: Record<string, unknown>) => {
    await page.unroute('**/api/v1/auth/me');
    await page.route('**/api/v1/auth/me', (route) => json(route, user));
  };
  await signInAs({ ...TEST_USER, permissions: MEMBER_PERMISSIONS });
  await page.goto(`/finance/reimbursement-requests/${RR_ID}`);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const completion = main.locator('section', { has: page.getByRole('heading', { name: 'Completion', exact: true }) });
  const files = main.locator('section[aria-labelledby="rr-files-heading"]');
  const payoutsCard = main.locator('section', { has: page.getByRole('heading', { name: 'Payouts', exact: true }) });
  const stage = (label: string) => payoutsCard.locator('li', { hasText: label });
  const blocked = completion.locator('.alert-warning', { hasText: 'Before you can send the claim:' });
  const send = completion.getByRole('button', { name: 'Send completion claim' });
  const passed = completion.getByLabel('Passed the course');
  const certified = completion.getByLabel('Certificate date');
  const deadline = `Send the completion claim by ${calendar(f.dueOn)}, or the approval lapses.`;

  await main.getByRole('heading', { name: 'Swift water rescue technician course' }).waitFor();
  await settle(page);

  await recordShots(page, '8ix-course-completion', async (shot) => {
    await shot('hook', async () => {
      await expect(main.locator('span.rounded-full', { hasText: /^Approved$/ }).first()).toBeVisible();
      await expect(main.getByText('$450.00 is held on this line.', { exact: true })).toBeVisible();
      // A stage is paid, so it can no longer be cancelled.
      await expect(main.getByRole('button', { name: 'Cancel Request' })).toHaveCount(0);
      await page.waitForTimeout(1500);
      const due = completion.getByText(deadline, { exact: true });
      await centre(page, due);
      await expect(completion.getByRole('button', { name: 'Extend deadline' })).toHaveCount(0);
      await page.waitForTimeout(600);
    });

    await shot('answer', async () => {
      await expect(blocked.locator('li')).toHaveText([
        'Answer Passed the course.',
        'Answer Certificate date.',
        'Attach proof for Certificate date.',
      ]);
      await expect(send).toBeDisabled();
      await expect(completion.getByText('Attach proof for this under Files.', { exact: true })).toHaveCount(1);
      await centre(page, passed);
      await page.waitForTimeout(400);
      await choose(page, passed, 'yes');
      await page.waitForTimeout(500);
      await certified.focus();
      await page.waitForTimeout(200);
      await certified.fill(f.ends);
      await expect(blocked.locator('li')).toHaveText(['Attach proof for Certificate date.']);
      await centre(page, blocked);
      await expect(send).toBeDisabled();
    });

    await shot('proof', async () => {
      const what = files.getByLabel('What it is');
      await centre(page, what);
      await expect(what.locator('option')).toHaveText(['Choose', 'Certificate date', 'Something else']);
      await page.waitForTimeout(300);
      await choose(page, what, 'Certificate date');
      await page.waitForTimeout(300);
      const attach = files.locator('label', { hasText: 'Attach a file' });
      const chooser = page.waitForEvent('filechooser');
      await tap(page, attach);
      await (await chooser).setFiles({ name: CERTIFICATE, mimeType: 'image/png', buffer: png });
      await expect(toast.filter({ hasText: 'File attached' })).toBeVisible();
      const proof = files.locator('li', { hasText: CERTIFICATE });
      await expect(proof).toContainText(`Certificate date · ${CERTIFICATE}`);
      await expect(proof).toContainText('Completion proof');
      await expect(proof.getByRole('button', { name: 'Remove Certificate date' })).toBeVisible();
      expect(state.uploads).toHaveLength(1);
      const upload = state.uploads[0];
      expect(upload?.contentType).toMatch(/^multipart\/form-data; boundary=/);
      const text = upload?.body.toString('latin1') ?? '';
      expect(text.match(/Content-Disposition: form-data; name="[^"]+"/g)).toEqual([
        'Content-Disposition: form-data; name="file"',
        'Content-Disposition: form-data; name="label"',
      ]);
      expect(text).toContain(`filename="${CERTIFICATE}"`);
      expect(text).toContain('Content-Type: image/png');
      expect(text).toMatch(/name="label"\r\n\r\nCertificate date\r\n/);
      expect(upload?.body.includes(png)).toBe(true);
      await page.waitForTimeout(400);
    });

    await shot(
      'send',
      async () => {
        // The answers typed before the upload are still there: the panel is
        // keyed on updatedAt, which a file does not change.
        await expect(passed).toHaveValue('yes');
        await expect(certified).toHaveValue(f.ends);
        await expect(blocked).toHaveCount(0);
        await centre(page, send);
        await expect(send).toBeEnabled();
        await page.waitForTimeout(300);
        await tap(page, send);
        await expect(toast.filter({ hasText: 'Completion claim sent' })).toBeVisible();
        expect(state.claims).toEqual([
          {
            answers: [
              { label: 'Passed the course', value: 'yes' },
              { label: 'Certificate date', value: f.ends },
            ],
          },
        ]);
        const waiting = completion.getByText(/; waiting for the finance office to verify it\.$/);
        await expect(waiting).toBeVisible();
        // The deadline is met once the claim is sent.
        await expect(completion.getByText(deadline)).toHaveCount(0);
        await expect(send).toHaveCount(0);
        await expect(completion.locator('dl > div')).toHaveText([
          'Passed the courseYes',
          `Certificate date${calendar(f.ends)}`,
        ]);
        await centre(page, waiting);
        await page.waitForTimeout(900);
        await expect(stage('Certification')).toContainText('Waits for the verified completion claim');
        await centre(page, stage('Certification'));
      },
      async () => {
        // Off camera, after the member's hold: the finance manager signs in.
        state.who = MANAGER.id;
        await signInAs({ ...TEST_USER, ...MANAGER });
        await page.goto(`/finance/reimbursement-requests/${RR_ID}`);
        await main.getByRole('heading', { name: 'Swift water rescue technician course' }).waitFor();
        await expect(completion.getByRole('button', { name: 'Verify claim' })).toBeVisible();
        await settle(page);
        await centre(page, completion.getByRole('heading', { name: 'Completion', exact: true }));
      }
    );

    await shot(
      'verify',
      async () => {
        await expect(completion.getByRole('button', { name: 'Send back' })).toBeVisible();
        await page.waitForTimeout(700);
        const proof = files.locator('li', { hasText: CERTIFICATE });
        await centre(page, proof);
        // Sent with the claim, the proof stays.
        await expect(proof.getByRole('button', { name: 'Remove Certificate date' })).toHaveCount(0);
        await page.waitForTimeout(900);
        const verify = completion.getByRole('button', { name: 'Verify claim' });
        await centre(page, verify);
        await tap(page, verify);
        await expect(toast.filter({ hasText: 'Completion verified' })).toBeVisible();
        expect(state.verifies).toEqual([{ claimNumber: 1 }]);
        await expect(completion.getByText(/^Verified .+\.$/)).toBeVisible();
        await expect(verify).toHaveCount(0);
        await expect(stage('Certification')).toContainText('Ready to pay');
        // Paid to the member: the finance manager is offered no button.
        await expect(stage('Certification').getByRole('button')).toHaveCount(0);
        await expect(stage('Enrollment')).toContainText(f.checkNumber);
        await centre(page, completion.getByText(/^Verified .+\.$/));
      },
      async () => {
        // Off camera again: the member signs back in.
        state.who = TEST_USER.id;
        await signInAs({ ...TEST_USER, permissions: MEMBER_PERMISSIONS });
        await page.goto(`/finance/reimbursement-requests/${RR_ID}`);
        await main.getByRole('heading', { name: 'Swift water rescue technician course' }).waitFor();
        await expect(stage('Certification').getByRole('button', { name: 'Claim this payment' })).toBeVisible();
        await settle(page);
        await centre(page, completion.getByText(/^Verified .+\.$/));
      }
    );

    await shot('paid', async () => {
      await page.waitForTimeout(800);
      const certification = stage('Certification');
      await expect(certification).toContainText('Once completion is verified, to the member');
      await expect(certification).toContainText('Ready to pay');
      await expect(stage('Enrollment')).toContainText('Once approved, to the vendor');
      await expect(stage('Enrollment')).toContainText('Paid');
      // A finance reader sees the check's number; the member does not.
      await expect(stage('Enrollment')).not.toContainText(f.checkNumber);
      await centre(page, certification);
      await page.waitForTimeout(500);
    });
  });

  // The upload, the claim and the verify, and nothing else.
  expect(state.writes).toEqual([
    `POST /api/v1/finance/reimbursement-requests/${RR_ID}/documents`,
    `POST /api/v1/finance/reimbursement-requests/${RR_ID}/completion`,
    `POST /api/v1/finance/reimbursement-requests/${RR_ID}/completion/verify`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
