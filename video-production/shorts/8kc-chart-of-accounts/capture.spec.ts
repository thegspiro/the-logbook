import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8KC — "Checking Account Names Against QuickBooks", on a phone, as the
 * Treasurer (Avery Quinn, invented; finance.view and finance.manage).
 *
 * Finance › QuickBooks Export (/finance/settings/quickbooks,
 * QuickBooksExportSettingsPage). Every category starts Ready: no chart of
 * accounts is on file, so names are not checked. Under QuickBooks chart of
 * accounts (ChartOfAccountsSection) the Treasurer uploads account-list.csv,
 * an invented Account List report as QuickBooks Online exports it (a title
 * block above the header row), with POST /finance/export/chart-of-accounts
 * as multipart field `file`. The stand-in server reads it with the backend's
 * own parse_chart_of_accounts (app/utils/quickbooks_chart.py, loaded by path:
 * standard-library only for a CSV) and answers as get_chart_of_accounts does,
 * accounts ordered by name.
 *
 * Station Supplies is mapped to "Supplies:station", and the chart lists
 * "Supplies:Station": _Chart.missing matches exactly, case included, so the
 * readiness report (_resolve_category_accounts with the chart) turns it
 * not_in_chart naming that account, and an export of last month, which holds
 * a payment charged to it, is refused by _resolve_export_accounts with
 * "'Station Supplies' posts to 'Supplies:station', not in the uploaded chart
 * of accounts", before any export log is written. Remove chart
 * (DELETE /finance/export/chart-of-accounts, after the confirmation) clears
 * it, and the category reads Ready again.
 *
 * Asserted: exactly three writes, in order — the upload, the refused run and
 * the removal; the upload's one multipart part (its field name, file name,
 * type and bytes); the run's body; the refusal's text; no export log; no GET
 * left unmocked. Names, accounts and amounts are invented.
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
const CHART_FILE = join(__dirname, 'account-list.csv');
const CHART_NAME = 'account-list.csv';
const MISSPELLED = 'Supplies:station';

interface Category {
  id: string;
  name: string;
  qbAccountName: string | null;
}

const CATEGORIES: Category[] = [
  { id: 'c0000000-0000-4000-8000-000000000001', name: 'Hose & Appliances', qbAccountName: null },
  { id: 'c0000000-0000-4000-8000-000000000002', name: 'Station Supplies', qbAccountName: null },
  { id: 'c0000000-0000-4000-8000-000000000003', name: 'Turnout Gear', qbAccountName: null },
];
const SUPPLIES = CATEGORIES[1] as Category;

interface Mapping {
  id: string;
  organizationId: string;
  internalCategory: string;
  qbAccountName: string;
  qbAccountNumber: string | null;
  qbOffsetAccountName: string | null;
  mappingType: string;
  createdAt: string;
  updatedAt: string;
}

interface Purchase {
  number: string;
  amount: string;
  categoryId: string;
  paidAt: string;
  qbExportedAt: string | null;
}

interface ChartAccount {
  name: string;
  accountType: string | null;
}

interface Part {
  name: string;
  filename: string | null;
  contentType: string | null;
  content: Buffer;
}

const state = {
  mappings: [] as Mapping[],
  purchases: [] as Purchase[],
  chart: [] as ChartAccount[],
  chartAt: null as string | null,
  logs: [] as unknown[],
  writes: [] as string[],
  uploads: [] as Part[][],
  runs: [] as unknown[],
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
  const at = (day: Date, h: number, min: number) => zoned(day, h, min).toISOString();
  return { now: zoned(today, 10, 0), year: firstDay.getUTCFullYear(), firstDay, lastDay, last, at };
}
type Fixtures = ReturnType<typeof fixtures>;

function seed(f: Fixtures) {
  const stamp = f.at(f.last(1), 8, 0);
  const mapping = (n: number, category: Category, account: string): Mapping => ({
    id: `a0000000-0000-4000-8000-00000000000${String(n)}`,
    organizationId: ORG,
    internalCategory: category.name,
    qbAccountName: account,
    qbAccountNumber: null,
    qbOffsetAccountName: OFFSET,
    mappingType: 'expense',
    createdAt: stamp,
    updatedAt: stamp,
  });
  state.mappings = [
    mapping(1, CATEGORIES[0] as Category, 'Equipment:Hose & Appliances'),
    mapping(2, SUPPLIES, MISSPELLED),
    mapping(3, CATEGORIES[2] as Category, 'Equipment:Turnout Gear'),
  ];
  const pr = (n: number, amount: string, category: Category, day: number): Purchase => ({
    number: `PR-${String(f.year)}-00${String(n)}`,
    amount,
    categoryId: category.id,
    paidAt: f.at(f.last(day), 14, 30),
    qbExportedAt: null,
  });
  state.purchases = [
    pr(31, '1240.00', CATEGORIES[0] as Category, 6),
    pr(34, '186.40', SUPPLIES, 12),
    pr(39, '642.00', CATEGORIES[2] as Category, 19),
  ];
}

/** parse_chart_of_accounts itself, on the uploaded bytes. */
function parseChart(raw: Buffer, filename: string): { accounts: ChartAccount[] } | { error: string } {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const module = join(VIDEO_ROOT, '..', 'backend', 'app', 'utils', 'quickbooks_chart.py');
  // Loaded by path: for a CSV it needs only the standard library, and
  // importing it through the app package would pull in the whole backend.
  const script = [
    'import importlib.util, json, sys',
    'spec = importlib.util.spec_from_file_location("quickbooks_chart", sys.argv[1])',
    'chart = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(chart)',
    'try:',
    '    accounts = chart.parse_chart_of_accounts(sys.stdin.buffer.read(), sys.argv[2])',
    'except ValueError as e:',
    '    print(json.dumps({"error": str(e)}))',
    'else:',
    '    print(json.dumps({"accounts": [{"name": a.name, "accountType": a.account_type} for a in accounts]}))',
  ].join('\n');
  const run = spawnSync(python, ['-I', '-c', script, module, filename], { input: raw, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`quickbooks_chart.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as { accounts: ChartAccount[] } | { error: string };
}

/** The parts of a multipart/form-data body. */
function multipart(body: Buffer, contentType: string): Part[] {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  const mark = boundary?.[1] ?? boundary?.[2];
  if (!mark) throw new Error(`upload is not multipart: ${contentType}`);
  const text = body.toString('latin1');
  const pieces = text.split(`--${mark}`);
  const parts: Part[] = [];
  for (const piece of pieces.slice(1)) {
    if (piece.startsWith('--')) break;
    const split = piece.indexOf('\r\n\r\n');
    const head = piece.slice(2, split);
    const content = piece.slice(split + 4, piece.length - 2);
    const disposition = /content-disposition:([^\r\n]*)/i.exec(head)?.[1] ?? '';
    parts.push({
      name: /\bname="([^"]*)"/.exec(disposition)?.[1] ?? '',
      filename: /\bfilename="([^"]*)"/.exec(disposition)?.[1] ?? null,
      contentType: /content-type:\s*([^\r\n]*)/i.exec(head)?.[1]?.trim() ?? null,
      content: Buffer.from(content, 'latin1'),
    });
  }
  return parts;
}

/** get_chart_of_accounts: ordered by name (the column's case-insensitive collation). */
function chartResponse() {
  const accounts = [...state.chart].sort((a, b) => {
    const x = a.name.toLowerCase();
    const y = b.name.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return {
    uploadedAt: accounts.length ? state.chartAt : null,
    uploadedByName: accounts.length ? TREASURER.full_name : null,
    accounts,
  };
}

// _QB_NAME_REQUIRED_PREFIXES: lines QuickBooks cannot import without a name.
const needsName = (account: string) =>
  ['accounts payable', 'accounts receivable'].some((p) =>
    (account.split(':', 1)[0] ?? '').trim().toLowerCase().startsWith(p)
  );

/** _account_issue: an unsafe name, else the accounts the chart lacks, matched exactly. */
function accountIssue(...accounts: string[]): { problem: string | null; missing: string[] } {
  if (accounts.some((a) => /^[=+\-@\t\r]/.test(a))) return { problem: 'unsafe_account_name', missing: [] };
  const names = new Set(state.chart.map((a) => a.name));
  const missing = names.size ? [...new Set(accounts.filter((a) => a && !names.has(a)))] : [];
  return missing.length ? { problem: 'not_in_chart', missing } : { problem: null, missing: [] };
}

/** _resolve_category_accounts for a top-level category. */
function accountsOf(c: Category) {
  const matches = state.mappings.filter((m) => m.internalCategory.trim().toLowerCase() === c.name.toLowerCase());
  if (matches.length > 1)
    return { account: '', offset: '', source: null, problem: 'duplicate_mappings', missing: [], matches };
  const mapping = matches[0];
  let account = (c.qbAccountName ?? '').trim();
  let source: string | null = account ? 'category' : null;
  if (!account && mapping) {
    account = mapping.qbAccountName.trim();
    source = account ? 'mapping' : null;
  }
  const offset = (mapping?.qbOffsetAccountName ?? '').trim();
  let problem: string | null;
  let missing: string[] = [];
  if (!account) problem = 'no_account';
  else if (!offset) problem = 'no_offset';
  else if (needsName(account) || needsName(offset)) problem = 'payable_receivable';
  else ({ problem, missing } = accountIssue(account, offset));
  return { account, offset, source, problem, missing, matches };
}

function readiness() {
  const advances = accountIssue('Member Advances', OFFSET);
  return {
    categories: CATEGORIES.map((c) => {
      const a = accountsOf(c);
      return {
        categoryId: c.id,
        categoryName: c.name,
        isActive: true,
        status: a.problem ?? 'ready',
        accountName: a.account || null,
        accountSource: a.source,
        offsetAccountName: a.offset || null,
        accountInheritedFrom: null,
        offsetInheritedFrom: null,
        accountsNotInChart: a.missing,
        mappingIds: a.matches.map((m) => m.id),
      };
    }),
    unmatchedMappingIds: [],
    dues: { enabled: false, defaultIncomeAccount: null, defaultDepositAccount: null, schedules: [] },
    advances: {
      status: advances.problem ?? 'ready',
      advancesAccount: 'Member Advances',
      cashAccount: OFFSET,
      accountsNotInChart: advances.missing,
    },
    chartUploaded: state.chart.length > 0,
  };
}

const PROBLEM_TEXT: Record<string, string> = {
  no_account: 'has no account',
  no_offset: 'has no offset account',
  payable_receivable: 'posts to Accounts Payable or Receivable',
  unsafe_account_name: 'has an account starting with =, +, - or @',
};

/** ExportRequest, then generate_export as far as _resolve_export_accounts. */
function runExport(body: Record<string, unknown>): { status: number; body: unknown } {
  const known = ['dateRangeStart', 'dateRangeEnd', 'fileFormat', 'includeExported', 'confirmReimport'];
  if (Object.keys(body).some((k) => !known.includes(k))) {
    return { status: 422, body: { detail: [{ loc: ['body'], msg: 'Extra inputs are not permitted' }] } };
  }
  const start = Date.parse(String(body.dateRangeStart));
  const end = Date.parse(String(body.dateRangeEnd));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 366 * 86_400_000) {
    return { status: 422, body: { detail: [{ loc: ['body'], msg: 'Invalid date range' }] } };
  }
  const rows = state.purchases.filter((p) => {
    const paid = Date.parse(p.paidAt);
    return paid >= start && paid <= end && (body.includeExported === true || p.qbExportedAt === null);
  });
  // Resolved before the log row, so a refusal leaves no export behind.
  const problems = new Map<string, string>();
  for (const p of rows) {
    const c = CATEGORIES.find((x) => x.id === p.categoryId);
    if (!c) continue;
    const a = accountsOf(c);
    if (a.problem === 'duplicate_mappings')
      problems.set(c.name, `'${c.name}' has ${String(a.matches.length)} mappings`);
    else if (a.problem === 'not_in_chart')
      problems.set(
        c.name,
        `'${c.name}' posts to ${a.missing.map((x) => `'${x}'`).join(' and ')}, not in the uploaded chart of accounts`
      );
    else if (a.problem) problems.set(c.name, `'${c.name}' ${PROBLEM_TEXT[a.problem] ?? a.problem}`);
  }
  if (problems.size) {
    const issues = [...problems.keys()].sort().map((k) => problems.get(k) ?? '');
    let message = `Set QuickBooks accounts before exporting: ${issues.slice(0, 3).join('; ')}`;
    if (issues.length > 3) message += `; and ${String(issues.length - 3)} more`;
    return { status: 400, body: { detail: message } };
  }
  // The short never reaches a successful run; a file here would be a bug in it.
  throw new Error('the export was expected to be refused');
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
  await page.route(
    (url) => url.pathname === '/api/v1/finance/export/chart-of-accounts',
    async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return json(route, chartResponse());
      if (req.method() === 'POST') {
        const parts = multipart(
          req.postDataBuffer() ?? Buffer.alloc(0),
          (await req.allHeaders())['content-type'] ?? ''
        );
        state.uploads.push(parts);
        const file = parts.find((p) => p.name === 'file');
        if (!file) return json(route, { detail: [{ loc: ['body', 'file'], msg: 'Field required' }] }, 422);
        // MAX_CHART_FILE_BYTES
        if (file.content.length > 5 * 1024 * 1024) {
          return json(route, { detail: 'The file is larger than an Account List report can be (5 MB).' }, 413);
        }
        const parsed = parseChart(file.content, file.filename ?? '');
        if ('error' in parsed) return json(route, { detail: parsed.error }, 400);
        state.chart = parsed.accounts;
        state.chartAt = f.now.toISOString();
        return json(route, chartResponse());
      }
      if (req.method() === 'DELETE') {
        state.chart = [];
        state.chartAt = null;
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    }
  );
  await page.route('**/api/v1/finance/export/readiness', (route) => json(route, readiness()));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/export/mappings',
    (route) => (route.request().method() === 'GET' ? json(route, state.mappings) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/export/logs',
    (route) => (route.request().method() === 'GET' ? json(route, state.logs) : route.fallback())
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

test('capture 8kc-chart-of-accounts', async ({ page }) => {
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
  seed(f);
  const chartBytes = readFileSync(CHART_FILE);
  const nextMonth = new Date(Date.UTC(f.lastDay.getUTCFullYear(), f.lastDay.getUTCMonth() + 1, 1));
  // exportRange: local midnight on the first day, to a millisecond before
  // local midnight after the last.
  const runBody = {
    dateRangeStart: zoned(f.firstDay, 0, 0).toISOString(),
    dateRangeEnd: new Date(zoned(nextMonth, 0, 0).getTime() - 1).toISOString(),
    includeExported: false,
  };
  const refusal = `Set QuickBooks accounts before exporting: '${SUPPLIES.name}' posts to '${MISSPELLED}', not in the uploaded chart of accounts`;
  const hint = `Not in the uploaded chart of accounts: ${MISSPELLED}. Check the spelling against QuickBooks, or upload the chart again if the account was added there since.`;
  const uploadedAt = f.now.toLocaleString('en-US', {
    timeZone: ZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const plain = (t: string) => t.replace(/[\u202f\u00a0]/g, ' ');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const chartSection = main.locator('section[aria-labelledby="chart-heading"]');
  const runSection = main.locator('section[aria-labelledby="run-export-heading"]');
  const readinessSection = main.locator('section[aria-labelledby="readiness-heading"]');
  const suppliesRow = readinessSection.getByRole('row').filter({ hasText: SUPPLIES.name });
  const suppliesStatus = suppliesRow.locator('td[data-label="Status"]');
  const uploadButton = chartSection.locator('label').filter({ hasText: 'Upload chart of accounts' });
  const summary = chartSection.locator('p').filter({ hasText: /accounts, uploaded|No chart of accounts uploaded/ });
  const allReady = main.getByText('Every budget category has both accounts. Exports can post all of them.', {
    exact: true,
  });

  await page.goto('/finance/settings/quickbooks');
  await main.getByRole('heading', { name: 'QuickBooks Export', level: 1 }).waitFor();
  await expect(summary).toHaveText('No chart of accounts uploaded. Account names are not checked against QuickBooks.');
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8kc-chart-of-accounts', async (shot) => {
    await shot('hook', async () => {
      await expect(allReady).toBeVisible();
      await expect(suppliesStatus.getByText('Ready', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, readinessSection.getByRole('heading', { name: 'Budget categories' }));
      await page.waitForTimeout(800);
    });

    await shot('source', async () => {
      await centre(page, chartSection.getByRole('heading', { name: 'QuickBooks chart of accounts' }));
      await expect(chartSection.getByText('Reports › Account List', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('upload', async () => {
      const chooser = page.waitForEvent('filechooser');
      await tap(page, uploadButton);
      await (await chooser).setFiles({ name: CHART_NAME, mimeType: 'text/csv', buffer: chartBytes });
      await expect(toast.filter({ hasText: 'Chart of accounts uploaded: 8 accounts' })).toBeVisible();
      await expect(summary).toHaveText(new RegExp(`^8 accounts, uploaded .+ by ${TREASURER.full_name}\\.$`));
      expect(plain((await summary.textContent()) ?? '')).toBe(
        plain(`8 accounts, uploaded ${uploadedAt} by ${TREASURER.full_name}.`)
      );
      await expect(chartSection.getByText('Upload a new chart')).toBeVisible();
      await expect(chartSection.getByRole('button', { name: 'Remove chart' })).toBeVisible();
      await page.waitForTimeout(1000);
    });

    await shot('flagged', async () => {
      await expect(suppliesStatus.getByText('Not in chart of accounts', { exact: true })).toBeVisible();
      await expect(suppliesStatus).toContainText(hint);
      await expect(suppliesRow.locator('td[data-label="Posts to"]')).toContainText(MISSPELLED);
      // Only the misspelled one: the others, and the cash advances, are listed.
      await expect(readinessSection.getByText('Ready', { exact: true })).toHaveCount(2);
      await expect(
        main.getByText(
          '1 budget category needs its accounts fixed. An export that includes its spending is refused until it is.',
          { exact: true }
        )
      ).toBeVisible();
      await centre(page, suppliesRow);
      await page.waitForTimeout(1500);
    });

    await shot('exact', async () => {
      const list = chartSection.locator('details');
      await tap(page, list.getByText('Show the accounts', { exact: true }));
      const spelled = list.getByRole('listitem').filter({ hasText: 'Supplies:Station' });
      await expect(spelled).toHaveText('Supplies:Station · Expenses');
      await expect(list.getByRole('listitem')).toHaveCount(8);
      await centre(page, spelled);
      await page.waitForTimeout(1200);
    });

    await shot('refused', async () => {
      const download = runSection.getByRole('button', { name: 'Download QuickBooks file' });
      await centre(page, runSection.getByRole('heading', { name: 'Run an export' }));
      await tap(page, download);
      await expect(runSection.getByRole('alert')).toHaveText(refusal);
      expect(state.runs).toEqual([runBody]);
      expect(state.logs).toEqual([]);
      await centre(page, runSection.getByRole('alert'));
      await page.waitForTimeout(1000);
    });

    await shot('remove', async () => {
      await centre(page, chartSection.getByRole('button', { name: 'Remove chart' }));
      await page.waitForTimeout(600);
      await tap(page, chartSection.getByRole('button', { name: 'Remove chart' }));
      const dialog = page.getByRole('dialog', { name: 'Remove the chart of accounts?' });
      await dialog.waitFor();
      await expect(dialog).toContainText(
        'Exports stop checking account names against QuickBooks. A misspelled account is then only caught when QuickBooks rejects the import.'
      );
      await page.waitForTimeout(700);
      await tap(page, dialog.getByRole('button', { name: 'Remove chart', exact: true }));
      await expect(toast.filter({ hasText: 'Chart of accounts removed' })).toBeVisible();
      await expect(summary).toHaveText(
        'No chart of accounts uploaded. Account names are not checked against QuickBooks.'
      );
      await page.waitForTimeout(800);
      await expect(suppliesStatus.getByText('Ready', { exact: true })).toBeVisible();
      await centre(page, suppliesRow);
      await page.waitForTimeout(1000);
    });
  });

  // The upload, the refused run and the removal, and nothing else.
  expect(state.writes).toEqual([
    'POST /api/v1/finance/export/chart-of-accounts',
    'POST /api/v1/finance/export/transactions',
    'DELETE /api/v1/finance/export/chart-of-accounts',
  ]);
  expect(state.uploads).toHaveLength(1);
  const parts = state.uploads[0] ?? [];
  expect(parts.map(({ name, filename, contentType }) => ({ name, filename, contentType }))).toEqual([
    { name: 'file', filename: CHART_NAME, contentType: 'text/csv' },
  ]);
  expect(parts[0]?.content.equals(chartBytes)).toBe(true);
  expect(state.runs).toEqual([runBody]);
  expect(state.chart).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
