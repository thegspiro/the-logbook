/**
 * Reimbursement Requests Page
 *
 * A reimbursement request asks for approval before the money is spent -- EMT
 * school, a conference -- and is paid back later, perhaps from next year's
 * budget (owner decision, 2026-12-16). A member sees their own; finance.view
 * and finance.manage see the department's, as with check requests.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AlertTriangle, GraduationCap, Plus, Search, X } from 'lucide-react';
import { useFinanceRequestAccess } from '../hooks/useFinanceRequestAccess';
import { reimbursementRequestService } from '../services/reimbursementApi';
import { formatCurrency } from '@/utils/currencyFormatting';
import { SkeletonPage } from '@/components/ux/Skeleton';
import { EmptyState } from '@/components/ux/EmptyState';
import { Breadcrumbs } from '@/components/ux/Breadcrumbs';
import { formatDate } from '@/utils/dateFormatting';
import { useTimezone } from '@/hooks/useTimezone';
import { getErrorMessage } from '@/utils/errorHandling';
import {
  REIMBURSEMENT_REQUEST_STATUS_COLORS,
  REIMBURSEMENT_REQUEST_STATUS_LABELS,
  ReimbursementRequestStatus,
  type ReimbursementRequestRecord,
} from '../types';

const STATUS_TABS: { value: string; label: string }[] = [
  { value: '', label: 'All' },
  ...Object.values(ReimbursementRequestStatus).map((value) => ({
    value,
    label: REIMBURSEMENT_REQUEST_STATUS_LABELS[value] ?? value,
  })),
];

const NEUTRAL_BADGE = 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300';

const ReimbursementRequestsPage: React.FC = () => {
  const tz = useTimezone();
  const navigate = useNavigate();
  const access = useFinanceRequestAccess();
  const seesAll = access.seesAllRequests;
  const pageTitle = seesAll ? 'Reimbursement Requests' : 'My Reimbursement Requests';
  const pageSubtitle = seesAll
    ? 'Approval asked for before money is spent, to be paid back later'
    : 'Ask for approval before you spend, such as for a course, and be paid back later';

  const [requests, setRequests] = useState<ReimbursementRequestRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [searchText, setSearchText] = useState('');

  useEffect(() => {
    let current = true;
    setError(null);
    reimbursementRequestService
      .list(statusFilter ? { status: statusFilter } : undefined)
      .then((rows) => {
        if (!current) return;
        setRequests(rows);
      })
      .catch((err: unknown) => {
        if (!current) return;
        // The rows on screen belong to the filter chosen before this one.
        setRequests([]);
        setError(getErrorMessage(err, 'Could not load reimbursement requests'));
      })
      .finally(() => {
        if (current) setLoaded(true);
      });
    const stop = () => {
      current = false;
    };
    return stop;
  }, [statusFilter]);

  const filtered = useMemo(() => {
    if (!searchText) return requests;
    const lower = searchText.toLowerCase();
    return requests.filter(
      (r) =>
        r.requestNumber.toLowerCase().includes(lower) ||
        r.title.toLowerCase().includes(lower) ||
        (r.requesterName ?? '').toLowerCase().includes(lower) ||
        (r.requestTypeName ?? '').toLowerCase().includes(lower) ||
        (r.vendor ?? '').toLowerCase().includes(lower)
    );
  }, [requests, searchText]);

  const header = (
    <div className="page-header gap-4 sm:items-center">
      <div className="page-header-title">
        <h1 className="text-theme-text-primary text-2xl font-bold">{pageTitle}</h1>
        <p className="text-theme-text-secondary mt-1 text-sm">{pageSubtitle}</p>
      </div>
      {access.canRaise && (
        <Link to="/finance/reimbursement-requests/new" className="btn-primary inline-flex items-center gap-2 text-sm">
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Reimbursement Request
        </Link>
      )}
    </div>
  );

  if (!loaded) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        {header}
        <SkeletonPage rows={6} showStats={false} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Breadcrumbs />
      {header}

      {error && (
        <div role="alert" className="alert-danger flex items-center gap-3 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{error}</p>
        </div>
      )}

      <div className="segmented-group flex flex-wrap gap-1" role="group" aria-label="Filter by status">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            aria-pressed={statusFilter === tab.value}
            onClick={() => setStatusFilter(tab.value)}
            className={`touch:min-h-11 touch:min-w-11 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              statusFilter === tab.value
                ? 'bg-red-800 text-white'
                : 'text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-surface-hover'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="relative">
        <Search
          className="text-theme-text-secondary absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
          aria-hidden="true"
        />
        <input
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          type="text"
          aria-label="Search reimbursement requests"
          placeholder="Search by number, title, member, type or vendor..."
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          className="form-input pr-10 pl-10 text-sm"
        />
        {searchText && (
          <button
            type="button"
            onClick={() => setSearchText('')}
            aria-label="Clear search"
            className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 touch:min-w-11 absolute top-1/2 right-3 inline-flex -translate-y-1/2 items-center justify-center"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {filtered.length === 0 && error ? null : filtered.length === 0 ? (
        <EmptyState
          icon={GraduationCap}
          title="No reimbursement requests found"
          description={
            searchText || statusFilter
              ? 'Try adjusting your search or filters.'
              : access.canRaise
                ? 'Ask for approval before you spend, and attach what the department asks for.'
                : 'No reimbursement requests have been filed yet.'
          }
          actions={
            !searchText && !statusFilter && access.canRaise
              ? [
                  {
                    label: 'New Reimbursement Request',
                    onClick: () => void navigate('/finance/reimbursement-requests/new'),
                    icon: Plus,
                  },
                ]
              : undefined
          }
        />
      ) : (
        <ul className="card-grid gap-3" aria-label="Reimbursement requests">
          {filtered.map((r) => (
            <li key={r.id} className="card flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to={`/finance/reimbursement-requests/${r.id}`}
                  className="touch:inline-flex touch:min-h-11 touch:items-center text-theme-text-primary min-w-0 font-semibold wrap-break-word hover:underline"
                >
                  {r.title}
                </Link>
                <span
                  className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${REIMBURSEMENT_REQUEST_STATUS_COLORS[r.status] ?? NEUTRAL_BADGE}`}
                >
                  {REIMBURSEMENT_REQUEST_STATUS_LABELS[r.status] ?? r.status}
                </span>
              </div>
              <p className="text-theme-text-secondary text-sm">
                {r.requestNumber}
                {r.requestTypeName ? ` · ${r.requestTypeName}` : ''}
                {r.fiscalYearName ? ` · ${r.fiscalYearName}` : ''}
              </p>
              {seesAll && r.requesterName && <p className="text-theme-text-secondary text-sm">{r.requesterName}</p>}
              <div className="mt-auto flex items-end justify-between gap-2 pt-1">
                <span className="text-theme-text-primary text-lg font-semibold">{formatCurrency(r.totalAmount)}</span>
                <span className="text-theme-text-secondary text-xs">
                  {r.submittedAt
                    ? `Submitted ${formatDate(r.submittedAt, tz)}`
                    : `Started ${formatDate(r.createdAt, tz)}`}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default ReimbursementRequestsPage;
