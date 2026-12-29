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
 * Short 8JB — "Adopting and Starting a Fiscal Year", on a phone, as the
 * Treasurer (finance.view, finance.manage, finance.request).
 *
 * Finance Settings › Fiscal Years in December: this calendar year is Active,
 * and next year is a Draft in the Board review stage (its request deadline
 * passed weeks ago, so "Requests closed"). Record adoption opens
 * BudgetAdoptionDialog ("Record adoption of FY {next}"); the meeting date is
 * set to eight days ago, the motion reference and a note are typed, and
 * Record adoption sends them: the toast "FY {next} adopted", the stage badge
 * reads Adopted and the row "Adopted by the board {date} · {reference}". The
 * stage buttons are gone; Start the year is offered.
 *
 * Off camera the clock moves to January 2 of the new year, and the page is
 * reloaded: this year's close-due banner shows. Start the year, confirmed
 * (PlanningStageControls' own wording), is refused because this year is
 * still active — the toast is the service's message. Begin year-end close on
 * this year, confirmed with Begin close: it reads Closing. Start the year
 * again: the toast "FY {next} started", the badge reads Active, and the row
 * keeps the adoption record. Finance › Budgets then opens on the new active
 * year, showing its three lines with nothing spent.
 *
 * The stand-in server applies FinanceService's rules: adopt_fiscal_year (a
 * draft, unlocked year in board review; the reference required after
 * trimming; the date not after the department's today; then the adopted
 * stage with the notes trimmed or null), activate_fiscal_year (not locked,
 * not already active, a draft must be adopted and have reached its start
 * date, refused while another year is active; then active with no stage)
 * and begin_year_end_close (only the active year). Rows are built as
 * fiscal_year_rows does: requests_open only in the requests stage,
 * close_due for the active year past its end date. Nothing is planned on the
 * lines, so hold_planned holds nothing.
 *
 * Asserted: exactly four writes — POST /adopt with {adoptedOn,
 * adoptionReference, adoptionNotes} exactly, POST /activate with no body
 * (refused), POST /begin-close with no body, POST /activate with no body —
 * the dialog's wording, both confirmations, every toast and the rows word
 * for word; no GET is left unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];

/** "Dec 14, 2026", as formatCalendarDate's default style reads a calendar day. */
const shortDate = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const next = year + 1;
  return {
    today,
    year,
    next,
    stamp: zoned(zoneDay(-400), 9, 0).toISOString(),
    // The board met eight days ago; the requests closed five weeks ago.
    meeting: dayKey(zoneDay(-8)),
    deadline: dayKey(zoneDay(-35)),
    // Off camera, the second day of the new year.
    newYearDay: new Date(Date.UTC(next, 0, 2)),
    thisName: `FY ${String(year)}`,
    nextName: `FY ${String(next)}`,
    reference: `Motion ${String(year)}-41`,
    notes: 'Passed 5-0',
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface StoredYear {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: 'draft' | 'active' | 'closed';
  planningStage: string | null;
  requestDeadline: string | null;
  adoptedOn: string | null;
  adoptionReference: string | null;
  adoptionNotes: string | null;
  adoptionRecordedBy: string | null;
  adoptionRecordedAt: string | null;
  closingStartedAt: string | null;
}

/** The browser's fixed clock, and that moment's day on the department's calendar. */
let browserNow = new Date(0);
let orgToday = '';

const state = {
  years: [] as StoredYear[],
  posts: [] as { path: string; body: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** FiscalYearResponse, as fiscal_year_rows builds it. */
function fiscalYearRow(f: Fixtures, y: StoredYear) {
  return {
    id: y.id,
    organizationId: ORG,
    name: y.name,
    startDate: `${y.startDate}T00:00:00Z`,
    endDate: `${y.endDate}T00:00:00Z`,
    status: y.status,
    isLocked: false,
    requestDeadline: y.requestDeadline,
    // requests_open: a draft, unlocked year in the requests stage, through its deadline.
    requestsOpen:
      y.status === 'draft' &&
      y.planningStage === 'requests' &&
      (y.requestDeadline === null || orgToday <= y.requestDeadline),
    planningStage: y.planningStage,
    adoptedOn: y.adoptedOn,
    adoptionReference: y.adoptionReference,
    adoptionNotes: y.adoptionNotes,
    adoptionRecordedBy: y.adoptionRecordedBy,
    adoptionRecordedAt: y.adoptionRecordedAt,
    closingStartedAt: y.closingStartedAt,
    // close_due: the active, unlocked year whose end date has passed.
    closeDue: y.status === 'active' && orgToday > y.endDate,
    lockedBy: null,
    lockedAt: null,
    lockNotes: null,
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

const CATEGORIES = [
  { id: 'cat-fuel', name: 'Fuel', owner: 'Fleet Officer' },
  { id: 'cat-station-supplies', name: 'Station Supplies', owner: 'Station Captain' },
  { id: 'cat-turnout-gear', name: 'Turnout Gear', owner: 'Quartermaster' },
];
/** Next year's lines, at the amounts the board adopted. */
const LINES = [
  { id: 'bud-fuel', categoryId: 'cat-fuel', budgeted: 19500 },
  { id: 'bud-station-supplies', categoryId: 'cat-station-supplies', budgeted: 7000 },
  { id: 'bud-turnout-gear', categoryId: 'cat-turnout-gear', budgeted: 45000 },
];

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

/** BudgetResponse, as FinanceService._budget_row builds it. */
function budgetRow(f: Fixtures, y: StoredYear, line: (typeof LINES)[number]) {
  const cat = CATEGORIES.find((c) => c.id === line.categoryId);
  return {
    id: line.id,
    organizationId: ORG,
    fiscalYearId: y.id,
    categoryId: line.categoryId,
    amountBudgeted: line.budgeted.toFixed(2),
    amountSpent: '0.00',
    amountEncumbered: '0.00',
    notes: null,
    categoryName: cat?.name ?? null,
    fiscalYearName: y.name,
    fiscalYearStatus: y.status,
    stationId: null,
    stationName: null,
    ownerPositionId: null,
    ownerPositionName: null,
    effectiveOwnerPositionId: `pos-${line.categoryId}`,
    effectiveOwnerPositionName: cat?.owner ?? null,
    ownerInherited: true,
    originalAmount: line.budgeted.toFixed(2),
    amendmentsTotal: '0.00',
    amendmentCount: 0,
    pendingAmendmentCount: 0,
    // _amount_by_amendment: from board review on, and once active.
    amountEditable: false,
    amountPlanned: '0.00',
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

const refuse = (route: Route, detail: string) => json(route, { detail }, 400);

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

      if (path === '' && method === 'GET') {
        // list_fiscal_years: newest start date first.
        const rows = [...state.years].sort((a, b) => b.startDate.localeCompare(a.startDate));
        return json(
          route,
          rows.map((y) => fiscalYearRow(f, y))
        );
      }
      const match = /^\/([^/]+)\/(adopt|activate|begin-close)$/.exec(path);
      const fy = state.years.find((y) => y.id === match?.[1]);
      if (!match || !fy || method !== 'POST') return route.fallback();
      state.posts.push({ path: url.pathname, body: req.postData() });
      const action = match[2];

      if (action === 'adopt') {
        // FiscalYearAdoption, then FinanceService.adopt_fiscal_year.
        const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
        if (fy.status !== 'draft') return refuse(route, `${fy.name} is not a draft fiscal year.`);
        if (fy.planningStage !== 'board_review') {
          return refuse(route, `${fy.name} is adopted from board review. Move it to board review first.`);
        }
        const reference = typeof body.adoptionReference === 'string' ? body.adoptionReference.trim() : '';
        if (!reference) {
          return json(
            route,
            {
              detail: [
                {
                  loc: ['body', 'adoption_reference'],
                  msg: 'Value error, Enter the motion or minutes reference.',
                  type: 'value_error',
                },
              ],
            },
            422
          );
        }
        const adoptedOn = typeof body.adoptedOn === 'string' ? body.adoptedOn : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(adoptedOn)) {
          return json(
            route,
            {
              detail: [
                {
                  loc: ['body', 'adopted_on'],
                  msg: 'Input should be a valid date',
                  type: 'date_from_datetime_parsing',
                },
              ],
            },
            422
          );
        }
        if (adoptedOn > orgToday) return refuse(route, 'The adoption date cannot be in the future.');
        const notes = typeof body.adoptionNotes === 'string' ? body.adoptionNotes.trim() : '';
        fy.adoptedOn = adoptedOn;
        fy.adoptionReference = reference;
        fy.adoptionNotes = notes || null;
        fy.adoptionRecordedBy = TEST_USER.id;
        fy.adoptionRecordedAt = browserNow.toISOString();
        fy.planningStage = 'adopted';
        return json(route, fiscalYearRow(f, fy));
      }

      if (action === 'activate') {
        // FinanceService.activate_fiscal_year.
        if (fy.status === 'active') return refuse(route, `${fy.name} is already the active fiscal year.`);
        if (fy.status === 'draft') {
          if (fy.planningStage !== 'adopted') {
            return refuse(
              route,
              `${fy.name} has not been adopted by the board. Record the adoption before starting the year.`
            );
          }
          if (orgToday < fy.startDate) {
            const starts = new Date(`${fy.startDate}T00:00:00Z`);
            const month = starts.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
            return refuse(
              route,
              `${fy.name} starts on ${month} ${String(starts.getUTCDate())}, ${String(starts.getUTCFullYear())}; it can be started on or after that day.`
            );
          }
        }
        const other = state.years.find((y) => y.status === 'active' && y.id !== fy.id);
        if (other) {
          return refuse(route, `${other.name} is still the active fiscal year. Begin its year-end close first.`);
        }
        fy.status = 'active';
        fy.planningStage = null;
        fy.closingStartedAt = null;
        return json(route, fiscalYearRow(f, fy));
      }

      // FinanceService.begin_year_end_close.
      if (fy.status !== 'active') {
        return refuse(route, `${fy.name} is not the active fiscal year, so it has no year-end close to begin.`);
      }
      fy.status = 'closed';
      fy.closingStartedAt = browserNow.toISOString();
      return json(route, fiscalYearRow(f, fy));
    }
  );

  const base = '/api/v1/finance/budgets';
  await page.route(
    (url) => url.pathname === base,
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() !== 'GET') return route.fallback();
      const y = state.years.find((one) => one.id === url.searchParams.get('fiscal_year_id'));
      if (!y) return json(route, []);
      return json(route, y.id === `fy-${String(f.next)}` ? LINES.map((line) => budgetRow(f, y, line)) : []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jb-adopt-fiscal-year', async ({ page }) => {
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
  const thisId = `fy-${String(f.year)}`;
  const nextId = `fy-${String(f.next)}`;
  const blankYear = {
    requestDeadline: null,
    adoptedOn: null,
    adoptionReference: null,
    adoptionNotes: null,
    adoptionRecordedBy: null,
    adoptionRecordedAt: null,
    closingStartedAt: null,
  };
  state.years = [
    {
      ...blankYear,
      id: thisId,
      name: f.thisName,
      startDate: `${String(f.year)}-01-01`,
      endDate: `${String(f.year)}-12-31`,
      status: 'active',
      planningStage: null,
    },
    {
      ...blankYear,
      id: nextId,
      name: f.nextName,
      startDate: `${String(f.next)}-01-01`,
      endDate: `${String(f.next)}-12-31`,
      status: 'draft',
      planningStage: 'board_review',
      requestDeadline: f.deadline,
    },
  ];
  orgToday = dayKey(f.today);
  browserNow = zoned(f.today, 10, 0);
  await prepare(page);
  await page.clock.setFixedTime(browserNow);
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  // Off camera, the Budgets page once, so the dev server has built its code
  // before the last shot reaches it.
  await page.goto('/finance/budgets');
  await page.getByRole('main').getByRole('heading', { name: 'Budgets', exact: true }).waitFor();
  await page.goto('/finance/settings');

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  // react-hot-toast gives an error toast the alert role.
  const errorToast = page.locator('[data-rht-toaster] [role="alert"]');
  const rowOf = (name: string) => main.locator('div.py-4').filter({ has: page.getByText(name, { exact: true }) });
  const nextRow = rowOf(f.nextName);
  const thisRow = rowOf(f.thisName);
  const badgeIn = (row: ReturnType<typeof rowOf>, label: string) =>
    row.locator('span', { hasText: new RegExp(`^${label}$`) });
  const recordAdoption = nextRow.getByRole('button', { name: 'Record adoption' });
  const startYear = nextRow.getByRole('button', { name: 'Start the year' });
  const adoptedLine = `Adopted by the board ${shortDate(f.meeting)} · ${f.reference}`;
  const startMessage = `Make ${f.nextName} the active fiscal year? Its budget lines can be spent against from now on, and each line owner is emailed their adopted amounts.`;

  await nextRow.waitFor();
  await expect(badgeIn(nextRow, 'Draft')).toBeVisible();
  await expect(badgeIn(nextRow, 'Board review')).toBeVisible();
  await expect(nextRow.getByText(`Requests close ${shortDate(f.deadline)}`, { exact: true })).toBeVisible();
  await expect(nextRow.getByText('Requests closed', { exact: true })).toBeVisible();
  await expect(nextRow.getByRole('button', { name: 'Start leadership review' })).toBeVisible();
  await expect(startYear).toHaveCount(0);
  await expect(badgeIn(thisRow, 'Active')).toBeVisible();
  await settle(page);

  await recordShots(page, '8jb-adopt-fiscal-year', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(400);
      await centre(page, badgeIn(nextRow, 'Board review'));
      await page.waitForTimeout(900);
      await centre(page, recordAdoption);
      await tap(page, recordAdoption);
      await dialog.getByRole('heading', { name: `Record adoption of ${f.nextName}` }).waitFor();
      await expect(dialog.locator('#adoption-form-description')).toHaveText(
        `Record the board's vote. The adoption is kept with ${f.nextName} and cannot be edited afterwards, and the budget can no longer change. Start the year on or after its start date to make it spendable; line owners are emailed their adopted amounts then.`
      );
      await settle(page);
    });

    const dateBox = dialog.getByLabel('Date the board adopted it');
    const referenceBox = dialog.getByRole('textbox', { name: 'Motion or minutes reference' });
    const notesBox = dialog.getByRole('textbox', { name: /^Notes/ });
    await shot('vote', async () => {
      // The dialog opens on today, and refuses a date after it.
      await expect(dateBox).toHaveValue(orgToday);
      await expect(dateBox).toHaveAttribute('max', orgToday);
      await tap(page, dateBox);
      await dateBox.fill(f.meeting);
      await expect(dateBox).toHaveValue(f.meeting);
      await page.waitForTimeout(150);
      await tap(page, referenceBox);
      await referenceBox.pressSequentially(f.reference, { delay: 35 });
      await page.waitForTimeout(100);
      await centre(page, notesBox);
      await tap(page, notesBox);
      await notesBox.pressSequentially(f.notes, { delay: 35 });
      await page.waitForTimeout(200);
    });

    await shot(
      'adopted',
      async () => {
        const submit = dialog.getByRole('button', { name: 'Record adoption' });
        await centre(page, submit);
        await tap(page, submit);
        await expect(toast).toHaveText(`${f.nextName} adopted`);
        await expect(dialog).toBeHidden();
        expect(state.posts).toHaveLength(1);
        expect(state.posts[0]?.path).toBe(`/api/v1/finance/fiscal-years/${nextId}/adopt`);
        expect(JSON.parse(state.posts[0]?.body ?? 'null')).toEqual({
          adoptedOn: f.meeting,
          adoptionReference: f.reference,
          adoptionNotes: f.notes,
        });
        await badgeIn(nextRow, 'Adopted').waitFor();
        await expect(badgeIn(nextRow, 'Draft')).toBeVisible();
        const record = nextRow.getByText(adoptedLine, { exact: true });
        await expect(record).toBeVisible();
        // An adopted year's stage no longer moves.
        await expect(nextRow.getByRole('button', { name: /leadership review|Send to the board/ })).toHaveCount(0);
        await expect(recordAdoption).toHaveCount(0);
        await expect(startYear).toBeVisible();
        await centre(page, record);
        await page.waitForTimeout(300);
      },
      async () => {
        // Off camera, after the narration's hold: the new year has begun.
        browserNow = zoned(f.newYearDay, 9, 0);
        orgToday = dayKey(f.newYearDay);
        await page.clock.setFixedTime(browserNow);
        await page.goto('/finance/settings');
        await nextRow.waitFor();
        await expect(main.getByRole('status').filter({ hasText: `${f.thisName} ended` })).toHaveText(
          `${f.thisName} ended 12/31/${String(f.year)}. Begin its year-end close to start reconciling.`
        );
        await settle(page);
      }
    );

    await shot(
      'refused',
      async () => {
        await page.waitForTimeout(200);
        await centre(page, startYear);
        await page.waitForTimeout(200);
        await tap(page, startYear);
        await dialog.getByRole('heading', { name: `Start ${f.nextName}` }).waitFor();
        await expect(dialog).toContainText(startMessage);
        await page.waitForTimeout(700);
        await tap(page, dialog.getByRole('button', { name: 'Start the year' }));
        await expect(errorToast).toHaveText(
          `${f.thisName} is still the active fiscal year. Begin its year-end close first.`
        );
        await expect(dialog).toBeHidden();
        expect(state.posts).toHaveLength(2);
        expect(state.posts[1]).toEqual({ path: `/api/v1/finance/fiscal-years/${nextId}/activate`, body: null });
        await expect(badgeIn(nextRow, 'Adopted')).toBeVisible();
        await expect(badgeIn(thisRow, 'Active')).toBeVisible();
        await page.waitForTimeout(200);
      },
      async () => {
        // Off camera, after the hold: the refusal is dismissed, so it does not
        // cover the next shot's rows.
        await page.locator('[data-rht-toaster]').getByRole('button', { name: 'Close this notice' }).click();
        await expect(errorToast).toHaveCount(0);
      }
    );

    await shot('close', async () => {
      const begin = thisRow.getByRole('button', { name: 'Begin year-end close' });
      await centre(page, begin);
      await page.waitForTimeout(200);
      await tap(page, begin);
      await dialog.getByRole('heading', { name: 'Begin year-end close' }).waitFor();
      await page.waitForTimeout(600);
      await tap(page, dialog.getByRole('button', { name: 'Begin close' }));
      await expect(toast.filter({ hasText: `${f.thisName} is closing` })).toBeVisible();
      expect(state.posts).toHaveLength(3);
      expect(state.posts[2]).toEqual({ path: `/api/v1/finance/fiscal-years/${thisId}/begin-close`, body: null });
      const closing = badgeIn(thisRow, 'Closing');
      await closing.waitFor();
      await expect(main.getByRole('status').filter({ hasText: `${f.thisName} ended` })).toHaveCount(0);
      await centre(page, closing);
    });

    await shot(
      'start',
      async () => {
        await centre(page, startYear);
        await tap(page, startYear);
        await dialog.getByRole('heading', { name: `Start ${f.nextName}` }).waitFor();
        await expect(dialog).toContainText(startMessage);
        await page.waitForTimeout(500);
        await tap(page, dialog.getByRole('button', { name: 'Start the year' }));
        await expect(toast.filter({ hasText: `${f.nextName} started` })).toBeVisible();
        expect(state.posts).toHaveLength(4);
        expect(state.posts[3]).toEqual({ path: `/api/v1/finance/fiscal-years/${nextId}/activate`, body: null });
        const active = badgeIn(nextRow, 'Active');
        await active.waitFor();
        await expect(badgeIn(nextRow, 'Adopted')).toHaveCount(0);
        await expect(nextRow.getByText(adoptedLine, { exact: true })).toBeVisible();
        await expect(startYear).toHaveCount(0);
        await expect(nextRow.getByRole('button', { name: 'Begin year-end close' })).toBeVisible();
        await expect(badgeIn(thisRow, 'Closing')).toBeVisible();
        await centre(page, active);
        await page.waitForTimeout(300);
      },
      async () => {
        // Off camera: Finance › Budgets, which opens on the active year.
        await page.goto('/finance/budgets');
        await main.getByRole('link', { name: 'Turnout Gear', exact: true }).waitFor();
        await settle(page);
      }
    );

    await shot('budgets', async () => {
      const picker = main.getByRole('combobox', { name: 'Fiscal year' });
      await expect(picker).toHaveValue(nextId);
      await expect(picker.locator('option:checked')).toHaveText(`${f.nextName} (Active)`);
      await expect(main.getByText('$71,500', { exact: true }).first()).toBeVisible();
      await page.waitForTimeout(1500);
      const fuel = main.getByRole('link', { name: 'Fuel', exact: true });
      await centre(page, fuel);
      await page.waitForTimeout(1000);
    });
  });

  // The adoption, the refused start, the close and the start, and nothing else.
  expect(state.writes).toEqual([
    `POST /api/v1/finance/fiscal-years/${nextId}/adopt`,
    `POST /api/v1/finance/fiscal-years/${nextId}/activate`,
    `POST /api/v1/finance/fiscal-years/${thisId}/begin-close`,
    `POST /api/v1/finance/fiscal-years/${nextId}/activate`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
