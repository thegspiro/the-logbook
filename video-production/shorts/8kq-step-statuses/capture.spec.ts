import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8KQ — "Reading a Request's Approval Steps", on a phone, as the member
 * who raised both requests (finance.request only). Read-only: nothing is
 * approved, denied or changed.
 *
 * The department's purchase-request chain, Equipment Purchase Approval, has
 * four steps: 1 Lieutenant review (Lieutenant position), 2 Captain approval
 * (Captain position, Auto-approve under $5,000), 3 Board notice
 * (notification), 4 Chief approval (Fire Chief position).
 *
 * PR-<year>-0072, "Thermal imaging camera for Engine 3", $3,800.00: the
 * captain's step was Auto-Approved when it was submitted, a lieutenant
 * approved the first step with a note, the board notice was then marked Sent,
 * and the request waits on the Chief: "Waiting on Fire Chief position." with
 * no buttons, since the member is not the Chief.
 *
 * PR-<year>-0065, "Hydraulic rescue tool for Rescue 1", $6,400.00 (over the
 * captain's auto-approve amount): the lieutenant approved, the captain denied
 * it with a reason, and the board notice and the Chief's step read Skipped.
 *
 * The stand-in server derives every step's status from the backend's rules
 * rather than stating it: FinanceService.create_approval_records
 * (Auto-Approved when an approval step's amount is under its
 * auto_approve_under, otherwise Pending), _advance_reachable_steps (a
 * notification step whose earlier steps are all Approved, Auto-Approved or
 * Sent — _PRIOR_STEP_SATISFIED — is marked Sent with acted_at, and nothing is
 * emailed; nothing advances once a step is Denied), approve_step /
 * deny_step (only the current step, the first Pending one, by a member who
 * holds its position — user_matches_step — and never the requester), and
 * _terminate_pending_steps (a denial marks every other Pending step Skipped
 * and denies the request with the step's notes as its reason). The detail
 * response carries the steps as _with_approval_steps builds them, with
 * step_actor_flags' assignee_label (describe_assignee: "<Position>
 * position", "any finance approver" for a notification step) and can_act
 * false for this member.
 *
 * Asserted: each step's badge text and order on both pages; the approved and
 * denied steps' notes and times; the panel "Waiting on Fire Chief
 * position." with no Approve or Deny; the Denied badge and the Denial Reason;
 * no write of any kind; no GET left unmocked. Names, vendors and amounts are
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const CHAIN = 'chain-equipment';
const LINE = 'b0000000-0000-4000-8000-000000000044';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const PR_A = 'c0000000-0000-4000-8000-000000000072';
const PR_B = 'c0000000-0000-4000-8000-000000000065';
const PERMISSIONS = ['finance.request'];

const POSITIONS: Record<string, string> = {
  lieutenant: 'Lieutenant',
  captain: 'Captain',
  fire_chief: 'Fire Chief',
};
/** Members who decide steps, and the positions they hold. */
const MEMBERS: Record<string, string[]> = {
  'u-lt-ferris': ['lieutenant'],
  'u-capt-amari': ['captain'],
  'u-chief-dalton': ['fire_chief'],
  [TEST_USER.id]: [],
};

interface ChainStep {
  id: string;
  name: string;
  order: number;
  type: 'approval' | 'notification';
  position: string | null;
  autoUnder: number | null;
}
const STEPS: ChainStep[] = [
  { id: 'step-lt', name: 'Lieutenant review', order: 1, type: 'approval', position: 'lieutenant', autoUnder: null },
  { id: 'step-capt', name: 'Captain approval', order: 2, type: 'approval', position: 'captain', autoUnder: 5000 },
  { id: 'step-board', name: 'Board notice', order: 3, type: 'notification', position: null, autoUnder: null },
  { id: 'step-chief', name: 'Chief approval', order: 4, type: 'approval', position: 'fire_chief', autoUnder: null },
];

const APPROVED_NOTE = 'Matches the station’s replacement list.';
const DENIED_NOTE = 'Not in this year’s plan. Raise it again with next year’s budget.';

type Status = 'pending' | 'approved' | 'denied' | 'skipped' | 'auto_approved' | 'sent';
interface StepRecord {
  id: string;
  step: ChainStep;
  status: Status;
  actedBy: string | null;
  actedAt: string | null;
  notes: string | null;
  createdAt: string;
}
interface Decision {
  action: 'approve' | 'deny';
  by: string;
  at: string;
  notes: string;
}

const SATISFIED: Status[] = ['approved', 'auto_approved', 'sent'];

/** _advance_reachable_steps: mark a reachable notification step Sent. */
function advance(records: StepRecord[], at: string) {
  if (records.some((r) => r.status === 'denied')) return;
  for (const record of records) {
    if (record.status !== 'pending') continue;
    const priorDone = records
      .filter((p) => p.step.order < record.step.order)
      .every((p) => SATISFIED.includes(p.status));
    if (priorDone && record.step.type === 'notification') {
      record.status = 'sent';
      record.actedAt = at;
    }
  }
}

/**
 * create_approval_records, then each decision through approve_step or
 * deny_step. Returns the records and the request's resulting status.
 */
function route(entityId: string, amount: number, requester: string, submittedAt: string, decisions: Decision[]) {
  const records: StepRecord[] = [...STEPS]
    .sort((a, b) => a.order - b.order)
    .map((step) => ({
      id: `rec-${entityId.slice(-4)}-${step.id}`,
      step,
      status:
        step.type === 'approval' && step.autoUnder !== null && amount < step.autoUnder ? 'auto_approved' : 'pending',
      actedBy: null,
      actedAt: null,
      notes: null,
      createdAt: submittedAt,
    }));
  advance(records, submittedAt);
  let status = 'pending_approval';
  let denialReason: string | null = null;
  for (const d of decisions) {
    // _ensure_current_step: only the first Pending record may be decided.
    const current = records.find((r) => r.status === 'pending');
    if (!current || current.step.type !== 'approval') throw new Error('no approval step to decide');
    // user_matches_step for a position step.
    if (!current.step.position || !(MEMBERS[d.by] ?? []).includes(current.step.position)) {
      throw new Error(`${d.by} is not the approver of ${current.step.name}`);
    }
    // _assert_may_approve: never the requester.
    if (d.action === 'approve' && d.by === requester) throw new Error('separation of duties');
    current.status = d.action === 'approve' ? 'approved' : 'denied';
    current.actedBy = d.by;
    current.actedAt = d.at;
    current.notes = d.notes;
    if (d.action === 'approve') {
      advance(records, d.at);
      if (!records.some((r) => r.status === 'pending')) status = 'approved';
    } else {
      // _terminate_pending_steps, then _finalize_denial.
      for (const other of records) if (other !== current && other.status === 'pending') other.status = 'skipped';
      status = 'denied';
      denialReason = d.notes;
    }
  }
  return { records, status, denialReason };
}

/** describe_assignee for a step. */
function assigneeLabel(step: ChainStep): string {
  if (step.type === 'notification' || !step.position) return 'any finance approver';
  return `${POSITIONS[step.position] ?? step.position} position`;
}

/** The records as _with_approval_steps serializes them, for this viewer. */
function stepPayload(entityId: string, records: StepRecord[], viewer: string) {
  const current = records.find((r) => r.status === 'pending');
  return records.map((r) => {
    const matched =
      r === current && r.step.type === 'approval' && !!r.step.position
        ? (MEMBERS[viewer] ?? []).includes(r.step.position)
        : false;
    return {
      id: r.id,
      chainId: CHAIN,
      stepId: r.step.id,
      entityType: 'purchase_request',
      entityId,
      status: r.status,
      assignedTo: null,
      actedBy: r.actedBy,
      actedAt: r.actedAt,
      notes: r.notes,
      stepName: r.step.name,
      stepOrder: r.step.order,
      createdAt: r.createdAt,
      assigneeLabel: assigneeLabel(r.step),
      canAct: matched,
      // may_override: this member is no approvals administrator.
      requiresOverride: false,
      approveRefusal: null,
    };
  });
}

const state = {
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  const aSubmitted = zoned(zoneDay(-3), 14, 5).toISOString();
  const aApproved = zoned(zoneDay(-2), 9, 40).toISOString();
  const bSubmitted = zoned(zoneDay(-9), 11, 20).toISOString();
  const bApproved = zoned(zoneDay(-8), 8, 15).toISOString();
  const bDenied = zoned(zoneDay(-7), 16, 30).toISOString();
  const a = route(PR_A, 3800, TEST_USER.id, aSubmitted, [
    { action: 'approve', by: 'u-lt-ferris', at: aApproved, notes: APPROVED_NOTE },
  ]);
  const b = route(PR_B, 6400, TEST_USER.id, bSubmitted, [
    { action: 'approve', by: 'u-lt-ferris', at: bApproved, notes: 'Needed for the new extrication standard.' },
    { action: 'deny', by: 'u-capt-amari', at: bDenied, notes: DENIED_NOTE },
  ]);
  return {
    year,
    now: zoned(today, 10, 0),
    stamp,
    a: { ...a, created: zoned(zoneDay(-3), 13, 50).toISOString(), approvedAt: aApproved },
    b: { ...b, created: zoned(zoneDay(-9), 11, 5).toISOString(), deniedAt: bDenied },
    fy: {
      id: `fy-${year}`,
      organizationId: ORG,
      name: `FY ${year}`,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
      status: 'active',
      isLocked: false,
      closeDue: false,
      planningStage: null,
      requestDeadline: null,
      requestsOpen: false,
      createdBy: TEST_USER.id,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** PurchaseRequestResponse, as the detail endpoint builds it for the requester. */
function purchaseRequest(
  f: Fixtures,
  which: 'a' | 'b'
): Record<string, unknown> & { approvalSteps: ReturnType<typeof stepPayload> } {
  const isA = which === 'a';
  const routed = isA ? f.a : f.b;
  const id = isA ? PR_A : PR_B;
  return {
    id,
    organizationId: ORG,
    requestNumber: `PR-${f.year}-${isA ? '0072' : '0065'}`,
    fiscalYearId: f.fy.id,
    budgetId: LINE,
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
    requestedBy: TEST_USER.id,
    title: isA ? 'Thermal imaging camera for Engine 3' : 'Hydraulic rescue tool for Rescue 1',
    description: isA
      ? 'Replaces the camera that failed its annual check.'
      : 'A battery spreader and cutter set for vehicle extrication.',
    vendor: isA ? 'Example Thermal Optics' : 'Example Rescue Supply',
    estimatedAmount: isA ? '3800.00' : '6400.00',
    actualAmount: null,
    paidDifference: null,
    status: routed.status,
    priority: 'medium',
    approvedBy: null,
    approvedAt: null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    // Dual approval is off in this department.
    awaitingSecondApproval: false,
    approveRefusal: null,
    denialReason: routed.denialReason,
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
    createdAt: routed.created,
    updatedAt: isA ? f.a.approvedAt : f.b.deniedAt,
    approvalSteps: stepPayload(id, routed.records, TEST_USER.id),
  };
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance request that no route
  // below answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance'),
    (r) => {
      const req = r.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return r.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (r) => json(r, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (r) =>
    json(r, { configured: true, enabled_modules: ['events', 'training', 'finance'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (r) => json(r, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (r) => json(r, []));
  await page.route('**/api/v1/training/waivers/requests/attention', (r) => json(r, { decides: false, pending: 0 }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (r) => json(r, { decides: false, pending: 0 }));
  await page.route('**/api/v1/finance/my-budgets/summary', (r) => json(r, { ownsAny: false }));
  await page.route('**/api/v1/finance/fiscal-years', (r) => json(r, [f.fy]));
  await page.route('**/api/v1/finance/quickbooks/postings**', (r) => json(r, []));
  for (const which of ['a', 'b'] as const) {
    const id = which === 'a' ? PR_A : PR_B;
    await page.route(
      (url) => url.pathname === `/api/v1/finance/purchase-requests/${id}`,
      (r) => (r.request().method() === 'GET' ? json(r, purchaseRequest(f, which)) : r.fallback())
    );
  }
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen. From the top, so the next page does not
  // open scrolled to where the last one was.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kq-step-statuses', async ({ page }) => {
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

  // The stand-in's rules give each step the status the backend would.
  expect(f.a.status).toBe('pending_approval');
  expect(f.a.records.map((r) => r.status)).toEqual(['approved', 'auto_approved', 'sent', 'pending']);
  expect(f.a.records[2]?.actedAt).toBe(f.a.approvedAt);
  expect(f.b.status).toBe('denied');
  expect(f.b.records.map((r) => r.status)).toEqual(['approved', 'denied', 'skipped', 'skipped']);
  expect(f.b.denialReason).toBe(DENIED_NOTE);
  expect(() =>
    route(PR_A, 3800, TEST_USER.id, f.a.created, [
      { action: 'approve', by: 'u-chief-dalton', at: f.a.approvedAt, notes: '' },
    ])
  ).toThrow('not the approver');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, f);

  const main = page.getByRole('main');
  const titleA = main.getByRole('heading', { name: 'Thermal imaging camera for Engine 3', level: 1 });
  const titleB = main.getByRole('heading', { name: 'Hydraulic rescue tool for Rescue 1', level: 1 });
  const headerBadge = (title: Locator, label: string) =>
    title.locator('xpath=following-sibling::span[1]').filter({ hasText: new RegExp(`^${label}$`) });
  const timeline = main
    .getByRole('heading', { name: 'Approval Timeline', level: 2 })
    .locator('xpath=ancestor::div[contains(@class,"card")][1]');
  const row = (name: string) =>
    timeline.locator('div.relative.flex').filter({ has: page.getByText(name, { exact: true }) });
  const badge = (name: string) => row(name).locator('span.rounded-full');
  const actedAt = (name: string) => row(name).locator('p.text-xs');
  const names = timeline.locator('div.relative.flex span.text-sm.font-medium');
  const waiting = timeline.getByText('Waiting on', { exact: false });
  const button = (name: string) => main.getByRole('button', { name, exact: true });

  const expectSteps = async (expected: [string, string][]) => {
    await expect(names).toHaveText(expected.map(([n]) => n));
    for (const [name, label] of expected) await expect(badge(name)).toHaveText(label);
  };

  // Off camera, both pages once, so the dev server has built their code
  // before the shots reach them.
  await page.goto(`/finance/purchase-requests/${PR_B}`);
  await titleB.waitFor();
  await page.goto(`/finance/purchase-requests/${PR_A}`);
  await titleA.waitFor();
  await settle(page);

  await recordShots(page, '8kq-step-statuses', async (shot) => {
    await shot('hook', async () => {
      await expect(headerBadge(titleA, 'Pending Approval')).toBeVisible();
      await expect(main.getByText(`PR-${f.year}-0072`, { exact: true })).toBeVisible();
      await page.waitForTimeout(2200);
      await centre(page, main.getByRole('heading', { name: 'Approval Timeline', level: 2 }));
      await page.waitForTimeout(1200);
    });

    await shot('approved', async () => {
      await expectSteps([
        ['Lieutenant review', 'Approved'],
        ['Captain approval', 'Auto-Approved'],
        ['Board notice', 'Sent'],
        ['Chief approval', 'Pending'],
      ]);
      await expect(row('Lieutenant review')).toContainText(APPROVED_NOTE);
      await expect(actedAt('Lieutenant review')).toHaveCount(1);
      await centre(page, row('Lieutenant review'));
      await page.waitForTimeout(1500);
    });

    await shot('auto', async () => {
      // Auto-approved at submission: no time and no note.
      await expect(actedAt('Captain approval')).toHaveCount(0);
      await expect(row('Captain approval').locator('p')).toHaveCount(0);
      await centre(page, row('Captain approval'));
      await page.waitForTimeout(1500);
    });

    await shot('sent', async () => {
      // Marked Sent when the lieutenant's approval made it reachable.
      await expect(actedAt('Board notice')).toHaveCount(1);
      await expect(actedAt('Board notice')).toHaveText((await actedAt('Lieutenant review').textContent()) ?? '');
      await centre(page, row('Board notice'));
      await page.waitForTimeout(1500);
    });

    await shot('pending', async () => {
      await expect(waiting).toHaveText('Waiting on Fire Chief position.');
      await expect(timeline.getByText('You can approve or deny this step.')).toHaveCount(0);
      await expect(button('Approve')).toHaveCount(0);
      await expect(button('Deny')).toHaveCount(0);
      await expect(actedAt('Chief approval')).toHaveCount(0);
      await centre(page, row('Chief approval'));
      await page.waitForTimeout(1800);
      await centre(page, waiting);
      await page.waitForTimeout(1800);
    });

    await shot('denied', async () => {
      await goInApp(page, `/finance/purchase-requests/${PR_B}`);
      await titleB.waitFor();
      await expect(headerBadge(titleB, 'Denied')).toBeVisible();
      await expect(main.getByText('Denial Reason', { exact: true })).toBeVisible();
      await expect(main.getByText(DENIED_NOTE).first()).toBeVisible();
      await expectSteps([
        ['Lieutenant review', 'Approved'],
        ['Captain approval', 'Denied'],
        ['Board notice', 'Skipped'],
        ['Chief approval', 'Skipped'],
      ]);
      await expect(row('Captain approval')).toContainText(DENIED_NOTE);
      await expect(actedAt('Captain approval')).toHaveCount(1);
      // A denied request waits on nobody.
      await expect(waiting).toHaveCount(0);
      await page.waitForTimeout(1500);
      await centre(page, main.getByText('Denial Reason', { exact: true }));
      await page.waitForTimeout(1800);
      await centre(page, row('Captain approval'));
      await page.waitForTimeout(1500);
    });

    await shot('skipped', async () => {
      await expect(actedAt('Board notice')).toHaveCount(0);
      await expect(actedAt('Chief approval')).toHaveCount(0);
      await centre(page, row('Board notice'));
      await page.waitForTimeout(2000);
    });
  });

  // Read-only: nothing was written.
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
