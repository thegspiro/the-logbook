import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8HR — "Closing and Locking a Fiscal Year", on a phone, as the
 * Treasurer (finance.view, finance.manage, finance.request).
 *
 * Finance Settings › Fiscal Years: the year that ended last month is still
 * Active, and the close-due banner says so. Begin year-end close is
 * confirmed (the confirmation is YearCloseControls' own wording) and the
 * badge reads Closing, with the row's "Late requests are still taken…"
 * line. Lock opens FiscalYearLockDialog on the backend's open-items list: an
 * approved check request not yet issued and an amendment still awaiting its
 * second officer, so Lock the year is disabled. Off camera, weeks pass: the
 * check is issued and the amendment confirmed. Lock again reads "Nothing is
 * open", the reconciliation notes are typed and the year is locked: Closed,
 * "Locked {date} · {notes}". On the Turnout Gear line of that year, Add
 * amendment is no longer offered (BudgetDetailPage's yearLocked), while Edit
 * still is, for the line's notes, station and owner.
 *
 * The stand-in server applies FinanceService's rules: begin_year_end_close
 * (only the active year; it becomes closed with closing_started_at),
 * list_open_items (purchase requests submitted, pending, approved, ordered or
 * received; check requests submitted, pending or approved; amendments
 * pending; all blocking) and lock_fiscal_year (notes required after
 * trimming, not already locked, only a closing year, refused while anything
 * blocking is open, then is_locked with locked_by, locked_at and lock_notes).
 * close_due is worked out as fiscal_year_rows does: active, unlocked, and the
 * department's today past the end date.
 *
 * Asserted: exactly two writes, POST /begin-close with no body and POST
 * /lock with {notes} exactly; the confirmation, the dialog's wording, both
 * toasts and the locked row word for word; no GET is left unmocked. Every
 * name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const LINE = 'b0000000-0000-4000-8000-000000000042';
const GEAR = 'cat-turnout-gear';
const CHECK = 'c0000000-0000-4000-8000-000000000118';
const AMENDMENT = 'a0000000-0000-4000-8000-000000000007';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];
const REASON = 'Two more sets for the fall recruit class.';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const state = {
  status: 'active' as 'active' | 'closed',
  closingStartedAt: null as string | null,
  isLocked: false,
  lockedBy: null as string | null,
  lockedAt: null as string | null,
  lockNotes: null as string | null,
  checkStatus: 'approved' as 'approved' | 'issued',
  amendmentStatus: 'pending' as 'pending' | 'confirmed',
  budgeted: 42000,
  posts: [] as { path: string; body: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** A calendar day `YYYY-MM-DD` from a UTC year, month (0-based) and day. */
const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

function fixtures() {
  const today = zoneDay(0);
  // The year ended on the last day of last month: a twelve-month year.
  const endDate = ymd(today.getUTCFullYear(), today.getUTCMonth(), 0);
  const end = new Date(`${endDate}T00:00:00Z`);
  const startDate = ymd(end.getUTCFullYear() - 1, end.getUTCMonth() + 1, 1);
  const year = end.getUTCFullYear();
  const stamp = zoned(zoneDay(-400), 9, 0).toISOString();
  const name = `FY ${year}`;
  const notes = `Reconciled to the ${MONTHS[end.getUTCMonth()] ?? ''} ${end.getUTCDate()} bank statement; reviewed by the audit committee.`;
  return {
    today,
    later: zoneDay(16),
    year,
    name,
    startDate,
    endDate,
    stamp,
    notes,
    checkNumber: `CR-${year}-0118`,
    approvedOn: ymd(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - 5),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

/** The browser's fixed clock, and that moment's day on the department's calendar. */
let browserNow = new Date(0);
let orgToday = '';

/** FiscalYearResponse, as fiscal_year_rows builds it. */
function fiscalYear(f: Fixtures) {
  return {
    id: `fy-${f.year}`,
    organizationId: ORG,
    name: f.name,
    startDate: `${f.startDate}T00:00:00Z`,
    endDate: `${f.endDate}T00:00:00Z`,
    status: state.status,
    isLocked: state.isLocked,
    requestDeadline: null,
    requestsOpen: false,
    planningStage: null,
    adoptedOn: null,
    adoptionReference: null,
    adoptionNotes: null,
    adoptionRecordedBy: null,
    adoptionRecordedAt: null,
    closingStartedAt: state.closingStartedAt,
    // close_due: the active, unlocked year whose end date has passed.
    closeDue: state.status === 'active' && !state.isLocked && orgToday > f.endDate,
    lockedBy: state.lockedBy,
    lockedAt: state.lockedAt,
    lockNotes: state.lockNotes,
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

const CATEGORIES = [
  { id: 'cat-fuel', name: 'Fuel', owner: 'Fleet Officer' },
  { id: 'cat-station-supplies', name: 'Station Supplies', owner: 'Station Captain' },
  { id: GEAR, name: 'Turnout Gear', owner: 'Quartermaster' },
];
const LINES = [
  { id: 'bud-fuel', categoryId: 'cat-fuel', budgeted: 18000, spent: 17420.5, encumbered: 0 },
  { id: 'bud-station-supplies', categoryId: 'cat-station-supplies', budgeted: 6500, spent: 6210.75, encumbered: 0 },
  { id: LINE, categoryId: GEAR, budgeted: 42000, spent: 41380, encumbered: 0 },
];

const money = (n: number) => n.toFixed(2);
const amendmentTotal = () => (state.amendmentStatus === 'confirmed' ? 2500 : 0);

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures, line: (typeof LINES)[number]) {
  const cat = CATEGORIES.find((c) => c.id === line.categoryId);
  const gear = line.id === LINE;
  const confirmed = gear ? amendmentTotal() : 0;
  const budgeted = line.budgeted + confirmed;
  return {
    id: line.id,
    organizationId: ORG,
    fiscalYearId: `fy-${f.year}`,
    categoryId: line.categoryId,
    amountBudgeted: money(budgeted),
    amountSpent: money(line.spent),
    amountEncumbered: money(line.encumbered),
    notes: null,
    categoryName: cat?.name ?? null,
    fiscalYearName: f.name,
    fiscalYearStatus: state.status,
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: `pos-${line.categoryId}`,
    effectiveOwnerPositionName: cat?.owner ?? null,
    ownerInherited: true,
    originalAmount: money(budgeted - confirmed),
    amendmentsTotal: money(confirmed),
    amendmentCount: confirmed > 0 ? 1 : 0,
    pendingAmendmentCount: gear && state.amendmentStatus === 'pending' ? 1 : 0,
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

/** BudgetAmendmentResponse. */
const amendmentRow = (f: Fixtures) => ({
  id: AMENDMENT,
  organizationId: ORG,
  budgetId: LINE,
  amount: '2500.00',
  reason: REASON,
  approvedBy: 'Board vote',
  approvedOn: f.approvedOn,
  createdBy: TEST_USER.id,
  enteredByName: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  createdAt: `${f.approvedOn}T15:00:00Z`,
  reversesAmendmentId: null,
  isReversal: false,
  reversedByAmendmentId: null,
  reversedAt: null,
  reversedByName: null,
  reversalStatus: null,
  reversedAmount: null,
  reversesAmendmentRef: null,
  status: state.amendmentStatus,
  decidedBy: state.amendmentStatus === 'confirmed' ? 'u-javery' : null,
  decidedByName: state.amendmentStatus === 'confirmed' ? 'Jordan Avery' : null,
  decidedAt: state.amendmentStatus === 'confirmed' ? zoned(zoneDay(3), 11, 0).toISOString() : null,
  decisionNote: null,
});

const categoryRow = (f: Fixtures, c: (typeof CATEGORIES)[number], i: number) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: null,
  parentCategoryId: null,
  sortOrder: i,
  isActive: true,
  qbAccountName: null,
  ownerPositionId: `pos-${c.id}`,
  ownerPositionName: c.owner,
  functionalClass: null,
  chargeAccess: null,
  effectiveChargeAccess: 'open',
  chargeAccessInheritedFrom: null,
  chargePositionIds: [],
  path: [c.name],
  inactiveThrough: null,
  createdAt: f.stamp,
  updatedAt: f.stamp,
});

/** FinanceService.list_open_items: every item here blocks the lock. */
function openItems(f: Fixtures) {
  const items = [];
  // A check request counts while submitted, pending approval or approved.
  if (['submitted', 'pending_approval', 'approved'].includes(state.checkStatus)) {
    items.push({
      kind: 'check_request',
      entityId: CHECK,
      number: f.checkNumber,
      description: 'Example Hose Supply',
      status: state.checkStatus,
      amount: '1240.00',
      blocksLock: true,
    });
  }
  if (state.amendmentStatus === 'pending') {
    items.push({
      kind: 'budget_amendment',
      entityId: LINE,
      number: 'Amendment to Turnout Gear',
      description: REASON,
      status: 'pending',
      amount: '2500.00',
      blocksLock: true,
    });
  }
  return items;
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
  await page.route('**/api/v1/finance/settings/budget-request-reminders', (route) =>
    json(route, { offsetsDays: [7, 1], bellNotices: true, isDefault: true })
  );
  await page.route('**/api/v1/finance/settings/screening-costs', (route) =>
    json(route, { budgetCategoryId: null, budgetCategoryName: null })
  );
  await page.route('**/api/v1/finance/budget-categories', (route) =>
    json(
      route,
      CATEGORIES.map((c, i) => categoryRow(f, c, i))
    )
  );

  const years = '/api/v1/finance/fiscal-years';
  await page.route(
    (url) => url.pathname === years || url.pathname.startsWith(`${years}/`),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(years.length);
      const method = req.method();
      const fy = fiscalYear(f);

      if (path === '' && method === 'GET') return json(route, [fy]);
      if (path === `/${fy.id}/open-items` && method === 'GET') return json(route, openItems(f));
      if (path === `/${fy.id}/begin-close` && method === 'POST') {
        state.posts.push({ path: url.pathname, body: req.postData() });
        // FinanceService.begin_year_end_close.
        if (state.status !== 'active') {
          return json(
            route,
            { detail: `${f.name} is not the active fiscal year, so it has no year-end close to begin.` },
            400
          );
        }
        state.status = 'closed';
        state.closingStartedAt = browserNow.toISOString();
        return json(route, fiscalYear(f));
      }
      if (path === `/${fy.id}/lock` && method === 'POST') {
        state.posts.push({ path: url.pathname, body: req.postData() });
        // FiscalYearLock, then FinanceService.lock_fiscal_year.
        const body = req.postDataJSON() as { notes?: string };
        const notes = (body.notes ?? '').trim();
        if (!notes) return json(route, { detail: 'Add the reconciliation notes for the sign-off.' }, 400);
        if (state.isLocked) return json(route, { detail: `${f.name} is already locked.` }, 400);
        if (state.status !== 'closed') {
          return json(route, { detail: `${f.name} can be locked only after its year-end close has begun.` }, 400);
        }
        const open = openItems(f).filter((item) => item.blocksLock);
        if (open.length > 0) {
          return json(
            route,
            {
              detail: `${f.name} still has ${open.length} open ${open.length === 1 ? 'item' : 'items'}: ${open
                .slice(0, 5)
                .map((item) => item.number)
                .join(
                  ', '
                )}. Pay, issue, cancel or deny each request, and confirm or reject each amendment, before locking.`,
            },
            400
          );
        }
        state.isLocked = true;
        state.lockedBy = TEST_USER.id;
        state.lockedAt = browserNow.toISOString();
        state.lockNotes = notes;
        return json(route, fiscalYear(f));
      }
      return route.fallback();
    }
  );

  const base = '/api/v1/finance/budgets';
  await page.route(
    (url) => url.pathname === base || url.pathname.startsWith(`${base}/`),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(base.length);
      const method = req.method();

      if (path === '' && method === 'GET') {
        expect(url.searchParams.get('fiscal_year_id')).toBe(`fy-${f.year}`);
        return json(
          route,
          LINES.map((line) => budgetRow(f, line))
        );
      }
      const line = LINES.find((l) => path === `/${l.id}` || path.startsWith(`/${l.id}/`));
      if (!line || method !== 'GET') return route.fallback();
      const sub = path.slice(`/${line.id}`.length);
      if (sub === '') return json(route, budgetRow(f, line));
      if (sub === '/transactions') {
        return json(route, { items: [], total: 0, limit: Number(url.searchParams.get('limit') ?? 20), offset: 0 });
      }
      if (sub === '/amendments') return json(route, line.id === LINE ? [amendmentRow(f)] : []);
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hr-close-fiscal-year', async ({ page }) => {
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
  orgToday = f.today.toISOString().slice(0, 10);
  const fyId = `fy-${f.year}`;
  await prepare(page);
  browserNow = zoned(f.today, 10, 0);
  await page.clock.setFixedTime(browserNow);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  // Off camera, the line's page once, so the dev server has built its code
  // before the last shot reaches it.
  await page.goto(`/finance/budgets/${LINE}`);
  await page.getByRole('main').getByRole('button', { name: 'Add amendment' }).waitFor();
  await page.goto('/finance/settings');

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const banner = main.getByRole('status').filter({ hasText: `${f.name} ended` });
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  const lockButton = main.getByRole('button', { name: 'Lock', exact: true });
  const lockTheYear = dialog.getByRole('button', { name: 'Lock the year' });
  const [endY, endM, endD] = f.endDate.split('-').map(Number);
  await banner.waitFor();
  await expect(banner).toHaveText(
    `${f.name} ended ${String(endM)}/${String(endD)}/${String(endY)}. Begin its year-end close to start reconciling.`
  );
  await expect(badge('Active')).toBeVisible();
  await settle(page);

  await recordShots(page, '8hr-close-fiscal-year', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(700);
      await centre(page, banner);
      await page.waitForTimeout(1400);
      const begin = main.getByRole('button', { name: 'Begin year-end close' });
      await centre(page, begin);
      await tap(page, begin);
      await dialog.waitFor();
      await settle(page);
    });

    await shot('begin', async () => {
      await expect(dialog.getByRole('heading', { name: 'Begin year-end close' })).toBeVisible();
      await expect(dialog).toContainText(
        `Begin ${f.name}'s year-end close? Members can still raise and submit requests against it for last-minute costs, and each one draws on the budget only once it is approved. Everything submitted must be decided, and paid, issued or cancelled, before you can lock it. Budget amendments are still allowed.`
      );
      await page.waitForTimeout(2200);
      await tap(page, dialog.getByRole('button', { name: 'Begin close' }));
      await expect(toast).toHaveText(`${f.name} is closing`);
      expect(state.posts).toEqual([{ path: `/api/v1/finance/fiscal-years/${fyId}/begin-close`, body: null }]);
      await badge('Closing').waitFor();
      await expect(banner).toHaveCount(0);
      const record = main.getByText(/^Year-end close began /);
      await expect(record).toHaveText(
        `Year-end close began ${String(f.today.getUTCMonth() + 1)}/${String(f.today.getUTCDate())}/${String(f.today.getUTCFullYear())}. Late requests are still taken; everything must be decided and paid or cancelled before it is locked.`
      );
      await centre(page, record);
      await page.waitForTimeout(800);
    });

    await shot(
      'open',
      async () => {
        await centre(page, lockButton);
        await tap(page, lockButton);
        await dialog.getByRole('heading', { name: `Lock ${f.name}` }).waitFor();
        await expect(dialog.locator('#fiscal-year-lock-description')).toHaveText(
          `Locking signs off the year's reconciliation. Nothing in ${f.name} can be paid, changed or reopened afterwards, and the lock cannot be undone.`
        );
        const heading = dialog.getByRole('heading', { name: '2 still open — pay, issue, cancel or deny each first' });
        await heading.waitFor();
        const items = dialog.getByRole('listitem');
        await expect(items).toHaveCount(2);
        await expect(items.nth(0)).toHaveText(
          `${f.checkNumber}Example Hose SupplyCheck request · approved · $1,240.00`
        );
        await expect(items.nth(0).getByRole('link')).toHaveAttribute('href', `/finance/check-requests/${CHECK}`);
        await expect(items.nth(1)).toHaveText(
          `Amendment to Turnout Gear${REASON}Budget amendment · pending · $2,500.00`
        );
        await expect(items.nth(1).getByRole('link')).toHaveAttribute('href', `/finance/budgets/${LINE}`);
        await expect(lockTheYear).toBeDisabled();
        await settle(page);
        await centre(page, heading);
        await page.waitForTimeout(700);
        await centre(page, lockTheYear);
        await page.waitForTimeout(300);
      },
      async () => {
        // Off camera, after the still and the narration hold on the list:
        // the dialog is closed, and over the next two weeks the check is
        // issued and the amendment confirmed by a second officer.
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(dialog).toBeHidden();
        state.checkStatus = 'issued';
        state.amendmentStatus = 'confirmed';
        browserNow = zoned(f.later, 10, 0);
        await page.clock.setFixedTime(browserNow);
        orgToday = f.later.toISOString().slice(0, 10);
        await page.goto('/finance/settings');
        await badge('Closing').waitFor();
        await settle(page);
      }
    );

    const notes = dialog.getByRole('textbox', { name: 'Reconciliation notes' });
    await shot('clear', async () => {
      await page.waitForTimeout(200);
      await centre(page, lockButton);
      await tap(page, lockButton);
      const nothing = dialog.getByText('Nothing is open: every request is paid, issued or closed.', { exact: true });
      await nothing.waitFor();
      await expect(dialog.getByRole('listitem')).toHaveCount(0);
      await settle(page);
      await page.waitForTimeout(600);
      await centre(page, notes);
      await tap(page, notes);
      await notes.pressSequentially(f.notes, { delay: 6 });
      await expect(lockTheYear).toBeEnabled();
      await page.waitForTimeout(400);
    });

    await shot(
      'lock',
      async () => {
        await centre(page, lockTheYear);
        await tap(page, lockTheYear);
        await expect(toast).toHaveText(`${f.name} locked`);
        await expect(dialog).toBeHidden();
        expect(state.posts).toHaveLength(2);
        expect(state.posts[1]?.path).toBe(`/api/v1/finance/fiscal-years/${fyId}/lock`);
        expect(JSON.parse(state.posts[1]?.body ?? 'null')).toEqual({ notes: f.notes });
        await badge('Closed').waitFor();
        const locked = main.getByText(/^Locked /);
        await expect(locked).toHaveText(
          `Locked ${String(f.later.getUTCMonth() + 1)}/${String(f.later.getUTCDate())}/${String(f.later.getUTCFullYear())} · ${f.notes}`
        );
        await expect(lockButton).toHaveCount(0);
        await expect(main.getByRole('button', { name: 'Reopen' })).toHaveCount(0);
        await centre(page, locked);
        await page.waitForTimeout(300);
      },
      async () => {
        // Off camera: Finance › Budgets, which opens on this year, its only one.
        await page.goto('/finance/budgets');
        await main.getByRole('link', { name: 'Turnout Gear', exact: true }).waitFor();
        await settle(page);
      }
    );

    await shot('final', async () => {
      const lineLink = main.getByRole('link', { name: 'Turnout Gear', exact: true });
      await centre(page, lineLink);
      await page.waitForTimeout(700);
      await tap(page, lineLink);
      await page.waitForURL(`**/finance/budgets/${LINE}`);
      await main.getByRole('heading', { name: 'Turnout Gear' }).waitFor();
      const edit = main.getByRole('button', { name: 'Edit', exact: true });
      await edit.waitFor();
      await expect(main.getByRole('button', { name: 'Add amendment' })).toHaveCount(0);
      const list = main.getByRole('list', { name: 'Amendments' });
      await expect(list.getByText(/^Confirmed .* by Jordan Avery$/)).toBeVisible();
      await expect(list.getByRole('button')).toHaveCount(0);
      await settle(page);
      await centre(page, edit);
      await page.waitForTimeout(1500);
    });
  });

  // Begin close and the lock, and nothing else.
  expect(state.writes).toEqual([
    `POST /api/v1/finance/fiscal-years/${fyId}/begin-close`,
    `POST /api/v1/finance/fiscal-years/${fyId}/lock`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
