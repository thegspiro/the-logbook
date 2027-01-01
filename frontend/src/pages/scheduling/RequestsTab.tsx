/**
 * Requests Tab
 *
 * Combined view for swap requests and time-off requests.
 * Members see their own requests; admins see all with approve/deny actions.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { DialogPanel } from '../../components/ux/DialogPanel';
import { ArrowLeftRight, CalendarOff, Check, X, Loader2, Filter } from 'lucide-react';
import toast from 'react-hot-toast';
import { schedulingService } from '../../modules/scheduling/services/api';
import type { SwapRequest, TimeOffRequest } from '../../types/scheduling';
import { useAuthStore } from '../../stores/authStore';
import { useTimezone } from '../../hooks/useTimezone';
import { formatCalendarDate, formatDate, formatTime } from '../../utils/dateFormatting';
import { getErrorMessage, toAppError } from '../../utils/errorHandling';
import { EXCHANGE_NOT_QUALIFIED_CODE, RequestStatus } from '../../constants/enums';
import { REQUEST_STATUS_COLORS } from '../../constants/statusColors';
import { useConfirm } from '../../contexts/ConfirmContext';
import type { SwapRequestReview } from '../../modules/scheduling/types';
import { FilteredToChip } from '../../modules/scheduling/components/FilteredToChip';
import { useStaffingTileFilter } from '../../modules/scheduling/hooks/useStaffingTileFilter';
import { staffingTileParams } from '../../modules/scheduling/utils/staffingTileFilter';
import { OpenSwapPickups } from './OpenSwapPickups';
import { useTablist } from '../../hooks/useTablist';

const REQUESTS_PAGE_SIZE = 20;

export const RequestsTab: React.FC = () => {
  const tablist = useTablist();
  const { confirm } = useConfirm();
  const { checkPermission, user: currentUser } = useAuthStore();
  const tz = useTimezone();
  const { filter: tileFilter, clear: clearTileFilter } = useStaffingTileFilter();
  const canManage = checkPermission('scheduling.manage');
  // A reason for time off can be medical, so at a shared station the server
  // sends only the member's own requests, without their reasons, and refuses
  // decisions.
  const atStation = Boolean(currentUser?.station);
  const canDecideTimeOff = canManage && !atStation;

  // Honoured on mount so a link can name the view. Without it, a notification
  // or an administration alert about a *time-off* request landed on the swaps
  // view — and on "No swap requests" whenever there were none, leaving the
  // officer to discover the other view themselves.
  //
  // `requestView`, not `view`: SchedulingPage owns `view` for the calendar's
  // month/week mode and rewrites it on mount and on every change, so `view` was
  // read correctly here once and then immediately overwritten in the URL —
  // which reads as working until somebody refreshes or shares the link.
  const [searchParams] = useSearchParams();
  const [activeView, setActiveView] = useState<'swaps' | 'timeoff'>(
    searchParams.get('requestView') === 'timeoff' ? 'timeoff' : 'swaps'
  );
  // Pending by default, so an answered request drops out of view; the empty
  // states say so, or a member reads "No swap requests" the moment theirs is
  // approved.
  const [statusFilter, setStatusFilter] = useState<string>('pending');
  const [swapRequests, setSwapRequests] = useState<SwapRequest[]>([]);
  const [timeOffRequests, setTimeOffRequests] = useState<TimeOffRequest[]>([]);
  const [swapTotal, setSwapTotal] = useState(0);
  const [timeOffTotal, setTimeOffTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  // The API enforces this scope; keep the member UI defensive as well so a
  // stale cache or accidentally broadened response cannot expose another
  // member's request details.
  const visibleSwapRequests = canManage
    ? swapRequests
    : swapRequests.filter(
        (request) => request.requesting_user_id === currentUser?.id || request.target_user_id === currentUser?.id
      );
  // A supervisor also sees the pending requests the server flags as theirs to
  // decide (owner decision 2026-11-01: approvals route to the supervisor).
  const visibleTimeOffRequests = canDecideTimeOff
    ? timeOffRequests
    : timeOffRequests.filter(
        (request) => request.user_id === currentUser?.id || (!atStation && request.reviewable_as_supervisor === true)
      );

  // Review modal
  const [reviewing, setReviewing] = useState<{ type: 'swap' | 'timeoff'; id: string } | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewAction, setReviewAction] = useState<'approved' | 'denied' | null>(null);

  // Inline cancel confirmation
  const [confirmingCancel, setConfirmingCancel] = useState<{ type: 'swap' | 'timeoff'; id: string } | null>(null);

  // Modal ref for focus management
  const reviewModalRef = useRef<HTMLDivElement>(null);

  // Switching view and changing the status filter each start a fetch, and the
  // two overlap on a fast pair of clicks. Without this the slower response
  // wins whichever order it arrives in, so the list can settle on the filter
  // the user just moved off — a Pending-only list under an All Statuses
  // selector, which reads as "there are no others" rather than as a stale
  // response. Every fetch takes a ticket and only the newest may write.
  const loadSequence = useRef(0);
  // Kept on the page: "No time-off requests" after a failed load reads as an
  // empty queue, and an officer stops looking.
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const sequence = (loadSequence.current += 1);
    setLoading(true);
    try {
      const params = {
        ...(statusFilter ? { status: statusFilter as RequestStatus } : {}),
        ...staffingTileParams(tileFilter),
        skip: 0,
        limit: REQUESTS_PAGE_SIZE,
      };
      const [swaps, timeOff] = await Promise.all([
        schedulingService.getSwapRequests(params),
        schedulingService.getTimeOffRequests(params),
      ]);
      if (sequence !== loadSequence.current) return;
      // Swap requests are now enriched server-side with shift dates and start
      // times — no need to fetch individual shifts (fixes N+1 query).
      setSwapRequests(swaps.items);
      setSwapTotal(swaps.total);
      setTimeOffRequests(timeOff.items);
      setTimeOffTotal(timeOff.total);
      setLoadError(null);
    } catch (err) {
      if (sequence !== loadSequence.current) return;
      setLoadError(getErrorMessage(err, 'Failed to load requests'));
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [statusFilter, tileFilter]);

  const loadMore = async () => {
    const sequence = (loadSequence.current += 1);
    setLoading(true);
    try {
      const common = {
        ...(statusFilter ? { status: statusFilter as RequestStatus } : {}),
        ...staffingTileParams(tileFilter),
      };
      if (activeView === 'swaps') {
        const page = await schedulingService.getSwapRequests({
          ...common,
          skip: swapRequests.length,
          limit: REQUESTS_PAGE_SIZE,
        });
        if (sequence !== loadSequence.current) return;
        setSwapRequests((current) => [...current, ...page.items]);
        setSwapTotal(page.total);
      } else {
        const page = await schedulingService.getTimeOffRequests({
          ...common,
          skip: timeOffRequests.length,
          limit: REQUESTS_PAGE_SIZE,
        });
        if (sequence !== loadSequence.current) return;
        setTimeOffRequests((current) => [...current, ...page.items]);
        setTimeOffTotal(page.total);
      }
    } catch {
      if (sequence !== loadSequence.current) return;
      toast.error('Failed to load more requests');
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Escape key closes modals and inline confirmations
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (reviewing) setReviewing(null);
        else if (confirmingCancel) setConfirmingCancel(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [reviewing, confirmingCancel]);

  // Focus management: auto-focus textarea when review modal opens
  useEffect(() => {
    if (reviewing) reviewModalRef.current?.querySelector<HTMLElement>('textarea')?.focus();
  }, [reviewing]);

  /**
   * Review a swap, offering the qualification override when the server
   * refuses an exchange with LB-SCHED-002. Resolves false when the officer
   * declines the override, leaving the request pending. A shared station is
   * refused the override, so there the refusal is all that shows.
   */
  const reviewSwap = async (id: string, review: SwapRequestReview): Promise<boolean> => {
    try {
      await schedulingService.reviewSwapRequest(id, review);
      return true;
    } catch (err) {
      const appError = toAppError(err);
      if (atStation || review.status !== 'approved' || appError.code !== EXCHANGE_NOT_QUALIFIED_CODE) throw err;
      const overridden = await confirm({
        title: 'Approve without qualification?',
        message: `${appError.message}. Approving anyway puts them in that seat. The override is recorded on the request and in the audit log.`,
        confirmLabel: 'Approve anyway',
        cancelLabel: 'Keep it pending',
        variant: 'warning',
      });
      if (!overridden) return false;
      await schedulingService.reviewSwapRequest(id, { ...review, override_qualification: true });
      return true;
    }
  };

  const handleReview = async (action: 'approved' | 'denied') => {
    if (!reviewing) return;
    setSubmittingReview(true);
    setReviewAction(action);
    try {
      if (reviewing.type === 'swap') {
        const reviewed = await reviewSwap(reviewing.id, {
          status: action,
          reviewer_notes: reviewNotes,
        });
        if (!reviewed) return;
      } else {
        await schedulingService.reviewTimeOff(reviewing.id, {
          status: action,
          reviewer_notes: reviewNotes,
        });
      }
      toast.success(`Request ${action}`);
      setReviewing(null);
      setReviewNotes('');
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to process request'));
    } finally {
      setSubmittingReview(false);
      setReviewAction(null);
    }
  };

  // Quick inline approve/deny without notes. A ref, not state alone: a
  // double-click lands both clicks before a re-render could disable the row,
  // and the second review then fails with "no longer pending" beside the
  // success toast of the first.
  const quickReviewingRef = useRef<Set<string>>(new Set());
  const cancellingRef = useRef<Set<string>>(new Set());
  const [quickReviewing, setQuickReviewing] = useState<string | null>(null);
  const handleQuickReview = async (type: 'swap' | 'timeoff', id: string, action: 'approved' | 'denied') => {
    if (quickReviewingRef.current.has(id)) return;
    quickReviewingRef.current.add(id);
    setQuickReviewing(id);
    try {
      if (type === 'swap') {
        if (!(await reviewSwap(id, { status: action }))) return;
      } else {
        await schedulingService.reviewTimeOff(id, { status: action });
      }
      toast.success(`Request ${action}`);
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to process request'));
    } finally {
      quickReviewingRef.current.delete(id);
      setQuickReviewing(null);
    }
  };

  /** The named colleague's own answer to an exchange, before an officer's. */
  const handleAnswerExchange = async (id: string, accept: boolean) => {
    if (quickReviewingRef.current.has(id)) return;
    quickReviewingRef.current.add(id);
    setQuickReviewing(id);
    try {
      await schedulingService.respondToSwapOffer(id, accept);
      toast.success(accept ? 'Accepted. An officer decides it next.' : 'Exchange declined');
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not answer that exchange'));
    } finally {
      quickReviewingRef.current.delete(id);
      setQuickReviewing(null);
    }
  };

  const handleCancel = async (type: 'swap' | 'timeoff', id: string) => {
    // Same guard as quick review: a double tap sent two cancels, and the
    // second answered with an error after the success toast.
    if (cancellingRef.current.has(id)) return;
    cancellingRef.current.add(id);
    try {
      if (type === 'swap') {
        await schedulingService.cancelSwapRequest(id);
      } else {
        await schedulingService.cancelTimeOff(id);
      }
      toast.success('Request cancelled');
      setConfirmingCancel(null);
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to cancel request'));
    } finally {
      cancellingRef.current.delete(id);
    }
  };

  return (
    <div className="space-y-6">
      {tileFilter && <FilteredToChip filter={tileFilter} onClear={clearTileFilter} />}
      {/* Tab + Filter Bar */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="bg-theme-input-bg flex rounded-lg p-1" role="tablist" {...tablist} aria-label="Request type">
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'swaps'}
            onClick={() => {
              setActiveView('swaps');
              void loadData();
            }}
            className={`touch:min-h-11 flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors sm:flex-none sm:gap-2 sm:px-4 ${activeView === 'swaps' ? 'bg-violet-700 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
          >
            <ArrowLeftRight className="h-4 w-4" /> <span className="hidden sm:inline">Swap Requests</span>
            <span className="sm:hidden">Swaps</span> ({swapTotal})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'timeoff'}
            onClick={() => {
              setActiveView('timeoff');
              void loadData();
            }}
            className={`touch:min-h-11 flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors sm:flex-none sm:gap-2 sm:px-4 ${activeView === 'timeoff' ? 'bg-violet-700 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
          >
            <CalendarOff className="h-4 w-4" /> Time Off ({timeOffTotal})
          </button>
        </div>
        <div className="flex items-center gap-2">
          <Filter className="text-theme-text-muted h-4 w-4 shrink-0" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter requests by status"
            // See OpenShiftsTab: `form-input` is w-full, so under
            // `sm:flex-none` the control overflows its row by the width of the
            // filter icon beside it and spills past the page's right edge.
            className="form-input flex-1 sm:w-44 sm:flex-none"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="denied">Denied</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
      </div>

      {atStation && activeView === 'timeoff' && (
        <p className="text-theme-text-muted text-sm">
          Only your own time off is listed at a station, without the reasons and notes. Officers and supervisors decide
          requests from their own phone or computer.
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
          <span className="sr-only">Loading requests…</span>
        </div>
      ) : loadError ? (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p>The requests could not be loaded. {loadError}</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void loadData()}>
            Try again
          </button>
        </div>
      ) : activeView === 'swaps' ? (
        /* Swap Requests */
        <div className="space-y-4">
          {/* The seats this member could pick up, not requests a tile counted. */}
          {!tileFilter && (
            <OpenSwapPickups
              onPickedUp={() => {
                void loadData();
              }}
            />
          )}
          {visibleSwapRequests.length === 0 ? (
            <div className="border-theme-surface-border rounded-xl border border-dashed py-16 text-center">
              <ArrowLeftRight className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
              <h3 className="text-theme-text-primary mb-1 text-lg font-medium">No swap requests</h3>
              <p className="text-theme-text-muted mx-auto max-w-sm text-sm">
                {canManage
                  ? 'No swap requests to review. Pending requests from members will appear here.'
                  : 'Your swap requests will appear here. Go to My Shifts to request a swap for an upcoming shift.'}
              </p>
              {statusFilter && (
                <p className="text-theme-text-muted mx-auto mt-2 max-w-sm text-sm">
                  Showing {statusFilter} requests only. Choose All Statuses to see the rest.
                </p>
              )}
              {tileFilter && (
                <p className="text-theme-text-muted mx-auto mt-2 max-w-sm text-sm">
                  Only requests that match the filter are listed. Clear it to see the rest.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {visibleSwapRequests.map((req) => {
                const statusColor = REQUEST_STATUS_COLORS[req.status] || REQUEST_STATUS_COLORS.pending;
                const isExchange = Boolean(req.requesting_shift_id && req.target_user_id);
                const askedOfMe =
                  isExchange && req.status === RequestStatus.PENDING && req.target_user_id === currentUser?.id;
                return (
                  <div key={req.id} className="card p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-3 sm:items-center">
                      <div className="flex min-w-0 items-start gap-3 sm:items-center">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-orange-500/10 sm:h-10 sm:w-10">
                          <ArrowLeftRight className="h-4 w-4 text-orange-500 sm:h-5 sm:w-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-theme-text-primary text-sm font-semibold">
                              {(req.requesting_user_id ?? req.user_id) === currentUser?.id
                                ? 'Your swap request'
                                : `${req.requesting_user_name || req.user_name || 'Member'} requests swap`}
                            </p>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize sm:text-xs ${statusColor}`}
                            >
                              {req.status}
                            </span>
                          </div>
                          <p className="text-theme-text-muted mt-0.5 text-xs">
                            {req.offering_shift_date ? (
                              <>
                                Offering:{' '}
                                {formatCalendarDate(req.offering_shift_date, { month: 'short', day: 'numeric' })}
                                {req.offering_shift_start_time
                                  ? ` ${formatTime(req.offering_shift_start_time, tz)}`
                                  : ''}
                              </>
                            ) : (
                              <>Offering shift (details unavailable)</>
                            )}
                            {req.requesting_shift_date ? (
                              <>
                                {' '}
                                {' \u2192 '}{' '}
                                {formatCalendarDate(req.requesting_shift_date, { month: 'short', day: 'numeric' })}
                                {req.requesting_shift_start_time
                                  ? ` ${formatTime(req.requesting_shift_start_time, tz)}`
                                  : ''}
                                {req.target_user_id ? ` with ${req.target_user_name || 'a member'}` : ''}
                              </>
                            ) : req.requesting_shift_id ? (
                              <> {' \u2192 '} Requested shift (details unavailable)</>
                            ) : req.target_user_id ? (
                              // A one-way offer of the seat to a named member —
                              // what the board's give-up flow creates — or an
                              // open swap a member picked up, which records the
                              // member as its target. Approved, the seat is theirs.
                              <>
                                {' \u2192 '} {req.status === RequestStatus.APPROVED ? 'Taken by' : 'Offered to'}{' '}
                                {req.target_user_name || 'a member'}
                              </>
                            ) : (
                              <> {' \u2192 '} Open to any member cleared for the seat</>
                            )}
                          </p>
                          {isExchange && req.status === RequestStatus.PENDING && (
                            <p className="text-theme-text-secondary mt-1 text-xs font-medium">
                              {!req.awaiting_target
                                ? 'Both members agreed. Waiting on an officer.'
                                : askedOfMe
                                  ? 'Waiting on your answer. If you accept, an officer decides it.'
                                  : `Waiting for ${req.target_user_name || 'the other member'} to accept.`}
                            </p>
                          )}
                          {req.reason && (
                            <p className="text-theme-text-secondary mt-1 line-clamp-2 text-xs">{req.reason}</p>
                          )}
                          {req.reviewer_notes && req.status !== RequestStatus.PENDING && (
                            <p className="text-theme-text-secondary mt-1 text-xs">
                              <span className="font-medium">Reviewer note:</span> {req.reviewer_notes}
                            </p>
                          )}
                          <p className="text-theme-text-muted mt-1 text-xs">{formatDate(req.created_at, tz)}</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1">
                        {askedOfMe && (
                          <>
                            {req.awaiting_target && (
                              <button
                                type="button"
                                onClick={() => {
                                  void handleAnswerExchange(req.id, true);
                                }}
                                disabled={quickReviewing === req.id}
                                className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-green-700 transition-colors hover:bg-green-500/10 dark:text-green-400 dark:hover:bg-green-500/20"
                                aria-label={`Accept the exchange with ${req.requesting_user_name || 'member'}`}
                              >
                                <Check className="h-3.5 w-3.5" /> Accept
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                void handleAnswerExchange(req.id, false);
                              }}
                              disabled={quickReviewing === req.id}
                              className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
                              aria-label={`Decline the exchange with ${req.requesting_user_name || 'member'}`}
                            >
                              <X className="h-3.5 w-3.5" /> Decline
                            </button>
                          </>
                        )}
                        {canManage && !askedOfMe && !req.awaiting_target && req.status === RequestStatus.PENDING && (
                          <>
                            {/* An open swap names nobody to move the seat to, so
                              there is nothing to approve: an eligible member
                              completes it by picking it up. Deny stays. */}
                            {(req.target_user_id || req.requesting_shift_id) && (
                              <button
                                onClick={() => {
                                  void handleQuickReview('swap', req.id, 'approved');
                                }}
                                disabled={quickReviewing === req.id}
                                className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-green-700 transition-colors hover:bg-green-500/10 dark:text-green-400 dark:hover:bg-green-500/20"
                                aria-label={`Approve swap for ${req.requesting_user_name || req.user_name || 'member'}`}
                              >
                                <Check className="h-3.5 w-3.5" /> Approve
                              </button>
                            )}
                            <button
                              onClick={() => {
                                void handleQuickReview('swap', req.id, 'denied');
                              }}
                              disabled={quickReviewing === req.id}
                              className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
                              aria-label={`Deny swap for ${req.requesting_user_name || req.user_name || 'member'}`}
                            >
                              <X className="h-3.5 w-3.5" /> Deny
                            </button>
                            <button
                              onClick={() => {
                                setReviewing({ type: 'swap', id: req.id });
                                setReviewNotes('');
                              }}
                              className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-11 rounded-lg px-2 py-1.5 text-[10px] transition-colors"
                              aria-label={`Review the swap for ${req.requesting_user_name || req.user_name || 'member'} with notes`}
                              title="Add reviewer notes"
                            >
                              + Notes
                            </button>
                          </>
                        )}
                        {req.status === RequestStatus.PENDING &&
                          (req.requesting_user_id ?? req.user_id) === currentUser?.id &&
                          confirmingCancel?.id !== req.id && (
                            <button
                              onClick={() => setConfirmingCancel({ type: 'swap', id: req.id })}
                              className="text-theme-text-muted touch:min-h-11 touch:min-w-11 flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg p-2 hover:bg-red-500/10 hover:text-red-500 dark:hover:bg-red-500/20 dark:hover:text-red-400"
                              aria-label="Cancel swap request"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          )}
                        {confirmingCancel?.id === req.id && confirmingCancel.type === 'swap' && (
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-red-500 dark:text-red-400">Cancel?</span>
                            <button
                              onClick={() => {
                                void handleCancel('swap', req.id);
                              }}
                              className="btn-primary rounded-md px-2 py-1 text-xs"
                              aria-label="Confirm cancellation"
                            >
                              Yes
                            </button>
                            <button
                              onClick={() => setConfirmingCancel(null)}
                              className="text-theme-text-muted hover:text-theme-text-primary px-2 py-1 text-xs"
                              aria-label="Keep request"
                            >
                              No
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : /* Time Off Requests */
      visibleTimeOffRequests.length === 0 ? (
        <div className="border-theme-surface-border rounded-xl border border-dashed py-16 text-center">
          <CalendarOff className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <h3 className="text-theme-text-primary mb-1 text-lg font-medium">No time-off requests</h3>
          <p className="text-theme-text-muted mx-auto max-w-sm text-sm">
            {canDecideTimeOff
              ? 'No time-off requests to review. Pending requests from members will appear here.'
              : 'Your time-off requests will appear here. Use the My Shifts tab to request time off.'}
          </p>
          {statusFilter && (
            <p className="text-theme-text-muted mx-auto mt-2 max-w-sm text-sm">
              Showing {statusFilter} requests only. Choose All Statuses to see the rest.
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleTimeOffRequests.map((req) => {
            const statusColor = REQUEST_STATUS_COLORS[req.status] || REQUEST_STATUS_COLORS.pending;
            return (
              <div key={req.id} className="card p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3 sm:items-center">
                  <div className="flex min-w-0 items-start gap-3 sm:items-center">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 sm:h-10 sm:w-10">
                      <CalendarOff className="h-4 w-4 text-blue-500 sm:h-5 sm:w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-theme-text-primary text-sm font-semibold">
                          {req.user_id === currentUser?.id
                            ? 'Your time-off request'
                            : `${req.user_name || 'Member'} — Time Off`}
                        </p>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize sm:text-xs ${statusColor}`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <p className="text-theme-text-muted mt-0.5 text-xs">
                        {formatCalendarDate(req.start_date, { month: 'short', day: 'numeric' })}
                        {req.end_date !== req.start_date &&
                          ` - ${formatCalendarDate(req.end_date, { month: 'short', day: 'numeric' })}`}
                      </p>
                      {req.reason && (
                        <p className="text-theme-text-secondary mt-1 line-clamp-2 text-xs">{req.reason}</p>
                      )}
                      {req.reviewer_notes && req.status !== RequestStatus.PENDING && (
                        <p className="text-theme-text-secondary mt-1 text-xs">
                          <span className="font-medium">Reviewer note:</span> {req.reviewer_notes}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    {(canDecideTimeOff || (!atStation && req.reviewable_as_supervisor === true)) &&
                      req.status === RequestStatus.PENDING && (
                        <>
                          <button
                            onClick={() => {
                              void handleQuickReview('timeoff', req.id, 'approved');
                            }}
                            disabled={quickReviewing === req.id}
                            className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-green-700 transition-colors hover:bg-green-500/10 dark:text-green-400 dark:hover:bg-green-500/20"
                            aria-label={`Approve time off for ${req.user_name || 'member'}`}
                          >
                            <Check className="h-3.5 w-3.5" /> Approve
                          </button>
                          <button
                            onClick={() => {
                              void handleQuickReview('timeoff', req.id, 'denied');
                            }}
                            disabled={quickReviewing === req.id}
                            className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
                            aria-label={`Deny time off for ${req.user_name || 'member'}`}
                          >
                            <X className="h-3.5 w-3.5" /> Deny
                          </button>
                          <button
                            onClick={() => {
                              setReviewing({ type: 'timeoff', id: req.id });
                              setReviewNotes('');
                            }}
                            className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-11 rounded-lg px-2 py-1.5 text-[10px] transition-colors"
                            aria-label={`Review the time off for ${req.user_name || 'member'} with notes`}
                            title="Add reviewer notes"
                          >
                            + Notes
                          </button>
                        </>
                      )}
                    {req.status === RequestStatus.PENDING &&
                      req.user_id === currentUser?.id &&
                      confirmingCancel?.id !== req.id && (
                        <button
                          onClick={() => setConfirmingCancel({ type: 'timeoff', id: req.id })}
                          className="text-theme-text-muted touch:min-h-11 touch:min-w-11 flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg p-2 hover:bg-red-500/10 hover:text-red-500 dark:hover:bg-red-500/20 dark:hover:text-red-400"
                          aria-label="Cancel time-off request"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    {confirmingCancel?.id === req.id && confirmingCancel.type === 'timeoff' && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-red-500 dark:text-red-400">Cancel?</span>
                        <button
                          onClick={() => {
                            void handleCancel('timeoff', req.id);
                          }}
                          className="btn-primary rounded-md px-2 py-1 text-xs"
                          aria-label="Confirm cancellation"
                        >
                          Yes
                        </button>
                        <button
                          onClick={() => setConfirmingCancel(null)}
                          className="text-theme-text-muted hover:text-theme-text-primary px-2 py-1 text-xs"
                          aria-label="Keep request"
                        >
                          No
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading &&
        !loadError &&
        ((activeView === 'swaps' && swapRequests.length < swapTotal) ||
          (activeView === 'timeoff' && timeOffRequests.length < timeOffTotal)) && (
          <div className="flex justify-center">
            <button type="button" className="btn-secondary" onClick={() => void loadMore()}>
              Load more {activeView === 'swaps' ? 'swap' : 'time-off'} requests
            </button>
          </div>
        )}

      {/* Review Modal */}
      {reviewing && (
        <div
          className="modal-overlay z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Review request"
        >
          <DialogPanel
            onClose={() => setReviewing(null)}
            ref={reviewModalRef}
            className="modal-panel-scroll w-full max-w-md"
          >
            <div className="border-theme-surface-border border-b p-6">
              <h2 className="text-theme-text-primary text-lg font-bold">Review Request</h2>
            </div>
            <div className="p-6">
              <label htmlFor="reviewer-notes" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                Reviewer Notes (optional)
              </label>
              <textarea
                id="reviewer-notes"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                rows={3}
                placeholder="Add reviewer notes"
                className="form-input placeholder-theme-text-muted resize-none py-2.5 focus:ring-violet-500"
              />
            </div>
            <div className="border-theme-surface-border flex flex-wrap justify-end gap-3 border-t p-6">
              <button onClick={() => setReviewing(null)} className="text-theme-text-secondary px-4 py-2">
                Cancel
              </button>
              <button
                onClick={() => {
                  void handleReview('denied');
                }}
                disabled={submittingReview}
                className="btn-primary inline-flex items-center gap-1.5"
              >
                {reviewAction === RequestStatus.DENIED ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <X className="h-3.5 w-3.5" />
                )}
                Deny
              </button>
              <button
                onClick={() => {
                  void handleReview('approved');
                }}
                disabled={submittingReview}
                className="btn-success inline-flex items-center gap-1.5"
              >
                {reviewAction === RequestStatus.APPROVED ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Approve
              </button>
            </div>
          </DialogPanel>
        </div>
      )}
    </div>
  );
};

export default RequestsTab;
