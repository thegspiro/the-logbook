import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8JH — "Editing and Retiring a Dues Schedule", on a phone.
 *
 * The Treasurer (finance.view, finance.manage) opens Finance › Dues, selects
 * this year's "<year> Annual Dues" ($120, due 31 January, four members billed
 * and paid) and taps Edit schedule (DuesScheduleDialog, "Edit dues schedule":
 * "A new amount or due date applies to dues generated from now on. A new grace
 * period or late fee also applies to unpaid dues not yet charged one.").
 * Amount per member goes
 * to 125 and Notes gets a line; Save schedule sends one PUT with every field
 * the form owns (the update path's blankToNull: the QuickBooks accounts as
 * null), the toast reads "Dues schedule saved", the terms line reads "$125.00
 * per member", and the four dues records still read $120.00: an edit never
 * touches MemberDues (update_dues_schedule), and generate_member_dues copies
 * the schedule's amount and due date only when it creates a record.
 *
 * Edit schedule again, untick Active (shown on Edit only), Save schedule: a
 * second PUT, isActive false. The schedule stays in the list as "(Annual,
 * inactive)" (DuesManagementPage lists every schedule, active ones first), its
 * dues records stay, and Generate dues is disabled with the title "Reactivate
 * the schedule to generate dues from it" — generate_member_dues refuses an
 * inactive schedule too. Edit once more, tick Active, save: a third PUT,
 * isActive true, "(Annual)" and Generate dues enabled again.
 *
 * The stand-in server applies DuesScheduleUpdate's bounds and
 * FinanceService.update_dues_schedule's rules (apply_updates refuses a null on
 * a NOT NULL column, the fiscal year must be the department's and the due date
 * inside it, membership types cleaned, terms_effective_at left alone once set).
 *
 * Asserted: exactly three writes, those PUTs, each body field for field; no GET
 * is left unmocked. Every date is built inside the test from zoneDay(); every
 * name, amount and note is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const SCHEDULE_ID = 'sched-this-annual-0002';
const BASE = '/api/v1/finance/dues-schedules';
const PERMISSIONS = [...TEST_USER.permissions, 'finance.view', 'finance.manage'];
const FREQUENCIES = ['annual', 'semi_annual', 'quarterly', 'monthly'];
const MAX_MONEY = 9999999999.99;
const INT32_MAX = 2147483647;
const ACTIVE_LABEL =
  'Active — an inactive schedule stays listed, marked inactive, and cannot generate dues; dues already generated from it still count.';
const NOTE = 'Raised at the June business meeting.';
const TIERS = [
  { id: 'probationary', name: 'Probationary' },
  { id: 'active', name: 'Active Member' },
  { id: 'senior', name: 'Senior Member' },
  { id: 'life', name: 'Life Member' },
];
const BILLED_TIERS = ['probationary', 'active', 'senior'];
/** DuesSchedule's NOT NULL columns: apply_updates refuses a null for these. */
const REQUIRED = ['name', 'amount', 'frequency', 'dueDate', 'gracePeriodDays', 'isActive'];
/** DuesScheduleUpdate's fields, by their camelCase aliases. */
const UPDATE_FIELDS = [
  ...REQUIRED,
  'lateFeeAmount',
  'fiscalYearId',
  'appliesToMembershipTypes',
  'notes',
  'qbIncomeAccount',
  'qbDepositAccount',
];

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
  const midnight = (y: number, month: number, day: number) => zoned(new Date(Date.UTC(y, month - 1, day)), 0, 0);
  const fy = (y: number, status: 'draft' | 'active' | 'closed') => ({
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
    schedule(SCHEDULE_ID, year, '120.00', true, current.id, stamp(-360)),
    schedule('sched-last-annual-0001', year - 1, '110.00', false, null, stamp(-720)),
  ];
  const dues: Dues[] = [
    ['dues-0001', TEST_USER.id, 'Alex Tester'],
    ['dues-0002', 'user-casey-0003', 'Casey Morgan'],
    ['dues-0003', 'user-riya-0001', 'Riya Patel'],
    ['dues-0004', 'user-taylor-0005', 'Taylor Brooks'],
  ].map(([id, userId, memberName], i) => ({
    id: id ?? '',
    scheduleId: SCHEDULE_ID,
    userId: userId ?? '',
    memberName: memberName ?? '',
    amount: 120,
    paidAt: stamp(-340 + i * 5),
  }));
  return {
    year,
    now,
    years: [next, current],
    current,
    due: midnight(year, 1, 31),
    name: `${String(year)} Annual Dues`,
    schedules,
    dues,
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const state = {
  puts: [] as (string | null)[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** The calendar day of an instant in the department's zone (local_date). */
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ZONE });

const invalid = (field: string, msg: string) => ({ detail: [{ loc: ['body', field], msg, type: 'value_error' }] });

const isMoney = (text: string) => /^\d+(\.\d{1,2})?$/.test(text) && Number(text) <= MAX_MONEY;

async function mock(page: Page, f: Fixtures) {
  const duesWire = (d: Dues): Wire => ({
    id: d.id,
    organizationId: ORG,
    duesScheduleId: d.scheduleId,
    userId: d.userId,
    amountDue: money(d.amount),
    amountPaid: money(d.amount),
    status: 'paid',
    dueDate: f.due.toISOString(),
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

  /** DuesScheduleUpdate, then FinanceService.update_dues_schedule. */
  const update = (route: Route, id: string) => {
    const schedule = f.schedules.find((s) => s.id === id && s.organizationId === ORG);
    if (!schedule) return json(route, { detail: 'Dues schedule not found' }, 400);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);
    for (const k of Object.keys(body)) {
      if (!UPDATE_FIELDS.includes(k)) return json(route, { detail: `Field '${k}' is not on a dues schedule` }, 400);
    }
    for (const k of REQUIRED)
      if (has(k) && body[k] === null) return json(route, { detail: `Field '${k}' cannot be cleared` }, 400);
    const next: Wire = { ...schedule };
    if (has('name')) {
      const name = typeof body.name === 'string' ? body.name : '';
      if (name.length < 1 || name.length > 200) return json(route, invalid('name', 'Invalid name'), 422);
      next.name = name;
    }
    if (has('amount')) {
      const text = String(body.amount);
      if (!isMoney(text) || !(Number(text) > 0))
        return json(route, invalid('amount', 'Input should be greater than 0'), 422);
      next.amount = money(Number(text));
    }
    if (has('frequency')) {
      if (!FREQUENCIES.includes(String(body.frequency)))
        return json(route, invalid('frequency', 'Invalid frequency'), 422);
      next.frequency = body.frequency;
    }
    if (has('dueDate')) {
      const text = typeof body.dueDate === 'string' ? body.dueDate : '';
      if (Number.isNaN(Date.parse(text))) return json(route, invalid('due_date', 'Invalid datetime'), 422);
      next.dueDate = new Date(text).toISOString();
    }
    if (has('gracePeriodDays')) {
      const g = body.gracePeriodDays;
      if (typeof g !== 'number' || !Number.isInteger(g) || g < 0 || g > INT32_MAX) {
        return json(route, invalid('grace_period_days', 'Input should be greater than or equal to 0'), 422);
      }
      next.gracePeriodDays = g;
    }
    if (has('lateFeeAmount')) {
      const fee = body.lateFeeAmount;
      if (fee !== null && !isMoney(String(fee))) {
        return json(route, invalid('late_fee_amount', 'Input should be greater than or equal to 0'), 422);
      }
      next.lateFeeAmount = fee === null ? null : money(Number(fee));
    }
    if (has('isActive')) {
      if (typeof body.isActive !== 'boolean')
        return json(route, invalid('is_active', 'Input should be a valid boolean'), 422);
      next.isActive = body.isActive;
    }
    for (const k of ['notes', 'qbIncomeAccount', 'qbDepositAccount']) {
      if (!has(k)) continue;
      const v = body[k];
      if (v !== null && typeof v !== 'string') return json(route, invalid(k, 'Input should be a valid string'), 422);
      // _strip_or_none on the two account names.
      next[k] = k === 'notes' ? v : typeof v === 'string' && v.trim() ? v.trim() : null;
    }
    if (has('fiscalYearId')) {
      const yearId = body.fiscalYearId;
      if (yearId !== null && !f.years.some((y) => y.id === yearId))
        return json(route, { detail: 'Fiscal year not found' }, 400);
      next.fiscalYearId = yearId;
    }
    if (has('appliesToMembershipTypes')) {
      const raw = body.appliesToMembershipTypes;
      const types = Array.isArray(raw) ? [...new Set(raw.map((t) => String(t).trim()).filter(Boolean))] : [];
      next.appliesToMembershipTypes = types.length > 0 ? types : null;
    }
    // _check_dues_fiscal_year, on the schedule as it would be saved.
    const year = f.years.find((y) => y.id === next.fiscalYearId);
    if (year) {
      const day = localDay(String(next.dueDate));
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
    // terms_effective_at is set once, and a later save leaves it alone.
    next.termsEffectiveAt = schedule.termsEffectiveAt ?? f.now.toISOString();
    next.updatedAt = f.now.toISOString();
    Object.assign(schedule, next);
    return json(route, schedule);
  };

  // Registered first, so consulted last.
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
      if (route.request().method() !== 'GET') return route.fallback();
      // list_dues_schedules: by due date, newest first.
      const rows = [...f.schedules].sort((a, b) => String(b.dueDate).localeCompare(String(a.dueDate)));
      return json(route, rows);
    }
  );
  await page.route(
    (url) => url.pathname.startsWith(`${BASE}/`) && url.pathname.split('/').length === 6,
    (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      state.puts.push(req.postData());
      return update(route, new URL(req.url()).pathname.split('/').pop() ?? '');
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

test('capture 8jh-retire-dues-schedule', async ({ page }) => {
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
  const scheduleButton = (name: string) => main.getByRole('button', { name: new RegExp(`^${name}`) });
  const thisYear = scheduleButton(f.name);
  const editSchedule = main.getByRole('button', { name: 'Edit schedule', exact: true });
  const generate = main.getByRole('button', { name: 'Generate dues', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Edit dues schedule' });
  const amount = dialog.locator('#dues-schedule-amount');
  const notes = dialog.locator('#dues-schedule-notes');
  const active = dialog.getByRole('checkbox', { name: ACTIVE_LABEL, exact: true });
  const save = dialog.getByRole('button', { name: 'Save schedule', exact: true });
  const terms = main.getByText(/ per member, due /);
  const dueShown = new Intl.DateTimeFormat('en-US', { timeZone: ZONE }).format(f.due);
  const rowsAmountDue = main.locator('td[data-label="Amount Due"]');

  /** What the form sends on every save: every field it owns (Pitfall #1's update rule). */
  const body = (isActive: boolean) => ({
    name: f.name,
    amount: '125.00',
    frequency: 'annual',
    dueDate: f.due.toISOString(),
    gracePeriodDays: 30,
    lateFeeAmount: '10.00',
    fiscalYearId: f.current.id,
    appliesToMembershipTypes: BILLED_TIERS,
    isActive,
    notes: NOTE,
    qbIncomeAccount: null,
    qbDepositAccount: null,
  });
  const sentAt = (i: number) => JSON.parse(state.puts[i] ?? 'null') as unknown;

  await thisYear.waitFor();
  // Nothing is selected yet, so the terms line and its two buttons are absent.
  await expect(editSchedule).toHaveCount(0);
  await expect(thisYear).toHaveText(`${f.name}(Annual)`);
  await expect(scheduleButton(`${String(f.year - 1)} Annual Dues`)).toHaveText(
    `${String(f.year - 1)} Annual Dues(Annual, inactive)`
  );
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  await recordShots(page, '8jh-retire-dues-schedule', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(900);
      await centre(page, thisYear);
      await tap(page, thisYear);
      await expect(thisYear).toHaveAttribute('aria-pressed', 'true');
      await expect(terms).toHaveText(`$120.00 per member, due ${dueShown}`);
      await page.waitForTimeout(900);
      await tap(page, editSchedule);
      await dialog.waitFor();
      await expect(
        dialog.getByText(
          'A new amount or due date applies to dues generated from now on. A new grace period or late fee also applies to unpaid dues not yet charged one.',
          { exact: true }
        )
      ).toBeVisible();
      await expect(amount).toHaveValue('120.00');
      await settle(page);
    });

    await shot('change', async () => {
      await tap(page, amount);
      await amount.fill('');
      await amount.pressSequentially('125', { delay: 100 });
      await expect(amount).toHaveValue('125');
      await page.waitForTimeout(900);
      await tap(page, notes);
      await notes.pressSequentially(NOTE, { delay: 30 });
      await page.waitForTimeout(200);
    });

    await shot('saved', async () => {
      expect(state.puts).toEqual([]);
      await tap(page, save);
      await expect(toast).toHaveText('Dues schedule saved');
      await expect(dialog).toBeHidden();
      expect(state.puts).toHaveLength(1);
      expect(sentAt(0)).toEqual(body(true));
      await expect(terms).toHaveText(`$125.00 per member, due ${dueShown}`);
      await page.waitForLoadState('networkidle');
      // The dues already generated keep the amount they were created with.
      await expect(rowsAmountDue).toHaveText(['$120.00', '$120.00', '$120.00', '$120.00']);
      await centre(page, terms);
      await page.waitForTimeout(900);
      await centre(page, rowsAmountDue.first());
      await page.waitForTimeout(900);
    });

    await shot('retire', async () => {
      await tap(page, editSchedule);
      await dialog.waitFor();
      await expect(amount).toHaveValue('125.00');
      await expect(active).toBeChecked();
      await expect(dialog.getByText(ACTIVE_LABEL, { exact: true })).toBeVisible();
      await centre(page, active);
      await tap(page, active);
      await expect(active).not.toBeChecked();
      await page.waitForTimeout(300);
      await tap(page, save);
      await expect(toast).toHaveText('Dues schedule saved');
      await expect(dialog).toBeHidden();
      expect(state.puts).toHaveLength(2);
      expect(sentAt(1)).toEqual(body(false));
    });

    await shot('inactive', async () => {
      await expect(thisYear).toHaveText(`${f.name}(Annual, inactive)`);
      await expect(thisYear).toHaveAttribute('aria-pressed', 'true');
      await expect(generate).toBeDisabled();
      await expect(generate).toHaveAttribute('title', 'Reactivate the schedule to generate dues from it');
      await expect(rowsAmountDue).toHaveCount(4);
      await centre(page, generate);
      await page.waitForTimeout(1200);
    });

    await shot('reactivate', async () => {
      await tap(page, editSchedule);
      await dialog.waitFor();
      await expect(active).not.toBeChecked();
      await centre(page, active);
      await tap(page, active);
      await expect(active).toBeChecked();
      await page.waitForTimeout(300);
      await tap(page, save);
      await expect(toast).toHaveText('Dues schedule saved');
      await expect(dialog).toBeHidden();
      expect(state.puts).toHaveLength(3);
      expect(sentAt(2)).toEqual(body(true));
      await expect(thisYear).toHaveText(`${f.name}(Annual)`);
      await expect(generate).toBeEnabled();
      await expect(generate).not.toHaveAttribute('title');
      await centre(page, generate);
      await page.waitForTimeout(700);
    });
  });

  // The three saves, and nothing else: no dues were generated.
  const put = `PUT ${BASE}/${SCHEDULE_ID}`;
  expect(state.writes).toEqual([put, put, put]);
  expect([...state.unmocked]).toEqual([]);
});
