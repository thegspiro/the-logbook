/**
 * Officer view of shifts members logged with other departments.
 *
 * By default entries count as soon as a member saves them, so this is an
 * after-the-fact review: an officer rejects an entry that should not count,
 * which takes it out of every total, and can restore it. A department that
 * requires approval (Scheduling Settings) also gets an approval queue here:
 * entries "Awaiting approval" count toward nothing until an officer approves
 * them, and the "Awaiting approval" filter lists every one regardless of the
 * report period, because a queue that hides last month's entry is not a queue.
 * The member sees the reason for a rejection on their own screen.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertCircle, CheckCircle2, Loader2, RotateCcw, XCircle } from 'lucide-react';
import { schedulingService } from '../../modules/scheduling/services/api';
import type { ExternalShiftEntry, ExternalShiftStatus } from '../../modules/scheduling/services/api';
import { useSchedulingStore } from '../../modules/scheduling/store/schedulingStore';
import { useAuthStore } from '../../stores/authStore';
import { PromptDialog } from '../../components/ux/PromptDialog';
import { useTimezone } from '../../hooks/useTimezone';
import { formatCalendarDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { formatHours } from '../../utils/hoursFormatting';
import { externalShiftTimeRange } from './externalShiftTimes';
import { ExternalShiftEvaluationBadge } from './ExternalShiftEvaluationBadge';

interface ExternalShiftsReviewProps {
  /** YYYY-MM-DD, inclusive. */
  startDate: string;
  endDate: string;
  /** Approve / reject / restore need scheduling.manage; report-only viewers read. */
  canManage: boolean;
  /** Called after an approve, reject or restore, so the totals above refresh. */
  onChanged: () => void;
}

type StatusFilter = ExternalShiftStatus | 'all';

export const ExternalShiftsReview: React.FC<ExternalShiftsReviewProps> = ({
  startDate,
  endDate,
  canManage,
  onChanged,
}) => {
  const tz = useTimezone();
  const [entries, setEntries] = useState<ExternalShiftEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<ExternalShiftEntry | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const userId = useAuthStore((s) => s.user?.id);
  // The server refuses an officer vouching for their own shift while the
  // department requires approval.
  const approvalRequired = useSchedulingStore((s) => s.externalShiftsRequireApproval);
  const loadSettings = useSchedulingStore((s) => s.loadSettings);
  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // Only the newest load may write the list. A slower answer for the filter
  // or period the reviewer had just left landed last and showed its entries
  // under the one now picked: counted shifts under "Awaiting approval".
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      const data = await schedulingService.getExternalShifts({
        ...(statusFilter === 'pending' ? {} : { start_date: startDate, end_date: endDate }),
        limit: 200,
        ...(statusFilter === 'all' ? {} : { status: statusFilter }),
      });
      if (seq !== loadSeq.current) return;
      setEntries(data.items);
      setTotal(data.total);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setError(getErrorMessage(err, 'Failed to load shifts with other departments'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [startDate, endDate, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReject = async (reason: string) => {
    const entry = rejecting;
    if (!entry) return;
    setBusyId(entry.id);
    try {
      await schedulingService.rejectExternalShift(entry.id, reason);
      toast.success('Shift no longer counts');
      setRejecting(null);
      void load();
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to reject the shift'));
    } finally {
      setBusyId(null);
    }
  };

  const handleApprove = async (entry: ExternalShiftEntry) => {
    setBusyId(entry.id);
    try {
      await schedulingService.approveExternalShift(entry.id);
      toast.success('Shift approved; it counts now');
      void load();
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to approve the shift'));
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (entry: ExternalShiftEntry) => {
    setBusyId(entry.id);
    try {
      await schedulingService.restoreExternalShift(entry.id);
      toast.success('Shift counts again');
      void load();
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to restore the shift'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="mt-8" aria-labelledby="external-shifts-review-heading">
      <div className="split-row mb-3 gap-3 sm:items-end">
        <div className="split-row-main">
          <h2 id="external-shifts-review-heading" className="text-theme-text-primary text-lg font-semibold">
            Shifts with other departments
          </h2>
          <p className="text-theme-text-muted text-sm">
            Logged by members for time on another jurisdiction&apos;s apparatus. They count once logged, or once
            approved where the department requires approval
            {canManage ? '; reject one to take it out of the totals.' : '.'}
          </p>
        </div>
        <div className="split-row-aside">
          <label htmlFor="external-shifts-status" className="form-label">
            Show
          </label>
          <select
            id="external-shifts-status"
            className="form-input w-auto"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          >
            <option value="all">All</option>
            <option value="pending">Awaiting approval</option>
            <option value="counted">Counted</option>
            <option value="rejected">Not counted</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-6" role="status" aria-label="Loading shifts with other departments">
          <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" aria-hidden="true" />
        </div>
      ) : error ? (
        <div className="alert-danger flex items-start gap-2" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{error}</p>
        </div>
      ) : entries.length === 0 ? (
        <div className="card-secondary px-4 py-6 text-center">
          <p className="text-theme-text-muted text-sm">
            {statusFilter === 'pending'
              ? 'Nothing is waiting for approval.'
              : 'No shifts with other departments in this period.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="rwd-table w-full text-sm">
            <caption className="sr-only">Shifts members logged with other departments</caption>
            <thead>
              <tr className="border-theme-surface-border text-theme-text-secondary border-b text-left">
                <th scope="col" className="px-4 py-3 font-medium">
                  Member
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Date
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Department &amp; apparatus
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Hours
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Status
                </th>
                {canManage && (
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const rejected = entry.status === 'rejected';
                const pending = entry.status === 'pending';
                const needsAnotherOfficer = approvalRequired && Boolean(userId) && entry.user_id === userId;
                const detail = [entry.apparatus_name, entry.role].filter(Boolean).join(' · ');
                const times = externalShiftTimeRange(entry, tz);
                return (
                  <tr key={entry.id} className="border-theme-surface-border hover:bg-theme-surface-hover border-b">
                    <td className="rwd-table-lead text-theme-text-primary px-4 py-3 font-medium" data-label="Member">
                      {entry.member_name || 'Unknown member'}
                    </td>
                    <td className="text-theme-text-secondary px-4 py-3" data-label="Date">
                      {formatCalendarDate(entry.shift_date)}
                      {times && <p className="text-theme-text-muted text-xs">{times}</p>}
                    </td>
                    <td className="px-4 py-3" data-label="Department & apparatus">
                      <p className="text-theme-text-primary">{entry.agency_name}</p>
                      {detail && <p className="text-theme-text-muted text-xs">{detail}</p>}
                      {entry.notes && <p className="text-theme-text-muted text-xs">{entry.notes}</p>}
                    </td>
                    <td className="text-theme-text-primary px-4 py-3 text-right" data-label="Hours">
                      {formatHours(entry.hours)}
                    </td>
                    <td className="px-4 py-3" data-label="Status">
                      <div className="min-w-0">
                        {rejected ? (
                          <>
                            <span className="rounded-sm bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-500/20 dark:text-red-400">
                              Not counted
                            </span>
                            {entry.rejection_reason && (
                              <p className="text-theme-text-muted mt-1 text-xs">
                                {entry.rejection_reason}
                                {entry.reviewer_name ? ` — ${entry.reviewer_name}` : ''}
                              </p>
                            )}
                          </>
                        ) : pending ? (
                          <span className="rounded-sm bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-400">
                            Awaiting approval
                          </span>
                        ) : (
                          <span className="rounded-sm bg-green-500/10 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-500/20 dark:text-green-400">
                            Counted
                          </span>
                        )}
                        <ExternalShiftEvaluationBadge status={entry.evaluation_status} className="mt-1 block w-fit" />
                      </div>
                    </td>
                    {canManage && (
                      <td className="px-4 py-3 text-right" data-label="Actions">
                        <div className="min-w-0">
                          {pending && (
                            <button
                              type="button"
                              className="mobile-touch-target inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-green-800 hover:bg-green-500/10 disabled:opacity-50 dark:text-green-400"
                              disabled={busyId === entry.id || needsAnotherOfficer}
                              aria-describedby={needsAnotherOfficer ? `own-shift-${entry.id}` : undefined}
                              onClick={() => void handleApprove(entry)}
                            >
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                              Approve
                            </button>
                          )}
                          {rejected ? (
                            <button
                              type="button"
                              className="mobile-touch-target text-theme-text-primary hover:bg-theme-surface-secondary inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium disabled:opacity-50"
                              disabled={busyId === entry.id || needsAnotherOfficer}
                              aria-describedby={needsAnotherOfficer ? `own-shift-${entry.id}` : undefined}
                              onClick={() => void handleRestore(entry)}
                            >
                              <RotateCcw className="h-4 w-4" aria-hidden="true" />
                              Restore
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="mobile-touch-target inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-red-700 hover:bg-red-500/10 dark:text-red-400"
                              disabled={busyId === entry.id}
                              onClick={() => setRejecting(entry)}
                            >
                              <XCircle className="h-4 w-4" aria-hidden="true" />
                              Reject
                            </button>
                          )}
                          {needsAnotherOfficer && (pending || rejected) && (
                            <p id={`own-shift-${entry.id}`} className="text-theme-text-secondary mt-1 text-xs">
                              This is your own shift. Another officer must {pending ? 'approve' : 'restore'} it.
                            </p>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {total > entries.length && (
            <p className="text-theme-text-muted mt-2 text-xs">
              Showing {entries.length} of {total}. Narrow the dates to see the rest.
            </p>
          )}
        </div>
      )}

      <PromptDialog
        isOpen={rejecting !== null}
        onClose={() => setRejecting(null)}
        onSubmit={(reason) => void handleReject(reason)}
        title="Stop counting this shift?"
        message={
          rejecting
            ? `${formatHours(rejecting.hours)} hours with ${rejecting.agency_name} on ${formatCalendarDate(rejecting.shift_date)} will be taken out of ${rejecting.member_name || 'the member'}'s totals. You can restore it later.`
            : undefined
        }
        label="Reason"
        hint="The member sees this on their own hours screen."
        multiline
        required
        confirmLabel="Reject shift"
        cancelLabel="Keep counting it"
        confirmVariant="warning"
        loading={busyId !== null}
      />
    </section>
  );
};

export default ExternalShiftsReview;
