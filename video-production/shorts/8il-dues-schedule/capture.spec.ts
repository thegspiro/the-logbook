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
 * Short 8IL — "Creating a Dues Schedule", on a phone.
 *
 * The Treasurer (finance.view, finance.manage) opens Finance › Dues, which
 * lists this year's schedule (active, billed and paid) and last year's
 * (retired: "Annual, inactive"), and taps New schedule (DuesScheduleDialog,
 * "New dues schedule"). Name "<next year> Annual Dues", Amount per member
 * 125, Frequency left on Annual (the dialog's default; generation never
 * repeats on its own, so it is a label), Due date 31 January next year,
 * Grace period (days) left at its default 30, Late fee 10, Fiscal year next
 * year's draft (the picker lists fiscal-years/options: next year's draft and
 * this year's active one), and under Applies to the Probationary, Active
 * Member and Senior Member tiers ticked, Life Member left clear. Create
 * schedule sends one POST /finance/dues-schedules; the toast reads "Dues
 * schedule created — generate dues to bill members", the dialog closes, and
 * the page selects the new schedule (DuesManagementPage's onSaved), listed
 * first as "(Annual)" with no ", inactive", "$125.00 per member, due …", and
 * Generate dues enabled — the button an inactive schedule disables. Its dues
 * list is empty and its summary $0.00: saving bills nobody.
 *
 * The stand-in server applies DuesScheduleCreate's bounds (name 1–200
 * characters, amount above zero within Numeric(12, 2), a known frequency, a
 * grace period of 0 or more, a late fee of 0 or more) and
 * FinanceService.create_dues_schedule's rules: the fiscal year must be the
 * department's, the due date (read on the department's calendar) must fall
 * within it, the membership types are trimmed and de-duplicated (none stored
 * as null), and the new schedule is active with its terms in effect from now.
 *
 * Asserted: exactly one write, that POST, with its body field for field; no
 * GET is left unmocked. Every date is built inside the test from zoneDay();
 * every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const NEW_ID = 'sched-next-annual-0003';
const BASE = '/api/v1/finance/dues-schedules';
const PERMISSIONS = [...TEST_USER.permissions, 'finance.view', 'finance.manage'];
const FREQUENCIES = ['annual', 'semi_annual', 'quarterly', 'monthly'];
const MAX_MONEY = 9999999999.99;
const INT32_MAX = 2147483647;
/** The department's membership tiers, in ladder order (MembershipTierSettings' defaults). */
const TIERS = [
  { id: 'probationary', name: 'Probationary' },
  { id: 'active', name: 'Active Member' },
  { id: 'senior', name: 'Senior Member' },
  { id: 'life', name: 'Life Member' },
];
const BILLED_TIERS = ['probationary', 'active', 'senior'];

type Wire = Record<string, unknown>;

interface Dues {
  id: string;
  scheduleId: string;
  userId: string;
  memberName: string;
  amount: number;
  paidAt: string;
}

const money = (n: number) => n.toFixed(2);

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const now = zoned(today, 10, 0);
  const stamp = (offset: number) => zoned(zoneDay(offset), 9, 0).toISOString();
  /** Local midnight of a calendar day, as the schedule form sends it. */
  const midnight = (y: number, month: number, day: number) => zoned(new Date(Date.UTC(y, month - 1, day)), 0, 0);
  const fy = (y: number, status: 'draft' | 'active') => ({
    id: `fy-${String(y)}`,
    name: `FY ${String(y)}`,
    status,
    start: `${String(y)}-01-01`,
    end: `${String(y)}-12-31`,
  });
  const current = fy(year, 'active');
  const next = fy(year + 1, 'draft');
  const schedule = (
    id: string,
    y: number,
    amount: string,
    isActive: boolean,
    fiscalYearId: string | null,
    created: string
  ): Wire => ({
    id,
    organizationId: ORG,
    name: `${String(y)} Annual Dues`,
    amount,
    frequency: 'annual',
    dueDate: midnight(y, 1, 31).toISOString(),
    gracePeriodDays: 30,
    lateFeeAmount: '10.00',
    fiscalYearId,
    appliesToMembershipTypes: BILLED_TIERS,
    termsEffectiveAt: created,
    isActive,
    notes: null,
    qbIncomeAccount: null,
    qbDepositAccount: null,
    createdBy: TEST_USER.id,
    createdAt: created,
    updatedAt: created,
  });
  const schedules: Wire[] = [
    schedule('sched-this-annual-0002', year, '120.00', true, current.id, stamp(-360)),
    // Retired once its year closed; kept so its dues records stay.
    schedule('sched-last-annual-0001', year - 1, '110.00', false, null, stamp(-720)),
  ];
  const dues: Dues[] = [
    ['dues-0001', TEST_USER.id, 'Alex Tester'],
    ['dues-0002', 'user-casey-0003', 'Casey Morgan'],
    ['dues-0003', 'user-riya-0001', 'Riya Patel'],
    ['dues-0004', 'user-taylor-0005', 'Taylor Brooks'],
  ].map(([id, userId, memberName], i) => ({
    id: id ?? '',
    scheduleId: 'sched-this-annual-0002',
    userId: userId ?? '',
    memberName: memberName ?? '',
    amount: 120,
    paidAt: stamp(-340 + i * 5),
  }));
  return {
    year,
    now,
    years: [next, current],
    next,
    due: midnight(year + 1, 1, 31),
    dueKey: `${String(year + 1)}-01-31`,
    name: `${String(year + 1)} Annual Dues`,
    schedules,
    dues,
    thisDue: midnight(year, 1, 31),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const state = {
  posts: [] as (string | null)[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** The calendar day of an instant in the department's zone (local_date). */
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ZONE });

const invalid = (field: string, msg: string) => ({ detail: [{ loc: ['body', field], msg, type: 'value_error' }] });

async function mock(page: Page, f: Fixtures) {
  const duesWire = (d: Dues): Wire => ({
    id: d.id,
    organizationId: ORG,
    duesScheduleId: d.scheduleId,
    userId: d.userId,
    amountDue: money(d.amount),
    amountPaid: money(d.amount),
    status: 'paid',
    dueDate: f.thisDue.toISOString(),
    paidDate: d.paidAt,
    paymentMethod: 'check',
    transactionReference: null,
    lateFeeApplied: null,
    waivedBy: null,
    waivedAt: null,
    waiveReason: null,
    notes: null,
    memberName: d.memberName,
    createdAt: d.paidAt,
    updatedAt: d.paidAt,
  });
  const forSchedule = (url: URL) => {
    const id = url.searchParams.get('schedule_id');
    return f.dues.filter((d) => !id || d.scheduleId === id);
  };

  /** DuesScheduleCreate, then FinanceService.create_dues_schedule. */
  const create = (route: Route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name : '';
    if (name.length < 1 || name.length > 200) return json(route, invalid('name', 'Invalid name'), 422);
    const amountText = String(body.amount ?? '');
    const amount = Number(amountText);
    if (!/^\d+(\.\d{1,2})?$/.test(amountText) || !(amount > 0) || amount > MAX_MONEY) {
      return json(route, invalid('amount', 'Input should be greater than 0'), 422);
    }
    const frequency = String(body.frequency ?? '');
    if (!FREQUENCIES.includes(frequency)) return json(route, invalid('frequency', 'Invalid frequency'), 422);
    const dueDate = typeof body.dueDate === 'string' ? body.dueDate : '';
    if (Number.isNaN(Date.parse(dueDate))) return json(route, invalid('due_date', 'Invalid datetime'), 422);
    const grace = body.gracePeriodDays ?? 30;
    if (typeof grace !== 'number' || !Number.isInteger(grace) || grace < 0 || grace > INT32_MAX) {
      return json(route, invalid('grace_period_days', 'Input should be greater than or equal to 0'), 422);
    }
    const feeText = body.lateFeeAmount === undefined || body.lateFeeAmount === null ? null : String(body.lateFeeAmount);
    if (feeText !== null && (!/^\d+(\.\d{1,2})?$/.test(feeText) || Number(feeText) > MAX_MONEY)) {
      return json(route, invalid('late_fee_amount', 'Input should be greater than or equal to 0'), 422);
    }
    const yearId = typeof body.fiscalYearId === 'string' ? body.fiscalYearId : null;
    const year = yearId ? f.years.find((y) => y.id === yearId) : undefined;
    if (yearId && !year) return json(route, { detail: 'Fiscal year not found' }, 400);
    if (year) {
      // due_date_outside_year: the due date on the department's calendar,
      // the year's bounds as stored.
      const day = localDay(dueDate);
      if (day < year.start || day > year.end) {
        return json(
          route,
          {
            detail: `The due date (${day}) is outside ${year.name} (${year.start} to ${year.end}). Choose a due date within the fiscal year, or a different fiscal year.`,
          },
          400
        );
      }
    }
    // clean_membership_types: trimmed, de-duplicated, empty stored as null.
    const types = Array.isArray(body.appliesToMembershipTypes)
      ? [...new Set((body.appliesToMembershipTypes as unknown[]).map((t) => String(t).trim()).filter(Boolean))]
      : [];
    const created = f.now.toISOString();
    const saved: Wire = {
      id: NEW_ID,
      organizationId: ORG,
      name,
      amount: money(amount),
      frequency,
      dueDate: new Date(dueDate).toISOString(),
      gracePeriodDays: grace,
      lateFeeAmount: feeText === null ? null : money(Number(feeText)),
      fiscalYearId: yearId,
      appliesToMembershipTypes: types.length > 0 ? types : null,
      termsEffectiveAt: created,
      isActive: true,
      notes: typeof body.notes === 'string' ? body.notes : null,
      qbIncomeAccount: null,
      qbDepositAccount: null,
      createdBy: TEST_USER.id,
      createdAt: created,
      updatedAt: created,
    };
    f.schedules.push(saved);
    return json(route, saved, 201);
  };

  // Registered first, so consulted last: a finance GET nothing below answers
  // would otherwise get the signIn fixtures' own dues data.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(`GET ${new URL(req.url()).pathname}`);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['finance'], module_settings: {} })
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
    (url) => url.pathname === '/api/v1/finance/fiscal-years/options',
    (route) =>
      json(
        route,
        // list_fiscal_year_options: newest first; FiscalYearOptionResponse's fields.
        f.years.map((y) => ({
          id: y.id,
          name: y.name,
          status: y.status,
          requestDeadline: null,
          requestsOpen: false,
          planningStage: y.status === 'draft' ? 'requests' : null,
        }))
      )
  );
  await page.route(
    (url) => url.pathname === `${BASE}/membership-type-options`,
    (route) => json(route, TIERS)
  );
  await page.route(
    (url) => url.pathname === BASE,
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        // list_dues_schedules: by due date, newest first.
        const rows = [...f.schedules].sort((a, b) => String(b.dueDate).localeCompare(String(a.dueDate)));
        return json(route, rows);
      }
      if (req.method() !== 'POST') return route.fallback();
      state.posts.push(req.postData());
      return create(route);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues/summary',
    (route) => {
      const rows = forSchedule(new URL(route.request().url()));
      const total = rows.reduce((s, d) => s + d.amount, 0);
      return json(route, {
        totalExpected: money(total),
        totalCollected: money(total),
        totalOutstanding: money(0),
        totalWaived: money(0),
        collectionRate: rows.length > 0 ? 100 : 0,
        membersPaid: rows.length,
        membersOverdue: 0,
        membersWaived: 0,
      });
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues',
    (route) => {
      const url = new URL(route.request().url());
      const status = url.searchParams.get('status');
      const rows = forSchedule(url).filter(() => !status || status === 'paid');
      return json(route, rows.map(duesWire));
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8il-dues-schedule', async ({ page }) => {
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
      const path = new URL(r.url()).pathname;
      if (!path.startsWith('/api/v1/auth/')) state.writes.push(`${r.method()} ${path}`);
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
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/dues');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const newSchedule = main.getByRole('button', { name: 'New schedule', exact: true });
  const scheduleButton = (name: string) => main.getByRole('button', { name: new RegExp(`^${name}`) });
  const card = (label: string) => main.locator('.card').filter({ has: page.getByText(label, { exact: true }) });
  const dialog = page.getByRole('dialog', { name: 'New dues schedule' });
  const nameBox = dialog.locator('#dues-schedule-name');
  const amount = dialog.locator('#dues-schedule-amount');
  const frequency = dialog.locator('#dues-schedule-frequency');
  const dueDate = dialog.locator('#dues-schedule-due-date');
  const grace = dialog.locator('#dues-schedule-grace');
  const lateFee = dialog.locator('#dues-schedule-late-fee');
  const fiscalYear = dialog.locator('#dues-schedule-fiscal-year');
  const tier = (name: string) => dialog.getByRole('checkbox', { name, exact: true });
  const submit = dialog.getByRole('button', { name: 'Create schedule', exact: true });

  await newSchedule.waitFor();
  await expect(scheduleButton(`${String(f.year)} Annual Dues`)).toHaveText(`${String(f.year)} Annual Dues(Annual)`);
  await expect(scheduleButton(`${String(f.year - 1)} Annual Dues`)).toHaveText(
    `${String(f.year - 1)} Annual Dues(Annual, inactive)`
  );
  await expect(card('Collected')).toContainText('$480.00');
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  await recordShots(page, '8il-dues-schedule', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await tap(page, newSchedule);
      await dialog.waitFor();
      await expect(
        dialog.getByText(
          'What each member owes and when. Saving bills nobody yet: use Generate dues to create a dues record for every member it applies to.',
          { exact: true }
        )
      ).toBeVisible();
      // A new schedule offers no Active box: it is created active.
      await expect(dialog.getByRole('checkbox', { name: /^Active —/ })).toHaveCount(0);
      await settle(page);
    });

    await shot('amount', async () => {
      await tap(page, nameBox);
      await nameBox.pressSequentially(f.name, { delay: 45 });
      await page.waitForTimeout(300);
      await tap(page, amount);
      await amount.pressSequentially('125', { delay: 90 });
      await page.waitForTimeout(400);
      // Annual is the default and stays.
      await expect(frequency).toHaveValue('annual');
      await expect(frequency.locator('option')).toHaveText(['Annual', 'Semi-Annual', 'Quarterly', 'Monthly']);
      await centre(page, frequency);
      await page.waitForTimeout(800);
    });

    await shot('late', async () => {
      await centre(page, dueDate);
      await tap(page, dueDate);
      await dueDate.fill(f.dueKey);
      await expect(dueDate).toHaveValue(f.dueKey);
      await page.waitForTimeout(600);
      await centre(page, grace);
      await expect(grace).toHaveValue('30');
      await page.waitForTimeout(800);
      await tap(page, lateFee);
      await lateFee.pressSequentially('10', { delay: 90 });
      await page.waitForTimeout(800);
    });

    await shot('scope', async () => {
      await expect(fiscalYear.locator('option')).toHaveText(['None', f.next.name, `FY ${String(f.year)}`]);
      await centre(page, fiscalYear);
      await choose(page, fiscalYear, f.next.id);
      await expect(fiscalYear.locator('option:checked')).toHaveText(f.next.name);
      await page.waitForTimeout(1600);
      await expect(dialog.getByText('Choose none to bill every active member.', { exact: true })).toBeVisible();
      await centre(page, tier('Active Member'));
      for (const t of TIERS.filter((x) => BILLED_TIERS.includes(x.id))) {
        await tap(page, tier(t.name));
        await expect(tier(t.name)).toBeChecked();
      }
      await expect(tier('Life Member')).not.toBeChecked();
      await page.waitForTimeout(900);
    });

    await shot('save', async () => {
      expect(state.posts).toEqual([]);
      await centre(page, submit);
      await tap(page, submit);
      await expect(toast).toHaveText('Dues schedule created — generate dues to bill members');
      await expect(dialog).toBeHidden();
      expect(state.posts).toHaveLength(1);
      expect(JSON.parse(state.posts[0] ?? 'null')).toEqual({
        name: f.name,
        amount: '125.00',
        frequency: 'annual',
        dueDate: f.due.toISOString(),
        gracePeriodDays: 30,
        lateFeeAmount: '10.00',
        fiscalYearId: f.next.id,
        appliesToMembershipTypes: BILLED_TIERS,
      });
      await expect(scheduleButton(f.name)).toHaveAttribute('aria-pressed', 'true');
      await expect(main.getByText('No dues records found', { exact: true })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(card('Expected')).toContainText('$0.00');
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(1500);
    });

    await shot('listed', async () => {
      const buttons = main.locator('.card').filter({ hasText: 'Dues Schedule' }).getByRole('button');
      // Active schedules first, then by due date: the new one leads.
      await expect(buttons).toHaveText([
        'All Schedules',
        `${f.name}(Annual)`,
        `${String(f.year)} Annual Dues(Annual)`,
        `${String(f.year - 1)} Annual Dues(Annual, inactive)`,
        'Generate dues',
        'Edit schedule',
      ]);
      const terms = main.getByText(/^\$125\.00 per member, due /);
      await expect(terms).toHaveText(
        `$125.00 per member, due ${new Intl.DateTimeFormat('en-US', { timeZone: ZONE }).format(f.due)}`
      );
      const generate = main.getByRole('button', { name: 'Generate dues', exact: true });
      await expect(generate).toBeEnabled();
      await expect(generate).not.toHaveAttribute('title');
      await centre(page, terms);
      await page.waitForTimeout(1800);
    });
  });

  // The new schedule, and nothing else: no dues were generated.
  expect(state.writes).toEqual([`POST ${BASE}`]);
  expect([...state.unmocked]).toEqual([]);
});
