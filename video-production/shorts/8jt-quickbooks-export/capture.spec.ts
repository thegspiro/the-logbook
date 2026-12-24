import { readFile } from 'node:fs/promises';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8JT — "Exporting to QuickBooks", on a phone, as the Treasurer (Avery
 * Quinn, invented; finance.view and finance.manage).
 *
 * Finance › QuickBooks Export (/finance/settings/quickbooks,
 * QuickBooksExportSettingsPage). Run an export (RunExportSection) opens on
 * last month (previousMonth of the department's today), and Download
 * QuickBooks file sends POST /finance/export/transactions with
 * exportRange(): local midnight on the First day to a millisecond before
 * local midnight after the Last day, and includeExported false.
 *
 * The first run is refused the way _resolve_export_accounts refuses it: one
 * of the period's purchase requests is charged to Turnout Gear, a category
 * with no mapping and no account of its own, so the 400 reads "Set
 * QuickBooks accounts before exporting: 'Turnout Gear' has no account", shown
 * under the button, and no export log is written (the accounts are resolved
 * before _begin_export). The Treasurer then adds Turnout Gear's mapping from
 * its row (ExportMappingDialog, POST /finance/export/mappings with the create
 * payload), the readiness report recomputes it Ready, and the second run
 * produces the file.
 *
 * The stand-in server applies generate_export: purchase requests Paid with a
 * paid_at inside the period, and, with includeExported false, only those no
 * complete export has carried (qb_exported_at null); a refused include of a
 * confirmed import would be 409 LB-FIN-001. The file is the journal-entry
 * CSV (QB_JOURNAL_HEADER, a debit to the category's account and a credit to
 * its paid-from account per payment, dated MM/DD/YYYY in the department's
 * zone, ordered by paid_at), named descriptive_filename("quickbooks-journal",
 * first day, last day, ".csv"). Once the whole file is written the payments
 * are stamped as exported and the log row is successful with the count
 * delivered. Two of the month's payments went out with an earlier export of
 * the first half of the month (complete and marked imported), so this one
 * carries the other three. A payment paid this month is outside the period.
 *
 * Asserted: exactly three writes, in order — the refused run, the mapping and
 * the second run — each with exactly its body; the refusal text; the
 * downloaded file's name and bytes; the history rows; Sent to QuickBooks on a
 * payment of this export; no GET left unmocked. Names, vendors, accounts and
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

interface Category {
  id: string;
  name: string;
  budgetId: string;
  qbAccountName: string | null;
}

const CATEGORIES: Category[] = [
  {
    id: 'c0000000-0000-4000-8000-000000000001',
    name: 'Hose & Appliances',
    budgetId: 'b0000000-0000-4000-8000-000000000001',
    qbAccountName: null,
  },
  {
    id: 'c0000000-0000-4000-8000-000000000002',
    name: 'Station Supplies',
    budgetId: 'b0000000-0000-4000-8000-000000000002',
    qbAccountName: null,
  },
  {
    id: 'c0000000-0000-4000-8000-000000000003',
    name: 'Turnout Gear',
    budgetId: 'b0000000-0000-4000-8000-000000000003',
    qbAccountName: null,
  },
];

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
  id: string;
  number: string;
  title: string;
  vendor: string;
  amount: string;
  categoryId: string;
  paidAt: string;
  createdAt: string;
  approvedAt: string;
  qbExportedAt: string | null;
  /** The export log that carried it, for the reimport check. */
  logId: string | null;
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

const state = {
  mappings: [] as Mapping[],
  purchases: [] as Purchase[],
  logs: [] as Log[],
  writes: [] as string[],
  runs: [] as unknown[],
  creates: [] as unknown[],
  files: [] as { name: string; body: string }[],
  unmocked: new Set<string>(),
};

/** The fixture days, read when the test starts (never at import). */
function fixtures() {
  const today = zoneDay(0);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  // Calendar days of last month and of this one, as zoneDay() builds them.
  const last = (n: number) => new Date(Date.UTC(y, m - 1, n));
  const thisMonth = (n: number) => new Date(Date.UTC(y, m, n));
  const firstDay = last(1);
  const lastDay = new Date(Date.UTC(y, m, 0));
  const year = firstDay.getUTCFullYear();
  const at = (day: Date, h: number, min: number) => zoned(day, h, min).toISOString();
  return {
    today,
    now: zoned(today, 10, 0),
    year,
    firstDay,
    lastDay,
    last,
    thisMonth,
    at,
    stamp: at(last(1), 8, 0),
    fy: {
      id: `fy-${year}`,
      organizationId: ORG,
      name: `FY ${year}`,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
      status: 'active',
      isLocked: false,
      closeDue: false,
      planningStage: null,
      requestDeadline: null,
      requestsOpen: false,
      createdBy: TREASURER.id,
      createdAt: at(last(1), 8, 0),
      updatedAt: at(last(1), 8, 0),
    },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const HOSE = CATEGORIES[0] as Category;
const SUPPLIES = CATEGORIES[1] as Category;
const GEAR = CATEGORIES[2] as Category;
const EARLIER_LOG = 'e0000000-0000-4000-8000-000000000007';
const SHOWN_ID = 'd0000000-0000-4000-8000-000000000041';

function seed(f: Fixtures) {
  const pr = (
    n: number,
    title: string,
    vendor: string,
    amount: string,
    category: Category,
    paid: Date,
    exported: boolean
  ): Purchase => ({
    id: `d0000000-0000-4000-8000-0000000000${String(n)}`,
    number: `PR-${String(f.year)}-00${String(n)}`,
    title,
    vendor,
    amount,
    categoryId: category.id,
    paidAt: f.at(paid, 14, 30),
    createdAt: f.at(new Date(paid.getTime() - 9 * 86_400_000), 9, 15),
    approvedAt: f.at(new Date(paid.getTime() - 7 * 86_400_000), 16, 40),
    qbExportedAt: exported ? f.at(f.last(17), 15, 20) : null,
    logId: exported ? EARLIER_LOG : null,
  });
  state.purchases = [
    pr(31, 'Hose couplings and gaskets', 'Example Fire Hose Supply', '1240.00', HOSE, f.last(6), true),
    pr(34, 'Station cleaning supplies', 'Example Janitorial Co.', '186.40', SUPPLIES, f.last(12), true),
    pr(39, 'Turnout gear repairs', 'Example Gear Care', '642.00', GEAR, f.last(19), false),
    pr(41, 'Two 1¾-inch nozzles', 'Example Nozzle Works', '918.00', HOSE, f.last(24), false),
    pr(43, 'Hand soap and paper towels', 'Example Janitorial Co.', '94.75', SUPPLIES, f.last(27), false),
    // Paid this month, so outside last month's file.
    pr(47, 'Boot dryer rack', 'Example Station Outfitters', '310.00', GEAR, f.thisMonth(1), false),
  ];
  state.mappings = [
    {
      id: 'a0000000-0000-4000-8000-000000000001',
      organizationId: ORG,
      internalCategory: HOSE.name,
      qbAccountName: 'Equipment:Hose & Appliances',
      qbAccountNumber: null,
      qbOffsetAccountName: OFFSET,
      mappingType: 'expense',
      createdAt: f.stamp,
      updatedAt: f.stamp,
    },
    {
      id: 'a0000000-0000-4000-8000-000000000002',
      organizationId: ORG,
      internalCategory: SUPPLIES.name,
      qbAccountName: 'Supplies:Station',
      qbAccountNumber: null,
      qbOffsetAccountName: OFFSET,
      mappingType: 'expense',
      createdAt: f.stamp,
      updatedAt: f.stamp,
    },
  ];
  state.logs = [
    {
      id: EARLIER_LOG,
      organizationId: ORG,
      exportType: 'transactions',
      dateRangeStart: zoned(f.firstDay, 0, 0).toISOString(),
      dateRangeEnd: new Date(zoned(f.last(16), 0, 0).getTime() - 1).toISOString(),
      recordCount: 2,
      fileFormat: 'csv',
      exportedBy: TREASURER.id,
      exportedByName: TREASURER.full_name,
      exportedAt: f.at(f.last(17), 15, 20),
      status: 'successful',
      errorMessage: null,
      completedAt: f.at(f.last(17), 15, 20),
      importedAt: f.at(f.last(18), 9, 5),
      importedBy: TREASURER.id,
      importedByName: TREASURER.full_name,
    },
  ];
}

// _QB_NAME_REQUIRED_PREFIXES: lines QuickBooks cannot import without a name.
const needsName = (account: string) =>
  ['accounts payable', 'accounts receivable'].some((p) =>
    (account.split(':', 1)[0] ?? '').trim().toLowerCase().startsWith(p)
  );

/** _resolve_category_accounts for a top-level category, with no chart uploaded. */
function accountsOf(c: Category) {
  const matches = state.mappings.filter((m) => m.internalCategory.trim().toLowerCase() === c.name.toLowerCase());
  if (matches.length > 1) return { account: '', offset: '', source: null, problem: 'duplicate_mappings', matches };
  const mapping = matches[0];
  let account = (c.qbAccountName ?? '').trim();
  let source: string | null = account ? 'category' : null;
  if (!account && mapping) {
    account = mapping.qbAccountName.trim();
    source = account ? 'mapping' : null;
  }
  const offset = (mapping?.qbOffsetAccountName ?? '').trim();
  const problem = !account
    ? 'no_account'
    : !offset
      ? 'no_offset'
      : needsName(account) || needsName(offset)
        ? 'payable_receivable'
        : null;
  return { account, offset, source, problem, matches };
}

function readiness() {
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
        accountsNotInChart: [],
        mappingIds: a.matches.map((m) => m.id),
      };
    }),
    unmatchedMappingIds: state.mappings
      .filter((m) => !CATEGORIES.some((c) => c.name.toLowerCase() === m.internalCategory.trim().toLowerCase()))
      .map((m) => m.id),
    dues: { enabled: false, defaultIncomeAccount: null, defaultDepositAccount: null, schedules: [] },
    advances: {
      status: 'ready',
      advancesAccount: 'Member Advances',
      cashAccount: OFFSET,
      accountsNotInChart: [],
    },
    chartUploaded: false,
  };
}

type Outcome = { status: number; body: unknown; headers?: Record<string, string>; text?: string };

const PROBLEM_TEXT: Record<string, string> = {
  no_account: 'has no account',
  no_offset: 'has no offset account',
  payable_receivable: 'posts to Accounts Payable or Receivable',
};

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

/** ExportRequest, then FinanceService.generate_export over purchase requests. */
function runExport(f: Fixtures, body: Record<string, unknown>): Outcome {
  const known = ['dateRangeStart', 'dateRangeEnd', 'fileFormat', 'includeExported', 'confirmReimport'];
  if (Object.keys(body).some((k) => !known.includes(k))) {
    return { status: 422, body: { detail: [{ loc: ['body'], msg: 'Extra inputs are not permitted' }] } };
  }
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
  const rows = state.purchases
    .filter((p) => {
      const paid = Date.parse(p.paidAt);
      return paid >= start && paid <= end && (includeExported || p.qbExportedAt === null);
    })
    .sort((a, b) => Date.parse(a.paidAt) - Date.parse(b.paidAt) || a.id.localeCompare(b.id));
  if (includeExported && body.confirmReimport !== true) {
    const imported = rows.filter((p) => state.logs.some((l) => l.id === p.logId && l.importedAt)).length;
    if (imported) {
      return {
        status: 409,
        body: {
          // ReimportConfirmationRequired's message and error body.
          detail:
            `${String(imported)} ${imported === 1 ? 'payment' : 'payments'} in this period went out in a file ` +
            'already confirmed as imported into QuickBooks. Importing them again posts them twice unless you ' +
            'delete those entries in QuickBooks first.',
          code: 'LB-FIN-001',
        },
      };
    }
  }
  // Resolved before the log row, so a refusal leaves no export behind.
  const problems = new Map<string, string>();
  for (const p of rows) {
    const c = CATEGORIES.find((x) => x.id === p.categoryId);
    if (!c) continue;
    const a = accountsOf(c);
    if (a.problem === 'duplicate_mappings')
      problems.set(c.name, `'${c.name}' has ${String(a.matches.length)} mappings`);
    else if (a.problem) problems.set(c.name, `'${c.name}' ${PROBLEM_TEXT[a.problem] ?? a.problem}`);
  }
  if (problems.size) {
    const issues = [...problems.keys()].sort().map((k) => problems.get(k) ?? '');
    let message = `Set QuickBooks accounts before exporting: ${issues.slice(0, 3).join('; ')}`;
    if (issues.length > 3) message += `; and ${String(issues.length - 3)} more`;
    return { status: 400, body: { detail: message } };
  }
  const exportedAt = f.now.toISOString();
  const log: Log = {
    id: 'e0000000-0000-4000-8000-000000000012',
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
  for (const p of rows) {
    const c = CATEGORIES.find((x) => x.id === p.categoryId) as Category;
    const { account, offset } = accountsOf(c);
    const day = journalDate(p.paidAt);
    text += csvLine([p.number, day, p.title, account, p.amount, '', p.vendor]);
    text += csvLine([p.number, day, p.title, offset, '', p.amount, p.vendor]);
  }
  // The whole file is written, so its payments are stamped and the log completes.
  for (const p of rows) {
    p.qbExportedAt = exportedAt;
    p.logId = log.id;
  }
  log.status = 'successful';
  log.recordCount = rows.length;
  log.completedAt = exportedAt;
  const name = `quickbooks-journal_${localDay(log.dateRangeStart)}_${localDay(log.dateRangeEnd)}.csv`;
  return {
    status: 200,
    body: null,
    text,
    headers: { 'Content-Disposition': `attachment; filename="${name}"` },
  };
}

/** ExportMappingCreate, then create_export_mapping. */
function createMapping(f: Fixtures, body: Record<string, unknown>): Outcome {
  const text = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : null);
  const category = text('internalCategory');
  const account = text('qbAccountName');
  const offset = text('qbOffsetAccountName');
  const number = text('qbAccountNumber');
  const type = text('mappingType');
  if (!category || category.length > 200) {
    return {
      status: 422,
      body: { detail: [{ loc: ['body', 'internal_category'], msg: 'String should have 1 to 200 characters' }] },
    };
  }
  if (!account || account.length > 200) {
    return {
      status: 422,
      body: { detail: [{ loc: ['body', 'qb_account_name'], msg: 'String should have 1 to 200 characters' }] },
    };
  }
  if (!type || !['expense', 'income', 'asset'].includes(type)) {
    return { status: 422, body: { detail: [{ loc: ['body', 'mapping_type'], msg: 'Invalid mapping_type' }] } };
  }
  if ([account, offset].some((a) => a && needsName(a))) {
    return { status: 400, body: { detail: "Accounts Payable and Accounts Receivable can't be used" } };
  }
  if ([account, offset].some((a) => a && /^[=+\-@\t\r]/.test(a))) {
    return { status: 400, body: { detail: 'An account name cannot start with =, +, - or @' } };
  }
  const mapping: Mapping = {
    id: 'a0000000-0000-4000-8000-000000000003',
    organizationId: ORG,
    internalCategory: category,
    qbAccountName: account,
    qbAccountNumber: number,
    qbOffsetAccountName: offset,
    mappingType: type,
    createdAt: f.now.toISOString(),
    updatedAt: f.now.toISOString(),
  };
  state.mappings.push(mapping);
  return { status: 201, body: mapping };
}

/** PurchaseRequestResponse for a paid request, as the detail endpoint answers. */
function requestRow(f: Fixtures, p: Purchase) {
  const c = CATEGORIES.find((x) => x.id === p.categoryId) as Category;
  return {
    id: p.id,
    organizationId: ORG,
    requestNumber: p.number,
    fiscalYearId: f.fy.id,
    budgetId: c.budgetId,
    functionalClass: null,
    effectiveFunctionalClass: 'program',
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    fundShortfall: null,
    grantWarnings: [],
    coverBudgetId: null,
    coverBudgetName: null,
    grantPortion: null,
    coverPortion: null,
    coverApproval: null,
    requestedBy: 'u-jpike',
    title: p.title,
    description: null,
    vendor: p.vendor,
    estimatedAmount: p.amount,
    actualAmount: p.amount,
    paidDifference: null,
    status: 'paid',
    priority: 'medium',
    approvedBy: 'u-cmorrow',
    approvedAt: p.approvedAt,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    approveRefusal: null,
    denialReason: null,
    orderedAt: null,
    receivedAt: null,
    paidAt: p.paidAt,
    qbExportedAt: p.qbExportedAt,
    notes: null,
    receiptUrl: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    apparatusId: null,
    facilityId: null,
    reimbursementReportId: null,
    reimbursementReportNumber: null,
    reimbursementReportStatus: null,
    createdAt: p.createdAt,
    updatedAt: p.qbExportedAt ?? p.paidAt,
    approvalSteps: [
      {
        id: `sr-${p.id}`,
        chainId: 'ch-small-purchases',
        stepId: 'st-captain-review',
        entityType: 'purchase_request',
        entityId: p.id,
        status: 'approved',
        assignedTo: null,
        actedBy: 'u-cmorrow',
        actedAt: p.approvedAt,
        notes: null,
        stepName: 'Captain review',
        stepOrder: 1,
        createdAt: p.createdAt,
        assigneeLabel: 'Captain position',
        canAct: false,
        requiresOverride: false,
      },
    ],
  };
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
    async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return json(route, state.mappings);
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.creates.push(body);
        const out = createMapping(f, body);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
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
      const body = req.postDataJSON() as Record<string, unknown>;
      state.runs.push(body);
      const out = runExport(f, body);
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

  // The payment page.
  await page.route('**/api/v1/finance/settings', (route) =>
    json(route, {
      dualApprovalThreshold: null,
      dualApprovalThresholds: [],
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'off',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      mileageRate: null,
      advanceReturnMethod: 'fixed_date',
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  await page.route('**/api/v1/finance/grant-lines', (route) => json(route, []));
  await page.route('**/api/v1/finance/fiscal-years', (route) => json(route, [f.fy]));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/budget-categories',
    (route) =>
      json(
        route,
        CATEGORIES.map((c, i) => ({
          id: c.id,
          organizationId: ORG,
          name: c.name,
          description: null,
          parentCategoryId: null,
          sortOrder: i,
          isActive: true,
          qbAccountName: c.qbAccountName,
          ownerPositionId: 'pos-captain',
          ownerPositionName: 'Captain',
          functionalClass: 'program',
          chargeAccess: null,
          effectiveChargeAccess: 'open',
          chargeAccessInheritedFrom: null,
          chargePositionIds: [],
          path: [c.name],
          inactiveThrough: null,
          createdAt: f.stamp,
          updatedAt: f.stamp,
        }))
      )
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance/purchase-requests/'),
    (route) => {
      const req = route.request();
      const id = new URL(req.url()).pathname.slice('/api/v1/finance/purchase-requests/'.length);
      if (req.method() !== 'GET' || id.includes('/')) return route.fallback();
      const p = state.purchases.find((x) => x.id === id);
      return p ? json(route, requestRow(f, p)) : json(route, { detail: 'Purchase request not found' }, 404);
    }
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

test('capture 8jt-quickbooks-export', async ({ page }) => {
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
  const shown = state.purchases.find((p) => p.id === SHOWN_ID);
  if (!shown) throw new Error('no payment to show');
  const firstKey = f.firstDay.toISOString().slice(0, 10);
  const lastKey = f.lastDay.toISOString().slice(0, 10);
  const nextMonth = new Date(Date.UTC(f.lastDay.getUTCFullYear(), f.lastDay.getUTCMonth() + 1, 1));
  // exportRange: local midnight on the first day, to a millisecond before
  // local midnight after the last.
  const runBody = {
    dateRangeStart: zoned(f.firstDay, 0, 0).toISOString(),
    dateRangeEnd: new Date(zoned(nextMonth, 0, 0).getTime() - 1).toISOString(),
    includeExported: false,
  };
  const mappingBody = {
    internalCategory: GEAR.name,
    qbAccountName: 'Equipment:Turnout Gear',
    qbOffsetAccountName: OFFSET,
    mappingType: 'expense',
  };
  const fileName = `quickbooks-journal_${firstKey}_${lastKey}.csv`;
  const refusal = "Set QuickBooks accounts before exporting: 'Turnout Gear' has no account";

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const runSection = main.locator('section[aria-labelledby="run-export-heading"]');
  const historySection = main.locator('section[aria-labelledby="export-history-heading"]');
  const readinessSection = main.locator('section[aria-labelledby="readiness-heading"]');
  const download = runSection.getByRole('button', { name: 'Download QuickBooks file' });
  const firstDay = runSection.getByLabel('First day', { exact: true });
  const lastDay = runSection.getByLabel('Last day', { exact: true });
  const reason = runSection.getByRole('alert');
  const gearRow = readinessSection.getByRole('row').filter({ hasText: GEAR.name });
  const dialog = page.getByRole('dialog', { name: 'Add QuickBooks mapping' });
  const historyRows = historySection.locator('tbody tr');
  const cell = (row: number, label: string) => historyRows.nth(row).locator(`td[data-label="${label}"]`);

  // Off camera, the payment page once, so the dev server has built its code
  // before the shots reach it; then the export page.
  await page.goto(`/finance/purchase-requests/${SHOWN_ID}`);
  await main.getByRole('heading', { name: shown.title, level: 1 }).waitFor();
  await page.goto('/finance/settings/quickbooks');
  await main.getByRole('heading', { name: 'QuickBooks Export', level: 1 }).waitFor();
  await historyRows.first().waitFor();
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8jt-quickbooks-export', async (shot) => {
    await shot('hook', async () => {
      await expect(
        main.getByText(
          '1 budget category needs its accounts fixed. An export that includes its spending is refused until it is.',
          { exact: true }
        )
      ).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('period', async () => {
      await expect(firstDay).toHaveValue(firstKey);
      await expect(lastDay).toHaveValue(lastKey);
      await expect(
        runSection.getByRole('checkbox', { name: 'Include payments already sent to QuickBooks' })
      ).not.toBeChecked();
      await centre(page, runSection.getByRole('heading', { name: 'Run an export' }));
      await page.waitForTimeout(800);
      await centre(page, firstDay);
      await page.waitForTimeout(1000);
    });

    await shot('blocked', async () => {
      await tap(page, download);
      await expect(reason).toHaveText(refusal);
      expect(state.runs).toEqual([runBody]);
      expect(state.logs).toHaveLength(1);
      await centre(page, reason);
      await page.waitForTimeout(1000);
    });

    await shot('fix', async () => {
      await expect(gearRow.getByText('No account', { exact: true })).toBeVisible();
      // The row's status and its button together, so Ready shows in the same
      // place once the dialog closes.
      await centre(page, gearRow.locator('td[data-label="Status"]'));
      await tap(page, readinessSection.getByRole('button', { name: `Add a mapping for ${GEAR.name}` }));
      await dialog.waitFor();
      await expect(dialog.getByLabel('Budget category')).toHaveValue(GEAR.name);
      const account = dialog.getByLabel('QuickBooks account');
      await tap(page, account);
      await account.pressSequentially(mappingBody.qbAccountName, { delay: 15 });
      const paidFrom = dialog.getByLabel('Paid from account');
      await tap(page, paidFrom);
      await paidFrom.pressSequentially(OFFSET, { delay: 15 });
      await tap(page, dialog.getByRole('button', { name: 'Add mapping', exact: true }));
      await expect(toast.filter({ hasText: 'Mapping added' })).toBeVisible();
      expect(state.creates).toEqual([mappingBody]);
      await expect(gearRow.getByText('Ready', { exact: true })).toBeVisible();
      await expect(gearRow).toContainText('Equipment:Turnout Gear');
      await expect(
        main.getByText('Every budget category has both accounts. Exports can post all of them.', { exact: true })
      ).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('download', async () => {
      await centre(page, download);
      await page.waitForTimeout(500);
      const saved = page.waitForEvent('download');
      await tap(page, download);
      const file = await saved;
      expect(file.suggestedFilename()).toBe(fileName);
      const path = await file.path();
      expect(await readFile(path, 'utf8')).toBe(state.files[0]?.body);
      await expect(toast.filter({ hasText: 'QuickBooks file downloaded' })).toBeVisible();
      await expect(reason).toHaveCount(0);
      await page.waitForTimeout(1200);
    });

    await shot('history', async () => {
      await expect(historyRows).toHaveCount(2);
      await expect(cell(0, 'Transactions')).toHaveText('3');
      await expect(cell(0, 'Status')).toHaveText('Complete');
      await expect(cell(0, 'By')).toHaveText(TREASURER.full_name);
      await expect(cell(0, 'In QuickBooks')).toHaveText('Mark as imported');
      await centre(page, historyRows.nth(0));
      await page.waitForTimeout(1200);
    });

    await shot('once', async () => {
      await expect(cell(1, 'Transactions')).toHaveText('2');
      await expect(cell(1, 'Status')).toHaveText('Complete');
      await expect(cell(1, 'In QuickBooks')).toContainText('Imported');
      await centre(page, historyRows.nth(1));
      await page.waitForTimeout(1200);
    });

    await shot('sent', async () => {
      await goInApp(page, `/finance/purchase-requests/${SHOWN_ID}`);
      await main.getByRole('heading', { name: shown.title, level: 1 }).waitFor();
      const label = main.getByText('Sent to QuickBooks', { exact: true });
      // formatDateTime: the long date and time, in the department's zone.
      const stamped = new Date(f.now).toLocaleString('en-US', {
        timeZone: ZONE,
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
      const value = (await label.locator('xpath=following-sibling::p[1]').textContent()) ?? '';
      const plain = (t: string) => t.replace(/[\u202f\u00a0]/g, ' ');
      expect(plain(value)).toBe(plain(stamped));
      await centre(page, label);
      await page.waitForTimeout(1500);
    });
  });

  // The refused run, the mapping and the second run, and nothing else.
  expect(state.writes).toEqual([
    'POST /api/v1/finance/export/transactions',
    'POST /api/v1/finance/export/mappings',
    'POST /api/v1/finance/export/transactions',
  ]);
  expect(state.runs).toEqual([runBody, runBody]);
  expect(state.creates).toEqual([mappingBody]);
  expect(state.files.map((x) => x.name)).toEqual([fileName]);
  // This month's payment stayed out; the earlier two kept their first stamp.
  expect(state.purchases.filter((p) => p.qbExportedAt === f.now.toISOString()).map((p) => p.number)).toEqual([
    `PR-${String(f.year)}-0039`,
    `PR-${String(f.year)}-0041`,
    `PR-${String(f.year)}-0043`,
  ]);
  expect(state.files[0]?.body.split('\r\n').filter(Boolean)).toHaveLength(7);
  expect([...state.unmocked]).toEqual([]);
});
