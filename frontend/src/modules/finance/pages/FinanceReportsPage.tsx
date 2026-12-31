/**
 * Finance reports for the board
 *
 * Budget vs actual, the amendment log and the payments register, and since
 * 2026-11-06 (owner decision 2026-11-01) expenses by member, dues delinquency
 * and purchases by vendor. Every figure
 * is the server's (`/finance/reports/*`): the page formats, it never sums, so
 * the screen, the CSV and the printout all show the same numbers (Pitfall #29).
 *
 * Printing uses the browser's own print, with the global print stylesheet
 * hiding the navigation and buttons; the selectors are hidden here so the
 * printout carries only the report and the heading that says what it covers.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import toast from 'react-hot-toast';
import { Download, Printer } from 'lucide-react';
import { FinancePageHeader } from '../hub/FinancePageHeader';
import { EmptyState } from '@/components/ux/EmptyState';
import { useTimezone } from '@/hooks/useTimezone';
import { formatCurrency } from '@/utils/currencyFormatting';
import { formatCalendarDate, formatDate, getTodayLocalDate } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { saveFile, type DownloadedFile } from '@/utils/fileDownload';
import { financeReportService, fiscalYearService } from '../services/api';
import {
  ADVANCE_RETURN_DAYS,
  FiscalYearStatus,
  PaymentKind,
  type AdvancesReport,
  type AmendmentLogReport,
  type BudgetVsActualReport,
  type DuesDelinquencyReport,
  type ExpenseSummaryByMemberReport,
  type PurchasesByVendorReport,
  type FiscalYear,
  FUNCTIONAL_CLASS_LABELS,
  type FunctionalExpensesReport,
  type FundBalancesReport,
  type LateSubstantiationReport,
  type PaymentsRegisterReport,
  type ScreeningCostForecastReport,
} from '../types';
import { useTablist } from '../../../hooks/useTablist';

const REPORTS = {
  'budget-vs-actual': 'Budget vs actual',
  'amendment-log': 'Amendment log',
  'payments-register': 'Payments register',
  'functional-expenses': 'Functional expenses',
  'fund-balances': 'Restricted funds',
  advances: 'Cash advances',
  'late-substantiation': 'Outside the accountable plan',
  'expenses-by-member': 'Expenses by member',
  'dues-delinquency': 'Dues delinquency',
  'purchases-by-vendor': 'Purchases by vendor',
  'screening-costs': 'Screening costs',
} as const;
type ReportKey = keyof typeof REPORTS;
const REPORT_KEYS = Object.keys(REPORTS) as ReportKey[];

const isReportKey = (value: string | null): value is ReportKey => value !== null && value in REPORTS;

const KIND_LABELS: Record<PaymentKind, string> = {
  [PaymentKind.PURCHASE_REQUEST]: 'Purchase',
  [PaymentKind.CHECK_REQUEST]: 'Check',
  [PaymentKind.CHECK_VOID]: 'Check voided',
  [PaymentKind.EXPENSE_REPORT]: 'Reimbursement',
  [PaymentKind.CASH_ADVANCE]: 'Cash advance',
  [PaymentKind.ADVANCE_RETURN]: 'Advance returned',
};

const AMENDMENT_STATUS_LABELS: Record<string, string> = {
  pending: 'Awaiting confirmation',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
};

/** Matches the server's limit, so the screen refuses before the request does. */
const MAX_REGISTER_DAYS = 366;

const daysBetween = (start: string, end: string): number =>
  Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);

const lineName = (category: string, station?: string | null): string =>
  station ? `${category} (${station})` : category;

const thClass = 'text-theme-text-secondary px-3 py-2 text-xs font-semibold uppercase';
const tdClass = 'text-theme-text-primary px-3 py-2 text-sm';
const numClass = `${tdClass} text-right tabular-nums`;

// =============================================================================
// Shared pieces
// =============================================================================

interface ReportFrameProps {
  title: string;
  subtitle: string;
  loading: boolean;
  error: string | null;
  onDownload: () => Promise<DownloadedFile>;
  canDownload: boolean;
  children: React.ReactNode;
}

const ReportFrame: React.FC<ReportFrameProps> = ({
  title,
  subtitle,
  loading,
  error,
  onDownload,
  canDownload,
  children,
}) => {
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      saveFile(await onDownload());
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not download the report'));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className="card p-4 print:border-0 print:p-0 print:shadow-none" aria-labelledby="report-title">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="report-title" className="text-theme-text-primary text-lg font-semibold">
            {title}
          </h2>
          <p className="text-theme-text-secondary text-sm">{subtitle}</p>
        </div>
        <div className="flex gap-2 print:hidden">
          <button
            type="button"
            className="btn-secondary flex items-center gap-2"
            disabled={!canDownload || downloading}
            onClick={() => void download()}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Download CSV
          </button>
          <button
            type="button"
            className="btn-secondary flex items-center gap-2"
            disabled={!canDownload}
            onClick={() => window.print()}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print
          </button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="alert-danger text-sm">
          {error}
        </p>
      ) : loading ? (
        <p className="text-theme-text-secondary text-sm">Loading…</p>
      ) : (
        children
      )}
    </section>
  );
};

/**
 * Runs *load* whenever it changes and keeps only the latest answer, so a
 * slow response for an earlier selection cannot overwrite a newer one.
 */
function useReport<T>(load: (() => Promise<T>) | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    if (!load) {
      setData(null);
      setLoading(false);
      return;
    }
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    load()
      .then((result) => {
        if (request === latest.current) setData(result);
      })
      .catch((err: unknown) => {
        if (request === latest.current) {
          setData(null);
          setError(getErrorMessage(err, 'Could not load the report'));
        }
      })
      .finally(() => {
        if (request === latest.current) setLoading(false);
      });
  }, [load]);

  return { data, error, loading };
}

const FiscalYearSelect: React.FC<{
  years: FiscalYear[];
  value: string;
  onChange: (id: string) => void;
}> = ({ years, value, onChange }) => (
  <div>
    <label htmlFor="report-fiscal-year" className="form-label">
      Fiscal year
    </label>
    <select
      id="report-fiscal-year"
      className="form-input w-48"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {years.map((year) => (
        <option key={year.id} value={year.id}>
          {year.name}
        </option>
      ))}
    </select>
  </div>
);

// =============================================================================
// Budget vs actual
// =============================================================================

const BudgetVsActual: React.FC<{ years: FiscalYear[]; fiscalYearId: string; onYear: (id: string) => void }> = ({
  years,
  fiscalYearId,
  onYear,
}) => {
  const tz = useTimezone();
  const today = getTodayLocalDate(tz);
  const [asOf, setAsOf] = useState(today);

  const load = useCallback(
    () => financeReportService.budgetVsActual(fiscalYearId, asOf || undefined),
    [fiscalYearId, asOf]
  );
  const { data, error, loading } = useReport<BudgetVsActualReport>(fiscalYearId ? load : null);

  const subtitle = data
    ? `${data.fiscalYearName}, through ${formatCalendarDate(data.asOf)}`
    : 'Each budget line against what was paid from it.';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <FiscalYearSelect years={years} value={fiscalYearId} onChange={onYear} />
        <div>
          <label htmlFor="report-as-of" className="form-label">
            Through
          </label>
          <input
            id="report-as-of"
            type="date"
            className="form-input w-44"
            value={asOf}
            onChange={(e) => setAsOf(e.target.value)}
          />
        </div>
      </div>
      <ReportFrame
        title="Budget vs actual"
        subtitle={subtitle}
        loading={loading}
        error={error}
        canDownload={Boolean(data)}
        onDownload={() => financeReportService.budgetVsActualCsv(fiscalYearId, asOf || undefined)}
      >
        {data && data.rows.length === 0 ? (
          <EmptyState
            compact
            headingLevel={3}
            title="No budget lines"
            description="This fiscal year has no budget lines yet."
          />
        ) : (
          data && (
            <>
              <div
                className="rwd-table-container overflow-x-auto print:overflow-visible"
                tabIndex={0}
                role="region"
                aria-label="Budget lines"
              >
                <table className="rwd-table rwd-table-wide w-full">
                  <thead className="border-theme-surface-border border-b text-left">
                    <tr>
                      <th scope="col" className={thClass}>
                        Budget line
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Original
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Amendments
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Budget
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Spent
                      </th>
                      {data.includesCommitted && (
                        <th scope="col" className={`${thClass} text-right`}>
                          Committed
                        </th>
                      )}
                      <th scope="col" className={`${thClass} text-right`}>
                        Remaining
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Used
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {data.rows.map((row) => (
                      <tr key={row.budgetId}>
                        <td data-label="Budget line" className={tdClass}>
                          <div className="min-w-0">
                            {lineName(row.categoryName, row.stationName)}
                            {row.runningSpentDiffers && (
                              <span className="text-theme-text-secondary block text-xs">
                                The line&apos;s running total reads {formatCurrency(row.runningSpent ?? null)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td data-label="Original" className={numClass}>
                          {formatCurrency(row.originalBudget)}
                        </td>
                        <td data-label="Amendments" className={numClass}>
                          {formatCurrency(row.amendments)}
                        </td>
                        <td data-label="Budget" className={numClass}>
                          {formatCurrency(row.budget)}
                        </td>
                        <td data-label="Spent" className={numClass}>
                          {formatCurrency(row.spent)}
                        </td>
                        {data.includesCommitted && (
                          <td data-label="Committed" className={numClass}>
                            {formatCurrency(row.committed ?? null)}
                          </td>
                        )}
                        <td data-label="Remaining" className={numClass}>
                          {formatCurrency(row.remaining)}
                        </td>
                        <td data-label="Used" className={numClass}>
                          {row.percentUsed == null ? '-' : `${row.percentUsed.toFixed(1)}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                    {/* Labelled like the body cells: in the card layout a footer
                        cell without a data-label is hidden, and the totals with it. */}
                    <tr>
                      <td data-label="Total" className={`rwd-table-lead ${tdClass}`}>
                        Total
                      </td>
                      <td data-label="Original" className={numClass}>
                        {formatCurrency(data.totals.originalBudget)}
                      </td>
                      <td data-label="Amendments" className={numClass}>
                        {formatCurrency(data.totals.amendments)}
                      </td>
                      <td data-label="Budget" className={numClass}>
                        {formatCurrency(data.totals.budget)}
                      </td>
                      <td data-label="Spent" className={numClass}>
                        {formatCurrency(data.totals.spent)}
                      </td>
                      {data.includesCommitted && (
                        <td data-label="Committed" className={numClass}>
                          {formatCurrency(data.totals.committed ?? null)}
                        </td>
                      )}
                      <td data-label="Remaining" className={numClass}>
                        {formatCurrency(data.totals.remaining)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="text-theme-text-secondary mt-3 text-xs">
                Spent is the payments dated on or before {formatCalendarDate(data.asOf)}, net of voided checks.
                Amendments count once confirmed.{' '}
                {data.includesCommitted
                  ? 'Committed is approved spending not yet paid, and comes off Remaining.'
                  : 'Commitments are shown only on a report through today, because they are not recorded by date.'}
              </p>
            </>
          )
        )}
      </ReportFrame>
    </div>
  );
};

// =============================================================================
// Amendment log
// =============================================================================

const AmendmentLog: React.FC<{ years: FiscalYear[]; fiscalYearId: string; onYear: (id: string) => void }> = ({
  years,
  fiscalYearId,
  onYear,
}) => {
  const tz = useTimezone();
  const load = useCallback(() => financeReportService.amendmentLog(fiscalYearId), [fiscalYearId]);
  const { data, error, loading } = useReport<AmendmentLogReport>(fiscalYearId ? load : null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <FiscalYearSelect years={years} value={fiscalYearId} onChange={onYear} />
      </div>
      <ReportFrame
        title="Amendment log"
        subtitle={data ? data.fiscalYearName : 'Every change to the adopted budget, and who made it.'}
        loading={loading}
        error={error}
        canDownload={Boolean(data)}
        onDownload={() => financeReportService.amendmentLogCsv(fiscalYearId)}
      >
        {data && data.rows.length === 0 ? (
          <EmptyState
            compact
            headingLevel={3}
            title="No amendments"
            description="The budget for this year has not been amended."
          />
        ) : (
          data && (
            <>
              <div
                className="rwd-table-container overflow-x-auto print:overflow-visible"
                tabIndex={0}
                role="region"
                aria-label="Budget amendments"
              >
                <table className="rwd-table rwd-table-wide w-full">
                  <thead className="border-theme-surface-border border-b text-left">
                    <tr>
                      <th scope="col" className={thClass}>
                        Entered
                      </th>
                      <th scope="col" className={thClass}>
                        Budget line
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Amount
                      </th>
                      <th scope="col" className={thClass}>
                        Reason
                      </th>
                      <th scope="col" className={thClass}>
                        Approved by
                      </th>
                      <th scope="col" className={thClass}>
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {data.rows.map((row) => (
                      <tr key={row.amendmentId}>
                        <td data-label="Entered" className={tdClass}>
                          <div className="min-w-0">
                            {formatDate(row.enteredAt, tz)}
                            {row.enteredByName && (
                              <span className="text-theme-text-secondary block text-xs">{row.enteredByName}</span>
                            )}
                          </div>
                        </td>
                        <td data-label="Budget line" className={tdClass}>
                          {lineName(row.categoryName, row.stationName)}
                        </td>
                        <td data-label="Amount" className={numClass}>
                          <div className="min-w-0">
                            {formatCurrency(row.amount)}
                            {row.isReversal && (
                              <span className="text-theme-text-secondary block text-xs">Reversal</span>
                            )}
                          </div>
                        </td>
                        <td data-label="Reason" className={tdClass}>
                          {row.reason}
                        </td>
                        <td data-label="Approved by" className={tdClass}>
                          <div className="min-w-0">
                            {row.approvedBy}
                            <span className="text-theme-text-secondary block text-xs">
                              {formatCalendarDate(row.approvedOn)}
                            </span>
                          </div>
                        </td>
                        <td data-label="Status" className={tdClass}>
                          <div className="min-w-0">
                            {AMENDMENT_STATUS_LABELS[row.status] ?? row.status}
                            {row.decidedByName && (
                              <span className="text-theme-text-secondary block text-xs">
                                {row.decidedByName}
                                {row.decidedAt ? `, ${formatDate(row.decidedAt, tz)}` : ''}
                              </span>
                            )}
                            {row.decisionNote && (
                              <span className="text-theme-text-secondary block text-xs">{row.decisionNote}</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-theme-text-primary mt-3 text-sm font-semibold">
                Net of confirmed amendments: {formatCurrency(data.confirmedNet)}
              </p>
            </>
          )
        )}
      </ReportFrame>
    </div>
  );
};

// =============================================================================
// Payments register
// =============================================================================

/**
 * A From/To period, defaulting to this month so far, with the server's limits
 * checked before asking it.
 */
function usePeriod() {
  const tz = useTimezone();
  const today = getTodayLocalDate(tz);
  const [start, setStart] = useState(`${today.slice(0, 8)}01`);
  const [end, setEnd] = useState(today);

  const span = start && end ? daysBetween(start, end) : null;
  const rangeError =
    !start || !end
      ? 'Choose a start and an end date.'
      : span !== null && span < 0
        ? 'The end date must be on or after the start date.'
        : span !== null && span >= MAX_REGISTER_DAYS
          ? `Choose a period of at most ${MAX_REGISTER_DAYS} days.`
          : null;
  return { start, setStart, end, setEnd, rangeError };
}

const PeriodPicker: React.FC<{ period: ReturnType<typeof usePeriod> }> = ({ period }) => (
  <div className="flex flex-wrap items-end gap-3 print:hidden">
    <div>
      <label htmlFor="register-start" className="form-label">
        From
      </label>
      <input
        id="register-start"
        type="date"
        className="form-input w-44"
        value={period.start}
        onChange={(e) => period.setStart(e.target.value)}
      />
    </div>
    <div>
      <label htmlFor="register-end" className="form-label">
        To
      </label>
      <input
        id="register-end"
        type="date"
        className="form-input w-44"
        value={period.end}
        onChange={(e) => period.setEnd(e.target.value)}
      />
    </div>
  </div>
);

const PaymentsRegister: React.FC = () => {
  const period = usePeriod();
  const { start, end, rangeError } = period;

  const load = useCallback(() => financeReportService.paymentsRegister(start, end), [start, end]);
  const { data, error, loading } = useReport<PaymentsRegisterReport>(rangeError ? null : load);

  return (
    <div className="space-y-4">
      <PeriodPicker period={period} />
      <ReportFrame
        title="Payments register"
        subtitle={
          data
            ? `${formatCalendarDate(data.start)} to ${formatCalendarDate(data.end)}`
            : 'Every payment made in a period, oldest first.'
        }
        loading={loading}
        error={rangeError ?? error}
        canDownload={Boolean(data) && !rangeError}
        onDownload={() => financeReportService.paymentsRegisterCsv(start, end)}
      >
        {data && data.rows.length === 0 ? (
          <EmptyState compact headingLevel={3} title="No payments" description="Nothing was paid in this period." />
        ) : (
          data && (
            <div
              className="rwd-table-container overflow-x-auto print:overflow-visible"
              tabIndex={0}
              role="region"
              aria-label="Transactions"
            >
              <table className="rwd-table rwd-table-wide w-full">
                <thead className="border-theme-surface-border border-b text-left">
                  <tr>
                    <th scope="col" className={thClass}>
                      Date
                    </th>
                    <th scope="col" className={thClass}>
                      Type
                    </th>
                    <th scope="col" className={thClass}>
                      Number
                    </th>
                    <th scope="col" className={thClass}>
                      Payee
                    </th>
                    <th scope="col" className={thClass}>
                      Description
                    </th>
                    <th scope="col" className={thClass}>
                      Budget line
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Amount
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-theme-surface-border divide-y">
                  {data.rows.map((row) => (
                    <tr key={`${row.kind}-${row.entityId}`}>
                      <td data-label="Date" className={tdClass}>
                        {formatCalendarDate(row.paidOn)}
                      </td>
                      <td data-label="Type" className={tdClass}>
                        {KIND_LABELS[row.kind] ?? row.kind}
                      </td>
                      <td data-label="Number" className={tdClass}>
                        <div className="min-w-0">
                          {row.number}
                          {row.checkNumber && (
                            <span className="text-theme-text-secondary block text-xs">Check {row.checkNumber}</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Payee" className={tdClass}>
                        {row.payee}
                      </td>
                      <td data-label="Description" className={tdClass}>
                        {row.description}
                      </td>
                      <td data-label="Budget line" className={tdClass}>
                        {row.budgetLine || '-'}
                      </td>
                      <td data-label="Amount" className={numClass}>
                        {formatCurrency(row.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                  <tr>
                    <td className={tdClass} colSpan={6}>
                      Total
                    </td>
                    <td data-label="Total" className={numClass}>
                      {formatCurrency(data.total)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )
        )}
      </ReportFrame>
    </div>
  );
};

// =============================================================================
// Functional expenses
// =============================================================================

const FunctionalExpenses: React.FC = () => {
  const period = usePeriod();
  const { start, end, rangeError } = period;

  const load = useCallback(() => financeReportService.functionalExpenses(start, end), [start, end]);
  const { data, error, loading } = useReport<FunctionalExpensesReport>(rangeError ? null : load);
  const unclassified = data?.classes.find((c) => c.functionalClass === null);

  return (
    <div className="space-y-4">
      <PeriodPicker period={period} />
      <ReportFrame
        title="Functional expenses"
        subtitle={
          data
            ? `Payments ${formatCalendarDate(data.start)} to ${formatCalendarDate(data.end)}, by function`
            : 'What the money was spent for, as the Form 990 reports it.'
        }
        loading={loading}
        error={rangeError ?? error}
        canDownload={Boolean(data) && !rangeError}
        onDownload={() => financeReportService.functionalExpensesCsv(start, end)}
      >
        {data && (
          <>
            {unclassified && (
              <p className="alert-warning text-theme-alert-warning-text mb-3 text-sm">
                {formatCurrency(unclassified.total)} is not classified yet. Give its budget categories an expense
                classification in Finance settings, or classify the payments themselves.
              </p>
            )}
            <div
              className="overflow-x-auto print:overflow-visible"
              tabIndex={0}
              role="region"
              aria-label="Spending by budget category"
            >
              <table className="w-full">
                <thead className="border-theme-surface-border border-b text-left">
                  <tr>
                    <th scope="col" className={thClass}>
                      Budget category
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Amount
                    </th>
                  </tr>
                </thead>
                {data.classes.map((group) => (
                  <tbody
                    key={group.functionalClass ?? 'unclassified'}
                    aria-labelledby={`functional-${group.functionalClass ?? 'unclassified'}`}
                    className="border-theme-surface-border border-b"
                  >
                    <tr>
                      <th
                        id={`functional-${group.functionalClass ?? 'unclassified'}`}
                        scope="rowgroup"
                        colSpan={2}
                        className={`${tdClass} pt-4 text-left font-semibold`}
                      >
                        {group.functionalClass ? FUNCTIONAL_CLASS_LABELS[group.functionalClass] : 'Unclassified'}
                      </th>
                    </tr>
                    {group.categories.length === 0 ? (
                      <tr>
                        <td className={`${tdClass} text-theme-text-secondary`} colSpan={2}>
                          Nothing in this period
                        </td>
                      </tr>
                    ) : (
                      group.categories.map((category) => (
                        <tr key={category.categoryId ?? 'none'}>
                          <td className={`${tdClass} pl-6`}>{category.categoryName ?? 'No budget line'}</td>
                          <td className={numClass}>{formatCurrency(category.amount)}</td>
                        </tr>
                      ))
                    )}
                    <tr>
                      <td className={`${tdClass} pl-6 font-semibold`}>Subtotal</td>
                      <td className={`${numClass} font-semibold`}>{formatCurrency(group.total)}</td>
                    </tr>
                  </tbody>
                ))}
                <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                  <tr>
                    <td className={tdClass}>Total</td>
                    <td className={numClass}>{formatCurrency(data.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="text-theme-text-secondary mt-3 text-xs">
              The payments register&apos;s payments for the period, net of voided checks, less cash advances, which are
              not expenses until they are accounted for. Each takes its own classification if the finance office set
              one, otherwise its budget category&apos;s (or the parent category&apos;s). Fundraising is the cost of
              raising money, not what donations bought.
            </p>
          </>
        )}
      </ReportFrame>
    </div>
  );
};

// =============================================================================
// Medical screening costs (owner decisions 2026-12-16 and 2026-12-17)
// =============================================================================

const CADENCE_LABELS: Record<string, string> = {
  per_visit: 'Per visit',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
};

const visitCount = (count: number) => `${count} visit${count === 1 ? '' : 's'}`;

const ScreeningCosts: React.FC<{ years: FiscalYear[]; fiscalYearId: string; onYear: (id: string) => void }> = ({
  years,
  fiscalYearId,
  onYear,
}) => {
  const load = useCallback(() => financeReportService.screeningCosts(fiscalYearId), [fiscalYearId]);
  const { data, error, loading } = useReport<ScreeningCostForecastReport>(fiscalYearId ? load : null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <FiscalYearSelect years={years} value={fiscalYearId} onChange={onYear} />
      </div>
      <ReportFrame
        title="Screening costs"
        subtitle={
          data
            ? `${data.fiscalYearName}: ${formatCalendarDate(data.windowStart)} to ${formatCalendarDate(data.windowEnd)}`
            : 'What medical screenings will cost the department from today to the end of the year.'
        }
        loading={loading}
        error={error}
        canDownload={Boolean(data)}
        onDownload={() => financeReportService.screeningCostsCsv(fiscalYearId)}
      >
        {data && (
          <div className="space-y-4">
            <dl className="grid gap-3 sm:grid-cols-3">
              <div>
                <dt className="text-theme-text-secondary text-xs">Expected</dt>
                <dd className="text-theme-text-primary text-lg font-semibold tabular-nums">
                  {formatCurrency(data.total)}
                </dd>
              </div>
              <div>
                <dt className="text-theme-text-secondary text-xs">Booked / due</dt>
                <dd className="text-theme-text-primary text-sm tabular-nums">
                  {formatCurrency(data.bookedTotal)} / {formatCurrency(data.dueTotal)}
                </dd>
              </div>
              <div>
                <dt className="text-theme-text-secondary text-xs">Budget</dt>
                <dd className="text-theme-text-primary text-sm tabular-nums">
                  {data.budgetCategoryName === null ? (
                    'No budget category chosen in Finance settings'
                  ) : (
                    <>
                      {formatCurrency(data.budgeted)} in {data.budgetCategoryName}
                      {data.budgeted !== null && Number(data.total) > Number(data.budgeted) && (
                        <span className="block text-xs text-red-700 dark:text-red-400">
                          Expected costs exceed the budget
                        </span>
                      )}
                    </>
                  )}
                </dd>
              </div>
            </dl>

            {Number(data.afterYearEndTotal) > 0 && (
              <p className="text-theme-text-secondary text-sm">
                {formatCurrency(data.afterYearEndTotal)} is billed after the year ends. It is listed below but not
                counted here: next year&apos;s report counts it.
              </p>
            )}

            {data.unpricedVisits > 0 && (
              <p className="alert-warning text-theme-alert-warning-text text-sm">
                {visitCount(data.unpricedVisits)} expected with no price, so not counted. Give their screening
                requirements a cost per visit under Medical Screening.
              </p>
            )}

            {data.months.length === 0 ? (
              <EmptyState
                compact
                headingLevel={3}
                title="No screening costs expected"
                description="No priced screening is booked or due for the rest of this year."
              />
            ) : (
              <>
                <div
                  className="rwd-table-container overflow-x-auto print:overflow-visible"
                  tabIndex={0}
                  role="region"
                  aria-label="Screening costs by month"
                >
                  <table className="rwd-table rwd-table-wide w-full">
                    <thead className="border-theme-surface-border border-b text-left">
                      <tr>
                        <th scope="col" className={thClass}>
                          Billed in
                        </th>
                        <th scope="col" className={`${thClass} text-right`}>
                          Booked
                        </th>
                        <th scope="col" className={`${thClass} text-right`}>
                          Due
                        </th>
                        <th scope="col" className={`${thClass} text-right`}>
                          Total
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-theme-surface-border divide-y">
                      {data.months.map((month) => (
                        <tr key={`${month.month}-${month.afterYearEnd ? 'after' : 'in'}`}>
                          <td data-label="Billed in" className={`rwd-table-lead ${tdClass}`}>
                            <div className="min-w-0">
                              {formatCalendarDate(`${month.month}-01`, { year: 'numeric', month: 'long' })}
                              {month.afterYearEnd && (
                                <span className="text-theme-text-secondary block text-xs">
                                  After the year ends, not in this year&apos;s total
                                </span>
                              )}
                            </div>
                          </td>
                          <td data-label="Booked" className={numClass}>
                            <div className="min-w-0">
                              {formatCurrency(month.bookedAmount)}
                              <span className="text-theme-text-secondary block text-xs">
                                {visitCount(month.bookedCount)}
                              </span>
                            </div>
                          </td>
                          <td data-label="Due" className={numClass}>
                            <div className="min-w-0">
                              {formatCurrency(month.dueAmount)}
                              <span className="text-theme-text-secondary block text-xs">
                                {visitCount(month.dueCount)}
                              </span>
                            </div>
                          </td>
                          <td data-label="Total" className={`${numClass} font-semibold`}>
                            {formatCurrency(month.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                      <tr>
                        <td data-label="Total" className={`rwd-table-lead ${tdClass}`}>
                          Total for the year
                        </td>
                        <td data-label="Booked" className={numClass}>
                          {formatCurrency(data.bookedTotal)}
                        </td>
                        <td data-label="Due" className={numClass}>
                          {formatCurrency(data.dueTotal)}
                        </td>
                        <td data-label="Total" className={numClass}>
                          {formatCurrency(data.total)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <div
                  className="rwd-table-container overflow-x-auto print:overflow-visible"
                  tabIndex={0}
                  role="region"
                  aria-label="Screening costs by requirement"
                >
                  <table className="rwd-table w-full">
                    <thead className="border-theme-surface-border border-b text-left">
                      <tr>
                        <th scope="col" className={thClass}>
                          Requirement
                        </th>
                        <th scope="col" className={thClass}>
                          Billing
                        </th>
                        <th scope="col" className={`${thClass} text-right`}>
                          Visits
                        </th>
                        <th scope="col" className={`${thClass} text-right`}>
                          Amount
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-theme-surface-border divide-y">
                      {/* A row is a requirement and a billing cadence: a requirement whose visits were billed under two cadences has two rows, and unlinked visits share an empty id. */}
                      {data.requirements.map((row) => (
                        <tr key={`${row.requirementId}-${row.billingCadence}`}>
                          <td data-label="Requirement" className={`rwd-table-lead ${tdClass}`}>
                            {row.name}
                          </td>
                          <td data-label="Billing" className={tdClass}>
                            {CADENCE_LABELS[row.billingCadence] ?? row.billingCadence}
                          </td>
                          <td data-label="Visits" className={numClass}>
                            {row.visits}
                          </td>
                          <td data-label="Amount" className={numClass}>
                            {formatCurrency(row.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <p className="text-theme-text-secondary text-xs">
              Booked is screenings already scheduled, or held and not yet billed; due is every current member&apos;s
              next screening and renewal, on the date it falls due. Each is priced from its screening requirement, at
              the highest price among the member&apos;s positions, and placed in the month the clinic bills it. No
              member&apos;s name or result reaches finance.
            </p>
          </div>
        )}
      </ReportFrame>
    </div>
  );
};

// =============================================================================
// Restricted fund balances
// =============================================================================

const loadFundBalances = () => financeReportService.fundBalances();

const FundBalances: React.FC = () => {
  const { data, error, loading } = useReport<FundBalancesReport>(loadFundBalances);

  return (
    <ReportFrame
      title="Restricted funds"
      subtitle="Each restricted fund's balance today: what donors gave for it, and what has been spent or committed."
      loading={loading}
      error={error}
      canDownload={Boolean(data)}
      onDownload={() => financeReportService.fundBalancesCsv()}
    >
      {data &&
        (data.funds.length === 0 ? (
          <EmptyState
            compact
            headingLevel={3}
            title="No restricted funds"
            description="Mark a fundraising campaign as a restricted fund, with what its donors gave for, and payments can be charged to it."
          />
        ) : (
          <>
            <div
              className="rwd-table-container overflow-x-auto print:overflow-visible"
              tabIndex={0}
              role="region"
              aria-label="Funds"
            >
              <table className="rwd-table rwd-table-wide w-full">
                <thead className="border-theme-surface-border border-b text-left">
                  <tr>
                    <th scope="col" className={thClass}>
                      Fund
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Received
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Spent
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Committed
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Available
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Awaiting approval
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-theme-surface-border divide-y">
                  {data.funds.map((fund) => (
                    <tr key={fund.campaignId}>
                      <td data-label="Fund" className={tdClass}>
                        <div className="min-w-0">
                          <span className="font-medium">{fund.name}</span>
                          {!fund.active && <span className="text-theme-text-secondary"> (closed)</span>}
                          {fund.purpose && <p className="text-theme-text-secondary text-xs">{fund.purpose}</p>}
                        </div>
                      </td>
                      <td data-label="Received" className={numClass}>
                        {formatCurrency(fund.received)}
                      </td>
                      <td data-label="Spent" className={numClass}>
                        {formatCurrency(fund.spent)}
                      </td>
                      <td data-label="Committed" className={numClass}>
                        {formatCurrency(fund.committed)}
                      </td>
                      <td data-label="Available" className={`${numClass} font-semibold`}>
                        {formatCurrency(fund.available)}
                        {Number(fund.available) < 0 && (
                          <span className="block text-xs font-normal text-red-700 dark:text-red-400">Overspent</span>
                        )}
                      </td>
                      <td data-label="Awaiting approval" className={numClass}>
                        {formatCurrency(fund.awaitingApproval)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                  <tr>
                    <td data-label="Total" className={`rwd-table-lead ${tdClass}`}>
                      Total
                    </td>
                    <td data-label="Received" className={numClass}>
                      {formatCurrency(data.received)}
                    </td>
                    <td data-label="Spent" className={numClass}>
                      {formatCurrency(data.spent)}
                    </td>
                    <td data-label="Committed" className={numClass}>
                      {formatCurrency(data.committed)}
                    </td>
                    <td data-label="Available" className={numClass}>
                      {formatCurrency(data.available)}
                    </td>
                    <td data-label="Awaiting approval" className={numClass}>
                      {formatCurrency(data.awaitingApproval)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="text-theme-text-secondary mt-3 text-xs">
              Received is completed donations to the campaign, plus what its fundraising events made after expenses;
              pledges count once they are paid. Spent is payments made; committed is approved and not yet paid.
              Available is received less both. Awaiting approval is shown, not subtracted.
            </p>
          </>
        ))}
    </ReportFrame>
  );
};

// =============================================================================
// Cash advances
// =============================================================================

const loadAdvances = () => financeReportService.advances();

const Advances: React.FC = () => {
  const tz = useTimezone();
  const { data, error, loading } = useReport<AdvancesReport>(loadAdvances);

  return (
    <ReportFrame
      title="Cash advances"
      subtitle="Advances not yet fully accounted for with expense reports or returned cash."
      loading={loading}
      error={error}
      canDownload={Boolean(data)}
      onDownload={() => financeReportService.advancesCsv()}
    >
      {data &&
        (data.advances.length === 0 ? (
          <EmptyState
            compact
            headingLevel={3}
            title="Nothing outstanding"
            description="Every cash advance has been accounted for with expense reports or returned."
          />
        ) : (
          <>
            <div
              className="rwd-table-container overflow-x-auto print:overflow-visible"
              tabIndex={0}
              role="region"
              aria-label="Cash advances"
            >
              <table className="rwd-table rwd-table-wide w-full">
                <thead className="border-theme-surface-border border-b text-left">
                  <tr>
                    <th scope="col" className={thClass}>
                      Advance
                    </th>
                    <th scope="col" className={thClass}>
                      Member
                    </th>
                    <th scope="col" className={thClass}>
                      Issued
                    </th>
                    <th scope="col" className={thClass}>
                      Due
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Amount
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Accounted for
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Returned
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Outstanding
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-theme-surface-border divide-y">
                  {data.advances.map((advance) => (
                    <tr key={advance.id}>
                      <td data-label="Advance" className={tdClass}>
                        <div className="min-w-0">
                          <span className="font-medium">{advance.requestNumber}</span>
                          {advance.purpose && <p className="text-theme-text-secondary text-xs">{advance.purpose}</p>}
                        </div>
                      </td>
                      <td data-label="Member" className={tdClass}>
                        {advance.memberName}
                      </td>
                      <td data-label="Issued" className={tdClass}>
                        {advance.issuedAt ? formatDate(advance.issuedAt, tz) : '-'}
                      </td>
                      <td data-label="Due" className={tdClass}>
                        <div className="min-w-0">
                          {advance.dueAt ? formatDate(advance.dueAt, tz) : '-'}
                          {advance.overdue && (
                            <span className="block text-xs font-semibold text-red-700 dark:text-red-400">Overdue</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Amount" className={numClass}>
                        {formatCurrency(advance.amount)}
                      </td>
                      <td data-label="Accounted for" className={numClass}>
                        {formatCurrency(advance.accounted)}
                      </td>
                      <td data-label="Returned" className={numClass}>
                        {formatCurrency(advance.returned)}
                      </td>
                      <td data-label="Outstanding" className={`${numClass} font-semibold`}>
                        {formatCurrency(advance.outstanding)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                  <tr>
                    <td className={tdClass} colSpan={7}>
                      Outstanding
                    </td>
                    <td data-label="Outstanding" className={numClass}>
                      {formatCurrency(data.outstanding)}
                    </td>
                  </tr>
                  <tr>
                    <td className={tdClass} colSpan={7}>
                      Of which overdue
                    </td>
                    <td data-label="Of which overdue" className={numClass}>
                      {formatCurrency(data.overdueOutstanding)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="text-theme-text-secondary mt-3 text-xs">
              An advance is accounted for by the expense reports the member submits against it and by cash returned. One
              still outstanding after its due date — {ADVANCE_RETURN_DAYS} days after its check, or after its first
              quarterly statement where the department uses quarterly statements — is overdue: the IRS treats what is
              left as the member&apos;s wages, and the member cannot request another advance until it is settled.
            </p>
          </>
        ))}
    </ReportFrame>
  );
};

// =============================================================================
// Outside the accountable plan
// =============================================================================

const LateSubstantiation: React.FC = () => {
  const period = usePeriod();
  const { start, end, rangeError } = period;

  const load = useCallback(() => financeReportService.lateSubstantiation(start, end), [start, end]);
  const { data, error, loading } = useReport<LateSubstantiationReport>(rangeError ? null : load);

  return (
    <div className="space-y-4">
      <PeriodPicker period={period} />
      <ReportFrame
        title="Outside the accountable plan"
        subtitle={
          data
            ? `Reimbursements paid ${formatCalendarDate(data.start)} to ${formatCalendarDate(data.end)}`
            : 'Expenses reimbursed after they were claimed too late.'
        }
        loading={loading}
        error={rangeError ?? error}
        canDownload={Boolean(data) && !rangeError}
        onDownload={() => financeReportService.lateSubstantiationCsv(start, end)}
      >
        {data && data.rows.length === 0 ? (
          <EmptyState
            compact
            headingLevel={3}
            title="No late expenses"
            description="Nothing reimbursed in this period was claimed after the deadline."
          />
        ) : (
          data && (
            <>
              <div
                className="rwd-table-container overflow-x-auto print:overflow-visible"
                tabIndex={0}
                role="region"
                aria-label="Reimbursements paid"
              >
                <table className="rwd-table rwd-table-wide w-full">
                  <thead className="border-theme-surface-border border-b text-left">
                    <tr>
                      <th scope="col" className={thClass}>
                        Paid
                      </th>
                      <th scope="col" className={thClass}>
                        Member
                      </th>
                      <th scope="col" className={thClass}>
                        Expense
                      </th>
                      <th scope="col" className={thClass}>
                        Incurred
                      </th>
                      <th scope="col" className={thClass}>
                        Submitted
                      </th>
                      <th scope="col" className={thClass}>
                        Confirmed by
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {data.rows.map((row, index) => (
                      <tr key={`${row.reportId}-${String(index)}`}>
                        <td data-label="Paid" className={tdClass}>
                          {formatCalendarDate(row.paidOn)}
                        </td>
                        <td data-label="Member" className={tdClass}>
                          {row.memberName}
                        </td>
                        <td data-label="Expense" className={tdClass}>
                          <div className="min-w-0">
                            {row.description}
                            <span className="text-theme-text-secondary block text-xs">
                              {row.reportNumber}
                              {row.budgetLine ? ` · ${row.budgetLine}` : ''}
                            </span>
                          </div>
                        </td>
                        <td data-label="Incurred" className={tdClass}>
                          {formatCalendarDate(row.incurredOn)}
                        </td>
                        <td data-label="Submitted" className={tdClass}>
                          <div className="min-w-0">
                            {row.submittedOn ? formatCalendarDate(row.submittedOn) : '-'}
                            {row.daysToSubmit != null && (
                              <span className="text-theme-text-secondary block text-xs">
                                {row.daysToSubmit} days later
                              </span>
                            )}
                          </div>
                        </td>
                        <td data-label="Confirmed by" className={tdClass}>
                          {row.acknowledgedByName || '-'}
                        </td>
                        <td data-label="Amount" className={numClass}>
                          {formatCurrency(row.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                    <tr>
                      <td className={tdClass} colSpan={6}>
                        Total
                      </td>
                      <td data-label="Total" className={numClass}>
                        {formatCurrency(data.total)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="text-theme-text-secondary mt-3 text-xs">
                These expenses were claimed after the department&apos;s deadline, so their reimbursement falls outside
                the accountable plan. Ask your payroll or tax adviser whether to report them as taxable pay.
              </p>
            </>
          )
        )}
      </ReportFrame>
    </div>
  );
};

// =============================================================================
// Page
// =============================================================================

// =============================================================================
// Expenses by member
// =============================================================================

const ExpensesByMember: React.FC = () => {
  const period = usePeriod();
  const { start, end, rangeError } = period;

  const load = useCallback(() => financeReportService.expenseSummaryByMember(start, end), [start, end]);
  const { data, error, loading } = useReport<ExpenseSummaryByMemberReport>(rangeError ? null : load);

  return (
    <div className="space-y-4">
      <PeriodPicker period={period} />
      <ReportFrame
        title="Expenses by member"
        subtitle={
          data
            ? `Reimbursed ${formatCalendarDate(data.start)} to ${formatCalendarDate(data.end)}`
            : 'What each member was reimbursed in a period, as the payments register shows it.'
        }
        loading={loading}
        error={rangeError ?? error}
        canDownload={Boolean(data) && !rangeError}
        onDownload={() => financeReportService.expenseSummaryByMemberCsv(start, end)}
      >
        {data && data.rows.length === 0 ? (
          <EmptyState
            compact
            headingLevel={3}
            title="No reimbursements"
            description="No member was reimbursed in this period."
          />
        ) : (
          data && (
            <div
              className="rwd-table-container overflow-x-auto print:overflow-visible"
              tabIndex={0}
              role="region"
              aria-label="Members"
            >
              <table className="rwd-table w-full">
                <thead className="border-theme-surface-border border-b text-left">
                  <tr>
                    <th scope="col" className={thClass}>
                      Member
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Reports paid
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Reimbursed
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-theme-surface-border divide-y">
                  {data.rows.map((row) => (
                    <tr key={row.memberId}>
                      <td data-label="Member" className={tdClass}>
                        <div className="min-w-0">
                          {row.memberName}
                          {row.voidedChecks > 0 && (
                            <span className="text-theme-text-secondary block text-xs">
                              {row.voidedChecks === 1
                                ? 'One check voided'
                                : `${String(row.voidedChecks)} checks voided`}
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Reports paid" className={numClass}>
                        {row.reportCount}
                      </td>
                      <td data-label="Reimbursed" className={numClass}>
                        {formatCurrency(row.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                  <tr>
                    <td className={tdClass} colSpan={2}>
                      Total
                    </td>
                    <td data-label="Total" className={numClass}>
                      {formatCurrency(data.total)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )
        )}
      </ReportFrame>
    </div>
  );
};

// =============================================================================
// Dues delinquency
// =============================================================================

const DuesDelinquency: React.FC = () => {
  const period = usePeriod();
  const { start, end, rangeError } = period;

  const load = useCallback(() => financeReportService.duesDelinquency(start, end), [start, end]);
  const { data, error, loading } = useReport<DuesDelinquencyReport>(rangeError ? null : load);

  return (
    <div className="space-y-4">
      <PeriodPicker period={period} />
      <ReportFrame
        title="Dues delinquency"
        subtitle={
          data
            ? `Dues due ${formatCalendarDate(data.start)} to ${formatCalendarDate(data.end)}, overdue as of ${formatCalendarDate(data.asOf)}`
            : 'Dues falling due in a period, and the members now behind on them.'
        }
        loading={loading}
        error={rangeError ?? error}
        canDownload={Boolean(data) && !rangeError}
        onDownload={() => financeReportService.duesDelinquencyCsv(start, end)}
      >
        {data && (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  ['Expected', data.expected],
                  ['Collected', data.collected],
                  ['Waived', data.waived],
                  ['Outstanding', data.outstanding],
                ] as const
              ).map(([label, amount]) => (
                <div key={label}>
                  <dt className="text-theme-text-secondary text-xs">{label}</dt>
                  <dd className="text-theme-text-primary text-sm font-semibold tabular-nums">
                    {formatCurrency(amount)}
                  </dd>
                </div>
              ))}
            </dl>
            {data.rows.length === 0 ? (
              <EmptyState
                compact
                headingLevel={3}
                title="Nobody is overdue"
                description="No member is overdue on dues that fell due in this period."
              />
            ) : (
              <div
                className="rwd-table-container overflow-x-auto print:overflow-visible"
                tabIndex={0}
                role="region"
                aria-label="Members overdue"
              >
                <table className="rwd-table w-full">
                  <thead className="border-theme-surface-border border-b text-left">
                    <tr>
                      <th scope="col" className={thClass}>
                        Member
                      </th>
                      <th scope="col" className={thClass}>
                        Oldest due
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Records
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Late fees
                      </th>
                      <th scope="col" className={`${thClass} text-right`}>
                        Overdue
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {data.rows.map((row) => (
                      <tr key={row.memberId}>
                        <td data-label="Member" className={tdClass}>
                          {row.memberName}
                        </td>
                        <td data-label="Oldest due" className={tdClass}>
                          {formatCalendarDate(row.oldestDue)}
                          <span className="text-theme-text-secondary block text-xs">
                            {row.daysOverdue === 1 ? '1 day ago' : `${String(row.daysOverdue)} days ago`}
                          </span>
                        </td>
                        <td data-label="Records" className={numClass}>
                          {row.overdueRecords}
                        </td>
                        <td data-label="Late fees" className={numClass}>
                          {formatCurrency(row.lateFees)}
                        </td>
                        <td data-label="Overdue" className={numClass}>
                          {formatCurrency(row.amountOverdue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                    <tr>
                      <td className={tdClass} colSpan={4}>
                        Total ({data.membersOverdue === 1 ? '1 member' : `${String(data.membersOverdue)} members`})
                      </td>
                      <td data-label="Total" className={numClass}>
                        {formatCurrency(data.totalOverdue)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}
      </ReportFrame>
    </div>
  );
};

// =============================================================================
// Purchases by vendor
// =============================================================================

const PurchasesByVendor: React.FC<{ years: FiscalYear[]; fiscalYearId: string; onYear: (id: string) => void }> = ({
  years,
  fiscalYearId,
  onYear,
}) => {
  const load = useCallback(() => financeReportService.purchasesByVendor(fiscalYearId), [fiscalYearId]);
  const { data, error, loading } = useReport<PurchasesByVendorReport>(fiscalYearId ? load : null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <FiscalYearSelect years={years} value={fiscalYearId} onChange={onYear} />
      </div>
      <ReportFrame
        title="Purchases by vendor"
        subtitle={
          data
            ? `${data.fiscalYearName}: approved purchase requests by vendor`
            : 'Approved and paid purchase requests, totalled by vendor.'
        }
        loading={loading}
        error={error}
        canDownload={Boolean(data)}
        onDownload={() => financeReportService.purchasesByVendorCsv(fiscalYearId)}
      >
        {data && data.rows.length === 0 ? (
          <EmptyState
            compact
            headingLevel={3}
            title="No purchases"
            description="No purchase request in this fiscal year has been approved yet."
          />
        ) : (
          data && (
            <div
              className="rwd-table-container overflow-x-auto print:overflow-visible"
              tabIndex={0}
              role="region"
              aria-label="Vendors"
            >
              <table className="rwd-table w-full">
                <thead className="border-theme-surface-border border-b text-left">
                  <tr>
                    <th scope="col" className={thClass}>
                      Vendor
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Requests
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Open
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Paid
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-theme-surface-border divide-y">
                  {data.rows.map((row) => (
                    <tr key={row.vendor ?? ''}>
                      <td data-label="Vendor" className={tdClass}>
                        {row.vendor ?? 'No vendor named'}
                      </td>
                      <td data-label="Requests" className={numClass}>
                        {row.orders}
                      </td>
                      <td data-label="Open" className={numClass}>
                        {formatCurrency(row.open)}
                      </td>
                      <td data-label="Paid" className={numClass}>
                        {formatCurrency(row.paid)}
                      </td>
                      <td data-label="Total" className={numClass}>
                        {formatCurrency(row.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-theme-surface-border border-t-2 font-semibold">
                  <tr>
                    <td className={tdClass} colSpan={2}>
                      Total
                    </td>
                    <td data-label="Open" className={numClass}>
                      {formatCurrency(data.totalOpen)}
                    </td>
                    <td data-label="Paid" className={numClass}>
                      {formatCurrency(data.totalPaid)}
                    </td>
                    <td data-label="Total" className={numClass}>
                      {formatCurrency(data.total)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )
        )}
      </ReportFrame>
    </div>
  );
};

const FinanceReportsPage: React.FC = () => {
  const tablist = useTablist();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('report');
  const active: ReportKey = isReportKey(requested) ? requested : 'budget-vs-actual';

  const [years, setYears] = useState<FiscalYear[] | null>(null);
  const [yearsError, setYearsError] = useState<string | null>(null);
  const [fiscalYearId, setFiscalYearId] = useState('');

  useEffect(() => {
    fiscalYearService
      .list()
      .then((list) => {
        setYears(list);
        const current = list.find((y) => y.status === FiscalYearStatus.ACTIVE) ?? list[0];
        setFiscalYearId(current?.id ?? '');
      })
      .catch((err: unknown) => setYearsError(getErrorMessage(err, 'Could not load the fiscal years')));
  }, []);

  const selectReport = (key: ReportKey) => {
    const next = new URLSearchParams(searchParams);
    next.set('report', key);
    setSearchParams(next, { replace: true });
  };

  const needsYear =
    active !== 'payments-register' &&
    active !== 'late-substantiation' &&
    active !== 'functional-expenses' &&
    active !== 'fund-balances' &&
    active !== 'advances' &&
    active !== 'expenses-by-member' &&
    active !== 'dues-delinquency';

  return (
    <div className="space-y-4">
      <FinancePageHeader title="Finance reports" className="print:hidden" />

      {/* Eleven reports do not fit a phone's width: the strip scrolls sideways, and
          the marker declares that intentional to the mobile presentation sweep. */}
      <div
        className="tab-scroll print:hidden"
        data-mobile-scroll-region
        role="tablist"
        {...tablist}
        aria-label="Reports"
      >
        {REPORT_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active === key}
            className={`mobile-touch-target px-4 py-2 text-sm font-medium whitespace-nowrap ${
              active === key ? 'border-theme-accent-red text-theme-accent-red border-b-2' : 'text-theme-text-secondary'
            }`}
            onClick={() => selectReport(key)}
          >
            {REPORTS[key]}
          </button>
        ))}
      </div>

      {active === 'payments-register' ? (
        <PaymentsRegister />
      ) : active === 'functional-expenses' ? (
        <FunctionalExpenses />
      ) : active === 'fund-balances' ? (
        <FundBalances />
      ) : active === 'advances' ? (
        <Advances />
      ) : active === 'late-substantiation' ? (
        <LateSubstantiation />
      ) : active === 'expenses-by-member' ? (
        <ExpensesByMember />
      ) : active === 'dues-delinquency' ? (
        <DuesDelinquency />
      ) : yearsError ? (
        <p role="alert" className="alert-danger text-sm">
          {yearsError}
        </p>
      ) : years === null ? (
        <p className="text-theme-text-secondary text-sm">Loading…</p>
      ) : needsYear && years.length === 0 ? (
        <EmptyState title="No fiscal years" description="Create a fiscal year in Finance settings first." />
      ) : active === 'amendment-log' ? (
        <AmendmentLog years={years} fiscalYearId={fiscalYearId} onYear={setFiscalYearId} />
      ) : active === 'purchases-by-vendor' ? (
        <PurchasesByVendor years={years} fiscalYearId={fiscalYearId} onYear={setFiscalYearId} />
      ) : active === 'screening-costs' ? (
        <ScreeningCosts years={years} fiscalYearId={fiscalYearId} onYear={setFiscalYearId} />
      ) : (
        <BudgetVsActual years={years} fiscalYearId={fiscalYearId} onYear={setFiscalYearId} />
      )}
    </div>
  );
};

export default FinanceReportsPage;
