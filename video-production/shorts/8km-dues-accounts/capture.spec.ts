import { readFile } from 'node:fs/promises';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8KM — "Sending Dues Payments to QuickBooks", on a phone, as the
 * Treasurer (Avery Quinn, invented; finance.view and finance.manage).
 *
 * Finance › QuickBooks Export (/finance/settings/quickbooks,
 * QuickBooksExportSettingsPage). Dues (DuesExportSection) shows
 * readiness.dues: no default accounts and no schedule naming one, so
 * enabled is false and the section says "Dues are not exported yet. They
 * will be once you set an account here or on a schedule." —
 * FinanceService._dues_accounts, whose enabled flag keeps dues out of
 * generate_export until an account is named anywhere.
 *
 * Finance › Dues (DuesManagementPage): select Fines, Edit schedule
 * (DuesScheduleDialog), type Fines Income into Income account in its
 * QuickBooks part and leave Deposited to blank. Save schedule sends one PUT
 * /finance/dues-schedules/{id} with every field the form owns (the update
 * path's blankToNull: qbDepositAccount null); the stand-in server applies
 * DuesScheduleUpdate (_strip_or_none on the two accounts) and
 * update_dues_schedule's _refuse_unusable_accounts.
 *
 * Back on QuickBooks Export the Dues table now reads Fines: Fines Income,
 * "Set on the schedule", deposited to None, No deposit account; the annual
 * schedule: No income account. Last month holds three annual-dues payments
 * and one fine, so Download QuickBooks file (RunExportSection, POST
 * /finance/export/transactions with exportRange()) is refused the way
 * generate_export refuses it: each schedule with payments in the period that
 * is not ready adds "dues '<name>' has no income account" (or "… no deposit
 * account") to _resolve_export_accounts' "Set QuickBooks accounts before
 * exporting: " message, before any export log is written.
 *
 * Save under Dues sends PUT /finance/export/dues-accounts with both keys
 * (DuesDefaultAccountsUpdate: both required, blank or null clears one); the
 * stand-in applies set_dues_default_accounts and answers _dues_accounts:
 * both Ready, Fines keeping its own income account and taking the default
 * deposit account. The second run builds the file as generate_export does:
 * per payment, in received order, Journal No DUES-<first eight of its id>,
 * memo "Dues: <schedule>", the deposit account debited and the income
 * account credited, the description "<member> (<method>, <reference>)".
 *
 * Asserted: exactly four writes, in order — the schedule, the refused run,
 * the defaults and the second run — each with exactly its body; the refusal
 * text and no export log for it; the downloaded file's name and bytes; only
 * the four payments stamped; no GET left unmocked. Names, accounts and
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
const DUES_INCOME = 'Dues Income';
const FINES_INCOME = 'Fines Income';
const ANNUAL_ID = 'sched-annual-0002';
const FINES_ID = 'sched-fines-0001';
const BASE = '/api/v1/finance/dues-schedules';
const FREQUENCIES = ['annual', 'semi_annual', 'quarterly', 'monthly'];
const MAX_MONEY = 9999999999.99;
const INT32_MAX = 2147483647;
/** DuesSchedule's NOT NULL columns: apply_updates refuses a null for these. */
const REQUIRED = ['name', 'amount', 'frequency', 'dueDate', 'gracePeriodDays', 'isActive'];
/** DuesScheduleUpdate's fields, by their camelCase aliases. */
const UPDATE_FIELDS = [
  ...REQUIRED,
  'lateFeeAmount',
  'fiscalYearId',
  'appliesToMembershipTypes',
  'notes',
  'qbIncomeAccount',
  'qbDepositAccount',
];

type Wire = Record<string, unknown>;

interface MemberDues {
  id: string;
  scheduleId: string;
  userId: string;
  memberName: string;
  amount: string;
  paid: boolean;
}

interface Payment {
  id: string;
  duesId: string;
  amount: string;
  method: string | null;
  reference: string | null;
  receivedAt: string;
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

const state = {
  /** The department's settings: qb_dues_income_account, qb_dues_deposit_account. */
  defaultIncome: '',
  defaultDeposit: '',
  schedules: [] as Wire[],
  dues: [] as MemberDues[],
  payments: [] as Payment[],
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
  const at = (day: Date, h: number, min: number) => zoned(day, h, min).toISOString();
  const midnight = (yy: number, month: number, day: number) =>
    zoned(new Date(Date.UTC(yy, month - 1, day)), 0, 0).toISOString();
  return {
    today,
    now: zoned(today, 10, 0),
    firstDay,
    lastDay,
    last,
    at,
    midnight,
    created: zoned(zoneDay(-200), 9, 0).toISOString(),
    nextYear: y + 1,
  };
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
  const schedule = (over: Wire): Wire => ({
    organizationId: ORG,
    gracePeriodDays: 30,
    lateFeeAmount: null,
    fiscalYearId: null,
    appliesToMembershipTypes: null,
    termsEffectiveAt: f.created,
    isActive: true,
    notes: null,
    qbIncomeAccount: null,
    qbDepositAccount: null,
    createdBy: TREASURER.id,
    createdAt: f.created,
    updatedAt: f.created,
    ...over,
  });
  state.schedules = [
    schedule({
      id: ANNUAL_ID,
      name: `${String(f.nextYear)} Annual Dues`,
      amount: '120.00',
      frequency: 'annual',
      dueDate: f.midnight(f.nextYear, 1, 31),
    }),
    schedule({
      id: FINES_ID,
      name: 'Fines',
      amount: '10.00',
      frequency: 'monthly',
      dueDate: zoned(f.lastDay, 0, 0).toISOString(),
      notes: 'Missed duty nights and late equipment returns.',
    }),
  ];
  const dues = (id: string, scheduleId: string, userId: string, memberName: string, amount: string, paid = true) => ({
    id,
    scheduleId,
    userId,
    memberName,
    amount,
    paid,
  });
  state.dues = [
    dues('dues-a-0001', ANNUAL_ID, 'user-cmorgan', 'Casey Morgan', '120.00'),
    dues('dues-a-0002', ANNUAL_ID, 'user-rpatel', 'Riya Patel', '120.00'),
    dues('dues-a-0003', ANNUAL_ID, 'user-tbrooks', 'Taylor Brooks', '120.00'),
    dues('dues-a-0004', ANNUAL_ID, 'user-swhitlock', 'Sam Whitlock', '120.00', false),
    dues('dues-f-0001', FINES_ID, 'user-jellery', 'Jordan Ellery', '10.00'),
    dues('dues-f-0002', FINES_ID, 'user-rokafor', 'Riley Okafor', '10.00', false),
  ];
  const payment = (id: string, duesId: string, amount: string, method: string, ref: string | null, at: string) => ({
    id,
    duesId,
    amount,
    method,
    reference: ref,
    receivedAt: at,
    qbExportedAt: null,
  });
  state.payments = [
    payment('d0e50001-0000-4000-8000-000000000000', 'dues-a-0001', '120.00', 'check', '1042', f.at(f.last(6), 18, 30)),
    payment('d0e50002-0000-4000-8000-000000000000', 'dues-f-0001', '10.00', 'cash', null, f.at(f.last(12), 19, 45)),
    payment('d0e50003-0000-4000-8000-000000000000', 'dues-a-0002', '120.00', 'card', null, f.at(f.last(14), 9, 10)),
    payment(
      'd0e50004-0000-4000-8000-000000000000',
      'dues-a-0003',
      '120.00',
      'bank_transfer',
      'TRF-0000',
      f.at(f.last(19), 11, 5)
    ),
  ];
  state.logs = [];
}

type Outcome = { status: number; body: unknown; headers?: Record<string, string>; text?: string };

const money = (n: number) => n.toFixed(2);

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

const PAYABLE_REFUSAL =
  "Accounts Payable and Accounts Receivable can't be used: QuickBooks needs a customer or vendor on those " +
  "journal lines, which the export doesn't carry. Use the bank or card account the money is paid from, and " +
  'an expense account for the category.';
const UNSAFE_REFUSAL =
  "An account name can't start with =, +, - or @: the export escapes those so spreadsheets don't run them " +
  'as formulas, and QuickBooks would then not recognize the account. Rename it in QuickBooks and here.';

/** _refuse_unusable_accounts, as a 400's detail, or null. */
function unusable(...accounts: string[]): string | null {
  if (accounts.some(needsQbName)) return PAYABLE_REFUSAL;
  if (accounts.some(unsafeName)) return UNSAFE_REFUSAL;
  return null;
}

/** FinanceService._dues_accounts (no chart uploaded). */
function duesReadiness() {
  const schedules = [...state.schedules]
    .sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)))
    .map((s) => {
      const ownIncome = String(s.qbIncomeAccount ?? '').trim();
      const ownDeposit = String(s.qbDepositAccount ?? '').trim();
      const income = ownIncome || state.defaultIncome;
      const deposit = ownDeposit || state.defaultDeposit;
      const status = !income
        ? 'no_income'
        : !deposit
          ? 'no_deposit'
          : needsQbName(income) || needsQbName(deposit)
            ? 'payable_receivable'
            : unsafeName(income) || unsafeName(deposit)
              ? 'unsafe_account_name'
              : 'ready';
      return {
        scheduleId: s.id,
        name: s.name,
        isActive: s.isActive,
        status,
        incomeAccount: income || null,
        incomeSource: ownIncome ? 'schedule' : income ? 'default' : null,
        depositAccount: deposit || null,
        depositSource: ownDeposit ? 'schedule' : deposit ? 'default' : null,
        accountsNotInChart: [] as string[],
      };
    });
  const enabled = Boolean(
    state.defaultIncome ||
    state.defaultDeposit ||
    schedules.some((r) => r.incomeSource === 'schedule' || r.depositSource === 'schedule')
  );
  return {
    enabled,
    defaultIncomeAccount: state.defaultIncome || null,
    defaultDepositAccount: state.defaultDeposit || null,
    schedules,
  };
}

/** DuesDefaultAccountsUpdate, then set_dues_default_accounts. */
function setDefaults(body: Record<string, unknown>): Outcome {
  const keys = ['incomeAccount', 'depositAccount'];
  const missing = keys.filter((k) => !(k in body));
  if (missing.length) {
    return {
      status: 422,
      body: { detail: missing.map((k) => ({ loc: ['body', k], msg: 'Field required', type: 'missing' })) },
    };
  }
  const values: string[] = [];
  for (const k of keys) {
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
  const refusal = unusable(...values);
  if (refusal) return { status: 400, body: { detail: refusal } };
  state.defaultIncome = values[0] ?? '';
  state.defaultDeposit = values[1] ?? '';
  return { status: 200, body: duesReadiness() };
}

const invalid = (field: string, msg: string) => ({ detail: [{ loc: ['body', field], msg, type: 'value_error' }] });
const isMoney = (text: string) => /^\d+(\.\d{1,2})?$/.test(text) && Number(text) <= MAX_MONEY;

/** DuesScheduleUpdate, then FinanceService.update_dues_schedule. */
function updateSchedule(f: Fixtures, id: string, body: Record<string, unknown>): Outcome {
  const schedule = state.schedules.find((s) => s.id === id && s.organizationId === ORG);
  if (!schedule) return { status: 400, body: { detail: 'Dues schedule not found' } };
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);
  for (const k of Object.keys(body)) {
    if (!UPDATE_FIELDS.includes(k)) return { status: 422, body: invalid(k, 'Extra inputs are not permitted') };
  }
  for (const k of REQUIRED) {
    if (has(k) && body[k] === null) return { status: 400, body: { detail: `Field '${k}' cannot be cleared` } };
  }
  const next: Wire = { ...schedule };
  if (has('name')) {
    const name = typeof body.name === 'string' ? body.name : '';
    if (name.length < 1 || name.length > 200) return { status: 422, body: invalid('name', 'Invalid name') };
    next.name = name;
  }
  if (has('amount')) {
    const text = String(body.amount);
    if (!isMoney(text) || !(Number(text) > 0)) {
      return { status: 422, body: invalid('amount', 'Input should be greater than 0') };
    }
    next.amount = money(Number(text));
  }
  if (has('frequency')) {
    if (!FREQUENCIES.includes(String(body.frequency))) {
      return { status: 422, body: invalid('frequency', 'Invalid frequency') };
    }
    next.frequency = body.frequency;
  }
  if (has('dueDate')) {
    const text = typeof body.dueDate === 'string' ? body.dueDate : '';
    if (Number.isNaN(Date.parse(text))) return { status: 422, body: invalid('due_date', 'Invalid datetime') };
    next.dueDate = new Date(text).toISOString();
  }
  if (has('gracePeriodDays')) {
    const g = body.gracePeriodDays;
    if (typeof g !== 'number' || !Number.isInteger(g) || g < 0 || g > INT32_MAX) {
      return { status: 422, body: invalid('grace_period_days', 'Input should be greater than or equal to 0') };
    }
    next.gracePeriodDays = g;
  }
  if (has('lateFeeAmount')) {
    const fee = body.lateFeeAmount;
    if (fee !== null && !isMoney(String(fee))) {
      return { status: 422, body: invalid('late_fee_amount', 'Input should be greater than or equal to 0') };
    }
    next.lateFeeAmount = fee === null ? null : money(Number(fee));
  }
  if (has('isActive')) {
    if (typeof body.isActive !== 'boolean') {
      return { status: 422, body: invalid('is_active', 'Input should be a valid boolean') };
    }
    next.isActive = body.isActive;
  }
  for (const k of ['notes', 'qbIncomeAccount', 'qbDepositAccount']) {
    if (!has(k)) continue;
    const v = body[k];
    if (v !== null && typeof v !== 'string') return { status: 422, body: invalid(k, 'Input should be a valid string') };
    if (k !== 'notes' && typeof v === 'string' && v.length > 200) {
      return { status: 422, body: invalid(k, 'String should have at most 200 characters') };
    }
    // _strip_or_none on the two account names.
    next[k] = k === 'notes' ? v : typeof v === 'string' && v.trim() ? v.trim() : null;
  }
  // _refuse_unusable_accounts, on what the request names.
  const refusal = unusable(String(next.qbIncomeAccount ?? ''), String(next.qbDepositAccount ?? ''));
  if (refusal && (has('qbIncomeAccount') || has('qbDepositAccount'))) return { status: 400, body: { detail: refusal } };
  if (has('fiscalYearId')) {
    // No fiscal years in this short: only None is offered, and kept.
    if (body.fiscalYearId !== null) return { status: 400, body: { detail: 'Fiscal year not found' } };
    next.fiscalYearId = null;
  }
  if (has('appliesToMembershipTypes')) {
    const raw = body.appliesToMembershipTypes;
    const types = Array.isArray(raw) ? [...new Set(raw.map((t) => String(t).trim()).filter(Boolean))] : [];
    next.appliesToMembershipTypes = types.length > 0 ? types : null;
  }
  next.termsEffectiveAt = schedule.termsEffectiveAt ?? f.now.toISOString();
  next.updatedAt = f.now.toISOString();
  Object.assign(schedule, next);
  return { status: 200, body: schedule };
}

const DUES_ISSUES: Record<string, string> = {
  no_income: 'has no income account',
  no_deposit: 'has no deposit account',
  unsafe_account_name: 'has an account starting with =, +, - or @',
  payable_receivable: 'posts to Accounts Payable or Receivable',
};

/** ExportRequest, then FinanceService.generate_export over the dues payments. */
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
  const setup = duesReadiness();
  // Dues stay out of the export until an account is named anywhere.
  const payments = setup.enabled
    ? state.payments
        .filter((p) => {
          const t = Date.parse(p.receivedAt);
          return t >= start && t <= end && (includeExported || p.qbExportedAt === null);
        })
        .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt) || a.id.localeCompare(b.id))
    : [];
  // Nothing in this short was ever confirmed as imported, so the reimport
  // check (409 LB-FIN-001) has nothing to count.
  const scheduleOf = (p: Payment) => state.dues.find((d) => d.id === p.duesId)?.scheduleId ?? '';
  const exported = new Set(payments.map(scheduleOf));
  const accounts = new Map<string, [string, string]>();
  const issues: string[] = [];
  for (const row of setup.schedules) {
    if (!exported.has(String(row.scheduleId))) continue;
    if (row.status === 'ready')
      accounts.set(String(row.scheduleId), [row.depositAccount ?? '', row.incomeAccount ?? '']);
    else issues.push(`dues '${String(row.name)}' ${DUES_ISSUES[row.status] ?? ''}`);
  }
  // Resolved before the log row, so a refusal leaves no export behind.
  if (issues.length) {
    return { status: 400, body: { detail: `Set QuickBooks accounts before exporting: ${issues.join('; ')}` } };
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
  for (const p of payments) {
    const dues = state.dues.find((d) => d.id === p.duesId) as MemberDues;
    const schedule = state.schedules.find((s) => s.id === dues.scheduleId) as Wire;
    const [deposit, income] = accounts.get(dues.scheduleId) ?? ['', ''];
    const how = [p.method, p.reference].filter(Boolean).join(', ');
    const who = how ? `${dues.memberName} (${how})` : dues.memberName;
    const number = `DUES-${p.id.slice(0, 8)}`;
    const day = journalDate(p.receivedAt);
    const memo = `Dues: ${String(schedule.name)}`;
    // journal_lines: the money lands in the deposit account, credited to income.
    text += csvLine([number, day, memo, deposit, p.amount, '', who]);
    text += csvLine([number, day, memo, income, '', p.amount, who]);
  }
  // The whole file is written, so its payments are stamped and the log completes.
  for (const p of payments) p.qbExportedAt = exportedAt;
  log.status = 'successful';
  log.recordCount = payments.length;
  log.completedAt = exportedAt;
  const name = `quickbooks-journal_${localDay(log.dateRangeStart)}_${localDay(log.dateRangeEnd)}.csv`;
  return { status: 200, body: null, text, headers: { 'Content-Disposition': `attachment; filename="${name}"` } };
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
    dues: duesReadiness(),
    advances: { status: 'no_advances_account', advancesAccount: null, cashAccount: null, accountsNotInChart: [] },
    chartUploaded: false,
  };
}

function mappings(f: Fixtures) {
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
    createdAt: f.created,
    updatedAt: f.created,
  }));
}

async function mock(page: Page, f: Fixtures) {
  const duesWire = (d: MemberDues): Wire => {
    const schedule = state.schedules.find((s) => s.id === d.scheduleId) as Wire;
    const payment = state.payments.find((p) => p.duesId === d.id);
    return {
      id: d.id,
      organizationId: ORG,
      duesScheduleId: d.scheduleId,
      userId: d.userId,
      amountDue: d.amount,
      amountPaid: d.paid ? d.amount : '0.00',
      status: d.paid ? 'paid' : 'pending',
      dueDate: schedule.dueDate,
      paidDate: payment?.receivedAt ?? null,
      paymentMethod: payment?.method ?? null,
      transactionReference: payment?.reference ?? null,
      lateFeeApplied: null,
      waivedBy: null,
      waivedAt: null,
      waiveReason: null,
      notes: null,
      memberName: d.memberName,
      createdAt: f.created,
      updatedAt: payment?.receivedAt ?? f.created,
    };
  };
  const forSchedule = (url: URL) => {
    const id = url.searchParams.get('schedule_id');
    return state.dues.filter((d) => !id || d.scheduleId === id);
  };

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
    (url) => url.pathname === '/api/v1/finance/export/dues-accounts',
    (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      const out = setDefaults(req.postDataJSON() as Record<string, unknown>);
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
  // The dues page and its schedule dialog.
  await page.route(
    (url) => url.pathname === '/api/v1/finance/fiscal-years/options',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === `${BASE}/membership-type-options`,
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === BASE,
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      // list_dues_schedules: by due date, newest first.
      const rows = [...state.schedules].sort(
        (a, b) => String(b.dueDate).localeCompare(String(a.dueDate)) || String(a.id).localeCompare(String(b.id))
      );
      return json(route, rows);
    }
  );
  await page.route(
    (url) => url.pathname.startsWith(`${BASE}/`) && url.pathname.split('/').length === 6,
    (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      const id = new URL(req.url()).pathname.split('/').pop() ?? '';
      const out = updateSchedule(f, id, req.postDataJSON() as Record<string, unknown>);
      return json(route, out.body, out.status);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues/summary',
    (route) => {
      const rows = forSchedule(new URL(route.request().url()));
      const expected = rows.reduce((s, d) => s + Number(d.amount), 0);
      const collected = rows.filter((d) => d.paid).reduce((s, d) => s + Number(d.amount), 0);
      return json(route, {
        totalExpected: money(expected),
        totalCollected: money(collected),
        totalOutstanding: money(expected - collected),
        totalWaived: money(0),
        collectionRate: expected > 0 ? (collected / expected) * 100 : 0,
        membersPaid: rows.filter((d) => d.paid).length,
        membersOverdue: 0,
        membersWaived: 0,
      });
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/finance/dues',
    (route) => {
      const url = new URL(route.request().url());
      const status = url.searchParams.get('status');
      const rows = forSchedule(url).filter((d) => !status || status === (d.paid ? 'paid' : 'pending'));
      return json(route, rows.map(duesWire));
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

test('capture 8km-dues-accounts', async ({ page }) => {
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
  const annual = `${String(f.nextYear)} Annual Dues`;
  const finesDue = zoned(f.lastDay, 0, 0).toISOString();
  const runBody = { ...range(f.firstDay, f.lastDay), includeExported: false };
  const scheduleBody = {
    name: 'Fines',
    amount: '10.00',
    frequency: 'monthly',
    dueDate: finesDue,
    gracePeriodDays: 30,
    lateFeeAmount: null,
    fiscalYearId: null,
    appliesToMembershipTypes: null,
    isActive: true,
    notes: 'Missed duty nights and late equipment returns.',
    qbIncomeAccount: FINES_INCOME,
    qbDepositAccount: null,
  };
  const defaultsBody = { incomeAccount: DUES_INCOME, depositAccount: OFFSET };
  const refusal =
    `Set QuickBooks accounts before exporting: dues '${annual}' has no income account; ` +
    "dues 'Fines' has no deposit account";
  const fileName = `quickbooks-journal_${f.firstDay.toISOString().slice(0, 10)}_${f.lastDay
    .toISOString()
    .slice(0, 10)}.csv`;
  const day = (n: number, h: number, min: number) => journalDate(f.at(f.last(n), h, min));
  const annualMemo = `Dues: ${annual}`;
  const expectedFile = [
    'Journal No,Journal Date,Memo,Account Name,Debits,Credits,Description',
    `DUES-d0e50001,${day(6, 18, 30)},${annualMemo},${OFFSET},120.00,,"Casey Morgan (check, 1042)"`,
    `DUES-d0e50001,${day(6, 18, 30)},${annualMemo},${DUES_INCOME},,120.00,"Casey Morgan (check, 1042)"`,
    `DUES-d0e50002,${day(12, 19, 45)},Dues: Fines,${OFFSET},10.00,,Jordan Ellery (cash)`,
    `DUES-d0e50002,${day(12, 19, 45)},Dues: Fines,${FINES_INCOME},,10.00,Jordan Ellery (cash)`,
    `DUES-d0e50003,${day(14, 9, 10)},${annualMemo},${OFFSET},120.00,,Riya Patel (card)`,
    `DUES-d0e50003,${day(14, 9, 10)},${annualMemo},${DUES_INCOME},,120.00,Riya Patel (card)`,
    `DUES-d0e50004,${day(19, 11, 5)},${annualMemo},${OFFSET},120.00,,"Taylor Brooks (bank_transfer, TRF-0000)"`,
    `DUES-d0e50004,${day(19, 11, 5)},${annualMemo},${DUES_INCOME},,120.00,"Taylor Brooks (bank_transfer, TRF-0000)"`,
    '',
  ].join('\r\n');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: TREASURER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const duesSection = main.locator('section[aria-labelledby="dues-export-heading"]');
  const runSection = main.locator('section[aria-labelledby="run-export-heading"]');
  const download = runSection.getByRole('button', { name: 'Download QuickBooks file' });
  const reason = runSection.getByRole('alert');
  const notYet = duesSection.getByText(
    'Dues are not exported yet. They will be once you set an account here or on a schedule.',
    { exact: true }
  );
  const defaultIncome = duesSection.getByLabel('Default income account');
  const defaultDeposit = duesSection.getByLabel('Default deposited to');
  const rowOf = (name: string) =>
    duesSection.locator('tbody tr').filter({ has: page.locator('td[data-label="Schedule"]', { hasText: name }) });
  const cell = (name: string, label: string) => rowOf(name).locator(`td[data-label="${label}"]`);
  const finesButton = main.getByRole('button', { name: /^Fines/ });
  const editSchedule = main.getByRole('button', { name: 'Edit schedule', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Edit dues schedule' });
  const incomeField = dialog.locator('#dues-schedule-income-account');
  const depositField = dialog.locator('#dues-schedule-deposit-account');
  const qbHint = dialog.locator('#dues-schedule-qb-hint');

  // Off camera, the dues page once, so the dev server has built its code
  // before a shot reaches it; then the export page.
  await page.goto('/finance/dues');
  await finesButton.waitFor();
  await page.goto('/finance/settings/quickbooks');
  await main.getByRole('heading', { name: 'QuickBooks Export', level: 1 }).waitFor();
  await duesSection.waitFor();
  await settle(page);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8km-dues-accounts', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'QuickBooks Export', level: 1 })).toBeVisible();
      await page.waitForTimeout(1000);
      await centre(page, duesSection.getByRole('heading', { name: 'Dues', exact: true }));
      await expect(notYet).toBeVisible();
      await expect(defaultIncome).toHaveValue('');
      await expect(defaultDeposit).toHaveValue('');
      await expect(cell(annual, 'Status')).toHaveText('No income account');
      await expect(cell('Fines', 'Status')).toHaveText('No income account');
      await page.waitForTimeout(800);
      await centre(page, notYet);
      await page.waitForTimeout(600);
    });

    await shot('schedule', async () => {
      await goInApp(page, '/finance/dues');
      await finesButton.waitFor();
      await centre(page, finesButton);
      await tap(page, finesButton);
      await expect(finesButton).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(250);
      await tap(page, editSchedule);
      await dialog.waitFor();
      await settle(page);
      await centre(page, qbHint);
      await expect(qbHint).toHaveText(
        "Where this schedule's payments go when exported. Leave blank to use the department's defaults on Finance › QuickBooks Export."
      );
      await expect(incomeField).toHaveValue('');
      await expect(depositField).toHaveValue('');
      await tap(page, incomeField);
      await incomeField.pressSequentially(FINES_INCOME, { delay: 30 });
      await page.waitForTimeout(400);
    });

    await shot('saved', async () => {
      await centre(page, depositField);
      await page.waitForTimeout(700);
      await tap(page, dialog.getByRole('button', { name: 'Save schedule', exact: true }));
      await expect(toast.filter({ hasText: 'Dues schedule saved' })).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(state.writes).toEqual([{ what: `PUT ${BASE}/${FINES_ID}`, body: JSON.stringify(scheduleBody) }]);
      await page.waitForTimeout(400);
    });

    await shot('table', async () => {
      await goInApp(page, '/finance/settings/quickbooks');
      await duesSection.waitFor();
      await expect(notYet).toHaveCount(0);
      await expect(cell('Fines', 'Income account')).toHaveText(`${FINES_INCOME}Set on the schedule`);
      await expect(cell('Fines', 'Deposited to')).toHaveText('None');
      await expect(cell('Fines', 'Status')).toHaveText('No deposit account');
      await expect(cell(annual, 'Income account')).toHaveText('None');
      await expect(cell(annual, 'Status')).toHaveText('No income account');
      await centre(page, rowOf(annual));
      await page.waitForTimeout(1200);
      await centre(page, rowOf('Fines'));
      await page.waitForTimeout(1200);
    });

    await shot('refused', async () => {
      await centre(page, download);
      await page.waitForTimeout(400);
      await tap(page, download);
      await expect(reason).toHaveText(refusal);
      expect(state.writes.slice(1)).toEqual([
        { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
      ]);
      // Refused before any export log is written.
      expect(state.logs).toEqual([]);
      await centre(page, reason);
      await page.waitForTimeout(1000);
    });

    await shot('defaults', async () => {
      await centre(page, defaultIncome);
      await tap(page, defaultIncome);
      await defaultIncome.pressSequentially(DUES_INCOME, { delay: 25 });
      await page.waitForTimeout(300);
      await tap(page, defaultDeposit);
      await defaultDeposit.pressSequentially(OFFSET, { delay: 25 });
      await page.waitForTimeout(300);
    });

    await shot('ready', async () => {
      await tap(page, duesSection.getByRole('button', { name: 'Save', exact: true }));
      await expect(toast.filter({ hasText: 'Dues accounts saved' })).toBeVisible();
      expect(state.writes.slice(2)).toEqual([
        { what: 'PUT /api/v1/finance/export/dues-accounts', body: JSON.stringify(defaultsBody) },
      ]);
      await expect(cell(annual, 'Status')).toHaveText('Ready');
      await expect(cell('Fines', 'Status')).toHaveText('Ready');
      await expect(cell(annual, 'Income account')).toHaveText(`${DUES_INCOME}Department default`);
      await expect(cell('Fines', 'Income account')).toHaveText(`${FINES_INCOME}Set on the schedule`);
      await expect(cell('Fines', 'Deposited to')).toHaveText(`${OFFSET}Department default`);
      await centre(page, duesSection.locator('tbody'));
      await page.waitForTimeout(400);
    });

    await shot('download', async () => {
      await centre(page, download);
      await page.waitForTimeout(300);
      const saved = page.waitForEvent('download');
      await tap(page, download);
      const file = await saved;
      expect(file.suggestedFilename()).toBe(fileName);
      expect(await readFile(await file.path(), 'utf8')).toBe(expectedFile);
      await expect(toast.filter({ hasText: 'QuickBooks file downloaded' })).toBeVisible();
      await expect(reason).toHaveCount(0);
      await page.waitForTimeout(1200);
    });
  });

  // The schedule, the refused run, the defaults and the second run, and nothing else.
  expect(state.writes).toEqual([
    { what: `PUT ${BASE}/${FINES_ID}`, body: JSON.stringify(scheduleBody) },
    { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
    { what: 'PUT /api/v1/finance/export/dues-accounts', body: JSON.stringify(defaultsBody) },
    { what: 'POST /api/v1/finance/export/transactions', body: JSON.stringify(runBody) },
  ]);
  expect(state.files.map((x) => x.name)).toEqual([fileName]);
  expect(state.logs.map((l) => [l.status, l.recordCount])).toEqual([['successful', 4]]);
  expect(state.payments.every((p) => p.qbExportedAt === f.now.toISOString())).toBe(true);
  expect([...state.unmocked]).toEqual([]);
});
