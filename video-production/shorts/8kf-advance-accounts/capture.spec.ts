import { readFile } from 'node:fs/promises';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8KF — "Posting Cash Advances to QuickBooks", on a phone, as the
 * Treasurer (Avery Quinn, invented; finance.view and finance.manage).
 *
 * Finance › QuickBooks Export (/finance/settings/quickbooks,
 * QuickBooksExportSettingsPage). Cash advances (AdvanceExportSection) shows
 * readiness.advances: no accounts yet, so No advances account. Last month
 * holds a cash advance's check (CK-…-0047, is_advance, issued) and cash a
 * member returned against an earlier advance, so Download QuickBooks file
 * (RunExportSection, POST /finance/export/transactions with exportRange())
 * is refused the way generate_export refuses it: a new advance or a return in
 * the period with the advance accounts not ready adds "cash advances have no
 * advances account" to _resolve_export_accounts' message, before any export
 * log is written.
 *
 * Save sends PUT /finance/export/advance-accounts with both keys
 * (AdvanceAccountsUpdate: both required, blank or null clears one); the
 * stand-in server applies set_advance_accounts (strip, the Accounts
 * Payable/Receivable and leading-character refusals) and answers
 * _advance_accounts' readiness, Ready. The second run then builds the file
 * as generate_export does: the advance's check debits the advances account
 * and credits the bank (check_entries), and the return, Journal No
 * ADVR-<first eight of its id>, debits the bank and credits the advances
 * account. Its payments are stamped once the whole file is written.
 *
 * Then Finance › Reports › Cash advances (GET /finance/reports/advances):
 * the issued advances still outstanding, oldest first, amount less what
 * submitted reports cover and what was returned (cash_advances.AdvanceBalance),
 * and their total.
 *
 * Asserted: exactly three writes, in order — the refused run, the accounts
 * and the second run — each with exactly its body; the refusal text; the
 * downloaded file's name and bytes; the report's rows and total; no GET left
 * unmocked. Names, accounts and amounts are invented.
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
const ADVANCES = 'Employee Advances';
const ADVANCE_RETURN_DAYS = 120;

interface Advance {
  id: string;
  number: string;
  memberId: string;
  memberName: string;
  amount: string;
  purpose: string;
  checkNumber: string;
  checkDate: string;
  /** What the member's submitted reports against it cover. */
  accounted: string;
  qbExportedAt: string | null;
  /** qb_export_account: set when an export carries its check. */
  qbExportAccount: string | null;
}

interface Return {
  id: string;
  advanceId: string;
  amount: string;
  returnedAt: string;
  paymentMethod: string | null;
  reference: string | null;
  qbExportedAt: string | null;
}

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

const NEW_ADVANCE = 'f0000000-0000-4000-8000-000000000047';

const state = {
  /** The department's settings: qb_advances_account, qb_advances_cash_account. */
  advancesAccount: '',
  cashAccount: '',
  advances: [] as Advance[],
  returns: [] as Return[],
  logs: [] as Log[],
  writes: [] as { what: string; body: string | null }[],
  files: [] as { name: string; body: string }[],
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
  const before = (n: number) => new Date(Date.UTC(y, m - 2, n));
  const at = (day: Date, h: number, min: number) => zoned(day, h, min).toISOString();
  return { today, now: zoned(today, 10, 0), firstDay, lastDay, last, before, at, year: firstDay.getUTCFullYear() };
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
  const advance = (over: Omit<Advance, 'qbExportedAt' | 'qbExportAccount'> & Partial<Advance>): Advance => ({
    qbExportedAt: null,
    qbExportAccount: null,
    ...over,
  });
  state.advances = [
    // Two months back, exported then; a report since covers part of it.
    advance({
      id: 'f0000000-0000-4000-8000-000000000039',
      number: `CK-${String(f.year)}-0039`,
      memberId: 'member-swhitlock',
      memberName: 'Sam Whitlock',
      amount: '300.00',
      purpose: 'Hazmat refresher travel',
      checkNumber: '2207',
      checkDate: f.at(f.before(14), 11, 0),
      accounted: '212.40',
      qbExportedAt: f.at(f.last(2), 9, 30),
      qbExportAccount: 'Employee Advances',
    }),
    // The month before last too; the cash returned last month settles it.
    advance({
      id: 'f0000000-0000-4000-8000-000000000044',
      number: `CK-${String(f.year)}-0044`,
      memberId: 'member-jellery',
      memberName: 'Jordan Ellery',
      amount: '650.00',
      purpose: 'Regional training conference',
      checkNumber: '2214',
      checkDate: f.at(f.before(28), 14, 0),
      accounted: '593.00',
      qbExportedAt: f.at(f.last(2), 9, 30),
      qbExportAccount: 'Employee Advances',
    }),
    // Last month's new advance: no export has carried its check.
    advance({
      id: NEW_ADVANCE,
      number: `CK-${String(f.year)}-0047`,
      memberId: 'member-rokafor',
      memberName: 'Riley Okafor',
      amount: '450.00',
      purpose: 'State fire school lodging and meals',
      checkNumber: '2231',
      checkDate: f.at(f.last(18), 10, 15),
      accounted: '0.00',
    }),
  ];
  state.returns = [
    {
      id: '7c41e2a0-0000-4000-8000-000000000001',
      advanceId: 'f0000000-0000-4000-8000-000000000044',
      amount: '57.00',
      returnedAt: f.at(f.last(20), 16, 40),
      paymentMethod: 'Cash',
      reference: null,
      qbExportedAt: null,
    },
  ];
  state.logs = [];
}

type Outcome = { status: number; body: unknown; headers?: Record<string, string>; text?: string };

const cents = (s: string) => Math.round(Number(s) * 100);
const money = (c: number) => (c / 100).toFixed(2);

/** The department's calendar day of an instant, as YYYY-MM-DD. */
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ZONE });

/** MM/DD/YYYY in the department's zone, as local_day writes the Journal Date. */
const journalDate = (iso: string) => {
  const [y, m, d] = localDay(iso).split('-');
  return `${m ?? ''}/${d ?? ''}/${y ?? ''}`;
};

/** csv.writer's minimal quoting, with its \r\n line ends. */
const csvLine = (cells: string[]) =>
  cells.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',') + '\r\n';

const needsQbName = (a: string) => /^accounts (payable|receivable)/.test((a.split(':')[0] ?? '').trim().toLowerCase());
const unsafeName = (a: string) => /^[=+\-@\t\r]/.test(a.trim());

/** FinanceService._advance_accounts (no chart uploaded). */
function advanceReadiness() {
  const advances = state.advancesAccount;
  const cash = state.cashAccount;
  const status = !advances
    ? 'no_advances_account'
    : !cash
      ? 'no_cash_account'
      : needsQbName(advances) || needsQbName(cash)
        ? 'payable_receivable'
        : unsafeName(advances) || unsafeName(cash)
          ? 'unsafe_account_name'
          : 'ready';
  return { status, advancesAccount: advances || null, cashAccount: cash || null, accountsNotInChart: [] };
}

/** AdvanceAccountsUpdate, then set_advance_accounts. */
function setAccounts(body: Record<string, unknown>): Outcome {
  const missing = ['advancesAccount', 'cashAccount'].filter((k) => !(k in body));
  if (missing.length) {
    return {
      status: 422,
      body: { detail: missing.map((k) => ({ loc: ['body', k], msg: 'Field required', type: 'missing' })) },
    };
  }
  const values: string[] = [];
  for (const k of ['advancesAccount', 'cashAccount']) {
    const v = body[k];
    if (v !== null && typeof v !== 'string') {
      return { status: 422, body: { detail: [{ loc: ['body', k], msg: 'Input should be a valid string' }] } };
    }
    if (typeof v === 'string' && v.length > 200) {
      return {
        status: 422,
        body: { detail: [{ loc: ['body', k], msg: 'String should have at most 200 characters' }] },
      };
    }
    values.push((v ?? '').trim());
  }
  if (values.some(needsQbName)) {
    return {
      status: 400,
      body: {
        detail:
          "Accounts Payable and Accounts Receivable can't be used: QuickBooks needs a customer or vendor on those " +
          "journal lines, which the export doesn't carry. Use the bank or card account the money is paid from, and " +
          'an expense account for the category.',
      },
    };
  }
  if (values.some(unsafeName)) {
    return {
      status: 400,
      body: {
        detail:
          "An account name can't start with =, +, - or @: the export escapes those so spreadsheets don't run them " +
          'as formulas, and QuickBooks would then not recognize the account. Rename it in QuickBooks and here.',
      },
    };
  }
  state.advancesAccount = values[0] ?? '';
  state.cashAccount = values[1] ?? '';
  return { status: 200, body: advanceReadiness() };
}

const ADVANCE_ISSUES: Record<string, string> = {
  no_advances_account: 'cash advances have no advances account',
  no_cash_account: 'cash advances have no bank account',
  unsafe_account_name: 'cash advances have an account starting with =, +, - or @',
};

/** ExportRequest, then FinanceService.generate_export over advances and returns. */
function runExport(f: Fixtures, body: Record<string, unknown>): Outcome {
  const start = Date.parse(String(body.dateRangeStart));
  const end = Date.parse(String(body.dateRangeEnd));
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return {
      status: 422,
      body: { detail: [{ loc: ['body', 'date_range_start'], msg: 'Input should be a valid datetime' }] },
    };
  }
  if (end < start) {
    return {
      status: 422,
      body: { detail: [{ loc: ['body'], msg: 'date_range_end must be on or after date_range_start' }] },
    };
  }
  if (end - start > 366 * 86_400_000) {
    return {
      status: 422,
      body: {
        detail: [
          { loc: ['body'], msg: 'Synchronous exports support a maximum date span of 366 days; narrow the date range' },
        ],
      },
    };
  }
  const includeExported = body.includeExported === true;
  const inPeriod = (iso: string) => Date.parse(iso) >= start && Date.parse(iso) <= end;
  const checks = state.advances
    .filter((a) => inPeriod(a.checkDate) && (includeExported || a.qbExportedAt === null))
    .sort((a, b) => Date.parse(a.checkDate) - Date.parse(b.checkDate) || a.id.localeCompare(b.id));
  const returns = state.returns
    .filter((r) => inPeriod(r.returnedAt) && (includeExported || r.qbExportedAt === null))
    .sort((a, b) => Date.parse(a.returnedAt) - Date.parse(b.returnedAt) || a.id.localeCompare(b.id));
  // Nothing in this short was ever confirmed as imported, so the reimport
  // check (409 LB-FIN-001) has nothing to count.
  const newAdvances = checks.filter((a) => a.qbExportAccount === null).length;
  const setup = advanceReadiness();
  // Resolved before the log row, so a refusal leaves no export behind.
  if ((newAdvances || returns.length) && setup.status !== 'ready') {
    const issue = ADVANCE_ISSUES[setup.status] ?? 'cash advances post to Accounts Payable or Receivable';
    return { status: 400, body: { detail: `Set QuickBooks accounts before exporting: ${issue}` } };
  }
  const exportedAt = f.now.toISOString();
  const log: Log = {
    id: 'e0000000-0000-4000-8000-000000000031',
    organizationId: ORG,
    exportType: 'transactions',
    dateRangeStart: new Date(start).toISOString(),
    dateRangeEnd: new Date(end).toISOString(),
    recordCount: 0,
    fileFormat: 'csv',
    exportedBy: TREASURER.id,
    exportedByName: TREASURER.full_name,
    exportedAt,
    status: 'pending',
    errorMessage: null,
    completedAt: null,
    importedAt: null,
    importedBy: null,
    importedByName: null,
  };
  state.logs.push(log);
  const advancesAccount = setup.advancesAccount ?? '';
  const cash = setup.cashAccount ?? '';
  let text = csvLine(['Journal No', 'Journal Date', 'Memo', 'Account Name', 'Debits', 'Credits', 'Description']);
  for (const a of checks) {
    // check_entries: an advance is owed back, so it lands on the advances
    // account, paid from the bank; the description is payee (check N).
    const [account, paidFrom] = a.qbExportAccount ? [a.qbExportAccount, cash] : [advancesAccount, cash];
    const day = journalDate(a.checkDate);
    const who = `${a.memberName} (check ${a.checkNumber})`;
    text += csvLine([a.number, day, a.purpose, account, a.amount, '', who]);
    text += csvLine([a.number, day, a.purpose, paidFrom, '', a.amount, who]);
  }
  for (const r of returns) {
    const advance = state.advances.find((a) => a.id === r.advanceId) as Advance;
    const how = [r.paymentMethod, r.reference].filter(Boolean).join(', ');
    const who = how ? `${advance.memberName} (${how})` : advance.memberName;
    const number = `ADVR-${r.id.slice(0, 8)}`;
    const day = journalDate(r.returnedAt);
    const memo = `Advance returned: ${advance.number}`;
    text += csvLine([number, day, memo, cash, r.amount, '', who]);
    text += csvLine([number, day, memo, advancesAccount, '', r.amount, who]);
  }
  // The whole file is written, so its payments are stamped and the log completes.
  for (const a of checks) {
    a.qbExportedAt = exportedAt;
    a.qbExportAccount = a.qbExportAccount ?? advancesAccount;
  }
  for (const r of returns) r.qbExportedAt = exportedAt;
  log.status = 'successful';
  log.recordCount = checks.length + returns.length;
  log.completedAt = exportedAt;
  const name = `quickbooks-journal_${localDay(log.dateRangeStart)}_${localDay(log.dateRangeEnd)}.csv`;
  return { status: 200, body: null, text, headers: { 'Content-Disposition': `attachment; filename="${name}"` } };
}

/** GET /finance/reports/advances: issued advances still outstanding, oldest first. */
function advancesReport(f: Fixtures) {
  const rows = [...state.advances]
    .sort((a, b) => Date.parse(a.checkDate) - Date.parse(b.checkDate) || a.id.localeCompare(b.id))
    .map((a) => {
      const returned = state.returns.filter((r) => r.advanceId === a.id).reduce((s, r) => s + cents(r.amount), 0);
      const outstanding = cents(a.amount) - cents(a.accounted) - returned;
      const due = new Date(Date.parse(a.checkDate) + ADVANCE_RETURN_DAYS * 86_400_000).toISOString();
      return {
        id: a.id,
        requestNumber: a.number,
        memberId: a.memberId,
        memberName: a.memberName,
        amount: a.amount,
        purpose: a.purpose,
        checkNumber: a.checkNumber,
        issuedAt: a.checkDate,
        dueAt: due,
        returnMethod: 'fixed_date',
        firstStatementDate: null,
        raisedBy: null,
        accounted: a.accounted,
        returned: money(returned),
        outstanding: money(outstanding),
        overdue: outstanding > 0 && f.now.getTime() >= Date.parse(due),
        _cents: outstanding,
      };
    })
    .filter((r) => r._cents > 0);
  const total = rows.reduce((s, r) => s + r._cents, 0);
  const overdue = rows.filter((r) => r.overdue).reduce((s, r) => s + r._cents, 0);
  return {
    advances: rows.map(({ _cents, ...r }) => r),
    outstanding: money(total),
    overdueOutstanding: money(overdue),
  };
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
      category('c0000000-0000-4000-8000-000000000002', 'Training & Travel', 'Training:Travel'),
    ],
    unmatchedMappingIds: [],
    dues: { enabled: false, defaultIncomeAccount: null, defaultDepositAccount: null, schedules: [] },
    advances: advanceReadiness(),
    chartUploaded: false,
  };
}

function mappings(f: Fixtures) {
  const stamp = f.at(f.before(1), 8, 0);
  return [
    ['c0000000-0000-4000-8000-000000000001', 'Hose & Appliances', 'Equipment:Hose & Appliances'],
    ['c0000000-0000-4000-8000-000000000002', 'Training & Travel', 'Training:Travel'],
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
      const newest = [...state.logs].sort((a, b) => Date.parse(b.exportedAt) - Date.parse(a.exportedAt));
      return json(route, newest.slice(skip, skip + limit));
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/export/advance-accounts',
    (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      const out = setAccounts(req.postDataJSON() as Record<string, unknown>);
      return json(route, out.body, out.status);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/export/transactions',
    async (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const out = runExport(f, req.postDataJSON() as Record<string, unknown>);
      if (out.text === undefined) return json(route, out.body, out.status);
      const name = /filename="([^"]+)"/.exec(out.headers?.['Content-Disposition'] ?? '')?.[1] ?? '';
      state.files.push({ name, body: out.text });
      return route.fulfill({
        status: out.status,
        contentType: 'text/csv; charset=utf-8',
        headers: out.headers ?? {},
        body: out.text,
      });
    }
  );
  // The reports page.
  await page.route(
    (url) => url.pathname === '/api/v1/finance/fiscal-years',
    (route) => (route.request().method() === 'GET' ? json(route, []) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/reports/advances',
    (route) => (route.request().method() === 'GET' ? json(route, advancesReport(f)) : route.fallback())
  );
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kf-advance-accounts', async ({ page }) => {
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
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  seed(f);
  const runBody = { ...range(f.firstDay, f.lastDay), includeExported: false };
  const accountsBody = { advancesAccount: ADVANCES, cashAccount: OFFSET };
  const refusal = 'Set QuickBooks accounts before exporting: cash advances have no advances account';
  const fileName = `quickbooks-journal_${f.firstDay.toISOString().slice(0, 10)}_${f.lastDay
    .toISOString()
    .slice(0, 10)}.csv`;
  const checkDay = journalDate(f.at(f.last(18), 10, 15));
  const returnDay = journalDate(f.at(f.last(20), 16, 40));
  const number = `CK-${String(f.year)}-0047`;
  const expectedFile = [
    'Journal No,Journal Date,Memo,Account Name,Debits,Credits,Description',
    `${number},${checkDay},State fire school lodging and meals,${ADVANCES},450.00,,Riley Okafor (check 2231)`,
    `${number},${checkDay},State fire school lodging and meals,${OFFSET},,450.00,Riley Okafor (check 2231)`,
    `ADVR-7c41e2a0,${returnDay},Advance returned: CK-${String(f.year)}-0044,${OFFSET},57.00,,Jordan Ellery (Cash)`,
    `ADVR-7c41e2a0,${returnDay},Advance returned: CK-${String(f.year)}-0044,${ADVANCES},,57.00,Jordan Ellery (Cash)`,
    '',
  ].join('\r\n');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const advSection = main.locator('section[aria-labelledby="advance-export-heading"]');
  const runSection = main.locator('section[aria-labelledby="run-export-heading"]');
  const download = runSection.getByRole('button', { name: 'Download QuickBooks file' });
  const reason = runSection.getByRole('alert');
  const advancesField = advSection.getByLabel('Advances account');
  const cashField = advSection.getByLabel('Paid from and returned to');
  const explainer = advSection.getByText(/^A cash advance is owed to the department on an asset account/);

  // Off camera, the reports page once, so the dev server has built its code
  // before the last shot reaches it; then the export page.
  await page.goto('/finance/reports?report=advances');
  await main.getByRole('heading', { name: 'Cash advances' }).first().waitFor();
  await page.goto('/finance/settings/quickbooks');
  await main.getByRole('heading', { name: 'QuickBooks Export', level: 1 }).waitFor();
  await advSection.waitFor();
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8kf-advance-accounts', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'QuickBooks Export', level: 1 })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, advSection.getByRole('heading', { name: 'Cash advances' }));
      await expect(advSection.getByText('No advances account', { exact: true })).toBeVisible();
      await expect(advancesField).toHaveValue('');
      await expect(cashField).toHaveValue('');
      await page.waitForTimeout(1000);
    });

    await shot('blocked', async () => {
      await centre(page, download);
      await page.waitForTimeout(400);
      await tap(page, download);
      await expect(reason).toHaveText(refusal);
      expect(state.writes).toEqual([
        { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
      ]);
      // Refused before any export log is written.
      expect(state.logs).toEqual([]);
      await centre(page, reason);
      await page.waitForTimeout(1000);
    });

    await shot('accounts', async () => {
      await centre(page, advancesField);
      await tap(page, advancesField);
      await advancesField.pressSequentially(ADVANCES, { delay: 25 });
      await page.waitForTimeout(1500);
      await tap(page, cashField);
      await cashField.pressSequentially(OFFSET, { delay: 25 });
      await page.waitForTimeout(800);
    });

    await shot('saved', async () => {
      await tap(page, advSection.getByRole('button', { name: 'Save', exact: true }));
      await expect(toast.filter({ hasText: 'Cash advance accounts saved' })).toBeVisible();
      await expect(advSection.getByText('Ready', { exact: true })).toBeVisible();
      expect(state.writes.slice(1)).toEqual([
        { what: 'PUT /api/v1/finance/export/advance-accounts', body: JSON.stringify(accountsBody) },
      ]);
    });

    await shot('check', async () => {
      await expect(explainer).toBeVisible();
      await centre(page, explainer);
      await page.waitForTimeout(1200);
    });

    await shot('report', async () => {
      await page.waitForTimeout(1200);
    });

    await shot('returned', async () => {
      await page.waitForTimeout(1200);
      // Brought into view here, where the narration has time to spare.
      await centre(page, download);
    });

    await shot('download', async () => {
      const saved = page.waitForEvent('download');
      await tap(page, download);
      const file = await saved;
      expect(file.suggestedFilename()).toBe(fileName);
      expect(await readFile(await file.path(), 'utf8')).toBe(expectedFile);
      await expect(toast.filter({ hasText: 'QuickBooks file downloaded' })).toBeVisible();
      await expect(reason).toHaveCount(0);
      await page.waitForTimeout(300);
    });

    await shot('balance', async () => {
      await goInApp(page, '/finance/reports?report=advances');
      const table = main.locator('div[role="region"][aria-label="Cash advances"]');
      await table.waitFor();
      const rows = table.locator('tbody tr');
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText(`CK-${String(f.year)}-0039`);
      await expect(rows.nth(0).locator('td[data-label="Outstanding"]')).toHaveText('$87.60');
      await expect(rows.nth(1)).toContainText(number);
      await expect(rows.nth(1).locator('td[data-label="Outstanding"]')).toHaveText('$450.00');
      const total = table.locator('tfoot tr').first();
      await expect(total.locator('td[data-label="Outstanding"]')).toHaveText('$537.60');
      await page.waitForTimeout(800);
      await centre(page, total);
      await page.waitForTimeout(1500);
    });
  });

  // The refused run, the accounts and the second run, and nothing else.
  expect(state.writes).toEqual([
    { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
    { what: 'PUT /api/v1/finance/export/advance-accounts', body: JSON.stringify(accountsBody) },
    { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
  ]);
  expect(state.files.map((x) => x.name)).toEqual([fileName]);
  expect(state.logs.map((l) => [l.status, l.recordCount])).toEqual([['successful', 2]]);
  // Only last month's advance and return were stamped by this export.
  expect(state.advances.filter((a) => a.qbExportedAt === f.now.toISOString()).map((a) => a.id)).toEqual([NEW_ADVANCE]);
  expect(state.returns.every((r) => r.qbExportedAt === f.now.toISOString())).toBe(true);
  expect([...state.unmocked]).toEqual([]);
});
