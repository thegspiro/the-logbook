import { readFile } from 'node:fs/promises';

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
 * Short 8KH — "Setting a Grant Line's QuickBooks Accounts", on a phone, as the
 * Treasurer (Avery Quinn, invented; finance.view and finance.manage).
 *
 * Finance › QuickBooks Export (/finance/settings/quickbooks,
 * QuickBooksExportSettingsPage). Grant accounts (GrantAccountsSection) lists
 * GET /finance/grant-accounts (grant_charges.grant_accounts): each awarded,
 * active, reporting or closed grant by title, its lines by sort order, with
 * Posts to (qb_account_name), Paid from (qb_offset_account_name) and Class
 * (functional_class). A line lacking either account is marked Missing account,
 * read from the list itself.
 *
 * Last month holds a paid purchase request charged to the Turnout gear line,
 * which has no accounts, so Download QuickBooks file (RunExportSection,
 * POST /finance/export/transactions with exportRange()) is refused as
 * _resolve_export_accounts refuses it: "grant '<title>' line '<line>' has no
 * account", then ". Set grant line accounts under Grant accounts in Finance's
 * QuickBooks settings", before any export log is written.
 *
 * Edit accounts (the pencil, EditAccountsDialog) sends
 * PUT /finance/grant-lines/{id}/posting with both accounts
 * (GrantBudgetItemPostingUpdate: strip, blank to null, the formula-prefix
 * refusal; then update_grant_line_posting's Accounts Payable/Receivable
 * refusal; an omitted key is left alone) and answers line_posting. The Class
 * select sends the class alone. The second run then builds the file as
 * generate_export does: the grant line's payment debits its own account and
 * credits its own offset, beside a budget-category purchase on that
 * category's accounts.
 *
 * Asserted: exactly four writes, in order, each with exactly its body; the
 * refusal text; the downloaded file's name and bytes; no GET left unmocked.
 * Names, grants, accounts and amounts are invented.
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
const GRANT_EXPENSE = 'Grant Expense:Equipment';
const GRANT_BANK = 'Grant Checking';
const GEAR_GRANT = 'Riverbend Foundation Gear Grant';
const GEAR_LINE = 'b0000000-0000-4000-8000-000000000011';

interface Line {
  id: string;
  /** description, else the category as _line_name labels it. */
  name: string;
  category: string;
  qbAccountName: string | null;
  qbOffsetAccountName: string | null;
  functionalClass: string | null;
}

interface Grant {
  grantId: string;
  grantTitle: string;
  status: string;
  lines: Line[];
}

interface Purchase {
  id: string;
  number: string;
  title: string;
  vendor: string;
  amount: string;
  paidAt: string;
  /** A budget category's line, or a grant line: one or the other. */
  categoryId: string | null;
  grantLineId: string | null;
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

const CATEGORIES: Record<string, { name: string; account: string }> = {
  'c0000000-0000-4000-8000-000000000001': { name: 'Hose & Appliances', account: 'Equipment:Hose & Appliances' },
  'c0000000-0000-4000-8000-000000000002': { name: 'Training & Travel', account: 'Training:Travel' },
};

const state = {
  grants: [] as Grant[],
  purchases: [] as Purchase[],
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
  const line = (over: Partial<Line> & Pick<Line, 'id' | 'name' | 'category'>): Line => ({
    qbAccountName: null,
    qbOffsetAccountName: null,
    functionalClass: null,
    ...over,
  });
  // grant_accounts: grants by title (case-folded), lines by sort order.
  state.grants = [
    {
      grantId: 'a0000000-0000-4000-8000-000000000001',
      grantTitle: GEAR_GRANT,
      status: 'active',
      lines: [
        line({ id: GEAR_LINE, name: 'Turnout gear', category: 'equipment' }),
        line({
          id: 'b0000000-0000-4000-8000-000000000012',
          name: 'Helmet lights',
          category: 'equipment',
          qbAccountName: GRANT_EXPENSE,
          qbOffsetAccountName: GRANT_BANK,
          functionalClass: 'program',
        }),
      ],
    },
    {
      grantId: 'a0000000-0000-4000-8000-000000000002',
      grantTitle: 'State Training Grant',
      status: 'reporting',
      lines: [
        line({
          id: 'b0000000-0000-4000-8000-000000000021',
          name: 'Instructor fees',
          category: 'contractual',
          qbAccountName: 'Grant Expense:Training',
          qbOffsetAccountName: GRANT_BANK,
          functionalClass: 'program',
        }),
      ],
    },
  ];
  state.purchases = [
    // Exported in an earlier month: not in this file.
    {
      id: 'd0000000-0000-4000-8000-000000000101',
      number: `PR-${String(f.year)}-0101`,
      title: 'Instructor for pump operator class',
      vendor: 'Example Training Group',
      amount: '1200.00',
      paidAt: f.at(f.before(12), 14, 0),
      categoryId: null,
      grantLineId: 'b0000000-0000-4000-8000-000000000021',
      qbExportedAt: f.at(f.last(2), 9, 30),
    },
    {
      id: 'd0000000-0000-4000-8000-000000000108',
      number: `PR-${String(f.year)}-0108`,
      title: 'Replacement fog nozzle',
      vendor: 'Example Hydrant Supply',
      amount: '389.50',
      paidAt: f.at(f.last(4), 11, 20),
      categoryId: 'c0000000-0000-4000-8000-000000000001',
      grantLineId: null,
      qbExportedAt: null,
    },
    {
      id: 'd0000000-0000-4000-8000-000000000112',
      number: `PR-${String(f.year)}-0112`,
      title: 'Turnout gear for two recruits',
      vendor: 'Example Fire Supply Co.',
      amount: '4180.00',
      paidAt: f.at(f.last(9), 15, 45),
      categoryId: null,
      grantLineId: GEAR_LINE,
      qbExportedAt: null,
    },
  ];
  state.logs = [];
}

type Outcome = { status: number; body: unknown; headers?: Record<string, string>; text?: string };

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
/** _short_label */
const shortLabel = (name: string, limit = 40) => {
  const n = name.trim();
  return n.length <= limit ? n : n.slice(0, limit - 3) + '...';
};

const findLine = (id: string) => {
  for (const grant of state.grants) {
    const line = grant.lines.find((l) => l.id === id);
    if (line) return { grant, line };
  }
  return null;
};

const FUNCTIONAL_CLASSES = ['program', 'management_general', 'fundraising'];

/** GrantBudgetItemPostingUpdate, then update_grant_line_posting. */
function setPosting(lineId: string, body: Record<string, unknown>): Outcome {
  const keys: Record<string, keyof Line> = {
    qbAccountName: 'qbAccountName',
    qbOffsetAccountName: 'qbOffsetAccountName',
    functionalClass: 'functionalClass',
  };
  const updates: Partial<Record<keyof Line, string | null>> = {};
  for (const [k, field] of Object.entries(keys)) {
    if (!(k in body)) continue;
    const v = body[k];
    if (v !== null && typeof v !== 'string') {
      return { status: 422, body: { detail: [{ loc: ['body', k], msg: 'Input should be a valid string' }] } };
    }
    if (field === 'functionalClass') {
      if (v !== null && !FUNCTIONAL_CLASSES.includes(v)) {
        return {
          status: 422,
          body: {
            detail: [{ loc: ['body', k], msg: "Input should be 'program', 'management_general' or 'fundraising'" }],
          },
        };
      }
      updates[field] = v;
      continue;
    }
    if (typeof v === 'string' && v.length > 200) {
      return {
        status: 422,
        body: { detail: [{ loc: ['body', k], msg: 'String should have at most 200 characters' }] },
      };
    }
    const name = (v ?? '').trim();
    if (unsafeName(name)) {
      return {
        status: 422,
        body: {
          detail: [
            {
              loc: ['body', k],
              msg: "Value error, An account name can't start with =, +, - or @: QuickBooks would not recognize it in the export",
            },
          ],
        },
      };
    }
    updates[field] = name || null;
  }
  if ([updates.qbAccountName, updates.qbOffsetAccountName].some((a) => a && needsQbName(a))) {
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
  const found = findLine(lineId);
  if (!found) return { status: 404, body: { detail: 'Grant line not found' } };
  Object.assign(found.line, updates);
  return { status: 200, body: { ...found.line } };
}

/** ExportRequest, then FinanceService.generate_export over paid purchases. */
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
  const includeExported = body.includeExported === true;
  const inPeriod = (iso: string) => Date.parse(iso) >= start && Date.parse(iso) <= end;
  const purchases = state.purchases
    .filter((p) => inPeriod(p.paidAt) && (includeExported || p.qbExportedAt === null))
    .sort((a, b) => Date.parse(a.paidAt) - Date.parse(b.paidAt) || a.id.localeCompare(b.id));
  // Nothing here was ever confirmed as imported, so the reimport check
  // (409 LB-FIN-001) has nothing to count.

  // _resolve_export_accounts: every category is Ready; each grant line a
  // payment charges is checked in (grant title, line name) order.
  const resolved = new Map<string, [string, string]>();
  for (const p of purchases) {
    if (p.categoryId) {
      const category = CATEGORIES[p.categoryId];
      if (category) resolved.set(p.categoryId, [category.account, OFFSET]);
    }
  }
  const charged = [...new Set(purchases.map((p) => p.grantLineId).filter((id): id is string => id !== null))]
    .map((id) => ({ id, found: findLine(id) }))
    .filter((x): x is { id: string; found: NonNullable<ReturnType<typeof findLine>> } => x.found !== null)
    .sort(
      (a, b) =>
        a.found.grant.grantTitle.localeCompare(b.found.grant.grantTitle) ||
        a.found.line.name.localeCompare(b.found.line.name) ||
        a.id.localeCompare(b.id)
    );
  const grantProblems: string[] = [];
  for (const { id, found } of charged) {
    const label = `grant '${shortLabel(found.grant.grantTitle)}' line '${shortLabel(found.line.name)}'`;
    const account = (found.line.qbAccountName ?? '').trim();
    const offset = (found.line.qbOffsetAccountName ?? '').trim();
    if (!account) grantProblems.push(`${label} has no account`);
    else if (!offset) grantProblems.push(`${label} has no offset account`);
    else if (needsQbName(account) || needsQbName(offset))
      grantProblems.push(`${label} posts to Accounts Payable or Receivable`);
    else if (unsafeName(account) || unsafeName(offset))
      grantProblems.push(`${label} has an account starting with =, +, - or @`);
    else resolved.set(`grant:${id}`, [account, offset]);
  }
  // Resolved before the log row, so a refusal leaves no export behind.
  if (grantProblems.length) {
    let message = 'Set QuickBooks accounts before exporting: ' + grantProblems.slice(0, 3).join('; ');
    if (grantProblems.length > 3) message += `; and ${String(grantProblems.length - 3)} more`;
    message += ". Set grant line accounts under Grant accounts in Finance's QuickBooks settings";
    return { status: 400, body: { detail: message } };
  }
  const exportedAt = f.now.toISOString();
  const log: Log = {
    id: 'e0000000-0000-4000-8000-000000000041',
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
  let text = csvLine(['Journal No', 'Journal Date', 'Memo', 'Account Name', 'Debits', 'Credits', 'Description']);
  for (const p of purchases) {
    // line_accounts: a grant line's own pair, else the budget line's.
    const [account, paidFrom] = resolved.get(p.grantLineId ? `grant:${p.grantLineId}` : (p.categoryId ?? '')) ?? [
      '',
      '',
    ];
    const day = journalDate(p.paidAt);
    text += csvLine([p.number, day, p.title, account, p.amount, '', p.vendor]);
    text += csvLine([p.number, day, p.title, paidFrom, '', p.amount, p.vendor]);
  }
  // The whole file is written, so its payments are stamped and the log completes.
  for (const p of purchases) p.qbExportedAt = exportedAt;
  log.status = 'successful';
  log.recordCount = purchases.length;
  log.completedAt = exportedAt;
  const name = `quickbooks-journal_${localDay(log.dateRangeStart)}_${localDay(log.dateRangeEnd)}.csv`;
  return { status: 200, body: null, text, headers: { 'Content-Disposition': `attachment; filename="${name}"` } };
}

function readiness() {
  const category = (id: string) => ({
    categoryId: id,
    categoryName: CATEGORIES[id]?.name ?? '',
    isActive: true,
    status: 'ready',
    accountName: CATEGORIES[id]?.account ?? '',
    accountSource: 'mapping',
    offsetAccountName: OFFSET,
    accountInheritedFrom: null,
    offsetInheritedFrom: null,
    accountsNotInChart: [],
    mappingIds: [`a-${id}`],
  });
  return {
    categories: Object.keys(CATEGORIES).map(category),
    unmatchedMappingIds: [],
    dues: { enabled: false, defaultIncomeAccount: null, defaultDepositAccount: null, schedules: [] },
    advances: {
      status: 'no_advances_account',
      advancesAccount: null,
      cashAccount: null,
      accountsNotInChart: [],
    },
    chartUploaded: false,
  };
}

function mappings(f: Fixtures) {
  const stamp = f.at(f.before(1), 8, 0);
  return Object.entries(CATEGORIES).map(([id, c]) => ({
    id: `a-${id}`,
    organizationId: ORG,
    internalCategory: c.name,
    qbAccountName: c.account,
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
  await page.route(
    (url) => url.pathname === '/api/v1/finance/grant-accounts',
    (route) => (route.request().method() === 'GET' ? json(route, structuredClone(state.grants)) : route.fallback())
  );
  await page.route(
    (url) => /^\/api\/v1\/finance\/grant-lines\/[^/]+\/posting$/.test(url.pathname),
    (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      const lineId = new URL(req.url()).pathname.split('/')[5] ?? '';
      const out = setPosting(lineId, req.postDataJSON() as Record<string, unknown>);
      return json(route, out.body, out.status);
    }
  );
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
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8kh-grant-accounts', async ({ page }) => {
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
  const posting = `/api/v1/finance/grant-lines/${GEAR_LINE}/posting`;
  const accountsBody = { qbAccountName: GRANT_EXPENSE, qbOffsetAccountName: GRANT_BANK };
  const classBody = { functionalClass: 'program' };
  const refusal =
    `Set QuickBooks accounts before exporting: grant '${GEAR_GRANT}' line 'Turnout gear' has no account. ` +
    "Set grant line accounts under Grant accounts in Finance's QuickBooks settings";
  const fileName = `quickbooks-journal_${f.firstDay.toISOString().slice(0, 10)}_${f.lastDay
    .toISOString()
    .slice(0, 10)}.csv`;
  const nozzleDay = journalDate(f.at(f.last(4), 11, 20));
  const gearDay = journalDate(f.at(f.last(9), 15, 45));
  const yr = String(f.year);
  const expectedFile = [
    'Journal No,Journal Date,Memo,Account Name,Debits,Credits,Description',
    `PR-${yr}-0108,${nozzleDay},Replacement fog nozzle,Equipment:Hose & Appliances,389.50,,Example Hydrant Supply`,
    `PR-${yr}-0108,${nozzleDay},Replacement fog nozzle,${OFFSET},,389.50,Example Hydrant Supply`,
    `PR-${yr}-0112,${gearDay},Turnout gear for two recruits,${GRANT_EXPENSE},4180.00,,Example Fire Supply Co.`,
    `PR-${yr}-0112,${gearDay},Turnout gear for two recruits,${GRANT_BANK},,4180.00,Example Fire Supply Co.`,
    '',
  ].join('\r\n');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const grantSection = main.locator('section[aria-labelledby="grant-accounts-heading"]');
  const runSection = main.locator('section[aria-labelledby="run-export-heading"]');
  const download = runSection.getByRole('button', { name: 'Download QuickBooks file' });
  const reason = runSection.getByRole('alert');
  const rows = grantSection.locator('tbody tr');
  const gearRow = rows.filter({ hasText: 'Turnout gear' });
  const missingNote = grantSection.getByRole('status').filter({ hasText: 'missing an account' });
  const badge = gearRow.getByText('Missing account', { exact: true });
  const pencil = gearRow.getByRole('button', { name: 'Edit the accounts for Turnout gear' });
  const dialog = page.getByRole('dialog', { name: 'Accounts for Turnout gear' });
  const classSelect = gearRow.getByRole('combobox', { name: 'Expense classification for Turnout gear' });

  await page.goto('/finance/settings/quickbooks');
  await main.getByRole('heading', { name: 'QuickBooks Export', level: 1 }).waitFor();
  await grantSection.waitFor();
  await expect(rows).toHaveCount(3);
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8kh-grant-accounts', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'QuickBooks Export', level: 1 })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, grantSection.getByRole('heading', { name: 'Grant accounts' }));
      await page.waitForTimeout(800);
    });

    await shot('list', async () => {
      const helmet = rows.filter({ hasText: 'Helmet lights' });
      await expect(helmet.locator('td[data-label="Grant"]')).toHaveText(GEAR_GRANT);
      await expect(helmet.locator('td[data-label="Posts to"]')).toHaveText(GRANT_EXPENSE);
      await expect(helmet.locator('td[data-label="Paid from"]')).toHaveText(GRANT_BANK);
      await expect(helmet.getByRole('combobox')).toHaveValue('program');
      await centre(page, helmet);
      await page.waitForTimeout(1200);
    });

    await shot('missing', async () => {
      await centre(page, gearRow);
      await expect(badge).toBeVisible();
      await expect(gearRow.locator('td[data-label="Posts to"]')).toHaveText('None');
      await expect(gearRow.locator('td[data-label="Paid from"]')).toHaveText('None');
      await expect(missingNote).toHaveText('1 grant line is missing an account.');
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

    await shot('edit', async () => {
      await centre(page, gearRow);
      await tap(page, pencil);
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(GEAR_GRANT, { exact: true })).toBeVisible();
      const account = dialog.getByLabel('Posts to');
      const offset = dialog.getByLabel('Paid from');
      await expect(account).toHaveValue('');
      await expect(offset).toHaveValue('');
      await tap(page, account);
      await account.pressSequentially(GRANT_EXPENSE, { delay: 25 });
      await page.waitForTimeout(900);
      await tap(page, offset);
      await offset.pressSequentially(GRANT_BANK, { delay: 25 });
      await page.waitForTimeout(600);
    });

    await shot('saved', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Save accounts' }));
      await expect(toast.filter({ hasText: 'Grant line accounts saved' })).toBeVisible();
      await expect(dialog).toHaveCount(0);
      expect(state.writes.slice(1)).toEqual([{ what: `PUT ${posting}`, body: JSON.stringify(accountsBody) }]);
      await centre(page, gearRow);
      await expect(badge).toHaveCount(0);
      await expect(missingNote).toHaveCount(0);
      await expect(gearRow.locator('td[data-label="Posts to"]')).toHaveText(GRANT_EXPENSE);
      await expect(gearRow.locator('td[data-label="Paid from"]')).toHaveText(GRANT_BANK);
    });

    await shot('class', async () => {
      await expect(classSelect).toHaveValue('');
      await page.waitForTimeout(1500);
      await choose(page, classSelect, 'program');
      await expect(toast.filter({ hasText: 'Classification saved' })).toBeVisible();
      await expect(classSelect).toHaveValue('program');
      expect(state.writes.slice(2)).toEqual([{ what: `PUT ${posting}`, body: JSON.stringify(classBody) }]);
      await page.waitForTimeout(2500);
    });

    await shot('download', async () => {
      await centre(page, download);
      const saved = page.waitForEvent('download');
      await tap(page, download);
      const file = await saved;
      expect(file.suggestedFilename()).toBe(fileName);
      expect(await readFile(await file.path(), 'utf8')).toBe(expectedFile);
      await expect(toast.filter({ hasText: 'QuickBooks file downloaded' })).toBeVisible();
      await expect(reason).toHaveCount(0);
      await page.waitForTimeout(300);
    });
  });

  // The refused run, the accounts, the class and the second run, and nothing else.
  expect(state.writes).toEqual([
    { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
    { what: `PUT ${posting}`, body: JSON.stringify(accountsBody) },
    { what: `PUT ${posting}`, body: JSON.stringify(classBody) },
    { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
  ]);
  expect(state.files.map((x) => x.name)).toEqual([fileName]);
  expect(state.logs.map((l) => [l.status, l.recordCount])).toEqual([['successful', 2]]);
  // Only last month's two purchases were stamped by this export.
  expect(state.purchases.filter((p) => p.qbExportedAt === f.now.toISOString()).map((p) => p.number)).toEqual([
    `PR-${yr}-0108`,
    `PR-${yr}-0112`,
  ]);
  expect(findLine(GEAR_LINE)?.line).toEqual({
    id: GEAR_LINE,
    name: 'Turnout gear',
    category: 'equipment',
    qbAccountName: GRANT_EXPENSE,
    qbOffsetAccountName: GRANT_BANK,
    functionalClass: 'program',
  });
  expect([...state.unmocked]).toEqual([]);
});
