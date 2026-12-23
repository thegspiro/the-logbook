import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8KN — "Setting the Mileage Rate", on a phone, as a Treasurer the
 * department has also given the organization settings permission
 * (finance.view, finance.approve, finance.configure_approvals,
 * finance.request, settings.manage). The route needs
 * finance.configure_approvals; the card's form and the write need
 * settings.manage or organization.update_settings, which the default
 * Treasurer position does not hold (it sees "Changing it needs the
 * organization settings permission.").
 *
 * Finance › Settings › Approval Chains: the card "Mileage rate"
 * (MileageRateSettingsCard) reads "Not set: members claim mileage with an
 * amount and an uploaded log." Dollars a mile is typed as 0.700 and Save rate
 * sends PATCH /organization/settings with {finance: {mileage_rate: "0.700"}},
 * re-reads GET /finance/settings and toasts "Mileage rate saved"; the card
 * reads "$0.70 a mile (0.700)." and offers Clear rate. The rate is then
 * changed to 0.670 the same way, and Clear rate sends {finance:
 * {mileage_rate: null}}, toasts "Mileage rate cleared" and the card reads
 * "Not set" again, with no Clear rate.
 *
 * The stand-in server applies FinanceSettingsUpdate's mileage_rate validator
 * (blank or null clears; otherwise parse_mileage_rate: a decimal of at most
 * three places, 0.001 to 5, stored as its three-place string) and the
 * max_length of 10, behind settings.manage / organization.update_settings,
 * deep-merges the finance section as update_organization_settings does, and
 * answers GET /finance/settings with load_mileage_rate's reading.
 *
 * Asserted: exactly three writes, with exactly the bodies the card sends; the
 * card's text and toasts after each; no GET is left unmocked. Every name and
 * figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const SETTINGS_PATH = '/api/v1/organization/settings';
const CHAIN_ID = 'c0000000-0000-4000-8000-000000000951';
const STEP_ID = 's0000000-0000-4000-8000-000000000952';
const PERMISSIONS = [
  'finance.view',
  'finance.approve',
  'finance.configure_approvals',
  'finance.request',
  'settings.manage',
];
const APPLIES_TO = ['purchase_request', 'expense_report', 'check_request', 'reimbursement_request'];

const POSITIONS = [
  { id: 'r-lieutenant', name: 'Lieutenant', slug: 'lieutenant', activeHolders: 2 },
  { id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer', activeHolders: 1 },
  { id: 'r-chief', name: 'Fire Chief', slug: 'fire_chief', activeHolders: 1 },
];

const MEMBERS = [
  { id: TEST_USER.id, username: TEST_USER.username, first_name: 'Alex', last_name: 'Tester', status: 'active' },
  { id: 'u-mvalverde', username: 'mvalverde', first_name: 'Marisol', last_name: 'Valverde', status: 'active' },
];

const state = {
  /** The stored organization settings' finance section. */
  finance: {} as Record<string, unknown>,
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  return {
    now: zoned(today, 10, 0),
    old: zoned(zoneDay(-120), 9, 0).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** parse_mileage_rate: a decimal of at most three places, 0.001 to 5, as its three-place string; else null. */
function parseRate(raw: unknown): string | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  const text = String(raw).trim();
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null;
  const places = (m[3] ?? '').length;
  if (places > 3) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0.001 || value > 5) return null;
  return value.toFixed(3);
}

type Detail = { loc: (string | number)[]; msg: string; type: string }[];
type Outcome = { status: number; body: unknown };

/** PATCH /organization/settings, for the finance section's mileage_rate (FinanceSettingsUpdate). */
function updateSettings(body: Record<string, unknown>): Outcome {
  if (!PERMISSIONS.includes('settings.manage') && !PERMISSIONS.includes('organization.update_settings')) {
    return { status: 403, body: { detail: 'Insufficient permissions' } };
  }
  const finance = body.finance;
  if (finance === undefined) return { status: 200, body: { finance: state.finance } };
  if (finance === null || typeof finance !== 'object') {
    return {
      status: 422,
      body: {
        detail: [{ loc: ['body', 'finance'], msg: 'Input should be a valid dictionary', type: 'model_type' }],
      },
    };
  }
  const incoming = { ...(finance as Record<string, unknown>) };
  const detail: Detail = [];
  if ('mileage_rate' in incoming) {
    const raw = incoming.mileage_rate;
    // _check_mileage_rate (mode="before"), then the field's max_length.
    if (raw === null || (typeof raw === 'string' && !raw.trim())) {
      incoming.mileage_rate = null;
    } else {
      const rate = parseRate(raw);
      if (rate === null) {
        detail.push({
          loc: ['body', 'finance', 'mileage_rate'],
          msg: 'Value error, The mileage rate must be between 0.001 and 5 dollars a mile, with at most three decimal places',
          type: 'value_error',
        });
      } else if (rate.length > 10) {
        detail.push({
          loc: ['body', 'finance', 'mileage_rate'],
          msg: 'String should have at most 10 characters',
          type: 'string_too_long',
        });
      } else {
        incoming.mileage_rate = rate;
      }
    }
  }
  if (detail.length > 0) return { status: 422, body: { detail } };
  // _deep_merge_settings: the section's other keys stay; a null replaces.
  state.finance = { ...state.finance, ...incoming };
  return { status: 200, body: { finance: state.finance } };
}

/** GET /finance/settings: FinanceSettingsResponse, with load_mileage_rate's reading. */
const financeSettings = () => ({
  dualApprovalThreshold: null,
  dualApprovalThresholds: APPLIES_TO.map((entityType) => ({ entityType, threshold: null, followsDefault: true })),
  secondApproverPosition: null,
  secondApproverPositionName: null,
  substantiationMode: 'off',
  substantiationDays: 60,
  fundOverspendMode: 'warn',
  mileageRate: parseRate(state.finance.mileage_rate),
  advanceReturnMethod: 'fixed_date',
});

/** ApprovalChainResponse: the department's one default chain, below the cards. */
const chainRow = (f: Fixtures) => ({
  id: CHAIN_ID,
  organizationId: ORG,
  name: 'Everyday Purchase Approval',
  description: 'Every purchase request goes to the Treasurer.',
  appliesTo: 'purchase_request',
  minAmount: null,
  maxAmount: null,
  budgetCategoryId: null,
  isDefault: true,
  isActive: true,
  createdBy: TEST_USER.id,
  createdAt: f.old,
  updatedAt: f.old,
  steps: [
    {
      id: STEP_ID,
      chainId: CHAIN_ID,
      stepOrder: 1,
      name: 'Treasurer review',
      stepType: 'approval',
      approverType: 'position',
      approverValue: 'treasurer',
      notificationEmails: null,
      emailTemplateId: null,
      allowSelfApproval: false,
      autoApproveUnder: null,
      required: true,
      createdAt: f.old,
    },
  ],
});

/** get_approver_coverage for that chain's one approval step. */
const coverage = () => [
  {
    chainId: CHAIN_ID,
    chainName: 'Everyday Purchase Approval',
    chainIsActive: true,
    stepId: STEP_ID,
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
  await page.route('**/api/v1/finance/settings', (route) => json(route, financeSettings()));
  await page.route(
    (url) => url.pathname === SETTINGS_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'PATCH') return route.fallback();
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.writes.push({ method: req.method(), path: SETTINGS_PATH, body });
      const outcome = updateSettings(body);
      return json(route, outcome.body, outcome.status);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/budget-categories',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/finance/approval-chains/approver-coverage**', (route) => json(route, coverage()));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) => (route.request().method() === 'GET' ? json(route, [chainRow(f)]) : route.fallback())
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

test('capture 8kn-mileage-rate', async ({ page }) => {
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
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') sent.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  // The department's other finance rules, which a rate write must leave alone.
  state.finance = { substantiation_mode: 'off', fund_overspend_mode: 'warn' };
  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/settings/approval-chains');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  await main.getByRole('heading', { name: 'Approval Chains', exact: true }).waitFor();
  const card = main.getByRole('region', { name: 'Mileage rate' });
  const heading = card.getByRole('heading', { name: 'Mileage rate', exact: true });
  const input = card.getByLabel('Dollars a mile');
  const saveRate = card.getByRole('button', { name: 'Save rate', exact: true });
  const clearRate = card.getByRole('button', { name: 'Clear rate', exact: true });
  const notSet = card.getByText('Not set: members claim mileage with an amount and an uploaded log.', { exact: true });
  const explainer = card.getByText(
    'Members can record each trip on a mileage expense instead of uploading a log; the expense is the miles at this rate. A line already claimed keeps the rate it was priced at.',
    { exact: true }
  );
  await notSet.waitFor();
  await settle(page);

  const enter = async (value: string) => {
    await tap(page, input);
    await input.fill('');
    await input.pressSequentially(value, { delay: 120 });
  };

  await recordShots(page, '8kn-mileage-rate', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, heading);
      await expect(input).toBeVisible();
      await expect(input).toHaveValue('');
      await expect(input).toHaveAttribute('placeholder', '0.700');
      await expect(clearRate).toHaveCount(0);
      await expect(card.getByText('Changing it needs the organization settings permission.')).toHaveCount(0);
      await page.waitForTimeout(800);
    });

    await shot('unset', async () => {
      await expect(notSet).toBeVisible();
      await expect(explainer).toBeVisible();
      await centre(page, card);
      await page.waitForTimeout(800);
    });

    await shot('save', async () => {
      await enter('0.700');
      await page.waitForTimeout(400);
      await tap(page, saveRate);
      await expect(toast.filter({ hasText: 'Mileage rate saved' })).toHaveCount(1);
      expect(state.writes).toEqual([
        { method: 'PATCH', path: SETTINGS_PATH, body: { finance: { mileage_rate: '0.700' } } },
      ]);
      await expect(card.getByText('$0.70 a mile (0.700).', { exact: true })).toBeVisible();
      await expect(input).toHaveValue('0.700');
      await expect(clearRate).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('trips', async () => {
      await centre(page, explainer);
      await expect(explainer).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('change', async () => {
      await enter('0.670');
      await page.waitForTimeout(400);
      await tap(page, saveRate);
      await expect(toast.filter({ hasText: 'Mileage rate saved' }).last()).toBeVisible();
      expect(state.writes.slice(1)).toEqual([
        { method: 'PATCH', path: SETTINGS_PATH, body: { finance: { mileage_rate: '0.670' } } },
      ]);
      await expect(card.getByText('$0.67 a mile (0.670).', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('clear', async () => {
      // The new rate's toast goes first, so the one on screen is the clear's.
      await expect(toast).toHaveCount(0, { timeout: 8000 });
      await tap(page, clearRate);
      await expect(toast.filter({ hasText: 'Mileage rate cleared' })).toHaveCount(1);
      expect(state.writes.slice(2)).toEqual([
        { method: 'PATCH', path: SETTINGS_PATH, body: { finance: { mileage_rate: null } } },
      ]);
      await expect(notSet).toBeVisible();
      await expect(clearRate).toHaveCount(0);
      await expect(input).toHaveValue('');
      await page.waitForTimeout(2000);
    });
  });

  // The other finance rules survived every write.
  expect(state.finance).toEqual({ substantiation_mode: 'off', fund_overspend_mode: 'warn', mileage_rate: null });
  // The three rate writes, and nothing else.
  expect(sent).toEqual([`PATCH ${SETTINGS_PATH}`, `PATCH ${SETTINGS_PATH}`, `PATCH ${SETTINGS_PATH}`]);
  expect(state.writes).toHaveLength(3);
  expect([...state.unmocked]).toEqual([]);
});
