import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8IR — "Creating a Fiscal Year", on a phone, as the Treasurer
 * (finance.view, finance.manage, finance.request).
 *
 * Finance Settings › Fiscal Years lists this calendar year, Active. New
 * Fiscal Year opens CreateFYModal ("Create Fiscal Year"): the name is typed
 * and the start date set to next January 1. An end date of this December 31
 * (before the start) is refused under its own box by the dialog's check —
 * "The end date cannot be before the start date." — and nothing is sent.
 * The end date is corrected to next December 31 and Create sends the year:
 * the toast "Fiscal year created", and the store puts the new row first,
 * badged Draft, with the request window a new draft year has: "Taking
 * requests", "No request deadline", "Requests open".
 *
 * The stand-in server applies FiscalYearCreate (name 1–100 characters, both
 * dates required) and FinanceService.create_fiscal_year
 * (_refuse_backwards_year; status draft, planning stage requests), and
 * answers 201 with the row fiscal_year_rows builds: requests_open from
 * requests_open (a draft in the requests stage with no deadline is open),
 * close_due false. The service does not check for overlapping years, so
 * neither does this server.
 *
 * Asserted: exactly one write, POST /finance/fiscal-years with
 * {name, startDate, endDate} exactly; the field error word for word and no
 * request behind it; the toast; the new row's badge, dates and request
 * window; no GET is left unmocked. Every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const TREASURER_PERMISSIONS = ['finance.view', 'finance.manage', 'finance.request'];

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const next = year + 1;
  return {
    year,
    next,
    stamp: zoned(zoneDay(-360), 9, 0).toISOString(),
    created: zoned(today, 10, 2).toISOString(),
    nextName: `FY ${String(next)}`,
    nextStart: `${String(next)}-01-01`,
    nextEnd: `${String(next)}-12-31`,
    // The slip: this year's last day, which is before next year's first.
    slipEnd: `${String(year)}-12-31`,
  };
}
type Fixtures = ReturnType<typeof fixtures>;

interface StoredYear {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: 'draft' | 'active';
  planningStage: string | null;
  createdAt: string;
}

const state = {
  years: [] as StoredYear[],
  posts: [] as { path: string; body: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** FiscalYearResponse, as fiscal_year_rows builds it. */
function fiscalYearRow(y: StoredYear) {
  return {
    id: y.id,
    organizationId: ORG,
    name: y.name,
    startDate: `${y.startDate}T00:00:00Z`,
    endDate: `${y.endDate}T00:00:00Z`,
    status: y.status,
    isLocked: false,
    requestDeadline: null,
    // requests_open: a draft, unlocked year in the requests stage, no deadline.
    requestsOpen: y.status === 'draft' && y.planningStage === 'requests',
    planningStage: y.status === 'draft' ? y.planningStage : null,
    adoptedOn: null,
    adoptionReference: null,
    adoptionNotes: null,
    adoptionRecordedBy: null,
    adoptionRecordedAt: null,
    closingStartedAt: null,
    // close_due: the active year's end date has not passed.
    closeDue: false,
    lockedBy: null,
    lockedAt: null,
    lockNotes: null,
    createdBy: TEST_USER.id,
    createdAt: y.createdAt,
    updatedAt: y.createdAt,
  };
}

const CATEGORIES = [
  { id: 'cat-fuel', name: 'Fuel', owner: 'Fleet Officer' },
  { id: 'cat-station-supplies', name: 'Station Supplies', owner: 'Station Captain' },
  { id: 'cat-turnout-gear', name: 'Turnout Gear', owner: 'Quartermaster' },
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

/** A `YYYY-MM-DD` or ISO datetime, as pydantic reads a `datetime` field; null if it is neither. */
const asDate = (value: unknown): Date | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const d = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isNaN(d.getTime()) ? null : d;
};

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

  await page.route(
    (url) => url.pathname === '/api/v1/finance/fiscal-years',
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'GET') {
        // list_fiscal_years: newest start date first.
        const rows = [...state.years].sort((a, b) => b.startDate.localeCompare(a.startDate));
        return json(route, rows.map(fiscalYearRow));
      }
      if (req.method() !== 'POST') return route.fallback();
      state.posts.push({ path: url.pathname, body: req.postData() });
      // FiscalYearCreate (camelCase aliases, populate_by_name).
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      const name = body.name;
      const start = asDate(body.startDate ?? body.start_date);
      const end = asDate(body.endDate ?? body.end_date);
      const detail: { loc: string[]; msg: string; type: string }[] = [];
      if (typeof name !== 'string') detail.push({ loc: ['body', 'name'], msg: 'Field required', type: 'missing' });
      else if (name.length < 1 || name.length > 100) {
        detail.push({
          loc: ['body', 'name'],
          msg: 'String should have between 1 and 100 characters',
          type: 'string_too_short',
        });
      }
      if (!start)
        detail.push({ loc: ['body', 'start_date'], msg: 'Input should be a valid datetime', type: 'datetime_parsing' });
      if (!end)
        detail.push({ loc: ['body', 'end_date'], msg: 'Input should be a valid datetime', type: 'datetime_parsing' });
      if (detail.length > 0) return json(route, { detail }, 422);
      // FinanceService.create_fiscal_year: _refuse_backwards_year, then a
      // draft in the requests stage. No overlap check.
      if (end && start && end < start) {
        return json(route, { detail: "A fiscal year's end date cannot be before its start date." }, 400);
      }
      const created: StoredYear = {
        id: `fy-${String(f.next)}`,
        name: String(name),
        startDate: String(body.startDate ?? body.start_date).slice(0, 10),
        endDate: String(body.endDate ?? body.end_date).slice(0, 10),
        status: 'draft',
        planningStage: 'requests',
        createdAt: f.created,
      };
      state.years.push(created);
      return json(route, fiscalYearRow(created), 201);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ir-create-fiscal-year', async ({ page }) => {
  test.setTimeout(240_000);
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
  state.years = [
    {
      id: `fy-${String(f.year)}`,
      name: `FY ${String(f.year)}`,
      startDate: `${String(f.year)}-01-01`,
      endDate: `${String(f.year)}-12-31`,
      status: 'active',
      planningStage: null,
      createdAt: f.stamp,
    },
  ];
  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: TREASURER_PERMISSIONS });
  await mock(page, f);
  await page.goto('/finance/settings');

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  const newYear = main.getByRole('button', { name: 'New Fiscal Year' });
  const nameBox = dialog.getByRole('textbox', { name: 'Name' });
  const startBox = dialog.getByLabel('Start Date');
  const endBox = dialog.getByLabel('End Date');
  const create = dialog.getByRole('button', { name: 'Create', exact: true });
  const endError = 'The end date cannot be before the start date.';

  await main.getByText(`FY ${String(f.year)}`, { exact: true }).waitFor();
  await expect(badge('Active')).toBeVisible();
  await expect(main.getByText(`1/1/${String(f.year)} - 12/31/${String(f.year)}`, { exact: true })).toBeVisible();
  await settle(page);

  await recordShots(page, '8ir-create-fiscal-year', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1600);
      await tap(page, newYear);
      await dialog.getByRole('heading', { name: 'Create Fiscal Year' }).waitFor();
      await settle(page);
    });

    await shot('name', async () => {
      await page.waitForTimeout(300);
      await tap(page, nameBox);
      await nameBox.pressSequentially(f.nextName, { delay: 70 });
      await page.waitForTimeout(300);
      await tap(page, startBox);
      await startBox.fill(f.nextStart);
      await expect(startBox).toHaveValue(f.nextStart);
      await expect(endBox).toHaveAttribute('min', f.nextStart);
      await page.waitForTimeout(400);
    });

    await shot('slip', async () => {
      await tap(page, endBox);
      await endBox.fill(f.slipEnd);
      await page.waitForTimeout(700);
      await tap(page, create);
      const err = dialog.getByText(endError, { exact: true });
      await err.waitFor();
      await expect(endBox).toBeFocused();
      // The dialog's own check: nothing reached the server.
      expect(state.posts).toEqual([]);
      await centre(page, err);
      await page.waitForTimeout(400);
    });

    await shot('create', async () => {
      await tap(page, endBox);
      await endBox.fill(f.nextEnd);
      await expect(dialog.getByText(endError, { exact: true })).toHaveCount(0);
      await page.waitForTimeout(600);
      await tap(page, create);
      await expect(toast).toHaveText('Fiscal year created');
      await expect(dialog).toBeHidden();
      expect(state.posts).toHaveLength(1);
      expect(state.posts[0]?.path).toBe('/api/v1/finance/fiscal-years');
      expect(JSON.parse(state.posts[0]?.body ?? 'null')).toEqual({
        name: f.nextName,
        startDate: f.nextStart,
        endDate: f.nextEnd,
      });
      await badge('Draft').waitFor();
      // The store puts the new year first.
      const names = main.locator('span.text-sm.font-medium', { hasText: /^FY \d{4}$/ });
      await expect(names).toHaveText([f.nextName, `FY ${String(f.year)}`]);
      await expect(main.getByText(`1/1/${String(f.next)} - 12/31/${String(f.next)}`, { exact: true })).toBeVisible();
      await settle(page);
    });

    await shot('draft', async () => {
      const taking = main.getByText('Taking requests', { exact: true });
      await expect(taking).toBeVisible();
      await expect(main.getByText('No request deadline', { exact: true })).toBeVisible();
      await expect(main.getByText('Requests open', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: /Start leadership review/ })).toBeVisible();
      await expect(main.getByRole('button', { name: /Start the year/ })).toHaveCount(0);
      await page.waitForTimeout(500);
      await centre(page, taking);
      await page.waitForTimeout(1800);
    });
  });

  // The one create, and nothing else.
  expect(state.writes).toEqual(['POST /api/v1/finance/fiscal-years']);
  expect([...state.unmocked]).toEqual([]);
});
