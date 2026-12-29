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
 * Short 8KD — "Starting Next Year's Budget", on a phone, as the Treasurer
 * (finance.view, finance.manage, finance.request).
 *
 * Finance Settings › Fiscal Years on a July–June calendar: last year is
 * locked, this year is Active, and next year is a Draft in the Taking
 * requests stage with no request deadline yet ("No request deadline",
 * "Requests open"). Under the draft, NextYearPlanning's "Start from last
 * year" picker defaults to the active year, its hint saying what a copy
 * keeps. Copy lines asks first (the page's own confirmation, "Copy lines" /
 * "Not now"), then POSTs /start-from/{source} with no body; the toast reads
 * "5 lines copied, 1 already there, 1 in retired categories left out". A
 * date three weeks out is chosen in Request deadline and Save deadline PUTs
 * {requestDeadline}; the toast "Request deadline saved", and the row reads
 * "Requests close {date}" with "Requests open", and Clear deadline appears.
 *
 * The stand-in server applies the backend's rules.
 * FinanceBudgetRequestService.start_from: both years the org's (404
 * otherwise), the draft a draft and not locked, the source a different
 * year; the source's lines in creation order, a line whose category or any
 * category above it is inactive counted as retired (CategoryTree
 * .is_effectively_active), a category and station the draft already has
 * skipped, every other line copied with its category, station, own owner
 * position and notes at the source's current amount_budgeted, nothing spent
 * or committed. FinanceService.update_fiscal_year: not locked, and a changed
 * request deadline only on a draft. Rows are built as fiscal_year_rows does:
 * requests_open for a draft, unlocked year in the requests stage through its
 * deadline on the department's calendar.
 *
 * Asserted: exactly two writes — POST /start-from with no body and PUT with
 * {requestDeadline} exactly; the confirmation's wording, both toasts, the
 * draft's stored lines after the copy, the row before and after; no GET left
 * unmocked. Every name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];

/** "Jan 12, 2027", as formatCalendarDate's default style reads a calendar day. */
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
  // A July–June fiscal year, so next year's draft is months from starting
  // whenever this is rendered.
  const start = today.getUTCMonth() >= 6 ? year : year - 1;
  const fy = (from: number) => ({
    name: `FY ${String(from)}-${String(from + 1)}`,
    startDate: `${String(from)}-07-01`,
    endDate: `${String(from + 1)}-06-30`,
  });
  return {
    today,
    stamp: zoned(zoneDay(-200), 9, 0).toISOString(),
    lockedAt: zoned(zoneDay(-120), 15, 0).toISOString(),
    deadline: dayKey(zoneDay(21)),
    last: { id: `fy-${String(start - 1)}`, ...fy(start - 1) },
    current: { id: `fy-${String(start)}`, ...fy(start) },
    next: { id: `fy-${String(start + 1)}`, ...fy(start + 1) },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface StoredYear {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: 'draft' | 'active' | 'closed';
  isLocked: boolean;
  planningStage: string | null;
  requestDeadline: string | null;
  lockNotes: string | null;
}

interface StoredLine {
  id: string;
  fiscalYearId: string;
  categoryId: string;
  stationId: string | null;
  ownerPositionId: string | null;
  notes: string | null;
  amountBudgeted: number;
  amountSpent: number;
  amountEncumbered: number;
}

/** The categories; Radio Repairs was retired (deactivated) this year. */
const CATEGORIES = [
  { id: 'cat-fuel', name: 'Fuel', owner: 'Fleet Officer', isActive: true },
  { id: 'cat-station-supplies', name: 'Station Supplies', owner: 'Station Captain', isActive: true },
  { id: 'cat-turnout-gear', name: 'Turnout Gear', owner: 'Quartermaster', isActive: true },
  { id: 'cat-training', name: 'Training', owner: 'Training Officer', isActive: true },
  { id: 'cat-hose', name: 'Hose & Appliances', owner: 'Fleet Officer', isActive: true },
  { id: 'cat-radio-repairs', name: 'Radio Repairs', owner: 'Communications Officer', isActive: false },
];

let orgToday = '';

const state = {
  years: [] as StoredYear[],
  lines: [] as StoredLine[],
  posts: [] as { method: string; path: string; body: string | null }[],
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
    isLocked: y.isLocked,
    requestDeadline: y.requestDeadline,
    requestsOpen:
      y.status === 'draft' &&
      !y.isLocked &&
      y.planningStage === 'requests' &&
      (y.requestDeadline === null || orgToday <= y.requestDeadline),
    planningStage: y.status === 'draft' ? y.planningStage : null,
    adoptedOn: null,
    adoptionReference: null,
    adoptionNotes: null,
    adoptionRecordedBy: null,
    adoptionRecordedAt: null,
    closingStartedAt: y.status === 'closed' ? f.lockedAt : null,
    closeDue: y.status === 'active' && orgToday > y.endDate,
    lockedBy: y.isLocked ? TEST_USER.id : null,
    lockedAt: y.isLocked ? f.lockedAt : null,
    lockNotes: y.lockNotes,
    createdBy: TEST_USER.id,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
}

const categoryRow = (f: Fixtures, c: (typeof CATEGORIES)[number], i: number) => ({
  id: c.id,
  organizationId: ORG,
  name: c.name,
  description: null,
  parentCategoryId: null,
  sortOrder: i,
  isActive: c.isActive,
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

/** CategoryTree.is_effectively_active: no category in the chain is inactive (no parents here). */
const effectivelyActive = (categoryId: string) => CATEGORIES.find((c) => c.id === categoryId)?.isActive === true;

const refuse = (route: Route, detail: string, status = 400) => json(route, { detail }, status);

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

      const copy = /^\/([^/]+)\/start-from\/([^/]+)$/.exec(path);
      if (copy && method === 'POST') {
        state.posts.push({ method, path: url.pathname, body: req.postData() });
        // FinanceBudgetRequestService.start_from.
        const draft = state.years.find((y) => y.id === copy[1]);
        const source = state.years.find((y) => y.id === copy[2]);
        if (!draft || !source) return refuse(route, 'Fiscal year not found', 404);
        if (draft.status !== 'draft' || draft.isLocked) {
          return refuse(route, 'Lines can only be copied into a draft fiscal year that is not locked.');
        }
        if (source.id === draft.id) return refuse(route, 'Choose a different fiscal year to copy from.');
        const taken = new Set(
          state.lines.filter((l) => l.fiscalYearId === draft.id).map((l) => `${l.categoryId}|${l.stationId ?? ''}`)
        );
        let created = 0;
        let skipped = 0;
        let retired = 0;
        for (const line of state.lines.filter((l) => l.fiscalYearId === source.id)) {
          if (!effectivelyActive(line.categoryId)) {
            retired += 1;
            continue;
          }
          const key = `${line.categoryId}|${line.stationId ?? ''}`;
          if (taken.has(key)) {
            skipped += 1;
            continue;
          }
          taken.add(key);
          state.lines.push({
            id: `${draft.id}-${line.id}`,
            fiscalYearId: draft.id,
            categoryId: line.categoryId,
            stationId: line.stationId,
            ownerPositionId: line.ownerPositionId,
            notes: line.notes,
            amountBudgeted: line.amountBudgeted,
            amountSpent: 0,
            amountEncumbered: 0,
          });
          created += 1;
        }
        return json(route, { created, skipped, retired });
      }

      const one = /^\/([^/]+)$/.exec(path);
      if (one && method === 'PUT') {
        state.posts.push({ method, path: url.pathname, body: req.postData() });
        const fy = state.years.find((y) => y.id === one[1]);
        if (!fy) return refuse(route, 'Fiscal year not found');
        const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
        // FiscalYearUpdate: only the deadline is modelled; the screen sends nothing else.
        const keys = Object.keys(body).filter((k) => k !== 'requestDeadline' && k !== 'request_deadline');
        if (keys.length > 0) throw new Error(`unexpected fields in the update: ${keys.join(', ')}`);
        const hasDeadline = 'requestDeadline' in body || 'request_deadline' in body;
        const raw = body.requestDeadline ?? body.request_deadline ?? null;
        if (raw !== null && (typeof raw !== 'string' || Number.isNaN(Date.parse(`${raw}T00:00:00Z`)))) {
          return json(
            route,
            {
              detail: [
                { loc: ['body', 'request_deadline'], msg: 'Input should be a valid date', type: 'date_parsing' },
              ],
            },
            422
          );
        }
        // FinanceService.update_fiscal_year.
        if (fy.isLocked) return refuse(route, 'Fiscal year is locked and cannot be modified');
        if (hasDeadline && raw !== fy.requestDeadline && fy.status !== 'draft') {
          return refuse(route, 'The request deadline can only be set while the fiscal year is a draft.');
        }
        if (hasDeadline) fy.requestDeadline = raw as string | null;
        return json(route, fiscalYearRow(f, fy));
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kd-plan-next-year', async ({ page }) => {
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
  orgToday = dayKey(f.today);
  state.years = [
    {
      ...f.last,
      status: 'closed',
      isLocked: true,
      planningStage: null,
      requestDeadline: null,
      lockNotes: 'Reconciled to the bank statement; reviewed by the audit committee',
    },
    { ...f.current, status: 'active', isLocked: false, planningStage: null, requestDeadline: null, lockNotes: null },
    { ...f.next, status: 'draft', isLocked: false, planningStage: 'requests', requestDeadline: null, lockNotes: null },
  ];
  const line = (
    id: string,
    fiscalYearId: string,
    categoryId: string,
    amountBudgeted: number,
    extra: Partial<StoredLine> = {}
  ): StoredLine => ({
    id,
    fiscalYearId,
    categoryId,
    stationId: null,
    ownerPositionId: null,
    notes: null,
    amountBudgeted,
    amountSpent: 0,
    amountEncumbered: 0,
    ...extra,
  });
  const cur = f.current.id;
  state.lines = [
    // This year's lines, with this year's spending. Turnout Gear was amended
    // up from 40,000 during the year, so its current budget is 45,000.
    line('bud-fuel', cur, 'cat-fuel', 18000, { amountSpent: 9120.55, notes: 'Diesel and gasoline for the fleet.' }),
    line('bud-supplies-1', cur, 'cat-station-supplies', 3500, { stationId: 'fac-station-1', amountSpent: 1640.2 }),
    line('bud-supplies-2', cur, 'cat-station-supplies', 3000, { stationId: 'fac-station-2', amountSpent: 1310 }),
    line('bud-gear', cur, 'cat-turnout-gear', 45000, {
      ownerPositionId: 'pos-quartermaster',
      amountSpent: 21400,
      amountEncumbered: 6200,
      notes: 'Turnout coats, pants, hoods and gloves.',
    }),
    line('bud-training', cur, 'cat-training', 6000, { amountSpent: 2875 }),
    line('bud-hose', cur, 'cat-hose', 4500, { amountSpent: 980.4 }),
    line('bud-radio', cur, 'cat-radio-repairs', 1500, { amountSpent: 420 }),
    // The Treasurer already added next year's Training line by hand.
    line('bud-next-training', f.next.id, 'cat-training', 7500, { notes: 'Two officer development courses.' }),
  ];

  await prepare(page);
  await page.clock.setFixedTime(zoned(f.today, 10, 0));
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/settings');

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const rowOf = (name: string) => main.locator('div.py-4').filter({ has: page.getByText(name, { exact: true }) });
  const nextRow = rowOf(f.next.name);
  const badgeIn = (label: string) => nextRow.locator('span', { hasText: new RegExp(`^${label}$`) });
  const source = nextRow.getByRole('combobox', { name: 'Start from last year' });
  const copyButton = nextRow.getByRole('button', { name: 'Copy lines', exact: true });
  const deadlineBox = nextRow.getByLabel('Request deadline', { exact: true });
  const saveDeadline = nextRow.getByRole('button', { name: 'Save deadline', exact: true });
  const deadlineShown = `Requests close ${shortDate(f.deadline)}`;

  await nextRow.waitFor();
  await expect(badgeIn('Draft')).toBeVisible();
  await expect(badgeIn('Taking requests')).toBeVisible();
  await expect(nextRow.getByText('No request deadline', { exact: true })).toBeVisible();
  await expect(badgeIn('Requests open')).toBeVisible();
  await expect(rowOf(f.current.name).locator('span', { hasText: /^Active$/ })).toBeVisible();
  await expect(rowOf(f.last.name).locator('span', { hasText: /^Closed$/ })).toBeVisible();
  await settle(page);

  await recordShots(page, '8kd-plan-next-year', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
      await centre(page, nextRow.getByText(f.next.name, { exact: true }));
      await page.waitForTimeout(800);
      await centre(page, badgeIn('Taking requests'));
      await page.waitForTimeout(600);
    });

    await shot('source', async () => {
      await centre(page, source);
      // The picker defaults to the active year; the other years are offered too.
      await expect(source).toHaveValue(f.current.id);
      await expect(source.locator('option')).toHaveText([f.current.name, f.last.name]);
      await expect(nextRow.locator(`#start-from-${f.next.id}-hint`)).toHaveText(
        "Copies each line's category, station, owner and notes, starting at its current budget. Retired categories are left out."
      );
      await page.waitForTimeout(1500);
    });

    await shot('copy', async () => {
      await tap(page, copyButton);
      await dialog.getByRole('heading', { name: 'Start from last year' }).waitFor();
      await expect(dialog).toContainText(
        `Copy every budget line from ${f.current.name} into ${f.next.name}? Each copy starts at that line's current budget, with nothing spent, and you can change it afterwards. Lines ${f.next.name} already has are left as they are, and lines in retired categories are not copied.`
      );
      await expect(dialog.getByRole('button', { name: 'Not now' })).toBeVisible();
      await settle(page);
      await page.waitForTimeout(1800);
      await tap(page, dialog.getByRole('button', { name: 'Copy lines', exact: true }));
      await expect(dialog).toBeHidden();
    });

    await shot('result', async () => {
      await expect(toast).toHaveText('5 lines copied, 1 already there, 1 in retired categories left out');
      expect(state.posts).toEqual([
        { method: 'POST', path: `/api/v1/finance/fiscal-years/${f.next.id}/start-from/${f.current.id}`, body: null },
      ]);
      // The draft now holds the hand-added line and five copies, each at its
      // source's current budget with nothing spent or committed.
      const draftLines = state.lines
        .filter((l) => l.fiscalYearId === f.next.id)
        .map((l) => [
          l.categoryId,
          l.stationId,
          l.ownerPositionId,
          l.amountBudgeted,
          l.amountSpent,
          l.amountEncumbered,
        ]);
      expect(draftLines).toEqual([
        ['cat-training', null, null, 7500, 0, 0],
        ['cat-fuel', null, null, 18000, 0, 0],
        ['cat-station-supplies', 'fac-station-1', null, 3500, 0, 0],
        ['cat-station-supplies', 'fac-station-2', null, 3000, 0, 0],
        ['cat-turnout-gear', null, 'pos-quartermaster', 45000, 0, 0],
        ['cat-hose', null, null, 4500, 0, 0],
      ]);
      await page.waitForTimeout(2500);
    });

    await shot('deadline', async () => {
      await centre(page, deadlineBox);
      await expect(nextRow.locator(`#request-deadline-${f.next.id}-hint`)).toHaveText(
        'Line owners can make and change budget requests through the end of this day.'
      );
      await page.waitForTimeout(900);
      await tap(page, deadlineBox);
      await deadlineBox.fill(f.deadline);
      await expect(deadlineBox).toHaveValue(f.deadline);
      await page.waitForTimeout(700);
      await tap(page, saveDeadline);
      await expect(toast.filter({ hasText: 'Request deadline saved' })).toBeVisible();
      expect(state.posts).toHaveLength(2);
      expect(state.posts[1]?.method).toBe('PUT');
      expect(state.posts[1]?.path).toBe(`/api/v1/finance/fiscal-years/${f.next.id}`);
      expect(JSON.parse(state.posts[1]?.body ?? 'null')).toEqual({ requestDeadline: f.deadline });
    });

    await shot('row', async () => {
      const closes = nextRow.getByText(deadlineShown, { exact: true });
      await closes.waitFor();
      await expect(badgeIn('Requests open')).toBeVisible();
      await expect(nextRow.getByRole('button', { name: 'Clear deadline', exact: true })).toBeVisible();
      await expect(deadlineBox).toHaveValue(f.deadline);
      await centre(page, closes);
      await page.waitForTimeout(2500);
    });
  });

  // The copy and the deadline, and nothing else.
  expect(state.writes).toEqual([
    `POST /api/v1/finance/fiscal-years/${f.next.id}/start-from/${f.current.id}`,
    `PUT /api/v1/finance/fiscal-years/${f.next.id}`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
