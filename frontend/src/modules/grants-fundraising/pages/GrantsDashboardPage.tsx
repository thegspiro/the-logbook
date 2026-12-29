/**
 * Grants & Fundraising Dashboard Page
 *
 * Main dashboard for the Grants & Fundraising module showing KPI cards,
 * grant pipeline summary, upcoming deadlines, compliance tasks, and
 * recent donations.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  DollarSign,
  FileText,
  Clock,
  TrendingUp,
  Megaphone,
  Users,
  HandCoins,
  BarChart3,
  AlertTriangle,
  CalendarClock,
  ClipboardCheck,
} from 'lucide-react';
import { useGrantsStore } from '../store/grantsStore';
import type {
  GrantOpportunity,
  GrantComplianceTask,
  Donation,
  Donor,
  FundraisingCampaign,
  PipelineSummaryItem,
} from '../types';
import { fundraisingService } from '../services/api';
import { donorDisplayName } from '../utils/labels';
import { APPLICATION_STATUS_COLORS, COMPLIANCE_STATUS_COLORS } from '../types';
import { Skeleton, SkeletonRow } from '../../../components/ux/Skeleton';
import { KpiTile } from '../../../components/ux/KpiTile';
import { formatDate, calendarDaysFromToday } from '../../../utils/dateFormatting';
import { formatCurrency, formatCurrencyWhole } from '@/utils/currencyFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { useAuthStore } from '../../../stores/authStore';
import { StatGrid } from '../../../components/ux/StatGrid';

// =============================================================================
// Payment Method Labels
// =============================================================================

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  check: 'Check',
  credit_card: 'Credit Card',
  bank_transfer: 'Bank Transfer',
  paypal: 'PayPal',
  venmo: 'Venmo',
  other: 'Other',
};

// =============================================================================
// Pipeline Status Labels
// =============================================================================

const COMPLIANCE_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  in_progress: 'In Progress',
  completed: 'Completed',
  overdue: 'Overdue',
  waived: 'Waived',
};

const PIPELINE_STATUS_LABELS: Record<string, string> = {
  researching: 'Researching',
  preparing: 'Preparing',
  internal_review: 'Internal Review',
  submitted: 'Submitted',
  under_review: 'Under Review',
  awarded: 'Awarded',
  denied: 'Denied',
  active: 'Active',
  reporting: 'Reporting',
  closed: 'Closed',
};

// =============================================================================
// Deadline Urgency Helpers
// =============================================================================

/**
 * Whole calendar days from the department's today to a date-only value.
 * W68: `daysUntil` read "2026-10-15" as UTC midnight and floored the
 * difference from now, so a task due today read Overdue by mid-morning and a
 * deadline 36 days out read "35d left".
 */
const daysUntil = (dateOnly: string, timezone: string): number => calendarDaysFromToday(dateOnly, timezone) ?? NaN;

const getDeadlineColor = (deadlineDate: string | null, timezone: string): string => {
  if (!deadlineDate) return 'text-theme-text-secondary';
  const days = daysUntil(deadlineDate, timezone);
  if (isNaN(days)) return 'text-theme-text-secondary';
  if (days < 14) return 'text-red-800 dark:text-red-400';
  if (days < 30) return 'text-amber-800 dark:text-yellow-600';
  return 'text-green-700 dark:text-green-600';
};

const getDeadlineBadgeColor = (deadlineDate: string | null, timezone: string): string => {
  if (!deadlineDate) return 'bg-theme-surface-secondary text-theme-text-secondary';
  const days = daysUntil(deadlineDate, timezone);
  if (isNaN(days)) return 'bg-theme-surface-secondary text-theme-text-secondary';
  if (days < 14) return 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400';
  if (days < 30) return 'bg-amber-100 dark:bg-yellow-500/20 text-amber-800 dark:text-yellow-400';
  return 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400';
};

// =============================================================================
// Loading Skeleton for the Dashboard
// =============================================================================

const DashboardSkeleton: React.FC = () => (
  <div className="space-y-6" aria-label="Loading dashboard" role="status" aria-live="polite">
    <span className="sr-only">Loading...</span>

    {/* KPI Row 1 */}
    <StatGrid columns={4}>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={`kpi1-${String(i)}`} className="card p-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10" rounded="lg" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-6 w-16" />
            </div>
          </div>
        </div>
      ))}
    </StatGrid>

    {/* KPI Row 2 */}
    <StatGrid columns={4}>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={`kpi2-${String(i)}`} className="card p-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10" rounded="lg" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-6 w-16" />
            </div>
          </div>
        </div>
      ))}
    </StatGrid>

    {/* Pipeline Summary */}
    <div className="card p-4">
      <Skeleton className="mb-3 h-5 w-40" />
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 10 }).map((_, i) => (
          <Skeleton key={`pipe-${String(i)}`} className="h-7 w-24" rounded="full" />
        ))}
      </div>
    </div>

    {/* Two-column section */}
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="card">
        <div className="border-theme-surface-border border-b p-4">
          <Skeleton className="h-5 w-44" />
        </div>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={`dl-${String(i)}`} className="border-theme-surface-border border-b last:border-b-0">
            <SkeletonRow columns={3} />
          </div>
        ))}
      </div>
      <div className="card">
        <div className="border-theme-surface-border border-b p-4">
          <Skeleton className="h-5 w-44" />
        </div>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={`ct-${String(i)}`} className="border-theme-surface-border border-b last:border-b-0">
            <SkeletonRow columns={3} />
          </div>
        ))}
      </div>
    </div>

    {/* Recent Donations Table */}
    <div className="card">
      <div className="border-theme-surface-border border-b p-4">
        <Skeleton className="h-5 w-36" />
      </div>
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={`don-${String(i)}`} className="border-theme-surface-border border-b last:border-b-0">
          <SkeletonRow columns={5} />
        </div>
      ))}
    </div>
  </div>
);

// =============================================================================
// Grant Pipeline Summary
// =============================================================================

interface PipelineSummaryProps {
  items: PipelineSummaryItem[];
}

const PipelineSummary: React.FC<PipelineSummaryProps> = ({ items }) => {
  // Every status an application can hold, so each one is counted somewhere.
  const orderedStatuses = [
    'researching',
    'preparing',
    'internal_review',
    'submitted',
    'under_review',
    'awarded',
    'denied',
    'active',
    'reporting',
    'closed',
  ];

  const statusMap = new Map(items.map((item) => [item.status, item]));

  return (
    <div className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-theme-text-primary text-sm font-semibold">Grant Pipeline</h2>
        <Link
          to="/grants/applications"
          className="touch-target-phone text-theme-accent-red text-xs font-medium hover:underline"
        >
          View All
        </Link>
      </div>
      <div className="flex flex-wrap gap-2">
        {orderedStatuses.map((status) => {
          const item = statusMap.get(status);
          const count = item?.count ?? 0;
          const colorClass =
            APPLICATION_STATUS_COLORS[status] ?? 'bg-theme-surface-secondary text-theme-text-secondary';

          return (
            <Link
              key={status}
              to={`/grants/applications?status=${status}`}
              className={`touch-target-phone inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-opacity hover:opacity-80 ${colorClass}`}
            >
              {/* The space keeps the link's name "Submitted 3" rather than "Submitted3". */}
              <span>{PIPELINE_STATUS_LABELS[status] ?? status}</span> <span className="font-bold">{count}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
};

// =============================================================================
// Upcoming Deadlines Section
// =============================================================================

interface UpcomingDeadlinesProps {
  deadlines: GrantOpportunity[];
  timezone: string;
}

const UpcomingDeadlines: React.FC<UpcomingDeadlinesProps> = ({ deadlines, timezone }) => (
  <div className="card">
    <div className="border-theme-surface-border flex items-center justify-between border-b p-4">
      <div className="flex items-center gap-2">
        <CalendarClock className="text-theme-text-secondary h-4 w-4" />
        <h2 className="text-theme-text-primary text-sm font-semibold">Upcoming Deadlines</h2>
      </div>
      <Link
        to="/grants/opportunities"
        className="touch-target-phone text-theme-accent-red text-xs font-medium hover:underline"
      >
        View All
      </Link>
    </div>
    {deadlines.length === 0 ? (
      <div className="flex flex-col items-center justify-center py-8">
        <CalendarClock className="text-theme-text-secondary mb-2 h-8 w-8 opacity-40" />
        <p className="text-theme-text-secondary text-sm">No upcoming deadlines</p>
      </div>
    ) : (
      <ul className="divide-theme-surface-border divide-y">
        {deadlines.map((opp) => {
          const days = opp.deadlineDate ? daysUntil(opp.deadlineDate, timezone) : NaN;
          const deadlineColor = getDeadlineColor(opp.deadlineDate, timezone);
          const badgeColor = getDeadlineBadgeColor(opp.deadlineDate, timezone);

          return (
            <li key={opp.id} className="hover:bg-theme-surface-hover p-4 transition-colors">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-theme-text-primary truncate text-sm font-medium">{opp.name}</p>
                  <p className="text-theme-text-secondary mt-0.5 truncate text-xs">{opp.agency}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`text-xs font-medium ${deadlineColor}`}>
                    {opp.deadlineDate ? formatDate(opp.deadlineDate, timezone) : 'No deadline'}
                  </p>
                  {!isNaN(days) && (
                    <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${badgeColor}`}>
                      {days < 0 ? 'Past due' : days === 0 ? 'Today' : `${String(days)}d left`}
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    )}
  </div>
);

// =============================================================================
// Compliance Tasks Due Section
// =============================================================================

interface ComplianceTasksProps {
  tasks: GrantComplianceTask[];
  timezone: string;
}

const ComplianceTasksDue: React.FC<ComplianceTasksProps> = ({ tasks, timezone }) => (
  <div className="card">
    <div className="border-theme-surface-border flex items-center justify-between border-b p-4">
      <div className="flex items-center gap-2">
        <ClipboardCheck className="text-theme-text-secondary h-4 w-4" />
        <div>
          <h2 className="text-theme-text-primary text-sm font-semibold">Compliance Tasks Due</h2>
          <p className="text-theme-text-secondary text-xs">Overdue, or due in the next 30 days</p>
        </div>
      </div>
    </div>
    {tasks.length === 0 ? (
      <div className="flex flex-col items-center justify-center py-8">
        <ClipboardCheck className="text-theme-text-secondary mb-2 h-8 w-8 opacity-40" />
        <p className="text-theme-text-secondary text-sm">No compliance tasks due</p>
      </div>
    ) : (
      <ul className="divide-theme-surface-border divide-y">
        {tasks.map((task) => {
          const statusColor =
            COMPLIANCE_STATUS_COLORS[task.status] ?? 'bg-theme-surface-secondary text-theme-text-secondary';
          const days = daysUntil(task.dueDate, timezone);
          const urgentClass = !isNaN(days) && days < 7 ? 'text-red-800 dark:text-red-400' : 'text-theme-text-secondary';

          return (
            <li key={task.id} className="hover:bg-theme-surface-hover p-4 transition-colors">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-theme-text-primary truncate text-sm font-medium">{task.title}</p>
                  <div className="mt-1 flex items-center gap-2">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusColor}`}>
                      {COMPLIANCE_STATUS_LABELS[task.status] ?? task.status}
                    </span>
                    <Link
                      to={`/grants/applications/${task.applicationId}`}
                      className="touch:min-h-11 touch:inline-flex touch:items-center text-xs text-red-600 hover:text-red-700 hover:underline"
                    >
                      View Grant
                    </Link>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`text-xs font-medium ${urgentClass}`}>{formatDate(task.dueDate, timezone)}</p>
                  {!isNaN(days) && days < 7 && (
                    <span className="mt-1 inline-flex items-center gap-1 text-xs text-red-800 dark:text-red-400">
                      <AlertTriangle className="h-3 w-3" />
                      {days < 0 ? 'Overdue' : days === 0 ? 'Due today' : `${String(days)}d left`}
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    )}
  </div>
);

// =============================================================================
// Recent Donations Table
// =============================================================================

interface RecentDonationsProps {
  donations: Donation[];
  timezone: string;
  /** Directory donors' names by id; a gift from one stores only the id. */
  donorNames: ReadonlyMap<string, string>;
  campaignNames: ReadonlyMap<string, string>;
}

const RecentDonationsTable: React.FC<RecentDonationsProps> = ({ donations, timezone, donorNames, campaignNames }) => (
  <div className="card">
    <div className="border-theme-surface-border flex items-center justify-between border-b p-4">
      <div className="flex items-center gap-2">
        <HandCoins className="text-theme-text-secondary h-4 w-4" />
        <h2 className="text-theme-text-primary text-sm font-semibold">Recent Donations</h2>
      </div>
      <Link
        to="/grants/donations"
        className="touch-target-phone text-theme-accent-red text-xs font-medium hover:underline"
      >
        View All
      </Link>
    </div>
    {donations.length === 0 ? (
      <div className="flex flex-col items-center justify-center py-8">
        <HandCoins className="text-theme-text-secondary mb-2 h-8 w-8 opacity-40" />
        <p className="text-theme-text-secondary text-sm">No recent donations</p>
      </div>
    ) : (
      // px-2 rather than px-4 keeps the five columns, every text cell wrapped and
      // the amount to the cent, inside the narrow tier's 32rem with WebKit's
      // wider text (min-content ~29rem in Chromium).
      <div className="rwd-table-container overflow-x-auto">
        <table className="rwd-table rwd-table-narrow w-full">
          <thead>
            <tr className="border-theme-surface-border bg-theme-surface border-b">
              <th
                scope="col"
                className="text-theme-text-secondary px-2 py-3 text-left text-xs font-medium tracking-wider uppercase"
              >
                Date
              </th>
              <th
                scope="col"
                className="text-theme-text-secondary px-2 py-3 text-left text-xs font-medium tracking-wider uppercase"
              >
                Donor
              </th>
              <th
                scope="col"
                className="text-theme-text-secondary px-2 py-3 text-right text-xs font-medium tracking-wider uppercase"
              >
                Amount
              </th>
              <th
                scope="col"
                className="text-theme-text-secondary px-2 py-3 text-left text-xs font-medium tracking-wider uppercase"
              >
                Campaign
              </th>
              <th
                scope="col"
                className="text-theme-text-secondary px-2 py-3 text-left text-xs font-medium tracking-wider uppercase"
              >
                Method
              </th>
            </tr>
          </thead>
          <tbody className="divide-theme-surface-border divide-y">
            {donations.map((donation) => (
              <tr key={donation.id} className="hover:bg-theme-surface-hover transition-colors">
                <td data-label="Date" className="text-theme-text-primary px-2 py-3 text-sm">
                  {formatDate(donation.donationDate, timezone)}
                </td>
                <td data-label="Donor" className="text-theme-text-primary px-2 py-3 text-sm font-medium">
                  {donation.isAnonymous
                    ? 'Anonymous'
                    : (donation.donorName ??
                      (donation.donorId ? donorNames.get(donation.donorId) : undefined) ??
                      'Unknown')}
                </td>
                <td
                  data-label="Amount"
                  className="text-theme-text-primary px-2 py-3 text-right text-sm font-semibold whitespace-nowrap"
                >
                  {formatCurrency(Number(donation.amount))}
                </td>
                <td data-label="Campaign" className="text-theme-text-secondary px-2 py-3 text-sm">
                  {donation.campaignId ? (
                    // No per-campaign detail route exists in this module
                    // (`routes.tsx` registers only the `/grants/campaigns`
                    // list) — link there rather than to a route that
                    // doesn't exist, which previously matched the app's
                    // catch-all and silently redirected to `/`.
                    <Link
                      to="/grants/campaigns"
                      className="touch:min-h-11 touch:inline-flex touch:items-center text-red-600 hover:text-red-700 hover:underline"
                    >
                      {campaignNames.get(donation.campaignId) ?? 'View Campaign'}
                    </Link>
                  ) : (
                    <span className="text-theme-text-secondary">--</span>
                  )}
                </td>
                <td data-label="Method" className="text-theme-text-secondary px-2 py-3 text-sm">
                  {PAYMENT_METHOD_LABELS[donation.paymentMethod] ?? donation.paymentMethod}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </div>
);

// =============================================================================
// Main Dashboard Component
// =============================================================================

const GrantsDashboardPage: React.FC = () => {
  const tz = useTimezone();
  // create_application requires fundraising.manage; the /grants route itself
  // is gated only at fundraising.view, so a viewer can reach this dashboard.
  const canManage = useAuthStore((s) => s.checkPermission)('fundraising.manage');
  const { dashboard, isLoading, error, fetchDashboard, clearError } = useGrantsStore();
  // Set once a load has finished, so a dashboard that never arrived is said
  // to have failed rather than drawn as zeros (the error banner clears itself).
  const [loadSettled, setLoadSettled] = useState(false);
  const [donors, setDonors] = useState<Donor[]>([]);

  const load = useCallback(() => {
    void fetchDashboard().finally(() => setLoadSettled(true));
  }, [fetchDashboard]);

  useEffect(() => {
    load();
  }, [load]);

  const recentDonations = useMemo(() => (dashboard?.recentDonations ?? []).slice(0, 10), [dashboard]);
  // A gift from a directory donor stores only donor_id, as on the Donations
  // page; the directory is read only when a recent gift needs a name from it.
  // The donor list is masked for a view-only caller (GF-8), so naming from it
  // cannot reveal an anonymous donor.
  const needsDonorNames = recentDonations.some((d) => !d.isAnonymous && !d.donorName && d.donorId);
  useEffect(() => {
    if (!needsDonorNames) return undefined;
    let cancelled = false;
    fundraisingService
      .listDonors()
      .then((list) => {
        if (!cancelled) setDonors(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [needsDonorNames]);
  const donorNames = useMemo(() => new Map(donors.map((d) => [d.id, donorDisplayName(d)])), [donors]);

  const [campaigns, setCampaigns] = useState<FundraisingCampaign[]>([]);
  const needsCampaignNames = recentDonations.some((d) => d.campaignId);
  useEffect(() => {
    if (!needsCampaignNames) return undefined;
    let cancelled = false;
    fundraisingService
      .listCampaigns()
      .then((list) => {
        if (!cancelled) setCampaigns(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [needsCampaignNames]);
  const campaignNames = useMemo(() => new Map(campaigns.map((c) => [c.id, c.name])), [campaigns]);

  useEffect(() => {
    if (error) {
      // Error is displayed inline; clear it after it renders
      const timer = setTimeout(() => {
        clearError();
      }, 10000);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [error, clearError]);

  if (!dashboard && !isLoading && loadSettled) {
    return (
      <div className="space-y-6">
        <h1 className="text-theme-text-primary text-2xl font-bold">Grants & Fundraising</h1>
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p>The dashboard could not be loaded.</p>
          <button type="button" className="btn-secondary btn-sm" onClick={load}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-theme-text-primary text-2xl font-bold">Grants & Fundraising</h1>
          <p className="text-theme-text-secondary mt-1 text-sm">
            Overview of grants, campaigns, and fundraising activity
          </p>
        </div>
        <DashboardSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="page-header gap-4 sm:items-center">
        <div className="page-header-title">
          <h1 className="text-theme-text-primary text-2xl font-bold">Grants & Fundraising</h1>
          <p className="text-theme-text-secondary mt-1 text-sm">
            Overview of grants, campaigns, and fundraising activity
          </p>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            <Link
              to="/grants/applications/new"
              className="touch:min-h-11 inline-flex items-center gap-2 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900"
            >
              <FileText className="h-4 w-4" />
              New Application
            </Link>
          </div>
        )}
      </div>

      {/* Error Banner */}
      {error && (
        <div className="alert-danger text-theme-alert-danger-text flex items-center gap-3 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {/* KPI Row 1 */}
      <StatGrid columns={4}>
        <KpiTile
          label="Total Grant Funding"
          value={formatCurrencyWhole(dashboard?.totalGrantFunding ?? 0)}
          icon={<DollarSign className="h-5 w-5 text-green-700 dark:text-green-600" />}
          iconBgClass="bg-green-100 dark:bg-green-500/20"
          linkTo="/grants/applications?group=funded"
        />
        <KpiTile
          label="Active Grants"
          value={String(dashboard?.activeGrants ?? 0)}
          icon={<FileText className="h-5 w-5 text-blue-600" />}
          iconBgClass="bg-blue-100 dark:bg-blue-500/20"
          linkTo="/grants/applications?group=active"
        />
        <KpiTile
          label="Pending Applications"
          value={String(dashboard?.pendingApplications ?? 0)}
          icon={<Clock className="h-5 w-5 text-amber-800 dark:text-yellow-600" />}
          iconBgClass="bg-yellow-100 dark:bg-yellow-500/20"
          linkTo="/grants/applications?group=pending"
        />
        <KpiTile
          label="Total Raised YTD"
          value={formatCurrencyWhole(dashboard?.totalRaisedYtd ?? 0)}
          icon={<TrendingUp className="h-5 w-5 text-emerald-700 dark:text-emerald-600" />}
          iconBgClass="bg-emerald-100 dark:bg-emerald-500/20"
          linkTo="/grants/campaigns"
        />
      </StatGrid>

      {/* KPI Row 2 */}
      <StatGrid columns={4}>
        <KpiTile
          label="Active Campaigns"
          value={String(dashboard?.activeCampaignsCount ?? 0)}
          icon={<Megaphone className="h-5 w-5 text-purple-600" />}
          iconBgClass="bg-purple-100 dark:bg-purple-500/20"
          linkTo="/grants/campaigns?status=active"
        />
        <KpiTile
          label="Total Donors"
          value={String(dashboard?.totalDonors ?? 0)}
          icon={<Users className="h-5 w-5 text-indigo-600" />}
          iconBgClass="bg-indigo-100 dark:bg-indigo-500/20"
          linkTo="/grants/donors"
        />
        <KpiTile
          label="Outstanding Pledges"
          value={formatCurrencyWhole(dashboard?.outstandingPledges ?? 0)}
          icon={<HandCoins className="h-5 w-5 text-orange-700 dark:text-orange-600" />}
          iconBgClass="bg-orange-100 dark:bg-orange-500/20"
          linkTo="/grants/pledges"
        />
        <KpiTile
          label="Total Raised (12mo)"
          value={formatCurrencyWhole(dashboard?.totalRaised12Mo ?? 0)}
          icon={<BarChart3 className="h-5 w-5 text-teal-700 dark:text-teal-600" />}
          iconBgClass="bg-teal-100 dark:bg-teal-500/20"
        />
      </StatGrid>

      {/* Grant Pipeline Summary */}
      <PipelineSummary items={dashboard?.pipelineSummary ?? []} />

      {/* Two-column: Upcoming Deadlines + Compliance Tasks */}
      <div className="grid gap-6 lg:grid-cols-2">
        <UpcomingDeadlines deadlines={dashboard?.upcomingDeadlines ?? []} timezone={tz} />
        <ComplianceTasksDue tasks={dashboard?.complianceTasksDue ?? []} timezone={tz} />
      </div>

      {/* Recent Donations */}
      <RecentDonationsTable
        donations={recentDonations}
        timezone={tz}
        donorNames={donorNames}
        campaignNames={campaignNames}
      />
    </div>
  );
};

export default GrantsDashboardPage;
