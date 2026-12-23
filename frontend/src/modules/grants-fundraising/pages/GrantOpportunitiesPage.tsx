/**
 * Grant Opportunities Page
 *
 * Searchable library of grant opportunities with category filtering and
 * deadline urgency indicators.
 *
 * AFG, SAFER, FP&S and the Firehouse Subs Foundation were once drawn here as
 * four fixed "Federal Programs" cards nobody could start an application from.
 * They are now each department's own opportunity records, seeded when the
 * department is created (owner decision, 2026-11-01), so they are listed,
 * edited, retired and started like any other.
 */

import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Search,
  Plus,
  BookOpen,
  Calendar,
  DollarSign,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Shield,
  Loader2,
  Pencil,
  Archive,
  ArchiveRestore,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { grantsService } from '../services/api';
import { DeadlineType } from '../types';
import type { GrantOpportunity } from '../types';
import { calendarDaysFromToday, formatDate } from '../../../utils/dateFormatting';
import { formatCurrencyWhole } from '@/utils/currencyFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { isSafeExternalUrl } from '../../../utils/safeUrl';
import { useAuthStore } from '../../../stores/authStore';
import { GRANT_CATEGORY_LABELS } from '../utils/labels';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { getErrorMessage } from '../../../utils/errorHandling';

const CATEGORY_LABELS: Record<string, string> = GRANT_CATEGORY_LABELS;

const CATEGORY_COLORS: Record<string, string> = {
  equipment: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  staffing: 'bg-purple-100 text-purple-900 dark:bg-purple-500/20 dark:text-purple-300',
  training: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  prevention: 'bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-300',
  facilities: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-500/20 dark:text-indigo-300',
  vehicles: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  wellness: 'bg-teal-100 text-teal-900 dark:bg-teal-500/20 dark:text-teal-300',
  community: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  other: 'bg-theme-surface-secondary text-theme-text-secondary',
};

/** Returns urgency info based on how close the deadline is. */
function getDeadlineUrgency(
  deadlineDate: string | null,
  deadlineType: GrantOpportunity['deadlineType'],
  timezone?: string
): {
  label: string;
  color: string;
  isUrgent: boolean;
  isPast?: boolean;
} {
  if (!deadlineDate) {
    const label =
      deadlineType === DeadlineType.ROLLING
        ? 'Rolling deadline'
        : deadlineType === DeadlineType.RECURRING
          ? 'Recurring deadline'
          : 'Not known';
    return { label, color: 'text-theme-text-muted', isUrgent: false };
  }
  // A calendar date, counted in whole days from the department's today: read
  // as UTC midnight, west of UTC an evening showed today's deadline Expired.
  const daysLeft = calendarDaysFromToday(deadlineDate, timezone);
  if (daysLeft === null) {
    return { label: formatDate(deadlineDate, timezone), color: 'text-theme-text-secondary', isUrgent: false };
  }
  if (daysLeft < 0) {
    return { label: 'Expired', color: 'text-theme-text-muted', isUrgent: false, isPast: true };
  }
  if (daysLeft <= 14) {
    return {
      label: daysLeft === 0 ? 'Due today' : `${daysLeft}d left`,
      color: 'text-red-800 dark:text-red-400',
      isUrgent: true,
    };
  }
  if (daysLeft <= 30) {
    return {
      label: `${daysLeft}d left`,
      color: 'text-amber-800 dark:text-yellow-400',
      isUrgent: false,
    };
  }
  return {
    label: formatDate(deadlineDate, timezone),
    color: 'text-theme-text-secondary',
    isUrgent: false,
  };
}

export const GrantOpportunitiesPage: React.FC = () => {
  const navigate = useNavigate();
  const tz = useTimezone();
  const canManage = useAuthStore((s) => s.checkPermission('fundraising.manage'));
  const [opportunities, setOpportunities] = useState<GrantOpportunity[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [showRetired, setShowRetired] = useState(false);
  const [retiringId, setRetiringId] = useState<string | null>(null);
  const { confirm } = useConfirm();

  useEffect(() => {
    // One request per keystroke, and the server is free to answer them out of
    // order — without this flag a slow response for "fi" lands after the one
    // for "fire" and the list settles on results for a prefix the member is no
    // longer looking at, with nothing to indicate it is stale.
    let cancelled = false;
    const loadOpportunities = async () => {
      try {
        setIsLoading(true);
        const params: { activeOnly: boolean; search?: string; category?: string } = { activeOnly: !showRetired };
        if (search) params.search = search;
        if (categoryFilter) params.category = categoryFilter;
        const data = await grantsService.listOpportunities(params);
        if (!cancelled) {
          setOpportunities(data);
          setError(null);
        }
      } catch {
        if (!cancelled) setError('Failed to load grant opportunities. Refresh the page to try again.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void loadOpportunities();
    return () => {
      cancelled = true;
    };
  }, [search, categoryFilter, showRetired]);

  // W68-10: retiring keeps the record, so applications started from it still
  // name their program; it only leaves the library, and can be reinstated.
  const setRetired = async (opp: GrantOpportunity, retire: boolean) => {
    if (retire) {
      const ok = await confirm({
        title: 'Retire this opportunity?',
        message: `“${opp.name}” leaves the opportunity library, so nobody can start a new application from it. Applications already started from it are not affected, and it can be reinstated from Show retired.`,
        confirmLabel: 'Retire',
        cancelLabel: 'Keep it',
        variant: 'warning',
      });
      if (!ok) return;
    }
    setRetiringId(opp.id);
    try {
      const updated = await grantsService.updateOpportunity(opp.id, { isActive: !retire });
      setOpportunities((prev) =>
        showRetired ? prev.map((o) => (o.id === updated.id ? updated : o)) : prev.filter((o) => o.id !== opp.id)
      );
      toast.success(retire ? 'Opportunity retired' : 'Opportunity reinstated');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, retire ? 'Could not retire the opportunity' : 'Could not reinstate it'));
    } finally {
      setRetiringId(null);
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // The server already filters by search (name, agency and description) and
  // category. A second pass here hid matches found only in the description,
  // and threw on an opportunity with no agency, taking the page down.
  const filteredOpportunities = opportunities;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="page-header gap-4 sm:items-center">
        <div className="page-header-title">
          <h1 className="text-theme-text-primary text-2xl font-bold">Grant Opportunities</h1>
          <p className="text-theme-text-secondary mt-1 text-sm">Browse grant programs and start an application</p>
        </div>
        {/* The create route and POST /grants both need fundraising.manage. */}
        {canManage && (
          <button
            type="button"
            onClick={() => void navigate('/grants/opportunities/new')}
            className="btn-primary inline-flex items-center gap-2"
          >
            <Plus className="h-4 w-4" />
            Add Opportunity
          </button>
        )}
      </div>

      {/* Search and Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search className="text-theme-text-secondary absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <input
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            type="text"
            aria-label="Search opportunities by name or agency"
            placeholder="Search by name, agency or description..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="form-input placeholder:text-theme-text-secondary pr-4 pl-10 text-sm focus:border-red-500 focus:ring-1 focus:ring-red-500"
          />
        </div>
        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="form-input"
        >
          <option value="">All Categories</option>
          {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <label className="text-theme-text-secondary touch:min-h-11 inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="form-checkbox"
            checked={showRetired}
            onChange={(e) => setShowRetired(e.target.checked)}
          />
          Show retired
        </label>
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
          <span className="text-sm text-red-700 dark:text-red-300">{error}</span>
        </div>
      )}

      {/* Opportunities Grid */}
      <div>
        <h2 className="text-theme-text-primary mb-3 text-lg font-semibold">All Opportunities</h2>

        {isLoading ? (
          <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
            <Loader2 className="h-8 w-8 animate-spin text-red-500" />
          </div>
        ) : filteredOpportunities.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12">
            <BookOpen className="text-theme-text-secondary mb-3 h-12 w-12 opacity-40" />
            <p className="text-theme-text-secondary">No grant opportunities found</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {filteredOpportunities.map((opp) => {
              const isExpanded = expandedIds.has(opp.id);
              const urgency = getDeadlineUrgency(opp.deadlineDate, opp.deadlineType, tz);

              return (
                <div key={opp.id} className="card p-4">
                  {/* Card Header */}
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-theme-text-primary line-clamp-2 font-semibold">{opp.name}</h3>
                      {!opp.isActive && (
                        <span className="bg-theme-surface-secondary text-theme-text-secondary mt-1 inline-flex rounded-full px-2 py-0.5 text-xs font-medium">
                          Retired
                        </span>
                      )}
                      <p className="text-theme-text-secondary text-xs">{opp.agency}</p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${CATEGORY_COLORS[opp.category] ?? 'bg-theme-surface-secondary text-theme-text-secondary'}`}
                    >
                      {CATEGORY_LABELS[opp.category] ?? opp.category}
                    </span>
                  </div>

                  {/* Award Range */}
                  <div className="mb-2 flex items-center gap-2 text-sm">
                    <DollarSign className="h-4 w-4 shrink-0 text-green-700 dark:text-green-400" />
                    <span className="text-theme-text-primary">
                      {opp.typicalAwardMin != null && opp.typicalAwardMax != null
                        ? `${formatCurrencyWhole(opp.typicalAwardMin)} - ${formatCurrencyWhole(opp.typicalAwardMax)}`
                        : opp.typicalAwardMax != null
                          ? `Up to ${formatCurrencyWhole(opp.typicalAwardMax)}`
                          : opp.typicalAwardMin != null
                            ? `From ${formatCurrencyWhole(opp.typicalAwardMin)}`
                            : 'Varies'}
                    </span>
                  </div>

                  {/* Deadline */}
                  <div className="mb-2 flex items-center gap-2 text-sm">
                    <Calendar className="text-theme-text-muted h-4 w-4 shrink-0" />
                    <span className={urgency.color}>
                      {opp.deadlineDate ? formatDate(opp.deadlineDate, tz) : urgency.label}
                    </span>
                    {urgency.isUrgent && (
                      <span className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-900 dark:bg-red-500/20 dark:text-red-300">
                        <AlertTriangle className="h-3 w-3" />
                        {urgency.label}
                      </span>
                    )}
                    {urgency.isPast && (
                      <span className="bg-theme-surface-secondary text-theme-text-secondary inline-flex rounded px-1.5 py-0.5 text-xs font-medium">
                        {urgency.label}
                      </span>
                    )}
                  </div>

                  {/* Match Required */}
                  {opp.matchRequired && (
                    <div className="mb-3 flex items-center gap-2 text-sm">
                      <Shield className="h-4 w-4 shrink-0 text-amber-500" />
                      <span className="text-amber-900 dark:text-amber-300">
                        Match required
                        {opp.matchPercentage != null ? ` (${opp.matchPercentage}%)` : ''}
                      </span>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    {/* The application route needs fundraising.manage (W68).
                        A retired program takes no new applications. */}
                    {canManage && opp.isActive && (
                      <Link
                        to={`/grants/applications/new?opportunity_id=${opp.id}`}
                        className="touch:min-h-11 inline-flex items-center gap-1.5 rounded-lg bg-red-800 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-red-900"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Start Application
                      </Link>
                    )}
                    <button
                      onClick={() => toggleExpand(opp.id)}
                      className="bg-theme-surface-hover text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" />
                          Hide Details
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" />
                          Details
                        </>
                      )}
                    </button>
                    {canManage && (
                      <>
                        <Link
                          to={`/grants/opportunities/${opp.id}/edit`}
                          aria-label={`Edit ${opp.name}`}
                          title="Edit"
                          className="btn-icon text-theme-text-muted hover:text-theme-text-primary"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => void setRetired(opp, opp.isActive)}
                          disabled={retiringId === opp.id}
                          aria-label={opp.isActive ? `Retire ${opp.name}` : `Reinstate ${opp.name}`}
                          title={opp.isActive ? 'Retire' : 'Reinstate'}
                          className="btn-icon text-theme-text-muted hover:text-theme-text-primary disabled:opacity-50"
                        >
                          {retiringId === opp.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : opp.isActive ? (
                            <Archive className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </>
                    )}
                  </div>

                  {/* Expanded Details */}
                  {isExpanded && (
                    <div className="border-theme-surface-border mt-3 space-y-2 border-t pt-3 text-sm">
                      {opp.description && (
                        <div>
                          <p className="text-theme-text-muted mb-1 text-xs font-medium uppercase">Description</p>
                          <p className="text-theme-text-secondary">{opp.description}</p>
                        </div>
                      )}
                      {opp.eligibleUses && (
                        <div>
                          <p className="text-theme-text-muted mb-1 text-xs font-medium uppercase">Eligible Uses</p>
                          <p className="text-theme-text-secondary">{opp.eligibleUses}</p>
                        </div>
                      )}
                      {opp.eligibilityCriteria && (
                        <div>
                          <p className="text-theme-text-muted mb-1 text-xs font-medium uppercase">
                            Eligibility Criteria
                          </p>
                          <p className="text-theme-text-secondary">{opp.eligibilityCriteria}</p>
                        </div>
                      )}
                      {opp.matchDescription && (
                        <div>
                          <p className="text-theme-text-muted mb-1 text-xs font-medium uppercase">Match Details</p>
                          <p className="text-theme-text-secondary">{opp.matchDescription}</p>
                        </div>
                      )}
                      {opp.federalProgramCode && (
                        <div>
                          <p className="text-theme-text-muted mb-1 text-xs font-medium uppercase">
                            Federal Program Code
                          </p>
                          <p className="text-theme-text-secondary">{opp.federalProgramCode}</p>
                        </div>
                      )}
                      {opp.notes && (
                        <div>
                          <p className="text-theme-text-muted mb-1 text-xs font-medium uppercase">Notes</p>
                          <p className="text-theme-text-secondary whitespace-pre-wrap">{opp.notes}</p>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-x-4 gap-y-2">
                        {opp.programUrl && isSafeExternalUrl(opp.programUrl) && (
                          <a
                            href={opp.programUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Program Information
                          </a>
                        )}
                        {opp.applicationUrl && isSafeExternalUrl(opp.applicationUrl) && (
                          <a
                            href={opp.applicationUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Application Website
                          </a>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default GrantOpportunitiesPage;
