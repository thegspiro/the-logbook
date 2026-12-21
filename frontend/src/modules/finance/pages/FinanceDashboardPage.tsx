/**
 * Finance Dashboard Page
 *
 * Overview dashboard showing budget health gauges, pending approvals,
 * dues collection rate, and quick links to all finance sub-pages.
 */

import React, { useEffect } from 'react';
import { Link } from 'react-router';
import {
  DollarSign,
  FileText,
  Clock,
  CreditCard,
  Users,
  ChevronRight,
  AlertTriangle,
  Settings,
  Receipt,
  ClipboardList,
  GraduationCap,
  ListChecks,
  PiggyBank,
  BarChart3,
  ShieldCheck,
  ClipboardCheck,
  FileSpreadsheet,
  FileBarChart,
  Stethoscope,
} from 'lucide-react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { useFinanceStore } from '../store/financeStore';
import { formatCurrencyWhole } from '@/utils/currencyFormatting';
import { Skeleton } from '@/components/ux/Skeleton';
import { KpiTile } from '@/components/ux/KpiTile';
import { useAuthStore } from '@/stores/authStore';
import { StatGrid } from '@/components/ux/StatGrid';

// =============================================================================
// Budget Health Gauge Component
// =============================================================================

interface BudgetGaugeProps {
  label: string;
  amount: number;
  total: number;
  colorClass: string;
}

const BudgetGauge: React.FC<BudgetGaugeProps> = ({ label, amount, total, colorClass }) => {
  const pct = total > 0 ? Math.min((amount / total) * 100, 100) : 0;

  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-sm">
        <span className="text-theme-text-secondary">{label}</span>
        <span className="text-theme-text-primary font-medium">{formatCurrencyWhole(amount)}</span>
      </div>
      <div className="bg-theme-surface-secondary h-2.5 w-full overflow-hidden rounded-full">
        <div className={`h-full rounded-full transition-all ${colorClass}`} style={{ width: `${String(pct)}%` }} />
      </div>
      <p className="text-theme-text-secondary mt-0.5 text-xs">
        {pct.toFixed(1)}% of {formatCurrencyWhole(total)}
      </p>
    </div>
  );
};

// =============================================================================
// Quick Link Card Component
// =============================================================================

interface QuickLinkProps {
  to: string;
  icon: React.ReactNode;
  title: string;
  description: string;
}

const QuickLinkCard: React.FC<QuickLinkProps> = ({ to, icon, title, description }) => (
  <Link to={to} className="card group flex items-center gap-3 p-4 transition-all hover:border-red-200 hover:shadow-md">
    <div className="rounded-lg bg-red-50 p-2 text-red-600 group-hover:bg-red-100 dark:bg-red-500/10 dark:text-red-400 dark:group-hover:bg-red-500/20">
      {icon}
    </div>
    <div className="min-w-0 flex-1">
      <p className="text-theme-text-primary text-sm font-medium">{title}</p>
      <p className="text-theme-text-secondary truncate text-xs">{description}</p>
    </div>
    <ChevronRight className="text-theme-text-secondary h-4 w-4 shrink-0 group-hover:text-red-600" />
  </Link>
);

// =============================================================================
// Dashboard Loading Skeleton
// =============================================================================

const DashboardSkeleton: React.FC = () => (
  <div className="space-y-6" aria-label="Loading dashboard" role="status" aria-live="polite">
    <span className="sr-only">Loading...</span>
    <StatGrid columns={4}>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={`kpi-${String(i)}`} className="card p-4">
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
    <div className="card p-6">
      <Skeleton className="mb-4 h-5 w-32" />
      <div className="space-y-4">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    </div>
    <div className="card-grid gap-3 [--card-grid-min:18rem]">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={`ql-${String(i)}`} className="card p-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10" rounded="lg" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-32" />
            </div>
          </div>
        </div>
      ))}
    </div>
  </div>
);

// =============================================================================
// Main Dashboard Component
// =============================================================================

const FinanceDashboardPage: React.FC = () => {
  const { dashboard, isLoading, error, fetchDashboard } = useFinanceStore();
  // /finance/approvals is gated on finance.approve, which finance.view does not
  // imply; linking a viewer without it there would only open Access Denied.
  const canApprove = useAuthStore((s) => s.checkPermission('finance.approve'));
  // Settings and QuickBooks are finance.manage routes, Approval Chains a
  // finance.configure_approvals one; a viewer tapping them met Access Denied.
  const canManage = useAuthStore((s) => s.checkPermission('finance.manage'));
  const canConfigureApprovals = useAuthStore((s) => s.checkPermission('finance.configure_approvals'));

  useEffect(() => {
    void fetchDashboard();
  }, [fetchDashboard]);

  if (isLoading && !dashboard) {
    return (
      <div className="space-y-6">
        <AdminPageHeader title="Finance" description="Budgets, spending, and requests at a glance" />
        <DashboardSkeleton />
      </div>
    );
  }

  const budgetHealth = dashboard?.budgetHealth;
  const totalBudgeted = Number(budgetHealth?.totalBudgeted ?? 0);
  const totalSpent = Number(budgetHealth?.totalSpent ?? 0);
  const totalEncumbered = Number(budgetHealth?.totalEncumbered ?? 0);
  const totalRemaining = Number(budgetHealth?.totalRemaining ?? 0);

  return (
    <div className="space-y-6">
      <AdminPageHeader title="Finance" description="Budgets, spending, and requests at a glance" />

      {/* Error Banner */}
      {error && (
        <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {/* KPI Cards */}
      <StatGrid columns={4}>
        <KpiTile
          label="Total Budgeted"
          value={formatCurrencyWhole(totalBudgeted)}
          icon={<DollarSign className="h-5 w-5 text-green-700 dark:text-green-600" />}
          iconBgClass="bg-green-100 dark:bg-green-500/20"
          linkTo="/finance/budgets"
        />
        <KpiTile
          label="Total Spent"
          value={formatCurrencyWhole(totalSpent)}
          icon={<CreditCard className="h-5 w-5 text-blue-600" />}
          iconBgClass="bg-blue-100 dark:bg-blue-500/20"
          linkTo="/finance/budgets"
        />
        <KpiTile
          label="Pending Approvals"
          value={String(dashboard?.pendingApprovalsCount ?? 0)}
          icon={<Clock className="h-5 w-5 text-yellow-700 dark:text-yellow-600" />}
          iconBgClass="bg-yellow-100 dark:bg-yellow-500/20"
          {...(canApprove ? { linkTo: '/finance/approvals' } : {})}
        />
        <KpiTile
          label="Dues Collection"
          value={`${String(Math.round(dashboard?.duesCollectionRate ?? 0))}%`}
          icon={<Users className="h-5 w-5 text-purple-600" />}
          iconBgClass="bg-purple-100 dark:bg-purple-500/20"
          linkTo="/finance/dues"
        />
      </StatGrid>

      {/* Budget Health Gauges */}
      <div className="card p-6">
        <h2 className="text-theme-text-primary mb-4 text-sm font-semibold">Budget Health</h2>
        <div className="space-y-4">
          <BudgetGauge label="Spent" amount={totalSpent} total={totalBudgeted} colorClass="bg-blue-500" />
          <BudgetGauge label="Encumbered" amount={totalEncumbered} total={totalBudgeted} colorClass="bg-yellow-500" />
          <BudgetGauge label="Remaining" amount={totalRemaining} total={totalBudgeted} colorClass="bg-green-500" />
        </div>
      </div>

      {/* Pending Items Summary */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          to="/finance/purchase-requests"
          className="card flex items-center justify-between p-4 transition-shadow hover:shadow-md"
        >
          <div className="flex items-center gap-3">
            <FileText className="h-5 w-5 text-indigo-500" />
            <span className="text-theme-text-secondary text-sm">Pending Purchase Requests</span>
          </div>
          <span className="text-theme-text-primary text-lg font-bold">{dashboard?.pendingPurchaseRequests ?? 0}</span>
        </Link>
        <Link
          to="/finance/expenses"
          className="card flex items-center justify-between p-4 transition-shadow hover:shadow-md"
        >
          <div className="flex items-center gap-3">
            <Receipt className="h-5 w-5 text-orange-500" />
            <span className="text-theme-text-secondary text-sm">Pending Expense Reports</span>
          </div>
          <span className="text-theme-text-primary text-lg font-bold">{dashboard?.pendingExpenseReports ?? 0}</span>
        </Link>
        <Link
          to="/finance/check-requests"
          className="card flex items-center justify-between p-4 transition-shadow hover:shadow-md"
        >
          <div className="flex items-center gap-3">
            <CreditCard className="h-5 w-5 text-teal-500" />
            <span className="text-theme-text-secondary text-sm">Pending Check Requests</span>
          </div>
          <span className="text-theme-text-primary text-lg font-bold">{dashboard?.pendingCheckRequests ?? 0}</span>
        </Link>
        <Link
          to="/finance/reimbursement-requests"
          className="card flex items-center justify-between p-4 transition-shadow hover:shadow-md"
        >
          <div className="flex items-center gap-3">
            <GraduationCap className="h-5 w-5 text-sky-500" />
            <span className="text-theme-text-secondary text-sm">Pending Reimbursement Requests</span>
          </div>
          <span className="text-theme-text-primary text-lg font-bold">
            {dashboard?.pendingReimbursementRequests ?? 0}
          </span>
        </Link>
      </div>

      {/* Quick Links */}
      <div>
        <h2 className="text-theme-text-primary mb-3 text-sm font-semibold">Quick Links</h2>
        <div className="card-grid gap-3 [--card-grid-min:18rem]">
          {canApprove && (
            <QuickLinkCard
              to="/finance/approvals"
              icon={<ClipboardCheck className="h-5 w-5" />}
              title="Approvals"
              description="Approve or deny requests waiting on a step"
            />
          )}
          <QuickLinkCard
            to="/finance/budgets"
            icon={<BarChart3 className="h-5 w-5" />}
            title="Budgets"
            description="View and manage budget allocations"
          />
          <QuickLinkCard
            to="/finance/purchase-requests"
            icon={<ClipboardList className="h-5 w-5" />}
            title="Purchase Requests"
            description="Submit and track purchase requests"
          />
          <QuickLinkCard
            to="/finance/expenses"
            icon={<Receipt className="h-5 w-5" />}
            title="Expense Reports"
            description="Claim reimbursement for expenses"
          />
          <QuickLinkCard
            to="/finance/check-requests"
            icon={<CreditCard className="h-5 w-5" />}
            title="Check Requests"
            description="Request check payments"
          />
          <QuickLinkCard
            to="/finance/reimbursement-requests"
            icon={<GraduationCap className="h-5 w-5" />}
            title="Reimbursement Requests"
            description="Approval before spending, such as for a course, paid back later"
          />
          <QuickLinkCard
            to="/finance/reports"
            icon={<FileBarChart className="h-5 w-5" />}
            title="Reports"
            description="Budget vs actual, amendments and payments for the board"
          />
          <QuickLinkCard
            to="/finance/dues"
            icon={<PiggyBank className="h-5 w-5" />}
            title="Dues"
            description="Track member dues and payments"
          />
          {canManage && (
            <QuickLinkCard
              to="/finance/settings"
              icon={<Settings className="h-5 w-5" />}
              title="Settings"
              description="Fiscal years and budget categories"
            />
          )}
          {canConfigureApprovals && (
            <QuickLinkCard
              to="/finance/settings/approval-chains"
              icon={<ShieldCheck className="h-5 w-5" />}
              title="Approval Chains"
              description="Set who approves each type of request"
            />
          )}
          {canManage && (
            <QuickLinkCard
              to="/finance/settings/quickbooks"
              icon={<FileSpreadsheet className="h-5 w-5" />}
              title="QuickBooks Export"
              description="Map budget categories to QuickBooks accounts"
            />
          )}
          {canManage && (
            <QuickLinkCard
              to="/finance/screening-invoices"
              icon={<Stethoscope className="h-5 w-5" />}
              title="Screening Invoices"
              description="Clinic bills for physicals, and the visits each covers"
            />
          )}
          {canManage && (
            <QuickLinkCard
              to="/finance/settings/reimbursement-types"
              icon={<ListChecks className="h-5 w-5" />}
              title="Reimbursement Types"
              description="The kinds of reimbursement members may ask for, and their rules"
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default FinanceDashboardPage;
