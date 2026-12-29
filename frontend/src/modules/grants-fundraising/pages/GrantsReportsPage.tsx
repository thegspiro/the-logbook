/**
 * Grants Reports Page
 *
 * Two-tab reports dashboard with date range filtering.
 * - "Grants" tab: KPI cards, compliance summary, spending by category
 * - "Fundraising" tab: KPI cards, donations by payment method, monthly totals
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  BarChart3,
  TrendingUp,
  DollarSign,
  FileText,
  Users,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
} from 'lucide-react';
import { grantsService } from '../services/api';
import type { GrantReport, FundraisingReport } from '../types';
import { COMPLIANCE_STATUS_COLORS } from '../types';
import { budgetItemCategoryLabel } from '../utils/labels';

import { formatCurrency, formatCurrencyWhole } from '@/utils/currencyFormatting';
import { formatCalendarDate, getTodayLocalDate } from '@/utils/dateFormatting';
import { useTimezone } from '@/hooks/useTimezone';
import { FIELD_ERROR_CLASS } from '@/components/ux/FormField';

const formatPercent = (value: number): string =>
  new Intl.NumberFormat('en-US', {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value / 100);

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  check: 'Check',
  credit_card: 'Credit Card',
  bank_transfer: 'Bank Transfer',
  paypal: 'PayPal',
  venmo: 'Venmo',
  other: 'Other',
};

const BAR_COLORS = [
  'bg-red-500',
  'bg-blue-500',
  'bg-green-500',
  'bg-yellow-500',
  'bg-purple-500',
  'bg-indigo-500',
  'bg-teal-500',
  'bg-orange-500',
  'bg-pink-500',
];

type TabId = 'grants' | 'fundraising';

// =============================================================================
// Subcomponents
// =============================================================================

/** KPI card with icon, label, and formatted value. */
const KpiCard: React.FC<{
  label: string;
  value: string;
  icon: React.ReactNode;
  color?: string;
}> = ({ label, value, icon, color }) => (
  <div className="card p-4">
    <div className="flex items-center gap-3">
      <div className={`rounded-lg p-2 ${color ?? 'bg-theme-surface-secondary'}`}>{icon}</div>
      <div>
        <p className="text-theme-text-secondary text-xs uppercase">{label}</p>
        <p className="text-theme-text-primary text-xl font-bold">{value}</p>
      </div>
    </div>
  </div>
);

/** Simple horizontal bar chart using Tailwind CSS divs. */
const HorizontalBarChart: React.FC<{
  items: { label: string; value: number }[];
  formatValue?: (v: number) => string;
}> = ({ items, formatValue }) => {
  const maxValue = Math.max(...items.map((i) => i.value), 1);
  const fmt = formatValue ?? ((v: number) => String(v));

  return (
    <div className="space-y-2">
      {items.map((item, idx) => {
        const pct = Math.round((item.value / maxValue) * 100);
        const color = BAR_COLORS[idx % BAR_COLORS.length] ?? 'bg-theme-text-muted';

        return (
          <div key={item.label}>
            <div className="mb-0.5 flex items-center justify-between text-sm">
              <span className="text-theme-text-secondary mr-2 truncate">{item.label}</span>
              <span className="text-theme-text-primary shrink-0 font-medium">{fmt(item.value)}</span>
            </div>
            <div className="bg-theme-surface-hover h-4 w-full overflow-hidden rounded">
              <div className={`h-full rounded transition-all ${color}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
};

// =============================================================================
// Default date range
// =============================================================================

function getDefaultDateRange(tz: string): { start: string; end: string } {
  // Derive the year from the organization's own local "today" (a
  // "YYYY-MM-DD" string) rather than the browser's `Date.getFullYear()`
  // and a `Date` round-trip through `tz` — near midnight on New Year's,
  // the browser's timezone and the org's can disagree on what year (or
  // even day) it currently is there, producing a start date after the
  // end date.
  const today = getTodayLocalDate(tz);
  const year = today.slice(0, 4);
  return {
    start: `${year}-01-01`,
    end: today,
  };
}

// =============================================================================
// Main Component
// =============================================================================

const GrantsReportsPage: React.FC = () => {
  const tz = useTimezone();
  const defaults = getDefaultDateRange(tz);

  const [activeTab, setActiveTab] = useState<TabId>('grants');
  const [startDate, setStartDate] = useState(defaults.start);
  const [endDate, setEndDate] = useState(defaults.end);
  const [grantReport, setGrantReport] = useState<GrantReport | null>(null);
  const [fundraisingReport, setFundraisingReport] = useState<FundraisingReport | null>(null);
  const [isLoadingGrants, setIsLoadingGrants] = useState(false);
  const [isLoadingFundraising, setIsLoadingFundraising] = useState(false);

  const [grantFailed, setGrantFailed] = useState(false);
  const [fundraisingFailed, setFundraisingFailed] = useState(false);

  // Each date change starts a load, so only the newest may set a report: an
  // earlier range's slower answer must not replace it. A failure clears the
  // report and says so, rather than leaving the previous range's figures
  // under the new dates.
  const loadRequest = useRef(0);
  const rangeReversed = Boolean(startDate && endDate && endDate < startDate);
  const loadReports = useCallback(async () => {
    const request = ++loadRequest.current;
    const isCurrent = () => request === loadRequest.current;
    if (rangeReversed) {
      setGrantReport(null);
      setFundraisingReport(null);
      setGrantFailed(false);
      setFundraisingFailed(false);
      setIsLoadingGrants(false);
      setIsLoadingFundraising(false);
      return;
    }
    setIsLoadingGrants(true);
    setIsLoadingFundraising(true);
    const dateParams: { startDate?: string; endDate?: string } = {};
    if (startDate) dateParams.startDate = startDate;
    if (endDate) dateParams.endDate = endDate;

    try {
      const gr = await grantsService.getGrantReport(dateParams);
      if (!isCurrent()) return;
      setGrantReport(gr);
      setGrantFailed(false);
    } catch {
      if (!isCurrent()) return;
      setGrantReport(null);
      setGrantFailed(true);
    } finally {
      if (isCurrent()) setIsLoadingGrants(false);
    }

    try {
      const fr = await grantsService.getFundraisingReport(dateParams);
      if (!isCurrent()) return;
      setFundraisingReport(fr);
      setFundraisingFailed(false);
    } catch {
      if (!isCurrent()) return;
      setFundraisingReport(null);
      setFundraisingFailed(true);
    } finally {
      if (isCurrent()) setIsLoadingFundraising(false);
    }
  }, [startDate, endDate, rangeReversed]);

  const loadFailedNotice = (what: string) => (
    <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
      <p>The {what} report could not be loaded.</p>
      <button type="button" className="btn-secondary btn-sm" onClick={() => void loadReports()}>
        Try again
      </button>
    </div>
  );

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  // Derived data for grant reports
  const spendingByCategory = grantReport?.spendingByCategory
    ? Object.entries(grantReport.spendingByCategory).map(([label, value]) => ({
        label: budgetItemCategoryLabel(label),
        value,
      }))
    : [];

  // Derived data for fundraising reports
  const donationsByMethod = fundraisingReport?.donationsByMethod
    ? Object.entries(fundraisingReport.donationsByMethod)
    : [];

  // Money fields serialize as JSON strings (backend `Decimal`, see
  // currencyFormatting.ts's `Money` doc comment). `+` on two strings
  // concatenates instead of adding, so this must coerce explicitly rather
  // than rely on the declared `number` type — matching the same guard
  // DonationsPage.tsx already uses for its own donation-amount total.
  const donationsByMethodTotal = donationsByMethod.reduce((sum, [, v]) => sum + Number(v), 0);

  const monthlyTotals = fundraisingReport?.monthlyTotals ?? [];

  // Tab definitions
  const tabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
    {
      id: 'grants',
      label: 'Grants',
      icon: <FileText className="h-4 w-4" />,
    },
    {
      id: 'fundraising',
      label: 'Fundraising',
      icon: <DollarSign className="h-4 w-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-theme-text-primary text-2xl font-bold">Grants &amp; Fundraising Reports</h1>
        <p className="text-theme-text-secondary mt-1 text-sm">
          Grant results and fundraising totals for the dates you choose
        </p>
      </div>

      {/* Date Range Filter */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-theme-text-secondary text-sm font-medium">Date Range</span>
          <input
            type="date"
            aria-label="Start date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="form-input-sm"
          />
          <span className="text-theme-text-secondary text-sm">to</span>
          <input
            type="date"
            aria-label="End date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="form-input-sm"
          />
        </div>
        {rangeReversed && (
          <p role="alert" className={`mt-2 text-sm ${FIELD_ERROR_CLASS}`}>
            The end date cannot be before the start date.
          </p>
        )}
      </div>

      {/* Tabs */}
      <div className="segmented-group hscroll flex space-x-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`touch:min-h-11 flex flex-1 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === tab.id
                ? 'bg-red-800 text-white'
                : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* ================================================================== */}
      {/* Grant Reports Tab                                                  */}
      {/* ================================================================== */}
      {activeTab === 'grants' && (
        <section>
          {isLoadingGrants ? (
            <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
              <Loader2 className="h-6 w-6 animate-spin text-red-500" />
            </div>
          ) : grantFailed ? (
            loadFailedNotice('grant')
          ) : grantReport ? (
            <div className="space-y-6">
              {/* KPI Cards */}
              <div className="card-grid gap-4 [--card-grid-min:14rem]">
                <KpiCard
                  label="Total Applications"
                  value={String(grantReport.totalApplications)}
                  icon={<FileText className="h-5 w-5 text-blue-600 dark:text-blue-400" />}
                  color="bg-blue-100 dark:bg-blue-900/30"
                />
                <KpiCard
                  label="Total Requested"
                  value={formatCurrencyWhole(grantReport.totalRequested)}
                  icon={<DollarSign className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />}
                  color="bg-indigo-100 dark:bg-indigo-900/30"
                />
                <KpiCard
                  label="Total Awarded"
                  value={formatCurrencyWhole(grantReport.totalAwarded)}
                  icon={<DollarSign className="h-5 w-5 text-green-700 dark:text-green-400" />}
                  color="bg-green-100 dark:bg-green-900/30"
                />
                <KpiCard
                  label="Total Spent"
                  value={formatCurrencyWhole(grantReport.totalSpent)}
                  icon={<BarChart3 className="h-5 w-5 text-orange-700 dark:text-orange-400" />}
                  color="bg-orange-100 dark:bg-orange-900/30"
                />
                <KpiCard
                  label="Success Rate"
                  value={`${grantReport.successRate}%`}
                  icon={<TrendingUp className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />}
                  color="bg-emerald-100 dark:bg-emerald-900/30"
                />
                <KpiCard
                  label="Awarded / Denied"
                  value={`${grantReport.awardedCount} / ${grantReport.deniedCount}`}
                  icon={<FileText className="h-5 w-5 text-purple-600 dark:text-purple-400" />}
                  color="bg-purple-100 dark:bg-purple-900/30"
                />
              </div>

              {/* Compliance Summary */}
              <div className="card p-5">
                <h2 className="text-theme-text-primary mb-3 font-semibold">Compliance Summary</h2>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                  <div className="flex items-center gap-2">
                    <span className="bg-theme-surface-secondary text-theme-text-secondary inline-flex rounded-full px-2 py-0.5 text-xs font-medium">
                      Total
                    </span>
                    <span className="text-theme-text-primary font-bold">
                      {grantReport.complianceSummary.totalTasks}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${COMPLIANCE_STATUS_COLORS['completed'] ?? ''}`}
                    >
                      <CheckCircle2 className="mr-1 h-3 w-3" />
                      Completed
                    </span>
                    <span className="text-theme-text-primary font-bold">{grantReport.complianceSummary.completed}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${COMPLIANCE_STATUS_COLORS['overdue'] ?? ''}`}
                    >
                      <AlertTriangle className="mr-1 h-3 w-3" />
                      Overdue
                    </span>
                    <span className="text-theme-text-primary font-bold">{grantReport.complianceSummary.overdue}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${COMPLIANCE_STATUS_COLORS['pending'] ?? ''}`}
                    >
                      <Clock className="mr-1 h-3 w-3" />
                      Pending
                    </span>
                    <span className="text-theme-text-primary font-bold">{grantReport.complianceSummary.pending}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${COMPLIANCE_STATUS_COLORS['waived'] ?? ''}`}
                    >
                      Waived
                    </span>
                    <span data-testid="compliance-waived" className="text-theme-text-primary font-bold">
                      {grantReport.complianceSummary.waived}
                    </span>
                  </div>
                </div>
              </div>

              {/* Spending by Category */}
              {spendingByCategory.length > 0 && (
                <div className="card p-5">
                  <h2 className="text-theme-text-primary mb-4 font-semibold">Spending by Category</h2>
                  <HorizontalBarChart items={spendingByCategory} formatValue={formatCurrency} />
                </div>
              )}
            </div>
          ) : (
            <div className="card p-8 text-center">
              <FileText className="text-theme-text-secondary mx-auto mb-2 h-8 w-8 opacity-40" />
              <p className="text-theme-text-secondary text-sm">
                No grant report data available for the selected period.
              </p>
            </div>
          )}
        </section>
      )}

      {/* ================================================================== */}
      {/* Fundraising Reports Tab                                            */}
      {/* ================================================================== */}
      {activeTab === 'fundraising' && (
        <section>
          {isLoadingFundraising ? (
            <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
              <Loader2 className="h-6 w-6 animate-spin text-red-500" />
            </div>
          ) : fundraisingFailed ? (
            loadFailedNotice('fundraising')
          ) : fundraisingReport ? (
            <div className="space-y-6">
              {/* KPI Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard
                  label="Total Raised"
                  value={formatCurrencyWhole(fundraisingReport.totalDonations)}
                  icon={<DollarSign className="h-5 w-5 text-green-700 dark:text-green-400" />}
                  color="bg-green-100 dark:bg-green-900/30"
                />
                <KpiCard
                  label="Donation Count"
                  value={String(fundraisingReport.donationCount)}
                  icon={<BarChart3 className="h-5 w-5 text-blue-600 dark:text-blue-400" />}
                  color="bg-blue-100 dark:bg-blue-900/30"
                />
                <KpiCard
                  label="Unique Donors"
                  value={String(fundraisingReport.uniqueDonors)}
                  icon={<Users className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />}
                  color="bg-indigo-100 dark:bg-indigo-900/30"
                />
                <KpiCard
                  label="Average Gift"
                  value={formatCurrency(fundraisingReport.averageGift)}
                  icon={<TrendingUp className="h-5 w-5 text-purple-600 dark:text-purple-400" />}
                  color="bg-purple-100 dark:bg-purple-900/30"
                />
              </div>

              {/* Donations by Payment Method */}
              {donationsByMethod.length > 0 && (
                <div className="card p-5">
                  <h2 className="text-theme-text-primary mb-4 font-semibold">Donations by Payment Method</h2>
                  <ul className="divide-theme-surface-border divide-y">
                    {donationsByMethod.map(([method, amount]) => {
                      const pct = donationsByMethodTotal > 0 ? (Number(amount) / donationsByMethodTotal) * 100 : 0;

                      return (
                        <li key={method} className="flex items-center justify-between py-2.5">
                          <span className="text-theme-text-primary text-sm">
                            {PAYMENT_METHOD_LABELS[method] ?? method}
                          </span>
                          <div className="flex items-center gap-3">
                            <span className="text-theme-text-primary text-sm font-medium">
                              {formatCurrency(amount)}
                            </span>
                            <span className="text-theme-text-secondary w-14 text-right text-xs">
                              {formatPercent(pct)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Monthly Totals */}
              {monthlyTotals.length > 0 && (
                <div className="card p-5">
                  <h2 className="text-theme-text-primary mb-4 font-semibold">Monthly Totals</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-theme-surface-border border-b text-left">
                          <th scope="col" className="text-theme-text-secondary pb-2 font-medium">
                            Month
                          </th>
                          <th scope="col" className="text-theme-text-secondary pb-2 text-right font-medium">
                            Total
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {monthlyTotals.map((row) => (
                          <tr key={row.month} className="border-theme-surface-border border-b last:border-0">
                            <td className="text-theme-text-primary py-2">
                              {/* "2026-10" is a calendar month, not an instant (W69). */}
                              {/^\d{4}-\d{2}$/.test(row.month)
                                ? formatCalendarDate(`${row.month}-01`, { year: 'numeric', month: 'long' })
                                : row.month}
                            </td>
                            <td className="text-theme-text-primary py-2 text-right font-medium">
                              {formatCurrency(row.total)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="card p-8 text-center">
              <DollarSign className="text-theme-text-secondary mx-auto mb-2 h-8 w-8 opacity-40" />
              <p className="text-theme-text-secondary text-sm">
                No fundraising report data available for the selected period.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default GrantsReportsPage;
