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
 * Short 8JP — "The Deadline for Claiming Expenses", on a phone, as three
 * people.
 *
 * A settings administrator (settings.manage, with finance.view and
 * finance.configure_approvals to open the page) finds the card "Deadline for
 * claiming expenses" on Finance › Settings › Approval Chains reading "Off:
 * expenses are accepted however old they are.", chooses Warn under "When an
 * expense is late", leaves Days allowed at 60 and taps Save:
 * SubstantiationSettingsCard sends PATCH /organization/settings with
 * {finance: {substantiation_mode, substantiation_days}}, re-reads GET
 * /finance/settings and toasts "Expense deadline saved"; the card then reads
 * "Warn: expenses must be claimed within 60 days."
 *
 * Off camera the member (finance.request alone) signs in on their draft
 * "Pump operator course": Course registration, $150.00, ten days ago, and the
 * pump operator manual, $46.50, bought ninety days ago, each with its
 * receipt. Submit for Approval sends POST .../submit with no body; the toast
 * "Expense report submitted for approval", the report reads Pending Approval,
 * the manual's line carries "Submitted late" and the report says "1 line was
 * submitted after the department’s deadline for claiming expenses."
 *
 * Off camera the Treasurer (finance.view, finance.approve), whom the step
 * names, opens Approvals: the row carries "1 late line". Approve opens
 * "Approve request"; its Approve opens "Approve late expenses?", and "I've
 * reviewed it, approve" sends POST /finance/approvals/{step}/approve with
 * {acknowledgeLateSubstantiation: true}; the toast "Approved", and nothing is
 * left waiting.
 *
 * The stand-in server applies FinanceSettingsUpdate (mode off/warn/block,
 * days 1–60) behind settings.manage / organization.update_settings;
 * submit_expense_report (the member's own draft, a total above zero, a
 * receipt on every line, then late_items against the department's day:
 * block refuses with its message, warn marks each late line
 * substantiated_late, the report waits on its chain's one Treasurer step);
 * and approve_step (the named approver, not the submitter, a pending step,
 * then _take_late_acknowledgement: refused without the confirmation, and the
 * first one recorded on the report; the one-step chain then approves it).
 *
 * Asserted: exactly three writes in order, with their bodies exactly; the
 * card, toasts, badges and dialog text on screen; no GET left unmocked. Every
 * name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const ER_ID = 'c0000000-0000-4000-8000-000000000171';
const REGISTRATION = 'c0000000-0000-4000-8000-000000000172';
const MANUAL = 'c0000000-0000-4000-8000-000000000173';
const STEP_RECORD = 'c0000000-0000-4000-8000-000000000174';
const BASE = '/api/v1/finance/expense-reports';
const SETTINGS_PATH = '/api/v1/organization/settings';
const SUBMIT_PATH = `${BASE}/${ER_ID}/submit`;
const APPROVE_PATH = `/api/v1/finance/approvals/${STEP_RECORD}/approve`;
const TITLE = 'Pump operator course';

const ADMIN_PERMISSIONS = ['settings.manage', 'finance.view', 'finance.configure_approvals'];
const ADMIN = { ...TEST_USER, permissions: ADMIN_PERMISSIONS };
const MEMBER = {
  id: 'u-jellery',
  username: 'jellery',
  email: 'jellery@example.com',
  first_name: 'Jordan',
  last_name: 'Ellery',
  permissions: ['finance.request'],
};
const TREASURER = {
  id: 'u-sokafor',
  username: 'sokafor',
  email: 'sokafor@example.com',
  first_name: 'Sam',
  last_name: 'Okafor',
  permissions: ['finance.view', 'finance.approve'],
  // The chain's step names the Treasurer position.
  positions: ['treasurer'],
};
type Person = typeof ADMIN | typeof MEMBER | typeof TREASURER;

const cents = (value: string) => Math.round(Number(value) * 100);
const money = (c: number) => `${String(Math.floor(c / 100))}.${String(c % 100).padStart(2, '0')}`;
const daysBetween = (later: string, earlier: string) =>
  Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000);

interface StoredLine {
  id: string;
  description: string;
  amount: string;
  // Entered as a date and stored at midnight (expense_substantiation.incurred_day).
  dateIncurred: string;
  expenseType: string;
  receiptDocumentId: string | null;
  substantiatedLate: boolean;
}

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const bought = zoneDay(-90);
  const boughtLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    bought
  );
  const lines: StoredLine[] = [
    {
      id: REGISTRATION,
      description: 'Course registration',
      amount: '150.00',
      dateIncurred: `${dayKey(zoneDay(-10))}T00:00:00Z`,
      expenseType: 'training_reimbursement',
      receiptDocumentId: 'doc-172',
      substantiatedLate: false,
    },
    {
      id: MANUAL,
      description: `Pump operator manual, bought ${boughtLabel}`,
      amount: '46.50',
      dateIncurred: `${dayKey(bought)}T00:00:00Z`,
      expenseType: 'training_reimbursement',
      receiptDocumentId: 'doc-173',
      substantiatedLate: false,
    },
  ];
  return {
    today: dayKey(today),
    year,
    now: zoned(today, 10, 0),
    made: zoned(zoneDay(-2), 19, 10).toISOString(),
    submittedAt: zoned(today, 10, 4).toISOString(),
    approvedAt: zoned(today, 10, 12).toISOString(),
    stamp: zoned(zoneDay(-200), 9, 0).toISOString(),
    lines,
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const state = {
  who: ADMIN as Person,
  settings: { mode: 'off', days: 60 },
  status: 'draft' as 'draft' | 'pending_approval' | 'approved',
  submittedAt: null as string | null,
  approvedBy: null as string | null,
  approvedAt: null as string | null,
  lateAcknowledgedBy: null as string | null,
  lateAcknowledgedAt: null as string | null,
  step: null as null | { status: 'pending' | 'approved'; actedBy: string | null; actedAt: string | null },
  lines: [] as StoredLine[],
  bodies: [] as { path: string; body: string | null; who: string }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const holds = (permission: string) => (state.who.permissions as string[]).includes(permission);
const lateCount = () => state.lines.filter((l) => l.substantiatedLate).length;
const total = () => state.lines.reduce((s, l) => s + cents(l.amount), 0);

/** FinanceSettingsResponse. */
function financeSettings() {
  return {
    dualApprovalThreshold: null,
    dualApprovalThresholds: ['purchase_request', 'check_request', 'expense_report', 'reimbursement_request'].map(
      (entityType) => ({ entityType, threshold: null, followsDefault: true })
    ),
    secondApproverPosition: null,
    secondApproverPositionName: null,
    substantiationMode: state.settings.mode,
    substantiationDays: state.settings.days,
    fundOverspendMode: 'warn',
    mileageRate: null,
    advanceReturnMethod: 'fixed_date',
  };
}

/** ApprovalStepRecordResponse, with the viewer's assignee fields. */
function stepRow(f: Fixtures) {
  if (!state.step) return null;
  return {
    id: STEP_RECORD,
    chainId: 'ch-expenses',
    stepId: 'step-treasurer',
    entityType: 'expense_report',
    entityId: ER_ID,
    status: state.step.status,
    assignedTo: null,
    actedBy: state.step.actedBy,
    actedAt: state.step.actedAt,
    notes: null,
    stepName: 'Treasurer approval',
    stepOrder: 1,
    createdAt: state.submittedAt ?? f.submittedAt,
    assigneeLabel: 'Treasurer position',
    canAct: state.step.status === 'pending' && state.who.id === TREASURER.id,
    requiresOverride: false,
  };
}

/** ExpenseLineItemResponse. */
function lineRow(f: Fixtures, line: StoredLine) {
  return {
    id: line.id,
    expenseReportId: ER_ID,
    budgetId: 'bud-training',
    budgetLabel: 'Training',
    description: line.description,
    amount: line.amount,
    dateIncurred: line.dateIncurred,
    expenseType: line.expenseType,
    receiptUrl: null,
    receiptDocumentId: line.receiptDocumentId,
    receiptFileUrl: `${BASE}/${ER_ID}/items/${line.id}/receipt`,
    merchant: null,
    substantiatedLate: line.substantiatedLate,
    functionalClass: null,
    effectiveFunctionalClass: null,
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    mileageTrips: null,
    mileageRate: null,
    totalMiles: null,
    createdAt: f.made,
  };
}

/** ExpenseReportResponse, as the detail and submit endpoints build it. */
function reportRow(f: Fixtures) {
  const step = stepRow(f);
  return {
    id: ER_ID,
    organizationId: ORG,
    reportNumber: `ER-${String(f.year)}-0044`,
    submittedBy: MEMBER.id,
    fiscalYearId: 'fy-current',
    title: TITLE,
    description: null,
    totalAmount: money(total()),
    status: state.status,
    approvedBy: state.approvedBy,
    approvedAt: state.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    paidAt: null,
    paymentMethod: null,
    qbExportedAt: null,
    notes: null,
    advanceId: null,
    advanceApplied: null,
    submittedAt: state.submittedAt,
    // ExpenseReportResponse._count_late_lines.
    lateLineCount: lateCount(),
    lateAcknowledgedBy: state.lateAcknowledgedBy,
    lateAcknowledgedAt: state.lateAcknowledgedAt,
    // is_awaiting_late_acknowledgement: false while the chain's step waits.
    awaitingLateAcknowledgement: false,
    budgetCommittedAt: null,
    fundShortfall: null,
    grantWarnings: [],
    purchaseRequestId: null,
    purchaseRequestNumber: null,
    reimbursementCheckId: null,
    reimbursementCheckNumber: null,
    reimbursementCheckStatus: null,
    amountOwed: money(total()),
    createdAt: f.made,
    updatedAt: state.submittedAt ?? f.made,
    lineItems: state.lines.map((l) => lineRow(f, l)),
    approvalSteps: step ? [step] : [],
  };
}

/** get_pending_approvals for the viewer: the step that names them, while it waits. */
function pendingList() {
  if (state.who.id !== TREASURER.id || state.status !== 'pending_approval' || state.step?.status !== 'pending') {
    return [];
  }
  return [
    {
      stepRecordId: STEP_RECORD,
      entityType: 'expense_report',
      entityId: ER_ID,
      entityTitle: TITLE,
      entityAmount: money(total()),
      requesterName: `${MEMBER.first_name} ${MEMBER.last_name}`,
      stepName: 'Treasurer approval',
      stepOrder: 1,
      submittedAt: state.submittedAt,
      approverType: 'position',
      approverValue: 'treasurer',
      assigneeLabel: 'Treasurer position',
      canAct: true,
      requiresOverride: false,
      lateLineCount: lateCount(),
      fundShortfall: null,
      grantWarnings: [],
      emailDelivery: null,
      emailStatusAt: null,
      emailLinkVersion: 0,
      canResendEmail: false,
    },
  ];
}

type Out = { status: number; body?: unknown };
type Detail = { loc: (string | number)[]; msg: string; type: string };

/** PATCH /organization/settings, for the finance section's two deadline keys. */
function updateSettings(body: Record<string, unknown>): Out {
  if (!holds('settings.manage') && !holds('organization.update_settings')) {
    return { status: 403, body: { detail: 'Insufficient permissions' } };
  }
  const finance = (body.finance ?? {}) as Record<string, unknown>;
  const detail: Detail[] = [];
  if (
    'substantiation_mode' in finance &&
    !['off', 'warn', 'block', null].includes(finance.substantiation_mode as string)
  ) {
    detail.push({
      loc: ['body', 'finance', 'substantiation_mode'],
      msg: "Input should be 'off', 'warn' or 'block'",
      type: 'literal_error',
    });
  }
  if ('substantiation_days' in finance && finance.substantiation_days !== null) {
    const d = finance.substantiation_days;
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 60) {
      detail.push({
        loc: ['body', 'finance', 'substantiation_days'],
        msg: 'Input should be between 1 and 60',
        type: 'less_than_equal',
      });
    }
  }
  if (detail.length > 0) return { status: 422, body: { detail } };
  if (typeof finance.substantiation_mode === 'string') state.settings.mode = finance.substantiation_mode;
  if (typeof finance.substantiation_days === 'number') state.settings.days = finance.substantiation_days;
  return {
    status: 200,
    body: { finance: { substantiation_mode: state.settings.mode, substantiation_days: state.settings.days } },
  };
}

/** FinanceService.submit_expense_report for this draft. */
function submit(f: Fixtures): Out {
  // _requester_scope: without finance.manage, only the caller's own report.
  if (state.who.id !== MEMBER.id && !holds('finance.manage')) {
    return { status: 404, body: { detail: 'Expense report not found' } };
  }
  if (state.status !== 'draft') return { status: 400, body: { detail: 'Only draft reports can be submitted' } };
  if (total() <= 0) return { status: 400, body: { detail: 'Expense report must have line items' } };
  const missing = state.lines.filter((l) => !l.receiptDocumentId);
  if (missing.length > 0) {
    return {
      status: 400,
      body: {
        detail: `Attach a receipt to every line before submitting. Missing: ${missing.map((l) => `"${l.description}"`).join(', ')}.`,
      },
    };
  }
  const { mode, days } = state.settings;
  // late_items, measured from the department's day of submission.
  const late =
    mode === 'off' ? [] : state.lines.filter((l) => daysBetween(f.today, l.dateIncurred.slice(0, 10)) - days > 0);
  if (late.length > 0 && mode === 'block') {
    const named = late
      .slice(0, 3)
      .map((l) => `"${l.description}"`)
      .join(', ');
    return {
      status: 400,
      body: {
        detail: `Expenses must be submitted within ${String(days)} days of being incurred. ${String(late.length)} line${late.length !== 1 ? 's' : ''} ${late.length !== 1 ? 'were' : 'was'} incurred more than ${String(days)} days before submission: ${named}. Ask the Treasurer how to claim them.`,
      },
    };
  }
  for (const line of state.lines) line.substantiatedLate = late.includes(line);
  state.submittedAt = f.submittedAt;
  // The department's expense report chain: one Treasurer step, below any
  // second-approver threshold.
  state.status = 'pending_approval';
  state.step = { status: 'pending', actedBy: null, actedAt: null };
  return { status: 200, body: reportRow(f) };
}

/** approve_step, then _take_late_acknowledgement and _finalize_approval. */
function approve(f: Fixtures, body: Record<string, unknown>): Out {
  const unknownKeys = Object.keys(body).filter(
    (k) => !['notes', 'overrideReason', 'acknowledgeLateSubstantiation'].includes(k)
  );
  if (unknownKeys.length > 0) {
    return {
      status: 422,
      body: {
        detail: unknownKeys.map((k) => ({
          loc: ['body', k],
          msg: 'Extra inputs are not permitted',
          type: 'extra_forbidden',
        })),
      },
    };
  }
  if (!state.step) return { status: 400, body: { detail: 'Approval step record not found' } };
  if (state.step.status !== 'pending') return { status: 400, body: { detail: 'This step is not pending approval' } };
  // assert_different_person: never the submitter.
  if (state.who.id === MEMBER.id) {
    return {
      status: 400,
      body: {
        detail:
          'You cannot approve your own expense report. Separation of duties requires a second person, so this must go to another authorized approver.',
      },
    };
  }
  // _authorize_step_actor: the step names the Treasurer position.
  if (state.who.id !== TREASURER.id) {
    return { status: 403, body: { detail: 'This step is waiting on Treasurer position.' } };
  }
  const late = lateCount();
  if (late > 0) {
    if (body.acknowledgeLateSubstantiation !== true) {
      return {
        status: 400,
        body: {
          detail: `This report has ${String(late)} line${late !== 1 ? 's' : ''} submitted after the department's substantiation deadline. Confirm you have reviewed them to approve it.`,
        },
      };
    }
    if (!state.lateAcknowledgedAt) {
      state.lateAcknowledgedBy = state.who.id;
      state.lateAcknowledgedAt = f.approvedAt;
    }
  }
  state.step = { status: 'approved', actedBy: state.who.id, actedAt: f.approvedAt };
  state.status = 'approved';
  state.approvedBy = state.who.id;
  state.approvedAt = f.approvedAt;
  return { status: 200, body: { ...stepRow(f), notes: typeof body.notes === 'string' ? body.notes : null } };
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
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  await page.route('**/api/v1/finance/settings', (route) => json(route, financeSettings()));
  await page.route(
    (url) => url.pathname === SETTINGS_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'PATCH') return route.fallback();
      state.bodies.push({ path: SETTINGS_PATH, body: req.postData(), who: state.who.id });
      const out = updateSettings((req.postDataJSON() ?? {}) as Record<string, unknown>);
      return json(route, out.body, out.status);
    }
  );

  // Finance › Settings › Approval Chains.
  await page.route('**/api/v1/finance/budget-categories**', (route) => json(route, []));
  await page.route('**/api/v1/finance/approval-chains/approver-coverage**', (route) =>
    json(route, [
      {
        chainId: 'ch-expenses',
        chainName: 'Expense Reports',
        chainIsActive: true,
        stepId: 'step-treasurer',
        stepName: 'Treasurer approval',
        stepOrder: 1,
        approverType: 'position',
        approverValue: 'treasurer',
        assigneeLabel: 'Treasurer',
        eligibleActiveCount: 1,
        problem: null,
        pendingRequestCount: 0,
      },
    ])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) =>
      json(route, [
        {
          id: 'ch-expenses',
          organizationId: ORG,
          name: 'Expense Reports',
          description: null,
          appliesTo: 'expense_report',
          minAmount: null,
          maxAmount: null,
          budgetCategoryId: null,
          isDefault: true,
          isActive: true,
          createdBy: TEST_USER.id,
          createdAt: f.stamp,
          updatedAt: f.stamp,
          steps: [
            {
              id: 'step-treasurer',
              chainId: 'ch-expenses',
              stepOrder: 1,
              name: 'Treasurer approval',
              stepType: 'approval',
              approverType: 'position',
              approverValue: 'treasurer',
              allowSelfApproval: false,
              autoApproveUnder: null,
              required: true,
              createdAt: f.stamp,
            },
          ],
        },
      ])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, [{ id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer' }])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles/permissions',
    (route) => json(route, [{ name: 'finance.approve' }, { name: 'finance.manage' }])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) =>
      json(
        route,
        [TEST_USER, MEMBER, TREASURER].map((u) => ({
          id: u.id,
          username: u.username,
          first_name: u.first_name,
          last_name: u.last_name,
          status: 'active',
        }))
      )
  );

  // The member's report.
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [
      { id: 'fy-current', name: `FY ${String(f.year)}`, status: 'active', requestDeadline: null, requestsOpen: false },
    ])
  );
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('entity_type')).toBe('expense_report');
    return json(route, {
      chainName: 'Expense Reports',
      manual: false,
      steps: [
        {
          name: 'Treasurer approval',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Treasurer position',
          autoApproved: false,
        },
      ],
      secondApproverRequired: false,
    });
  });
  await page.route(
    (url) => url.pathname === `${BASE}/${ER_ID}`,
    (route) => (route.request().method() === 'GET' ? json(route, reportRow(f)) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === SUBMIT_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      state.bodies.push({ path: SUBMIT_PATH, body: req.postData(), who: state.who.id });
      const out = submit(f);
      return json(route, out.body, out.status);
    }
  );

  // Approvals.
  await page.route('**/api/v1/finance/approvals/pending**', (route) => {
    // require_permission("finance.approve").
    if (!holds('finance.approve')) return json(route, { detail: 'Insufficient permissions' }, 403);
    return json(route, pendingList());
  });
  await page.route('**/api/v1/finance/cover-approvals/pending**', (route) => json(route, []));
  // The report has a chain step waiting, so it is not decided on its own page.
  await page.route('**/api/v1/finance/approvals/unrouted**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === APPROVE_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      state.bodies.push({ path: APPROVE_PATH, body: req.postData(), who: state.who.id });
      const out = approve(f, (req.postDataJSON() ?? {}) as Record<string, unknown>);
      return json(route, out.body, out.status);
    }
  );
}

/** Off camera: sign in as someone else, and open their page afresh. */
async function becomes(page: Page, person: Person, path: string) {
  state.who = person;
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, ...person }));
  await page.goto(path);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jp-expense-deadline', async ({ page }) => {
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
  state.lines = f.lines;
  const manual = f.lines[1];
  if (!manual) throw new Error('fixtures');
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: ADMIN_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/settings/approval-chains');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const card = main.getByRole('region', { name: 'Deadline for claiming expenses' });
  await card.waitFor();
  await expect(card.getByText('Off: expenses are accepted however old they are.').first()).toBeVisible();
  await settle(page);

  const radio = (label: string) => card.getByRole('radio', { name: label, exact: true });
  const daysBox = card.getByLabel('Days allowed');

  await recordShots(page, '8jp-expense-deadline', async (shot) => {
    await shot('hook', async () => {
      await expect(radio('Off')).toBeChecked();
      await expect(radio('Warn')).not.toBeChecked();
      await expect(radio('Block')).not.toBeChecked();
      await expect(daysBox).toHaveValue('60');
      await page.waitForTimeout(1200);
      await centre(page, card.getByRole('heading', { name: 'Deadline for claiming expenses' }));
      await page.waitForTimeout(800);
    });

    await shot('warn', async () => {
      await tap(page, radio('Warn'));
      await expect(radio('Warn')).toBeChecked();
      await expect(
        card.getByText(
          'Warn: a report with a late expense goes through, and an approver must confirm the late lines before approving it.'
        )
      ).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, daysBox);
      await expect(daysBox).toHaveValue('60');
      await expect(daysBox).toHaveAttribute('max', '60');
    });

    await shot(
      'save',
      async () => {
        expect(state.writes).toEqual([]);
        await tap(page, card.getByRole('button', { name: 'Save', exact: true }));
        await expect(toast.filter({ hasText: 'Expense deadline saved' })).toBeVisible();
        expect(state.bodies).toEqual([
          {
            path: SETTINGS_PATH,
            body: JSON.stringify({ finance: { substantiation_mode: 'warn', substantiation_days: 60 } }),
            who: TEST_USER.id,
          },
        ]);
        await expect(card.getByText('Warn: expenses must be claimed within 60 days.')).toBeVisible();
        await centre(page, card.getByRole('heading', { name: 'Deadline for claiming expenses' }));
        await page.waitForTimeout(1500);
        await centre(page, radio('Block'));
      },
      async () => {
        await becomes(page, MEMBER, `/finance/expenses/${ER_ID}`);
        await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor();
        await expect(main.getByRole('button', { name: 'Submit for Approval', exact: true })).toBeEnabled();
        await expect(main.getByText('Submitted late')).toHaveCount(0);
        await settle(page);
      }
    );

    await shot(
      'submit',
      async () => {
        await expect(main.locator('td[data-label="Description"]', { hasText: manual.description })).toBeVisible();
        await page.waitForTimeout(1500);
        await tap(page, main.getByRole('button', { name: 'Submit for Approval', exact: true }));
        await expect(toast.filter({ hasText: 'Expense report submitted for approval' })).toBeVisible();
        expect(state.bodies[1]).toEqual({ path: SUBMIT_PATH, body: null, who: MEMBER.id });
        await expect(main.locator('span.rounded-full', { hasText: /^Pending Approval$/ }).first()).toBeVisible();
        const late = main.getByText('Submitted late', { exact: true });
        await expect(late).toHaveCount(1);
        await expect(
          main.locator('td[data-label="Description"]', { hasText: manual.description }).getByText('Submitted late')
        ).toBeVisible();
        await expect(
          main.getByText('1 line was submitted after the department’s deadline for claiming expenses.')
        ).toBeVisible();
        await expect(
          main.getByText('An approver has to confirm reviewing them before the report is approved.', { exact: false })
        ).toBeVisible();
        expect(f.lines.map((l) => l.substantiatedLate)).toEqual([false, true]);
        await centre(page, late);
        await page.waitForTimeout(800);
      },
      async () => {
        await becomes(page, TREASURER, '/finance/approvals');
        await main.getByRole('link', { name: TITLE }).first().waitFor();
        await settle(page);
      }
    );

    await shot('queue', async () => {
      const row = main.locator('tr', { has: page.getByRole('link', { name: TITLE }) });
      await expect(row.getByText('1 late line', { exact: true })).toBeVisible();
      await expect(row.locator('td[data-label="Requested by"]')).toHaveText('Jordan Ellery');
      await expect(row.locator('td[data-label="Amount"]')).toHaveText('$196.50');
      await centre(page, row.getByText('1 late line', { exact: true }));
      await page.waitForTimeout(1500);
      await tap(page, row.getByRole('button', { name: `Approve ${TITLE}` }));
      const prompt = page.getByRole('dialog', { name: 'Approve request' });
      await prompt.waitFor();
      await page.waitForTimeout(700);
      await tap(page, prompt.getByRole('button', { name: 'Approve', exact: true }));
      const ask = page.getByRole('dialog', { name: 'Approve late expenses?' });
      await ask.waitFor();
      await expect(ask).toContainText(
        "1 line on this report was submitted after the department's deadline for claiming expenses. Reimbursing it falls outside the accountable plan, so the department may have to report it as taxable pay. Approving confirms you have reviewed it."
      );
      await expect(ask.getByRole('button', { name: 'Go back', exact: true })).toBeVisible();
      // Nothing is sent until the late lines are confirmed.
      expect(state.bodies).toHaveLength(2);
    });

    await shot('confirm', async () => {
      const ask = page.getByRole('dialog', { name: 'Approve late expenses?' });
      await page.waitForTimeout(1200);
      await tap(page, ask.getByRole('button', { name: "I've reviewed it, approve", exact: true }));
      await expect(toast.filter({ hasText: /^Approved$/ })).toBeVisible();
      expect(state.bodies[2]).toEqual({
        path: APPROVE_PATH,
        body: JSON.stringify({ acknowledgeLateSubstantiation: true }),
        who: TREASURER.id,
      });
      expect(state.lateAcknowledgedBy).toBe(TREASURER.id);
      expect(state.status).toBe('approved');
      await expect(main.getByText('Nothing is waiting on you.')).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });

  // The setting, the submission and the approval, and nothing else.
  expect(state.writes).toEqual([`PATCH ${SETTINGS_PATH}`, `POST ${SUBMIT_PATH}`, `POST ${APPROVE_PATH}`]);
  expect(state.bodies).toHaveLength(3);
  expect([...state.unmocked]).toEqual([]);
});
