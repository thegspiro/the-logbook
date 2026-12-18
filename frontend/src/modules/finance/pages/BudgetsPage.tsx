/**
 * Budgets Page
 *
 * Displays budget allocations by fiscal year with utilization progress bars.
 * Supports fiscal year selection and station filtering; a `finance.manage`
 * holder adds budget lines from here.
 */

import React, { useEffect, useState, useMemo } from 'react';
import { Link } from 'react-router';
import { BarChart3, AlertTriangle, ChevronRight, Plus } from 'lucide-react';
import { useFinanceStore } from '../store/financeStore';
import { useFinanceRequestAccess } from '../hooks/useFinanceRequestAccess';
import { BudgetFormDialog } from '../components/BudgetFormDialog';
import { budgetOwnerLabel } from '../utils/budgetOwnership';
import { groupBudgetsByCategoryTree } from '../utils/budgetCategoryTree';
import { formatCurrencyWhole } from '@/utils/currencyFormatting';
import { SkeletonPage } from '@/components/ux/Skeleton';
import { EmptyState } from '@/components/ux/EmptyState';
import type { Budget } from '../types';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StatGrid } from '@/components/ux/StatGrid';

/** Station filter value for lines with no station. */
const DEPARTMENT_WIDE = '__department_wide__';

// =============================================================================
// Budget Progress Bar
// =============================================================================

interface BudgetProgressProps {
  spent: number;
  encumbered: number;
  budgeted: number;
}

const BudgetProgress: React.FC<BudgetProgressProps> = ({ spent, encumbered, budgeted }) => {
  const spentPct = budgeted > 0 ? Math.min((spent / budgeted) * 100, 100) : 0;
  const encPct = budgeted > 0 ? Math.min((encumbered / budgeted) * 100, 100 - spentPct) : 0;
  // Only the bar's widths are capped. The figure is not: summing the capped
  // widths topped out at 100, so an overspent line read "Near limit" here while
  // its own page (BudgetDetailPage's info card) said "Over budget".
  const totalPct = budgeted > 0 ? ((spent + encumbered) / budgeted) * 100 : 0;
  const overBudget = totalPct > 90;

  return (
    <div className="w-full">
      <div className="text-theme-text-secondary mb-1 flex items-center justify-between text-xs">
        <span>{totalPct.toFixed(0)}% used</span>
        {overBudget && (
          <span className="font-medium text-red-800 dark:text-red-300">
            {totalPct > 100 ? 'Over budget' : 'Near limit'}
          </span>
        )}
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
        <div className="flex h-full">
          <div className="h-full bg-blue-500 transition-all" style={{ width: `${String(spentPct)}%` }} />
          <div className="h-full bg-yellow-400 transition-all" style={{ width: `${String(encPct)}%` }} />
        </div>
      </div>
    </div>
  );
};

// =============================================================================
// Summary Cards
// =============================================================================

interface SummaryCardsProps {
  budgets: Budget[];
}

const SummaryCards: React.FC<SummaryCardsProps> = ({ budgets }) => {
  const totalBudgeted = budgets.reduce((s, b) => s + Number(b.amountBudgeted), 0);
  const totalSpent = budgets.reduce((s, b) => s + Number(b.amountSpent), 0);
  const totalEncumbered = budgets.reduce((s, b) => s + Number(b.amountEncumbered), 0);
  const totalRemaining = totalBudgeted - totalSpent - totalEncumbered;

  const cards = [
    {
      label: 'Total Budgeted',
      value: formatCurrencyWhole(totalBudgeted),
      color: 'text-green-800 dark:text-green-300',
    },
    {
      label: 'Total Spent',
      value: formatCurrencyWhole(totalSpent),
      color: 'text-blue-700 dark:text-blue-300',
    },
    {
      label: 'Encumbered',
      value: formatCurrencyWhole(totalEncumbered),
      color: 'text-yellow-700 dark:text-yellow-600',
    },
    {
      label: 'Remaining',
      value: formatCurrencyWhole(totalRemaining),
      color: totalRemaining < 0 ? 'text-red-800 dark:text-red-300' : 'text-green-800 dark:text-green-300',
    },
  ];

  return (
    <StatGrid columns={4}>
      {cards.map((c) => (
        <div key={c.label} className="card p-4">
          <p className="text-theme-text-secondary text-sm">{c.label}</p>
          <p className={`text-xl font-bold ${c.color}`}>{c.value}</p>
        </div>
      ))}
    </StatGrid>
  );
};

// =============================================================================
// Main Page Component
// =============================================================================

const BudgetsPage: React.FC = () => {
  const {
    fiscalYears,
    budgets,
    budgetCategories,
    isLoading,
    error,
    fetchFiscalYears,
    fetchBudgets,
    fetchBudgetCategories,
  } = useFinanceStore();
  const { canManage } = useFinanceRequestAccess();

  const [selectedFiscalYear, setSelectedFiscalYear] = useState('');
  const [stationFilter, setStationFilter] = useState('');
  const [showAddDialog, setShowAddDialog] = useState(false);

  useEffect(() => {
    void fetchFiscalYears();
    void fetchBudgetCategories();
  }, [fetchFiscalYears, fetchBudgetCategories]);

  // Auto-select active fiscal year
  useEffect(() => {
    if (!selectedFiscalYear && fiscalYears.length > 0) {
      const active = fiscalYears.find((fy) => fy.status === 'active');
      setSelectedFiscalYear(active?.id ?? fiscalYears[0]?.id ?? '');
    }
  }, [fiscalYears, selectedFiscalYear]);

  // Fetch budgets when fiscal year changes
  useEffect(() => {
    if (selectedFiscalYear) {
      void fetchBudgets({ fiscalYearId: selectedFiscalYear });
    }
  }, [selectedFiscalYear, fetchBudgets]);

  // Build category lookup
  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of budgetCategories) {
      map.set(cat.id, cat.name);
    }
    return map;
  }, [budgetCategories]);

  // The stations this year's lines are charged to. Read off the lines rather
  // than the station picker's endpoint, which is finance.manage only.
  const stationChoices = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of budgets) {
      if (b.stationId) map.set(b.stationId, b.stationName || 'Unknown station');
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [budgets]);
  const hasDepartmentWide = budgets.some((b) => !b.stationId);

  const visibleBudgets = useMemo(() => {
    if (!stationFilter) return budgets;
    if (stationFilter === DEPARTMENT_WIDE) return budgets.filter((b) => !b.stationId);
    return budgets.filter((b) => b.stationId === stationFilter);
  }, [budgets, stationFilter]);

  // Sub-lines read beneath their top-level category, with its subtotal.
  const groups = useMemo(
    () => groupBudgetsByCategoryTree(visibleBudgets, budgetCategories),
    [visibleBudgets, budgetCategories]
  );

  const handleSaved = (saved: Budget) => {
    setShowAddDialog(false);
    // Re-fetch rather than splice the response in (CLAUDE.md pitfall #11).
    if (saved.fiscalYearId !== selectedFiscalYear) {
      setSelectedFiscalYear(saved.fiscalYearId);
    } else {
      void fetchBudgets({ fiscalYearId: selectedFiscalYear });
    }
  };

  const getRemaining = (b: Budget): number =>
    Number(b.amountBudgeted) - Number(b.amountSpent) - Number(b.amountEncumbered);
  const totalRemaining = visibleBudgets.reduce((s, b) => s + getRemaining(b), 0);
  // Approved reimbursement requests waiting for this draft year to start
  // (the server's amountPlanned per line): promised, not yet held.
  const totalPlanned = visibleBudgets.reduce((s, b) => s + Number(b.amountPlanned ?? 0), 0);

  if (isLoading && budgets.length === 0) {
    return (
      <div className="space-y-6">
        <AdminPageHeader title="Budgets" description="Budgeted, spent, and encumbered amounts by category" />
        <SkeletonPage rows={6} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Budgets"
        description="Budgeted, spent, and encumbered amounts by category"
        actions={
          <div className="flex flex-col flex-wrap gap-2 sm:flex-row sm:items-center">
            <select
              value={selectedFiscalYear}
              onChange={(e) => {
                setSelectedFiscalYear(e.target.value);
                setStationFilter('');
              }}
              aria-label="Fiscal year"
              className="form-input px-3 text-sm focus:border-red-500"
            >
              <option value="">Select Fiscal Year</option>
              {fiscalYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.name} {fy.status === 'active' ? '(Active)' : ''}
                </option>
              ))}
            </select>
            <select
              value={stationFilter}
              onChange={(e) => setStationFilter(e.target.value)}
              aria-label="Station"
              className="form-input px-3 text-sm focus:border-red-500"
            >
              <option value="">All stations</option>
              {hasDepartmentWide && <option value={DEPARTMENT_WIDE}>Department-wide</option>}
              {stationChoices.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowAddDialog(true)}
                className="btn-primary inline-flex items-center justify-center gap-2"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add budget line
              </button>
            )}
          </div>
        }
      />

      {/* Error */}
      {error && (
        <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {/* Summary Cards */}
      {visibleBudgets.length > 0 && <SummaryCards budgets={visibleBudgets} />}

      {/* Budget legend */}
      {visibleBudgets.length > 0 && (
        <div className="text-theme-text-secondary flex items-center gap-4 text-xs">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-blue-500" />
            Spent
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-yellow-400" />
            Encumbered
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-gray-200 dark:bg-gray-600" />
            Remaining
          </span>
        </div>
      )}

      {/* Budget Table */}
      {visibleBudgets.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title="No budgets found"
          description={
            budgets.length > 0
              ? 'No budget lines match this station.'
              : selectedFiscalYear
                ? 'This fiscal year has no budgets yet.'
                : fiscalYears.length > 0
                  ? 'Select a fiscal year to see its budgets.'
                  : 'Create a fiscal year in Finance Settings first.'
          }
        />
      ) : (
        <>
          {totalPlanned > 0 && (
            <div role="note" className="alert-info text-sm">
              Approved reimbursement requests are planned against this year&apos;s lines for{' '}
              <span className="font-semibold">{formatCurrencyWhole(totalPlanned)}</span>. Each is held on its line when
              the year starts, and the year cannot start while a line is too small for what it was promised.
            </div>
          )}
          <div className="card overflow-hidden">
            <div className="rwd-table-container overflow-x-auto">
              <table className="rwd-table rwd-table-2xwide w-full">
                <thead>
                  <tr className="border-theme-surface-border border-b">
                    <th
                      scope="col"
                      className="text-theme-text-secondary px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                    >
                      Category
                    </th>
                    <th
                      scope="col"
                      className="text-theme-text-secondary px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                    >
                      Station
                    </th>
                    <th
                      scope="col"
                      className="text-theme-text-secondary px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                    >
                      Owner
                    </th>
                    <th
                      scope="col"
                      className="text-theme-text-secondary px-4 py-3 text-right text-xs font-medium tracking-wider uppercase"
                    >
                      Budgeted
                    </th>
                    <th
                      scope="col"
                      className="text-theme-text-secondary px-4 py-3 text-right text-xs font-medium tracking-wider uppercase"
                    >
                      Spent
                    </th>
                    <th
                      scope="col"
                      className="text-theme-text-secondary px-4 py-3 text-right text-xs font-medium tracking-wider uppercase"
                    >
                      Encumbered
                    </th>
                    <th
                      scope="col"
                      className="text-theme-text-secondary px-4 py-3 text-right text-xs font-medium tracking-wider uppercase"
                    >
                      Remaining
                    </th>
                    <th
                      scope="col"
                      className="text-theme-text-secondary px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                    >
                      % Used
                    </th>
                    <th scope="col" className="px-4 py-3">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-theme-surface-border divide-y">
                  {groups.flatMap((group) => [
                    ...group.rows.map(({ budget, depth }) => {
                      const remaining = getRemaining(budget);

                      return (
                        <tr key={budget.id} className="hover:bg-theme-surface-hover transition-colors">
                          <td
                            data-label="Category"
                            className="px-4 py-3"
                            style={{ paddingLeft: `${1 + Math.min(depth, 4) * 1.25}rem` }}
                          >
                            <Link
                              to={`/finance/budgets/${budget.id}`}
                              className="text-theme-text-primary touch:inline-flex touch:min-h-11 touch:items-center text-sm font-medium hover:text-red-600"
                            >
                              {categoryMap.get(budget.categoryId) ?? 'Unknown'}
                            </Link>
                          </td>
                          <td data-label="Station" className="text-theme-text-secondary px-4 py-3 text-sm">
                            {budget.stationId ? budget.stationName || 'Unknown station' : 'Department-wide'}
                          </td>
                          <td data-label="Owner" className="text-theme-text-secondary px-4 py-3 text-sm">
                            {budgetOwnerLabel(budget)}
                          </td>
                          <td
                            data-label="Budgeted"
                            className="text-theme-text-primary px-4 py-3 text-right text-sm font-semibold whitespace-nowrap"
                          >
                            <div className="min-w-0">
                              {formatCurrencyWhole(Number(budget.amountBudgeted))}
                              {budget.amendmentCount ? (
                                <span className="text-theme-text-secondary ml-1 text-xs font-normal">(amended)</span>
                              ) : null}
                            </div>
                          </td>
                          <td
                            data-label="Spent"
                            className="text-theme-text-primary px-4 py-3 text-right text-sm whitespace-nowrap"
                          >
                            {formatCurrencyWhole(Number(budget.amountSpent))}
                          </td>
                          <td
                            data-label="Encumbered"
                            className="text-theme-text-secondary px-4 py-3 text-right text-sm whitespace-nowrap"
                          >
                            <div className="min-w-0">
                              {formatCurrencyWhole(Number(budget.amountEncumbered))}
                              {Number(budget.amountPlanned ?? 0) > 0 && (
                                <p className="text-xs">{formatCurrencyWhole(Number(budget.amountPlanned))} planned</p>
                              )}
                            </div>
                          </td>
                          <td
                            data-label="Remaining"
                            className={`px-4 py-3 text-right text-sm font-medium whitespace-nowrap ${remaining < 0 ? 'text-red-800 dark:text-red-300' : 'text-green-800 dark:text-green-300'}`}
                          >
                            {formatCurrencyWhole(remaining)}
                          </td>
                          <td data-label="% Used" className="px-4 py-3" style={{ minWidth: 160 }}>
                            <BudgetProgress
                              spent={Number(budget.amountSpent)}
                              encumbered={Number(budget.amountEncumbered)}
                              budgeted={Number(budget.amountBudgeted)}
                            />
                          </td>
                          <td data-label="Actions" className="px-4 py-3">
                            <Link
                              to={`/finance/budgets/${budget.id}`}
                              aria-label={`Open ${categoryMap.get(budget.categoryId) ?? 'this budget line'}`}
                              className="text-theme-text-secondary touch-target-phone hover:text-red-600"
                            >
                              <ChevronRight className="h-4 w-4" aria-hidden="true" />
                            </Link>
                          </td>
                        </tr>
                      );
                    }),
                    ...(group.hasSubLines
                      ? [
                          <tr key={`subtotal-${group.rootId}`} className="bg-theme-surface-secondary">
                            <th
                              scope="row"
                              colSpan={3}
                              className="text-theme-text-primary px-4 py-2 text-left text-sm font-semibold"
                            >
                              {group.rootName} total
                            </th>
                            <td
                              data-label="Budgeted"
                              className="text-theme-text-primary px-4 py-2 text-right text-sm font-semibold whitespace-nowrap"
                            >
                              {formatCurrencyWhole(group.rows.reduce((s, r) => s + Number(r.budget.amountBudgeted), 0))}
                            </td>
                            <td
                              data-label="Spent"
                              className="text-theme-text-primary px-4 py-2 text-right text-sm font-semibold whitespace-nowrap"
                            >
                              {formatCurrencyWhole(group.rows.reduce((s, r) => s + Number(r.budget.amountSpent), 0))}
                            </td>
                            <td
                              data-label="Encumbered"
                              className="text-theme-text-secondary px-4 py-2 text-right text-sm font-semibold whitespace-nowrap"
                            >
                              {formatCurrencyWhole(
                                group.rows.reduce((s, r) => s + Number(r.budget.amountEncumbered), 0)
                              )}
                            </td>
                            <td
                              data-label="Remaining"
                              className="text-theme-text-primary px-4 py-2 text-right text-sm font-semibold whitespace-nowrap"
                            >
                              {formatCurrencyWhole(group.rows.reduce((s, r) => s + getRemaining(r.budget), 0))}
                            </td>
                            <td data-label="% Used" colSpan={2} className="rwd-table-lead" />
                          </tr>,
                        ]
                      : []),
                  ])}
                </tbody>
                {/* Totals row */}
                <tfoot>
                  <tr className="border-theme-surface-border bg-theme-surface border-t-2">
                    <td
                      data-label="Total"
                      colSpan={3}
                      className="rwd-table-lead text-theme-text-primary px-4 py-3 text-sm font-bold"
                    >
                      Total
                    </td>
                    <td
                      data-label="Budgeted"
                      className="text-theme-text-primary px-4 py-3 text-right text-sm font-bold whitespace-nowrap"
                    >
                      {formatCurrencyWhole(visibleBudgets.reduce((s, b) => s + Number(b.amountBudgeted), 0))}
                    </td>
                    <td
                      data-label="Spent"
                      className="text-theme-text-primary px-4 py-3 text-right text-sm font-bold whitespace-nowrap"
                    >
                      {formatCurrencyWhole(visibleBudgets.reduce((s, b) => s + Number(b.amountSpent), 0))}
                    </td>
                    <td
                      data-label="Encumbered"
                      className="text-theme-text-secondary px-4 py-3 text-right text-sm font-bold whitespace-nowrap"
                    >
                      {formatCurrencyWhole(visibleBudgets.reduce((s, b) => s + Number(b.amountEncumbered), 0))}
                    </td>
                    <td
                      data-label="Remaining"
                      className={`px-4 py-3 text-right text-sm font-bold whitespace-nowrap ${totalRemaining < 0 ? 'text-red-800 dark:text-red-300' : 'text-green-800 dark:text-green-300'}`}
                    >
                      {formatCurrencyWhole(totalRemaining)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}

      {showAddDialog && (
        <BudgetFormDialog
          onClose={() => setShowAddDialog(false)}
          onSaved={handleSaved}
          fiscalYears={fiscalYears}
          categories={budgetCategories}
          defaultFiscalYearId={selectedFiscalYear}
        />
      )}
    </div>
  );
};

export default BudgetsPage;
