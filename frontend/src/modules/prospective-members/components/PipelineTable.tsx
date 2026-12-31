/**
 * Pipeline Table View
 *
 * Table-based view for prospective members with sorting and
 * server-side pagination.
 *
 * Selection is owned by the page, and so are the bulk actions: the page's bar
 * serves both the table and the kanban views. This component used to draw a
 * second bar of its own, so selecting rows stacked two "N selected" bars
 * offering overlapping actions through different code paths.
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  Square,
  SquareMinus,
  MoreHorizontal,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import type { ApplicantListItem } from '../types';
import { APPLICANT_STATUS_COLORS, APPLICANT_STATUS_LABELS, INACTIVITY_ALERT_LABELS } from '../constants';
import { getInitials, isConvertStage } from '../utils';
import { useProspectiveMembersStore } from '../store/prospectiveMembersStore';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDate } from '../../../utils/dateFormatting';
import { ApplicantStatus as ApplicantStatusEnum } from '../../../constants/enums';
import { CardSortControl } from '../../../components/ux/CardSortControl';
import { SortableHeader, type SortDirection } from '../../../components/ux/SortableHeader';
import { getErrorMessage } from '../../../utils/errorHandling';

interface PipelineTableProps {
  applicants: ApplicantListItem[];
  totalApplicants: number;
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onApplicantClick: (applicant: ApplicantListItem) => void;
  selectedApplicants: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleAll: () => void;
}

type SortField =
  'name' | 'email' | 'current_stage_name' | 'status' | 'days_in_stage' | 'target_membership_type' | 'created_at';

export const PipelineTable: React.FC<PipelineTableProps> = ({
  applicants,
  totalApplicants,
  currentPage,
  totalPages,
  onPageChange,
  onApplicantClick,
  selectedApplicants: selected,
  onToggleSelect: toggleOne,
  onToggleAll: toggleAll,
}) => {
  const tz = useTimezone();
  const {
    advanceApplicant,
    regressApplicant,
    holdApplicant,
    rejectApplicant,
    withdrawApplicant,
    isRejecting,
    isWithdrawing,
    currentPipeline,
  } = useProspectiveMembersStore();
  const [actionMenuId, setActionMenuId] = useState<string | null>(null);
  const [rejectConfirmId, setRejectConfirmId] = useState<string | null>(null);
  const [withdrawConfirmId, setWithdrawConfirmId] = useState<string | null>(null);
  const [sortField, setSortField] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(null);

  const handleSort = (field: string, direction: SortDirection) => {
    setSortField(direction ? field : null);
    setSortDirection(direction);
  };

  const sortedApplicants = useMemo(() => {
    if (!sortField || !sortDirection) return applicants;
    const sorted = [...applicants].sort((a, b) => {
      let valA: string | number = '';
      let valB: string | number = '';
      switch (sortField as SortField) {
        case 'name':
          valA = `${a.first_name} ${a.last_name}`.toLowerCase();
          valB = `${b.first_name} ${b.last_name}`.toLowerCase();
          break;
        case 'email':
          valA = a.email.toLowerCase();
          valB = b.email.toLowerCase();
          break;
        case 'current_stage_name':
          valA = (a.current_stage_name ?? '').toLowerCase();
          valB = (b.current_stage_name ?? '').toLowerCase();
          break;
        case 'status':
          valA = a.status;
          valB = b.status;
          break;
        case 'days_in_stage':
          valA = a.days_in_stage;
          valB = b.days_in_stage;
          break;
        case 'target_membership_type':
          valA = a.target_membership_type;
          valB = b.target_membership_type;
          break;
        case 'created_at':
          valA = a.created_at;
          valB = b.created_at;
          break;
      }
      if (valA < valB) return sortDirection === 'asc' ? -1 : 1;
      if (valA > valB) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    });
    return sorted;
  }, [applicants, sortField, sortDirection]);

  useEffect(() => {
    setActionMenuId(null);
  }, [currentPage]);

  const allSelected = applicants.length > 0 && selected.size === applicants.length;
  const someSelected = selected.size > 0 && !allSelected;

  const runRowAction = async (action: () => Promise<void>, successMessage: string, failureMessage: string) => {
    try {
      await action();
      toast.success(successMessage);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, failureMessage));
    }
  };

  // Generate page numbers to show
  const getPageNumbers = () => {
    const pages: number[] = [];
    const maxVisible = 5;
    let start = Math.max(1, currentPage - Math.floor(maxVisible / 2));
    const end = Math.min(totalPages, start + maxVisible - 1);
    start = Math.max(1, end - maxVisible + 1);
    for (let i = start; i <= end; i++) {
      pages.push(i);
    }
    return pages;
  };

  return (
    <div>
      {/* Table */}
      <div className="card bg-theme-input-bg overflow-hidden">
        <div className="rwd-table-container overflow-x-auto">
          <CardSortControl
            options={[
              { field: 'name', label: 'Name' },
              { field: 'email', label: 'Email' },
              { field: 'current_stage_name', label: 'Current Stage' },
              { field: 'status', label: 'Status' },
              { field: 'days_in_stage', label: 'Days in Stage' },
              { field: 'target_membership_type', label: 'Target Type' },
              { field: 'created_at', label: 'Applied' },
            ]}
            currentSort={sortField}
            currentDirection={sortDirection}
            onSort={handleSort}
            tier="wide"
            className="px-4 pt-3"
          />
          <table className="rwd-table rwd-table-wide w-full">
            <thead>
              <tr className="border-theme-surface-border border-b">
                <th scope="col" className="w-14 p-3">
                  <button
                    onClick={toggleAll}
                    aria-label="Select all applicants on this page"
                    aria-pressed={allSelected ? true : someSelected ? 'mixed' : false}
                    className="text-theme-text-muted hover:text-theme-text-primary inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
                  >
                    {allSelected ? (
                      <CheckSquare className="h-5 w-5 text-red-700 dark:text-red-400" />
                    ) : someSelected ? (
                      <SquareMinus className="h-5 w-5 text-red-700 dark:text-red-400" />
                    ) : (
                      <Square className="h-5 w-5" />
                    )}
                  </button>
                </th>
                <th scope="col" className="p-3 text-left">
                  <SortableHeader
                    label="Name"
                    field="name"
                    currentSort={sortField}
                    currentDirection={sortDirection}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="table-col-secondary p-3 text-left">
                  <SortableHeader
                    label="Email"
                    field="email"
                    currentSort={sortField}
                    currentDirection={sortDirection}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="p-3 text-left">
                  <SortableHeader
                    label="Current Stage"
                    field="current_stage_name"
                    currentSort={sortField}
                    currentDirection={sortDirection}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="p-3 text-left">
                  <SortableHeader
                    label="Status"
                    field="status"
                    currentSort={sortField}
                    currentDirection={sortDirection}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="table-col-secondary p-3 text-left">
                  <SortableHeader
                    label="Days in Stage"
                    field="days_in_stage"
                    currentSort={sortField}
                    currentDirection={sortDirection}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="table-col-tertiary p-3 text-left">
                  <SortableHeader
                    label="Target Type"
                    field="target_membership_type"
                    currentSort={sortField}
                    currentDirection={sortDirection}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="table-col-tertiary p-3 text-left">
                  <SortableHeader
                    label="Applied"
                    field="created_at"
                    currentSort={sortField}
                    currentDirection={sortDirection}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="w-12 p-3"></th>
              </tr>
            </thead>
            <tbody>
              {sortedApplicants.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    data-label="Applicants"
                    className="rwd-table-lead text-theme-text-muted py-12 text-center"
                  >
                    No applicants found
                  </td>
                </tr>
              ) : (
                sortedApplicants.map((applicant, rowIndex) => {
                  const statusColor = APPLICANT_STATUS_COLORS[applicant.status];
                  const statusLabel = APPLICANT_STATUS_LABELS[applicant.status];
                  const isSelected = selected.has(applicant.id);
                  // Open upward only when at least five complete rows provide
                  // enough room for the tallest action menu. Otherwise keep the
                  // menu in the table's downward-scrollable overflow area.
                  const rowsBelow = sortedApplicants.length - rowIndex - 1;
                  const menuOpensUp = rowIndex >= 5 && rowsBelow < 5;

                  return (
                    <tr
                      key={applicant.id}
                      className={`border-theme-surface-border hover:bg-theme-surface-secondary cursor-pointer border-b transition-colors ${
                        isSelected ? 'bg-red-500/5' : ''
                      }`}
                    >
                      <td data-label="Select" className="p-3" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => toggleOne(applicant.id)}
                          aria-label={`Select ${applicant.first_name} ${applicant.last_name}`}
                          aria-pressed={isSelected}
                          className="text-theme-text-muted hover:text-theme-text-primary inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
                        >
                          {isSelected ? (
                            <CheckSquare className="h-5 w-5 text-red-700 dark:text-red-400" />
                          ) : (
                            <Square className="h-5 w-5" />
                          )}
                        </button>
                      </td>
                      <td data-label="Name" className="p-3" onClick={() => onApplicantClick(applicant)}>
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-linear-to-br from-red-600 to-red-700 text-xs font-bold text-white">
                            {getInitials(applicant.first_name, applicant.last_name)}
                          </div>
                          {/* The cells stay clickable for a mouse; this button is
                              what a keyboard and a screen reader open the row with. */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onApplicantClick(applicant);
                            }}
                            className="text-theme-text-primary touch:min-h-11 text-left text-sm font-medium"
                          >
                            {applicant.first_name} {applicant.last_name}
                          </button>
                        </div>
                      </td>
                      <td
                        data-label="Email"
                        className="text-theme-text-muted table-col-secondary p-3 text-sm"
                        onClick={() => onApplicantClick(applicant)}
                      >
                        {applicant.email}
                      </td>
                      <td
                        data-label="Current Stage"
                        className="text-theme-text-secondary p-3 text-sm"
                        onClick={() => onApplicantClick(applicant)}
                      >
                        {applicant.current_stage_name ?? '—'}
                      </td>
                      <td data-label="Status" className="p-3" onClick={() => onApplicantClick(applicant)}>
                        <span className={`inline-block rounded-sm px-2 py-0.5 text-xs ${statusColor}`}>
                          {statusLabel}
                        </span>
                      </td>
                      <td
                        data-label="Days in Stage"
                        className="text-theme-text-muted table-col-secondary p-3 text-sm"
                        onClick={() => onApplicantClick(applicant)}
                      >
                        <span className="flex items-center gap-1">
                          {applicant.days_in_stage}d
                          {applicant.inactivity_alert_level === 'critical' && (
                            <AlertTriangle
                              className="h-3 w-3 text-red-700 dark:text-red-400"
                              aria-label={INACTIVITY_ALERT_LABELS.critical}
                            />
                          )}
                          {applicant.inactivity_alert_level === 'warning' && (
                            <AlertTriangle
                              className="h-3 w-3 text-amber-700 dark:text-amber-400"
                              aria-label={INACTIVITY_ALERT_LABELS.warning}
                            />
                          )}
                        </span>
                      </td>
                      <td
                        data-label="Target Type"
                        className="text-theme-text-muted table-col-tertiary p-3 text-sm capitalize"
                        onClick={() => onApplicantClick(applicant)}
                      >
                        {applicant.target_membership_type}
                      </td>
                      <td
                        data-label="Applied"
                        className="text-theme-text-muted table-col-tertiary p-3 text-sm"
                        onClick={() => onApplicantClick(applicant)}
                      >
                        {formatDate(applicant.created_at, tz)}
                      </td>
                      <td data-label="Actions" className="relative p-3" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => setActionMenuId(actionMenuId === applicant.id ? null : applicant.id)}
                          aria-label={`Actions for ${applicant.first_name} ${applicant.last_name}`}
                          aria-expanded={actionMenuId === applicant.id}
                          className="text-theme-text-muted hover:text-theme-text-primary inline-flex min-h-[44px] min-w-[44px] items-center justify-center transition-colors"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        {actionMenuId === applicant.id && (
                          <div
                            className={`popover-panel absolute right-0 z-10 w-40 py-1 ${
                              menuOpensUp ? 'bottom-full mb-1' : 'top-full mt-1'
                            }`}
                          >
                            <button
                              onClick={() => {
                                onApplicantClick(applicant);
                                setActionMenuId(null);
                              }}
                              className="text-theme-text-secondary hover:bg-theme-surface-secondary hover:text-theme-text-primary w-full px-4 py-2 text-left text-sm"
                            >
                              View Details
                            </button>
                            {applicant.status === ApplicantStatusEnum.ACTIVE && (
                              <>
                                {/* An applicant on the convert stage is converted
                                    from their record, where the dialog asks for
                                    the class, status and how the password is
                                    sent; advancing them here either converted
                                    them on the pipeline's defaults or moved them
                                    past the only stage that offers Convert, the
                                    problem the board's drag already refuses. */}
                                {currentPipeline?.id === applicant.pipeline_id &&
                                isConvertStage(currentPipeline.stages, applicant.current_stage_id) ? (
                                  <button
                                    onClick={() => {
                                      onApplicantClick(applicant);
                                      setActionMenuId(null);
                                    }}
                                    className="hover:bg-theme-surface-secondary w-full px-4 py-2 text-left text-sm text-emerald-700 dark:text-emerald-400"
                                  >
                                    Convert to Member
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => {
                                      void runRowAction(
                                        () => advanceApplicant(applicant.id),
                                        'Applicant advanced',
                                        'Failed to advance applicant'
                                      );
                                      setActionMenuId(null);
                                    }}
                                    className="hover:bg-theme-surface-secondary w-full px-4 py-2 text-left text-sm text-emerald-700 dark:text-emerald-400"
                                  >
                                    Advance Stage
                                  </button>
                                )}
                                {/* The table is the view that pages through
                                    every applicant, so backwards movement has
                                    to be reachable from here too — not only
                                    from the detail drawer. The server refuses
                                    it at the first stage (409) and the reason
                                    is surfaced in the toast. */}
                                <button
                                  onClick={() => {
                                    void runRowAction(
                                      () => regressApplicant(applicant.id),
                                      'Applicant moved back a stage',
                                      'Failed to move applicant back'
                                    );
                                    setActionMenuId(null);
                                  }}
                                  className="text-theme-text-secondary hover:bg-theme-surface-secondary hover:text-theme-text-primary w-full px-4 py-2 text-left text-sm"
                                >
                                  Move Back a Stage
                                </button>
                                <button
                                  onClick={() => {
                                    void runRowAction(
                                      () => holdApplicant(applicant.id),
                                      'Applicant put on hold',
                                      'Failed to put applicant on hold'
                                    );
                                    setActionMenuId(null);
                                  }}
                                  className="hover:bg-theme-surface-secondary w-full px-4 py-2 text-left text-sm text-amber-700 dark:text-amber-400"
                                >
                                  Put on Hold
                                </button>
                                {withdrawConfirmId === applicant.id ? (
                                  <div className="space-y-2 px-4 py-2">
                                    <p className="text-theme-text-secondary text-xs">Confirm withdraw?</p>
                                    <div className="flex items-center gap-2">
                                      <button
                                        onClick={() => setWithdrawConfirmId(null)}
                                        className="text-theme-text-muted hover:text-theme-text-primary text-xs"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        onClick={() => {
                                          void runRowAction(
                                            () => withdrawApplicant(applicant.id),
                                            'Application withdrawn',
                                            'Failed to withdraw application'
                                          );
                                          setWithdrawConfirmId(null);
                                          setActionMenuId(null);
                                        }}
                                        disabled={isWithdrawing}
                                        className="text-theme-text-secondary hover:text-theme-text-primary flex items-center gap-1 text-xs disabled:opacity-50"
                                      >
                                        {isWithdrawing && <Loader2 className="h-3 w-3 animate-spin" />}
                                        Confirm
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => setWithdrawConfirmId(applicant.id)}
                                    className="text-theme-text-muted hover:bg-theme-surface-secondary w-full px-4 py-2 text-left text-sm"
                                  >
                                    Withdraw
                                  </button>
                                )}
                                {rejectConfirmId === applicant.id ? (
                                  <div className="space-y-2 px-4 py-2">
                                    <p className="text-xs text-red-700 dark:text-red-300">Confirm reject?</p>
                                    <div className="flex items-center gap-2">
                                      <button
                                        onClick={() => setRejectConfirmId(null)}
                                        className="text-theme-text-muted hover:text-theme-text-primary text-xs"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        onClick={() => {
                                          void runRowAction(
                                            () => rejectApplicant(applicant.id),
                                            'Applicant rejected',
                                            'Failed to reject applicant'
                                          );
                                          setRejectConfirmId(null);
                                          setActionMenuId(null);
                                        }}
                                        disabled={isRejecting}
                                        className="flex items-center gap-1 text-xs text-red-700 hover:text-red-700 disabled:opacity-50 dark:text-red-400 dark:hover:text-red-300"
                                      >
                                        {isRejecting && <Loader2 className="h-3 w-3 animate-spin" />}
                                        Confirm
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => setRejectConfirmId(applicant.id)}
                                    className="hover:bg-theme-surface-secondary w-full px-4 py-2 text-left text-sm text-red-700 dark:text-red-400"
                                  >
                                    Reject
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="border-theme-surface-border flex flex-wrap items-center justify-between gap-2 border-t p-3">
            <p className="text-theme-text-muted text-sm">
              Page {currentPage} of {totalPages} ({totalApplicants} total)
              {sortField && '. Sorted within this page only.'}
            </p>
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => onPageChange(currentPage - 1)}
                disabled={currentPage <= 1}
                aria-label="Previous page"
                className="text-theme-text-muted hover:text-theme-text-primary inline-flex min-h-[44px] min-w-[44px] items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              {getPageNumbers().map((p) => (
                <button
                  key={p}
                  onClick={() => onPageChange(p)}
                  className={`h-9 min-w-[36px] rounded text-sm sm:h-10 sm:min-w-[40px] ${
                    p === currentPage
                      ? 'bg-red-800 text-white'
                      : 'text-theme-text-muted hover:bg-theme-surface-hover hover:text-theme-text-primary'
                  } transition-colors`}
                >
                  {p}
                </button>
              ))}
              <button
                onClick={() => onPageChange(currentPage + 1)}
                disabled={currentPage >= totalPages}
                aria-label="Next page"
                className="text-theme-text-muted hover:text-theme-text-primary inline-flex min-h-[44px] min-w-[44px] items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
