import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8IF — "Generating Member Dues", on a phone.
 *
 * Finance → Dues as a Treasurer (finance.view + finance.manage). The one
 * schedule, Annual Membership Dues ($150, due forty days out), has billed
 * nobody: the list reads "No dues have been generated yet." Tapping the
 * schedule shows "$150.00 per member, first due …" with Generate dues and Edit
 * schedule (DuesManagementPage shows both only to finance.manage, once a
 * schedule is selected). Generate dues asks first ("Generate dues", Not now /
 * Generate dues); confirmed, it sends one POST
 * /finance/dues-schedules/{id}/generate with no body, the toast reads "Dues
 * generated for 5 members", and the five appear Pending for $150.00 on the
 * schedule's due date. Run again, the second POST bills nobody and the toast
 * reads "Every active member already has dues for this schedule".
 *
 * The stand-in server follows FinanceService.generate_member_dues: it bills
 * the members whose account is active (User.is_active — Active or
 * Probationary, not deleted), as bills_member allows (a schedule naming no
 * membership types bills everyone), skips anyone already billed on the
 * schedule, and stores Pending because the due date is still ahead (a past
 * due date would store Overdue). Jordan Lee (suspended) and Pat Quinn
 * (dropped) are not billed. The list and summary follow list_member_dues
 * and get_dues_summary.
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name and figure is invented.
 */

const ORG = 'org-1';
const SCHEDULE_ID = 'sched-annual-0001';
const GENERATE_PATH = `/api/v1/finance/dues-schedules/${SCHEDULE_ID}/generate`;

type Wire = Record<string, unknown>;

interface Member {
  id: string;
  name: string;
  status: 'active' | 'probationary' | 'suspended' | 'dropped_voluntary';
  deleted: boolean;
}

interface Dues {
  id: string;
  userId: string;
  memberName: string;
  amountDue: number;
  createdAt: string;
}

/** The signed-in Treasurer is a member too, and is billed like any other. */
const ROSTER: Member[] = [
  { id: TEST_USER.id, name: 'Alex Tester', status: 'active', deleted: false },
  { id: 'user-casey-0003', name: 'Casey Morgan', status: 'active', deleted: false },
  { id: 'user-jordan-0004', name: 'Jordan Lee', status: 'suspended', deleted: false },
  { id: 'user-pat-0006', name: 'Pat Quinn', status: 'dropped_voluntary', deleted: false },
  { id: 'user-riya-0001', name: 'Riya Patel', status: 'active', deleted: false },
  { id: 'user-sam-0002', name: 'Sam Okafor', status: 'probationary', deleted: false },
  { id: 'user-taylor-0005', name: 'Taylor Brooks', status: 'active', deleted: false },
];
const BILLED = ['Alex Tester', 'Casey Morgan', 'Riya Patel', 'Sam Okafor', 'Taylor Brooks'];

const money = (n: number) => n.toFixed(2);

function fixtures() {
  const now = zoned(zoneDay(0), 10, 0);
  const at = (offset: number) => zoned(zoneDay(offset), 9, 0).toISOString();
  // The schedule form sends local midnight of the chosen day.
  const due = zoned(zoneDay(40), 0, 0);
  const schedule = {
    id: SCHEDULE_ID,
    organizationId: ORG,
    name: 'Annual Membership Dues',
    amount: '150.00',
    frequency: 'annual',
    dueDate: due.toISOString(),
    gracePeriodDays: 30,
    lateFeeAmount: null,
    fiscalYearId: null,
    appliesToMembershipTypes: null,
    termsEffectiveAt: at(-3),
    isActive: true,
    notes: null,
    qbIncomeAccount: null,
    qbDepositAccount: null,
    createdBy: TEST_USER.id,
    createdAt: at(-3),
    updatedAt: at(-3),
  };
  return { now, due, schedule };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  generates: [] as (string | null)[],
  results: [] as number[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, f: Fixtures) {
  const dues: Dues[] = [];

  /** User.is_active: Active or Probationary, and not deleted. */
  const isActive = (m: Member) => (m.status === 'active' || m.status === 'probationary') && !m.deleted;
  /** bills_member: terms in effect, but no membership types named, so everyone. */
  const billsMember = (_m: Member) => true;

  const wire = (d: Dues): Wire => ({
    id: d.id,
    organizationId: ORG,
    duesScheduleId: SCHEDULE_ID,
    userId: d.userId,
    amountDue: money(d.amountDue),
    amountPaid: money(0),
    // Stored Pending (the due date is ahead), so effective_dues_status keeps it.
    status: 'pending',
    dueDate: f.due.toISOString(),
    paidDate: null,
    paymentMethod: null,
    transactionReference: null,
    lateFeeApplied: null,
    waivedBy: null,
    waivedAt: null,
    waiveReason: null,
    notes: null,
    memberName: d.memberName,
    createdAt: d.createdAt,
    updatedAt: d.createdAt,
  });

  /** FinanceService.generate_member_dues. */
  const generate = (route: Route) => {
    const billed = new Set(dues.map((d) => d.userId));
    // A past due date would store Overdue; this one is ahead.
    expect(f.due.getTime()).toBeGreaterThan(f.now.getTime());
    let count = 0;
    for (const m of ROSTER.filter(isActive)) {
      if (!billsMember(m) || billed.has(m.id)) continue;
      dues.push({
        id: `dues-${String(dues.length + 1).padStart(4, '0')}`,
        userId: m.id,
        memberName: m.name,
        amountDue: Number(f.schedule.amount),
        createdAt: f.now.toISOString(),
      });
      count += 1;
    }
    state.results.push(count);
    return json(route, { generated: count });
  };

  /** list_member_dues: by due date, newest first, then id. */
  const list = (url: URL) => {
    const scheduleId = url.searchParams.get('schedule_id');
    const status = url.searchParams.get('status');
    // Every record here is on the one schedule, and Pending.
    const matches = (!scheduleId || scheduleId === SCHEDULE_ID) && (!status || status === 'pending');
    return matches ? dues.map(wire) : [];
  };

  /** get_dues_summary, for these unpaid Pending records. */
  const summary = () => {
    const expected = dues.reduce((s, d) => s + d.amountDue, 0);
    return {
      totalExpected: money(expected),
      totalCollected: money(0),
      totalOutstanding: money(expected),
      totalWaived: money(0),
      collectionRate: 0,
      membersPaid: 0,
      membersOverdue: 0,
      membersWaived: 0,
    };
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
    (url) => url.pathname === '/api/v1/finance/dues-schedules',
    (route) => (route.request().method() === 'GET' ? json(route, [f.schedule]) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues/summary',
    (route) => json(route, summary())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues',
    (route) => json(route, list(new URL(route.request().url())))
  );
  await page.route(
    (url) => url.pathname === GENERATE_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      state.generates.push(req.postData());
      return generate(route);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8if-generate-dues', async ({ page }) => {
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
  await signIn(page, { permissions: [...TEST_USER.permissions, 'finance.view', 'finance.manage'] });
  await mock(page, f);
  await page.goto('/finance/dues');

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const rows = main.locator('tbody tr');
  const row = (name: string) => rows.filter({ hasText: name });
  const cell = (name: string, label: string) => row(name).locator(`td[data-label="${label}"]`);
  const card = (label: string) => main.locator('.card').filter({ has: page.getByText(label, { exact: true }) });
  const scheduleButton = main.getByRole('button', { name: /^Annual Membership Dues/ });
  const generateButton = main.getByRole('button', { name: 'Generate dues', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Generate dues' });
  const empty = main.getByText('No dues records found', { exact: true });

  await empty.waitFor();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  let dueText = '';

  await recordShots(page, '8if-generate-dues', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Finance Administration', level: 1 })).toBeVisible();
      await expect(card('Expected')).toContainText('$0.00');
      await expect(
        main.getByText('No dues have been generated yet. Select a schedule and use Generate dues.')
      ).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, empty);
    });

    await shot('select', async () => {
      await centre(page, scheduleButton);
      await expect(scheduleButton).toHaveText('Annual Membership Dues(Annual)');
      await tap(page, scheduleButton);
      await expect(scheduleButton).toHaveAttribute('aria-pressed', 'true');
      const terms = main.getByText(/^\$150\.00 per member, first due /);
      await expect(terms).toBeVisible();
      dueText = ((await terms.textContent()) ?? '').replace('$150.00 per member, first due ', '');
      expect(dueText).not.toBe('');
      await expect(main.getByRole('button', { name: 'Edit schedule', exact: true })).toBeVisible();
      await expect(main.getByText('Try adjusting your filters.', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
      await centre(page, terms);
    });

    await shot('confirm', async () => {
      await tap(page, generateButton);
      await dialog.waitFor();
      await expect(dialog).toContainText(
        `Bill every active member $150.00 under "Annual Membership Dues", due ${dueText}. Members who already have dues for this schedule are skipped, so running it again only adds members who joined since.`
      );
      await expect(dialog.getByRole('button', { name: 'Not now', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Generate dues', exact: true })).toBeVisible();
      // Nothing is sent before the confirmation.
      expect(state.generates).toEqual([]);
      await page.waitForTimeout(1500);
    });

    await shot('generated', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Generate dues', exact: true }));
      // The pointer would otherwise rest on, and highlight, the status tab the dialog covered.
      await page.mouse.move(1, 300);
      await expect.poll(() => state.generates.length).toBe(1);
      await expect(toast).toHaveText('Dues generated for 5 members');
      await expect(dialog).toBeHidden();
      await expect(rows).toHaveCount(BILLED.length);
      for (const name of BILLED) {
        await expect(cell(name, 'Status')).toHaveText('Pending');
        await expect(cell(name, 'Amount Due')).toHaveText('$150.00');
        await expect(cell(name, 'Amount Paid')).toHaveText('$0.00');
        await expect(cell(name, 'Due Date')).toHaveText(dueText);
      }
      await expect(row('Jordan Lee')).toHaveCount(0);
      await expect(row('Pat Quinn')).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      await expect(card('Expected')).toContainText('$750.00');
      await expect(card('Outstanding')).toContainText('$750.00');
      await centre(page, cell(BILLED[0] ?? '', 'Status'));
      await page.waitForTimeout(1500);
      await centre(page, cell(BILLED[2] ?? '', 'Status'));
      await page.waitForTimeout(1500);
      await centre(page, cell(BILLED[4] ?? '', 'Status'));
    });

    await shot('again', async () => {
      await centre(page, generateButton);
      await tap(page, generateButton);
      await dialog.waitFor();
      await page.waitForTimeout(700);
      await tap(page, dialog.getByRole('button', { name: 'Generate dues', exact: true }));
      // The pointer would otherwise rest on, and highlight, the status tab the dialog covered.
      await page.mouse.move(1, 300);
      await expect.poll(() => state.generates.length).toBe(2);
      await expect(toast.filter({ hasText: 'Every active member' })).toHaveText(
        'Every active member already has dues for this schedule'
      );
      await page.waitForLoadState('networkidle');
      await expect(rows).toHaveCount(BILLED.length);
      await expect(card('Expected')).toContainText('$750.00');
      await page.waitForTimeout(1800);
    });
  });

  // Two generate requests, neither with a body, and nothing else written.
  expect(state.generates).toEqual([null, null]);
  expect(state.results).toEqual([5, 0]);
  expect(state.writes).toEqual([`POST ${GENERATE_PATH}`, `POST ${GENERATE_PATH}`]);
  expect([...state.unmocked]).toEqual([]);
});
