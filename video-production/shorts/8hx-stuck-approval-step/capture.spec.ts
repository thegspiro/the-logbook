import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8HX — "Spotting an Approval Step Nobody Can Act On", on a phone.
 *
 * The Treasurer (finance.view, finance.approve, finance.configure_approvals,
 * finance.request) opens Finance › Settings › Approval Chains. The department's
 * purchase chain, "Purchase Request Approval", has a first step "Company
 * officer review" naming the Captain position, which no active member holds,
 * with three requests waiting on it. ApprovalChainsSettingsPage reads
 * GET /finance/approval-chains/approver-coverage and shows the amber banner
 * ("1 approval step has no one who can act on it. …"), the chain's badge
 * "1 step needs an approver" and, on the expanded step, "No active member can
 * act on this step" and "3 requests waiting". The Treasurer edits the step
 * (ApprovalStepDialog, "Edit step"), chooses the Lieutenant position and taps
 * Save step; the page re-reads the chains and the coverage report, and the
 * warning, the badge and the banner are gone.
 *
 * The stand-in server applies FinanceService: update_chain_step's
 * _validate_step_approver (a position must exist in the department, else
 * "Approver value: no position '…' exists in this department."), and
 * get_approver_coverage / _coverage_problem — for a position step, not_found
 * when the slug is no position, no_active_members when no active member holds
 * it (user_matches_step), else no problem; pending_request_count is the
 * requests whose current step it is.
 *
 * Asserted: exactly one write, PUT /finance/approval-chains/{chain}/steps/{step}
 * with exactly the body buildStepUpdatePayload sends for the edit; the
 * coverage report re-read after it; no GET is left unmocked. Every name and
 * figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const CHAIN_ID = 'c0000000-0000-4000-8000-000000000801';
const STEP_OFFICER = 's0000000-0000-4000-8000-000000000811';
const STEP_TREASURER = 's0000000-0000-4000-8000-000000000812';
const STEP_PATH = `/api/v1/finance/approval-chains/${CHAIN_ID}/steps/${STEP_OFFICER}`;
const TREASURER_PERMISSIONS = ['finance.view', 'finance.approve', 'finance.configure_approvals', 'finance.request'];

/** Positions in the department, and how many active members hold each. */
const POSITIONS = [
  { id: 'r-captain', name: 'Captain', slug: 'captain', activeHolders: 0 },
  { id: 'r-lieutenant', name: 'Lieutenant', slug: 'lieutenant', activeHolders: 2 },
  { id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer', activeHolders: 1 },
  { id: 'r-chief', name: 'Fire Chief', slug: 'fire_chief', activeHolders: 1 },
];

const MEMBERS = [
  { id: TEST_USER.id, username: TEST_USER.username, first_name: 'Alex', last_name: 'Tester', status: 'active' },
  { id: 'u-pnakamura', username: 'pnakamura', first_name: 'Priya', last_name: 'Nakamura', status: 'active' },
  { id: 'u-ocalloway', username: 'ocalloway', first_name: 'Owen', last_name: 'Calloway', status: 'active' },
  { id: 'u-hbrandt', username: 'hbrandt', first_name: 'Hollis', last_name: 'Brandt', status: 'retired' },
];

interface StepState {
  id: string;
  stepOrder: number;
  name: string;
  stepType: string;
  approverType: string | null;
  approverValue: string | null;
  allowSelfApproval: boolean;
  autoApproveUnder: string | null;
  /** Requests whose current step this is. */
  waiting: number;
}

const state = {
  steps: [
    {
      id: STEP_OFFICER,
      stepOrder: 1,
      name: 'Company officer review',
      stepType: 'approval',
      approverType: 'position',
      approverValue: 'captain',
      allowSelfApproval: false,
      autoApproveUnder: null,
      waiting: 3,
    },
    {
      id: STEP_TREASURER,
      stepOrder: 2,
      name: 'Treasurer review',
      stepType: 'approval',
      approverType: 'position',
      approverValue: 'treasurer',
      allowSelfApproval: false,
      autoApproveUnder: null,
      waiting: 0,
    },
  ] as StepState[],
  puts: [] as { path: string; body: unknown }[],
  coverageReads: 0,
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  return {
    now: zoned(today, 10, 0),
    created: zoned(zoneDay(-240), 9, 0).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** ApprovalChainResponse, as GET /finance/approval-chains lists it. */
function chains(f: Fixtures) {
  return [
    {
      id: CHAIN_ID,
      organizationId: ORG,
      name: 'Purchase Request Approval',
      description: 'Every purchase request: the company officer first, then the Treasurer.',
      appliesTo: 'purchase_request',
      isDefault: true,
      isActive: true,
      createdBy: TEST_USER.id,
      createdAt: f.created,
      updatedAt: f.created,
      steps: state.steps.map((s) => ({
        id: s.id,
        chainId: CHAIN_ID,
        stepOrder: s.stepOrder,
        name: s.name,
        stepType: s.stepType,
        ...(s.approverType ? { approverType: s.approverType } : {}),
        ...(s.approverValue ? { approverValue: s.approverValue } : {}),
        allowSelfApproval: s.allowSelfApproval,
        ...(s.autoApproveUnder ? { autoApproveUnder: s.autoApproveUnder } : {}),
        required: true,
        createdAt: f.created,
      })),
    },
  ];
}

/** FinanceService.get_approver_coverage, for this department's position steps. */
function coverage() {
  return state.steps
    .filter((s) => s.stepType === 'approval')
    .map((s) => {
      const position = POSITIONS.find((p) => p.slug === s.approverValue);
      const eligible = position?.activeHolders ?? 0;
      // _coverage_problem: a missing position is not_found; one nobody
      // active holds is no_active_members.
      const problem = !s.approverValue ? 'no_value' : !position ? 'not_found' : eligible ? null : 'no_active_members';
      return {
        chainId: CHAIN_ID,
        chainName: 'Purchase Request Approval',
        chainIsActive: true,
        stepId: s.id,
        stepName: s.name,
        stepOrder: s.stepOrder,
        approverType: s.approverType,
        approverValue: s.approverValue,
        assigneeLabel: position?.name ?? s.approverValue ?? 'Any finance approver',
        eligibleActiveCount: eligible,
        problem,
        pendingRequestCount: s.waiting,
      };
    });
}

/** FinanceSettingsResponse: the cards above the chains only read it. */
const SETTINGS = {
  dualApprovalThreshold: '1000',
  dualApprovalThresholds: ['purchase_request', 'check_request', 'expense_report', 'reimbursement_request'].map(
    (entityType) => ({ entityType, threshold: '1000', followsDefault: true })
  ),
  secondApproverPosition: null,
  secondApproverPositionName: null,
  substantiationMode: 'off',
  substantiationDays: 60,
  fundOverspendMode: 'warn',
  mileageRate: null,
  advanceReturnMethod: 'fixed_date',
};

/** update_chain_step: _validate_step_approver, then apply_updates. */
function updateStep(body: Record<string, unknown>): { status: number; body: unknown } {
  const step = state.steps.find((s) => s.id === STEP_OFFICER);
  if (!step) return { status: 400, body: { detail: 'Approval chain step not found' } };
  const type = 'approver_type' in body ? (body.approver_type as string | null) : step.approverType;
  const value = String(('approver_value' in body ? body.approver_value : step.approverValue) ?? '').trim();
  if (type === 'position') {
    if (!value) {
      return {
        status: 400,
        body: { detail: 'Approver value is required: choose a position for this approval step.' },
      };
    }
    if (!POSITIONS.some((p) => p.slug === value)) {
      return {
        status: 400,
        body: { detail: `Approver value: no position '${value}' exists in this department.` },
      };
    }
  }
  if (typeof body.name === 'string') step.name = body.name;
  if (typeof body.step_type === 'string') step.stepType = body.step_type;
  if ('approver_type' in body) step.approverType = type;
  if ('approver_value' in body) step.approverValue = value || null;
  if (typeof body.allow_self_approval === 'boolean') step.allowSelfApproval = body.allow_self_approval;
  if ('auto_approve_under' in body) step.autoApproveUnder = (body.auto_approve_under as string | null) ?? null;
  return { status: 200, body: chains(fixtures())[0]?.steps.find((s) => s.id === STEP_OFFICER) };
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
  await page.route('**/api/v1/finance/approval-chains/approver-coverage**', (route) => {
    state.coverageReads += 1;
    return json(route, coverage());
  });
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) => (route.request().method() === 'GET' ? json(route, chains(f)) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === STEP_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.puts.push({ path: new URL(req.url()).pathname, body });
      const outcome = updateStep(body);
      return json(route, outcome.body, outcome.status);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) =>
      json(
        route,
        POSITIONS.map(({ id, name, slug }) => ({ id, name, slug }))
      )
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles/permissions',
    (route) => json(route, [{ name: 'finance.approve' }, { name: 'finance.manage' }])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, MEMBERS)
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hx-stuck-approval-step', async ({ page }) => {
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
  await page.goto('/finance/settings/approval-chains');

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Approval Chains', exact: true }).waitFor();
  const chainToggle = main.getByRole('button', { name: /^Purchase Request Approval/ });
  await chainToggle.waitFor();
  await settle(page);

  const bannerText =
    '1 approval step has no one who can act on it. Requests waiting on it need an approvals admin to override, or fix the step.';
  const banner = main.getByRole('status').filter({ hasText: bannerText });
  const badge = main.getByText('1 step needs an approver', { exact: true });
  const steps = main.getByRole('list', { name: 'Steps in Purchase Request Approval' });
  const officerRow = steps.getByRole('listitem').filter({ hasText: 'Company officer review' });
  const warning = officerRow.getByText('No active member can act on this step', { exact: true });
  const dialog = page.getByRole('dialog', { name: 'Edit step' });
  const toast = page.locator('[data-rht-toaster] [role="status"]');

  await recordShots(page, '8hx-stuck-approval-step', async (shot) => {
    await shot('hook', async () => {
      await expect(
        main.getByText(
          'Set who approves purchase requests, expense reports, check requests and reimbursement requests',
          { exact: true }
        )
      ).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('banner', async () => {
      await expect(banner).toHaveCount(1);
      await centre(page, banner);
      await page.waitForTimeout(1200);
    });

    await shot('step', async () => {
      await expect(badge).toBeVisible();
      await centre(page, chainToggle);
      await page.waitForTimeout(900);
      await tap(page, chainToggle);
      await expect(chainToggle).toHaveAttribute('aria-expanded', 'true');
      await expect(officerRow.getByText('Position: Captain', { exact: true })).toBeVisible();
      await expect(warning).toBeVisible();
      await expect(officerRow.getByText('3 requests waiting', { exact: true })).toBeVisible();
      // The Treasurer step has someone, so it carries no warning.
      const treasurerRow = steps.getByRole('listitem').filter({ hasText: 'Treasurer review' });
      await expect(treasurerRow.getByText('Position: Treasurer', { exact: true })).toBeVisible();
      await expect(treasurerRow.getByText('No active member can act on this step')).toHaveCount(0);
      await centre(page, officerRow);
      await page.waitForTimeout(1200);
    });

    await shot('edit', async () => {
      await tap(page, officerRow.getByRole('button', { name: 'Edit Company officer review', exact: true }));
      await dialog.waitFor();
      await expect(dialog.getByLabel('Approver type')).toHaveValue('position');
      const position = dialog.getByLabel('Position', { exact: true });
      await expect(position).toHaveValue('captain');
      await page.waitForTimeout(900);
      await choose(page, position, 'lieutenant');
      await expect(position).toHaveValue('lieutenant');
      await page.waitForTimeout(1200);
    });

    await shot('fixed', async () => {
      const readsBefore = state.coverageReads;
      await tap(page, dialog.getByRole('button', { name: 'Save step', exact: true }));
      await expect(toast).toHaveText('Step saved');
      await expect(dialog).toBeHidden();
      expect(state.puts).toEqual([
        {
          path: STEP_PATH,
          body: {
            name: 'Company officer review',
            step_type: 'approval',
            approver_type: 'position',
            approver_value: 'lieutenant',
            allow_self_approval: false,
            auto_approve_under: null,
          },
        },
      ]);
      await expect(officerRow.getByText('Position: Lieutenant', { exact: true })).toBeVisible();
      await expect(warning).toHaveCount(0);
      await expect(officerRow.getByText('3 requests waiting')).toHaveCount(0);
      await expect(badge).toHaveCount(0);
      await expect(main.getByText(bannerText)).toHaveCount(0);
      expect(state.coverageReads).toBeGreaterThan(readsBefore);
      await centre(page, officerRow);
      await page.waitForTimeout(1800);
      // Where the banner stood, just above the chain.
      await centre(page, chainToggle);
      await page.waitForTimeout(2500);
    });
  });

  // The one step edit, and nothing else.
  expect(state.writes).toEqual([`PUT ${STEP_PATH}`]);
  expect([...state.unmocked]).toEqual([]);
});
