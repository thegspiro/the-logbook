import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8KE — "Marking a QuickBooks File as Imported", on a phone, as the
 * Treasurer (Avery Quinn, invented; finance.view and finance.manage).
 *
 * Finance › QuickBooks Export (/finance/settings/quickbooks,
 * QuickBooksExportSettingsPage). Export history (ExportHistorySection) lists
 * GET /finance/export/logs newest first: today's complete export of last
 * month, the interrupted attempt just before it, and last month's export of
 * the month before, already marked imported. Mark as imported sends POST
 * /finance/export/logs/{id}/imported with no body; the stand-in server applies
 * confirm_export_imported (only a complete transactions export, the first
 * confirmation kept) and answers the row as get_export_log_row does.
 *
 * Then Include payments already sent to QuickBooks is ticked and Download
 * QuickBooks file tapped: RunExportSection asks "Send payments again?" first
 * (Include them), then sends POST /finance/export/transactions with
 * exportRange() and includeExported true. The stand-in server applies
 * generate_export's reimport check: with includeExported and no
 * confirmReimport, the period's payments whose export log is marked imported
 * are counted, and any count refuses with 409, code LB-FIN-001 and
 * ReimportConfirmationRequired's message, before any export log is written.
 * The section asks "Already imported into QuickBooks"; Leave them out is
 * chosen, and nothing is downloaded or sent again (FIN2-37: it cancels the
 * whole export, so the narration says to untick the box instead).
 *
 * Asserted: exactly two writes — the mark, with no body, and the run, with
 * exactly its body; the marked row; both dialogs' text; no file, no new log
 * and no second run after Leave them out; no GET left unmocked. Names and
 * amounts are invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const TREASURER = {
  ...TEST_USER,
  id: 'member-aquinn',
  username: 'aquinn',
  email: 'avery.quinn@example.com',
  first_name: 'Avery',
  last_name: 'Quinn',
  full_name: 'Avery Quinn',
  display_name: 'Avery Quinn',
  timezone: ZONE,
  permissions: ['finance.view', 'finance.manage'],
};

const OFFSET = 'Operating Checking';

interface Log {
  id: string;
  organizationId: string;
  exportType: string;
  dateRangeStart: string;
  dateRangeEnd: string;
  recordCount: number;
  fileFormat: string;
  exportedBy: string;
  exportedByName: string | null;
  exportedAt: string;
  status: string;
  errorMessage: string | null;
  completedAt: string | null;
  importedAt: string | null;
  importedBy: string | null;
  importedByName: string | null;
}

interface Purchase {
  id: string;
  paidAt: string;
  /** The complete export that carried it (qb_export_log_id). */
  logId: string | null;
}

const COMPLETE_LOG = 'e0000000-0000-4000-8000-000000000021';
const INTERRUPTED_LOG = 'e0000000-0000-4000-8000-000000000020';
const PRIOR_LOG = 'e0000000-0000-4000-8000-000000000014';

const state = {
  logs: [] as Log[],
  purchases: [] as Purchase[],
  writes: [] as { what: string; body: string | null }[],
  runs: [] as unknown[],
  files: [] as string[],
  unmocked: new Set<string>(),
};

/** The fixture days, read when the test starts (never at import). */
function fixtures() {
  const today = zoneDay(0);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const last = (n: number) => new Date(Date.UTC(y, m - 1, n));
  const firstDay = last(1);
  const lastDay = new Date(Date.UTC(y, m, 0));
  // The month before last, which last month's own export carried.
  const priorFirst = new Date(Date.UTC(y, m - 2, 1));
  const at = (day: Date, h: number, min: number) => zoned(day, h, min).toISOString();
  return { today, now: zoned(today, 10, 0), firstDay, lastDay, priorFirst, last, at };
}
type Fixtures = ReturnType<typeof fixtures>;

/** exportRange: local midnight on the first day, to a millisecond before local midnight after the last. */
function range(first: Date, last: Date) {
  const after = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate() + 1));
  return {
    dateRangeStart: zoned(first, 0, 0).toISOString(),
    dateRangeEnd: new Date(zoned(after, 0, 0).getTime() - 1).toISOString(),
  };
}

function seed(f: Fixtures) {
  const period = range(f.firstDay, f.lastDay);
  const priorLast = new Date(Date.UTC(f.firstDay.getUTCFullYear(), f.firstDay.getUTCMonth(), 0));
  const prior = range(f.priorFirst, priorLast);
  const log = (over: Partial<Log> & Pick<Log, 'id' | 'exportedAt' | 'status' | 'recordCount'>): Log => ({
    organizationId: ORG,
    exportType: 'transactions',
    dateRangeStart: period.dateRangeStart,
    dateRangeEnd: period.dateRangeEnd,
    fileFormat: 'csv',
    exportedBy: TREASURER.id,
    exportedByName: TREASURER.full_name,
    errorMessage: null,
    completedAt: over.exportedAt,
    importedAt: null,
    importedBy: null,
    importedByName: null,
    ...over,
  });
  state.logs = [
    log({ id: COMPLETE_LOG, exportedAt: f.at(f.today, 9, 42), status: 'successful', recordCount: 3 }),
    // Some rows reached the browser before it stopped: partial, stamping nothing.
    log({
      id: INTERRUPTED_LOG,
      exportedAt: f.at(f.today, 9, 40),
      status: 'partial',
      recordCount: 3,
      errorMessage: 'Export stream interrupted before completion',
    }),
    log({
      id: PRIOR_LOG,
      exportedAt: f.at(f.last(3), 14, 10),
      status: 'successful',
      recordCount: 4,
      dateRangeStart: prior.dateRangeStart,
      dateRangeEnd: prior.dateRangeEnd,
      importedAt: f.at(f.last(4), 9, 5),
      importedBy: TREASURER.id,
      importedByName: TREASURER.full_name,
    }),
  ];
  // Last month's three payments went out in today's complete export; the
  // month before's four in the earlier one.
  state.purchases = [
    { id: 'd0000000-0000-4000-8000-000000000052', paidAt: f.at(f.last(8), 14, 30), logId: COMPLETE_LOG },
    { id: 'd0000000-0000-4000-8000-000000000055', paidAt: f.at(f.last(15), 11, 5), logId: COMPLETE_LOG },
    { id: 'd0000000-0000-4000-8000-000000000058', paidAt: f.at(f.last(26), 16, 20), logId: COMPLETE_LOG },
    ...[3, 10, 17, 24].map((d, i) => ({
      id: `d0000000-0000-4000-8000-00000000004${String(i)}`,
      paidAt: f.at(new Date(Date.UTC(f.priorFirst.getUTCFullYear(), f.priorFirst.getUTCMonth(), d)), 13, 0),
      logId: PRIOR_LOG,
    })),
  ];
}

type Outcome = { status: number; body: unknown };

/** confirm_export_imported, then get_export_log_row. */
function confirmImported(f: Fixtures, id: string): Outcome {
  const log = state.logs.find((l) => l.id === id);
  if (!log) return { status: 400, body: { detail: 'Export not found' } };
  if (log.exportType !== 'transactions' || log.status !== 'successful') {
    return {
      status: 400,
      body: {
        detail:
          'Only a complete export can be confirmed as imported. Run the period again and import that file instead.',
      },
    };
  }
  if (log.importedAt === null) {
    log.importedAt = f.now.toISOString();
    log.importedBy = TREASURER.id;
    log.importedByName = TREASURER.full_name;
  }
  return { status: 200, body: log };
}

/** ReimportConfirmationRequired's message. */
const reimportMessage = (count: number) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? 'payment' : 'payments'} in this period went out in a file ` +
  'already confirmed as imported into QuickBooks. Importing them again posts them twice unless you delete those ' +
  'entries in QuickBooks first.';

/** ExportRequest, then generate_export as far as its reimport check. */
function runExport(body: Record<string, unknown>): Outcome {
  const known = ['dateRangeStart', 'dateRangeEnd', 'fileFormat', 'includeExported', 'confirmReimport'];
  if (Object.keys(body).some((k) => !known.includes(k))) {
    return { status: 422, body: { detail: [{ loc: ['body'], msg: 'Extra inputs are not permitted' }] } };
  }
  const start = Date.parse(String(body.dateRangeStart));
  const end = Date.parse(String(body.dateRangeEnd));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 366 * 86_400_000) {
    return { status: 422, body: { detail: [{ loc: ['body'], msg: 'Invalid date range' }] } };
  }
  const includeExported = body.includeExported === true;
  const inPeriod = state.purchases.filter((p) => {
    const paid = Date.parse(p.paidAt);
    return paid >= start && paid <= end && (includeExported || p.logId === null);
  });
  if (includeExported && body.confirmReimport !== true) {
    const imported = inPeriod.filter((p) => state.logs.some((l) => l.id === p.logId && l.importedAt)).length;
    if (imported) {
      return { status: 409, body: { detail: reimportMessage(imported), code: 'LB-FIN-001' } };
    }
  }
  // Nothing in this short gets past the refusal; a file here would be a bug.
  return { status: 500, body: { detail: 'The stand-in server does not build files in this short' } };
}

function readiness() {
  const category = (id: string, name: string, account: string) => ({
    categoryId: id,
    categoryName: name,
    isActive: true,
    status: 'ready',
    accountName: account,
    accountSource: 'mapping',
    offsetAccountName: OFFSET,
    accountInheritedFrom: null,
    offsetInheritedFrom: null,
    accountsNotInChart: [],
    mappingIds: [`a-${id}`],
  });
  return {
    categories: [
      category('c0000000-0000-4000-8000-000000000001', 'Hose & Appliances', 'Equipment:Hose & Appliances'),
      category('c0000000-0000-4000-8000-000000000002', 'Station Supplies', 'Supplies:Station'),
    ],
    unmatchedMappingIds: [],
    dues: { enabled: false, defaultIncomeAccount: null, defaultDepositAccount: null, schedules: [] },
    advances: { status: 'ready', advancesAccount: 'Member Advances', cashAccount: OFFSET, accountsNotInChart: [] },
    chartUploaded: false,
  };
}

function mappings(f: Fixtures) {
  const stamp = f.at(f.priorFirst, 8, 0);
  return [
    ['c0000000-0000-4000-8000-000000000001', 'Hose & Appliances', 'Equipment:Hose & Appliances'],
    ['c0000000-0000-4000-8000-000000000002', 'Station Supplies', 'Supplies:Station'],
  ].map(([id, name, account]) => ({
    id: `a-${String(id)}`,
    organizationId: ORG,
    internalCategory: name,
    qbAccountName: account,
    qbAccountNumber: null,
    qbOffsetAccountName: OFFSET,
    mappingType: 'expense',
    createdAt: stamp,
    updatedAt: stamp,
  }));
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
  await page.route('**/api/v1/auth/me', (route) => json(route, TREASURER));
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
  await page.route('**/api/v1/finance/quickbooks/connection', (route) =>
    json(route, {
      configured: false,
      environment: null,
      status: 'disconnected',
      connectedEnvironment: null,
      environmentMismatch: false,
      realmId: null,
      connectedAt: null,
      connectedByName: null,
      postFrom: null,
      lastSyncAt: null,
      lastError: null,
      counts: { queued: 0, retrying: 0, posted: 0, failed: 0, superseded: 0 },
    })
  );
  await page.route('**/api/v1/finance/grant-accounts', (route) => json(route, []));
  await page.route('**/api/v1/finance/export/chart-of-accounts', (route) =>
    route.request().method() === 'GET'
      ? json(route, { uploadedAt: null, uploadedByName: null, accounts: [] })
      : route.fallback()
  );
  await page.route('**/api/v1/finance/export/readiness', (route) => json(route, readiness()));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/export/mappings',
    (route) => (route.request().method() === 'GET' ? json(route, mappings(f)) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/export/logs',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const params = new URL(route.request().url()).searchParams;
      const skip = Number(params.get('skip') ?? 0);
      const limit = Number(params.get('limit') ?? 100);
      const newest = [...state.logs].sort(
        (a, b) => Date.parse(b.exportedAt) - Date.parse(a.exportedAt) || a.id.localeCompare(b.id)
      );
      return json(route, newest.slice(skip, skip + limit));
    }
  );
  await page.route(
    (url) => /^\/api\/v1\/finance\/export\/logs\/[^/]+\/imported$/.test(url.pathname),
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const id = decodeURIComponent(new URL(req.url()).pathname.split('/')[6] ?? '');
      const out = confirmImported(f, id);
      return json(route, out.body, out.status);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/export/transactions',
    (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.runs.push(body);
      const out = runExport(body);
      return json(route, out.body, out.status);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ke-export-history', async ({ page }) => {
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
      state.writes.push({ what: `${r.method()} ${new URL(r.url()).pathname}`, body: r.postData() });
    }
  });
  page.on('download', (d) => state.files.push(d.suggestedFilename()));
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  seed(f);
  const runBody = { ...range(f.firstDay, f.lastDay), includeExported: true };
  const markPath = `/api/v1/finance/export/logs/${COMPLETE_LOG}/imported`;
  const refusal = reimportMessage(3);
  const plain = (t: string) => t.replace(/[\u202f\u00a0]/g, ' ');
  // formatDateTime: the long date and time, in the department's zone.
  const dateTime = (d: Date) =>
    d.toLocaleString('en-US', {
      timeZone: ZONE,
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const runSection = main.locator('section[aria-labelledby="run-export-heading"]');
  const historySection = main.locator('section[aria-labelledby="export-history-heading"]');
  const download = runSection.getByRole('button', { name: 'Download QuickBooks file' });
  const include = runSection.getByRole('checkbox', { name: 'Include payments already sent to QuickBooks' });
  const historyRows = historySection.locator('tbody tr');
  const cell = (row: number, label: string) => historyRows.nth(row).locator(`td[data-label="${label}"]`);
  const sendAgain = page.getByRole('dialog', { name: 'Send payments again?' });
  const already = page.getByRole('dialog', { name: 'Already imported into QuickBooks' });

  await page.goto('/finance/settings/quickbooks');
  await main.getByRole('heading', { name: 'QuickBooks Export', level: 1 }).waitFor();
  await expect(historyRows).toHaveCount(3);
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8ke-export-history', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'QuickBooks Export', level: 1 })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, historySection.getByRole('heading', { name: 'Export history' }));
      await page.waitForTimeout(800);
    });

    await shot('history', async () => {
      expect(plain(await cell(0, 'Exported').innerText()).trim()).toBe(plain(dateTime(new Date(f.at(f.today, 9, 42)))));
      await expect(cell(0, 'Transactions')).toHaveText('3');
      await expect(cell(0, 'Status')).toHaveText('Complete');
      await expect(cell(0, 'By')).toHaveText(TREASURER.full_name);
      await expect(cell(0, 'In QuickBooks')).toHaveText('Mark as imported');
      await centre(page, historyRows.nth(0));
      await page.waitForTimeout(1200);
    });

    await shot('status', async () => {
      await expect(cell(1, 'Status')).toContainText('Interrupted');
      await expect(cell(1, 'Status')).toContainText('Export stream interrupted before completion');
      // An interrupted file cannot be marked.
      await expect(cell(1, 'In QuickBooks')).toHaveText('—');
      await centre(page, historyRows.nth(1));
      await page.waitForTimeout(1200);
    });

    await shot('mark', async () => {
      const button = cell(0, 'In QuickBooks').getByRole('button', { name: /^Mark the export for .* as imported/ });
      await centre(page, historyRows.nth(0));
      await page.waitForTimeout(500);
      await tap(page, button);
      await expect(toast.filter({ hasText: 'Marked as imported into QuickBooks' })).toBeVisible();
      expect(state.writes).toEqual([{ what: `POST ${markPath}`, body: null }]);
      await expect(cell(0, 'In QuickBooks')).toContainText('Imported');
      await expect(cell(0, 'In QuickBooks')).toContainText(`by ${TREASURER.full_name}`);
      expect(plain((await cell(0, 'In QuickBooks').innerText()).replace(/\s+/g, ' '))).toContain(
        plain(dateTime(f.now))
      );
      await expect(
        cell(0, 'In QuickBooks').getByRole('button', { name: /^Undo marking the export for / })
      ).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('resend', async () => {
      await centre(page, include);
      await page.waitForTimeout(500);
      await tap(page, include);
      await expect(include).toBeChecked();
      await tap(page, download);
      await sendAgain.waitFor();
      await expect(sendAgain).toContainText(
        'Payments an earlier export already carried go into this file too. QuickBooks imports them a second time unless they were never imported, or you delete the earlier entries first.'
      );
      // No request yet: the first question is the browser's own.
      expect(state.runs).toEqual([]);
      await page.waitForTimeout(900);
      await tap(page, sendAgain.getByRole('button', { name: 'Include them', exact: true }));
      await already.waitFor();
      await expect(already).toContainText(`${refusal} Have those entries been deleted in QuickBooks?`);
      expect(state.runs).toEqual([runBody]);
      await page.waitForTimeout(1200);
    });

    await shot('deleted', async () => {
      await expect(already.getByRole('button', { name: 'They were deleted, include them', exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('leave', async () => {
      await tap(page, already.getByRole('button', { name: 'Leave them out', exact: true }));
      await expect(already).toHaveCount(0);
      // Nothing downloads, and nothing is said (FIN2-37).
      await expect(runSection.getByRole('alert')).toHaveCount(0);
      await expect(download).toBeEnabled();
      await centre(page, include);
      await page.waitForTimeout(700);
      await tap(page, include);
      await expect(include).not.toBeChecked();
      await page.waitForTimeout(1500);
    });
  });

  // The mark and the refused run, and nothing else: no second run, no file.
  expect(state.writes).toEqual([
    { what: `POST ${markPath}`, body: null },
    { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
  ]);
  expect(state.runs).toEqual([runBody]);
  expect(state.files).toEqual([]);
  // The refusal came before any export log.
  expect(state.logs.map((l) => l.id)).toEqual([COMPLETE_LOG, INTERRUPTED_LOG, PRIOR_LOG]);
  expect([...state.unmocked]).toEqual([]);
});
