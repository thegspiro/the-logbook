/**
 * Attendance waiver requests — the approver's queue.
 *
 * Lists what the workflow's `GET .../requests` returns for the caller: the
 * requests they may decide or have decided. Who that is depends on the
 * positions the department routes requests to, the Chief and President and the
 * workflow's fallback, so the page asks the server rather than gating on a
 * permission; a member who decides nothing sees an empty queue.
 *
 * One page serves both workflows (`workflow`): training sessions at
 * `/attendance-waivers`, business meetings at `/meetings/waiver-requests`.
 *
 * Pending requests come first and decided ones follow, each list a page at a
 * time; the server splits them (`state`), so each pages on its own count. Each row opens the decision page the approver's email links to.
 *
 * The waiting requests one series submission made are shown together, with
 * "Approve all" (owner decision 2026-12-10). It approves the requests shown and
 * no others, earliest first, and the server leaves pending any it cannot
 * approve, saying why; denials stay one request at a time. A series that runs
 * past the loaded page says so, and "Show all sessions" loads the rest of it.
 *
 * Also rendered inside the Training Admin hub (`embedded`), without its own
 * page header.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { CalendarX, ChevronRight } from 'lucide-react';
import { EmptyState } from '../../components/ux';
import { LoadFailedNotice } from '../../components/training/LoadFailedNotice';
import { SkeletonCard } from '../../components/ux/Skeleton';
import { ATTENDANCE_WAIVER_STATUS_LABELS, AttendanceWaiverStatus } from '../../constants/enums';
import { ATTENDANCE_WAIVER_STATUS_COLORS } from '../../constants/statusColors';
import type { AttendanceWaiverRequest } from '../../types/attendanceWaiver';
import { useTimezone } from '../../hooks/useTimezone';
import { formatCalendarDate, formatDateTime } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { awaitsReconfirmation, closesUndecidedText } from '../../utils/attendanceWaivers';
import { TRAINING_WAIVER_WORKFLOW, type AttendanceWaiverWorkflow } from '../../utils/attendanceWaiverWorkflows';
import { useWaiverAttentionStore } from '../../hooks/useWaiverAttention';
import { useConfirm } from '../../contexts/ConfirmContext';

const QUEUE_PAGE = 50;
// The list route's largest page. A series can hold more sessions than this
// (one per occurrence of a recurring event), so loading one pages through it.
const SERIES_PAGE = 200;

/** One of the queue's two lists, loaded a page at a time. */
interface QueueList {
  items: AttendanceWaiverRequest[];
  total: number;
}

const EMPTY_LIST: QueueList = { items: [], total: 0 };

const RequestRow: React.FC<{ request: AttendanceWaiverRequest; timezone: string; path: string }> = ({
  request,
  timezone,
  path,
}) => (
  <li>
    <Link to={path} className="hover:bg-theme-surface-hover flex items-center gap-3 rounded-lg p-4 transition-colors">
      <span className="min-w-0 flex-1">
        <span className="text-theme-text-primary block font-medium">{request.member_name ?? 'A member'}</span>
        <span className="text-theme-text-secondary block text-sm">
          {request.event_title} ·{' '}
          {formatCalendarDate(request.session_date, { month: 'short', day: 'numeric', year: 'numeric' })}
          {request.category ? ` · ${request.category}` : ''}
        </span>
        <span className="text-theme-text-muted block text-xs">
          Asked {formatDateTime(request.submitted_at, timezone)}
          {request.decided_by_name ? ` · decided by ${request.decided_by_name}` : ''}
        </span>
        {closesUndecidedText(request, timezone) && (
          <span className="text-theme-text-muted block text-xs">{closesUndecidedText(request, timezone)}</span>
        )}
        {/* The badges sit under the text, in a row that wraps: beside it, two
            of them squeezed the text column to nothing on a phone. */}
        <span className="mt-2 flex flex-wrap gap-1.5">
          <span className={`badge border ${ATTENDANCE_WAIVER_STATUS_COLORS[request.status] ?? ''}`}>
            {ATTENDANCE_WAIVER_STATUS_LABELS[request.status] ?? request.status}
          </span>
          {/* The server's flag, cleared when the member answers or the request is decided. */}
          {request.info_requested_at && request.status === AttendanceWaiverStatus.PENDING && (
            <span className="badge border border-blue-500/30 bg-blue-500/10 text-blue-800 dark:text-blue-300">
              Waiting on member
            </span>
          )}
          {awaitsReconfirmation(request) && (
            <span className="badge border border-blue-500/30 bg-blue-500/10 text-blue-800 dark:text-blue-300">
              Session moved: member to confirm
            </span>
          )}
        </span>
      </span>
      <ChevronRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
    </Link>
  </li>
);

/** A waiting request on its own, or the waiting requests of one series submission. */
type PendingEntry =
  | { kind: 'one'; request: AttendanceWaiverRequest }
  | { kind: 'series'; batchId: string; requests: AttendanceWaiverRequest[] };

/**
 * The waiting list with each series' requests together, where its first one
 * falls, earliest session first. A series with one request left waiting is
 * shown as that request, unless it is `openBatch`: the series the loaded page
 * ends in while more requests wait, which may have more sessions to come.
 */
const groupSeries = (items: AttendanceWaiverRequest[], openBatch: string | null): PendingEntry[] => {
  const entries: PendingEntry[] = [];
  const series = new Map<string, AttendanceWaiverRequest[]>();
  for (const request of items) {
    const batchId = request.series_batch_id;
    if (!batchId) {
      entries.push({ kind: 'one', request });
      continue;
    }
    const members = series.get(batchId);
    if (members) {
      members.push(request);
    } else {
      const started = [request];
      series.set(batchId, started);
      entries.push({ kind: 'series', batchId, requests: started });
    }
  }
  return entries.map((entry) => {
    if (entry.kind === 'one') return entry;
    const [only] = entry.requests;
    if (entry.requests.length === 1 && only && entry.batchId !== openBatch) return { kind: 'one', request: only };
    return {
      ...entry,
      requests: [...entry.requests].sort((a, b) => a.session_date.localeCompare(b.session_date)),
    };
  });
};

const SeriesGroup: React.FC<{
  batchId: string;
  requests: AttendanceWaiverRequest[];
  timezone: string;
  pathFor: (id: string) => string;
  busy: boolean;
  disabled: boolean;
  onApproveAll: (batchId: string, requests: AttendanceWaiverRequest[]) => void;
  /** More of the series may be on a page not yet loaded. */
  incomplete: boolean;
  loadingRest: boolean;
  onShowAll: (batchId: string) => void;
}> = ({ batchId, requests, timezone, pathFor, busy, disabled, onApproveAll, incomplete, loadingRest, onShowAll }) => {
  const [first] = requests;
  const titles = new Set(requests.map((r) => r.event_title));
  const what = titles.size === 1 ? `${first?.event_title ?? 'A session'} series` : 'Series';
  const count = incomplete ? `${requests.length} shown` : `${requests.length} sessions`;
  const heading = `${first?.member_name ?? 'A member'} · ${what} · ${count}`;
  const headingId = `waiver-series-${batchId}`;
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span id={headingId} className="text-theme-text-primary min-w-0 flex-1 font-medium">
          {heading}
        </span>
        <button
          type="button"
          onClick={() => onApproveAll(batchId, requests)}
          disabled={disabled}
          aria-describedby={headingId}
          className="btn-primary text-sm font-medium disabled:opacity-50"
        >
          {busy ? 'Approving…' : 'Approve all'}
        </button>
      </div>
      {incomplete && (
        <div className="text-theme-text-secondary mt-2 flex flex-wrap items-center gap-3 text-sm">
          <p className="min-w-0 flex-1">
            More sessions of this series are further down the queue. Approve all covers only the sessions shown.
          </p>
          <button
            type="button"
            onClick={() => onShowAll(batchId)}
            disabled={disabled || loadingRest}
            aria-describedby={headingId}
            className="btn-secondary text-sm font-medium disabled:opacity-50"
          >
            {loadingRest ? 'Loading…' : 'Show all sessions'}
          </button>
        </div>
      )}
      <ul aria-labelledby={headingId} className="border-theme-surface-border mt-2 border-l-2 pl-2">
        {requests.map((request) => (
          <RequestRow key={request.id} request={request} timezone={timezone} path={pathFor(request.id)} />
        ))}
      </ul>
    </li>
  );
};

/** What the last "Approve all" left waiting, and why, shown above the list. */
interface LeftNotice {
  count: number;
  reasons: string[];
}

interface AttendanceWaiverQueuePageProps {
  embedded?: boolean;
  /** Training sessions when omitted. */
  workflow?: AttendanceWaiverWorkflow;
}

export const AttendanceWaiverQueuePage: React.FC<AttendanceWaiverQueuePageProps> = ({
  embedded = false,
  workflow = TRAINING_WAIVER_WORKFLOW,
}) => {
  const tz = useTimezone();
  const { service } = workflow;
  const refreshAttention = useWaiverAttentionStore((s) => s.refresh);
  const [pending, setPending] = useState<QueueList>(EMPTY_LIST);
  // Decided also holds the requests that closed without a decision
  // (withdrawn, voided, expired), each labelled by its status badge.
  const [decided, setDecided] = useState<QueueList>(EMPTY_LIST);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState<'pending' | 'decided' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A further page that failed is reported beside its own list, so the
  // requests already shown stay on screen.
  const [moreError, setMoreError] = useState<{ state: 'pending' | 'decided'; message: string } | null>(null);
  const { confirm } = useConfirm();
  // The series being approved; every "Approve all" waits for it.
  const [approving, setApproving] = useState<string | null>(null);
  const [leftNotice, setLeftNotice] = useState<LeftNotice | null>(null);
  const [seriesError, setSeriesError] = useState<string | null>(null);
  // The series whose remaining sessions are being loaded.
  const [loadingSeries, setLoadingSeries] = useState<string | null>(null);
  // Series loaded whole since the list was last read: complete even when the
  // loaded page ends in one.
  const [wholeSeries, setWholeSeries] = useState<ReadonlySet<string>>(new Set());

  const fetchPage = useCallback(
    async (state: 'pending' | 'decided', skip: number): Promise<QueueList> => {
      const page = await service.list({ state, skip, limit: QUEUE_PAGE });
      return { items: page.items, total: page.total };
    },
    [service]
  );

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [waiting, closed] = await Promise.all([fetchPage('pending', 0), fetchPage('decided', 0)]);
        if (cancelled) return;
        setPending(waiting);
        setDecided(closed);
        // The navigation's waiting count follows what this queue shows.
        void refreshAttention(workflow.key);
      } catch (err: unknown) {
        if (!cancelled) setError(getErrorMessage(err, 'Waiver requests could not be loaded.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [fetchPage, refreshAttention, workflow.key]);

  const reload = async () => {
    try {
      const [waiting, closed] = await Promise.all([fetchPage('pending', 0), fetchPage('decided', 0)]);
      setPending(waiting);
      setDecided(closed);
      setMoreError(null);
      setWholeSeries(new Set());
      void refreshAttention(workflow.key);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Waiver requests could not be reloaded.'));
    }
  };

  const approveAll = async (batchId: string, requests: AttendanceWaiverRequest[]) => {
    const who = requests[0]?.member_name ?? 'The member';
    const confirmed = await confirm({
      title: `Approve all ${requests.length} requests?`,
      message: `${who} will be excused from these sessions, earliest first, and none of them will count toward their attendance requirement. Only the ${requests.length} requests listed here are approved; any more of this series further down the queue are not. Each is checked as approving it alone would be: one past the department's limit, closed, or waiting on the member stays pending for a decision on its own. ${who} is told once, for all of them.`,
      confirmLabel: 'Approve all',
      cancelLabel: 'Go back',
      variant: 'info',
    });
    if (!confirmed) return;
    setApproving(batchId);
    setLeftNotice(null);
    setSeriesError(null);
    try {
      // The requests on screen, never the whole series: the queue pages by
      // request, so more of the series can sit on a page not yet loaded.
      const result = await service.approveSeries(
        batchId,
        requests.map((request) => request.id)
      );
      const done = result.approved.length;
      if (done > 0) toast.success(`${done} request${done === 1 ? '' : 's'} approved`);
      if (result.left_pending.length > 0) {
        setLeftNotice({
          count: result.left_pending.length,
          reasons: [...new Set(result.left_pending.map((left) => left.reason))],
        });
      }
    } catch (err: unknown) {
      setSeriesError(getErrorMessage(err, 'The requests could not be approved.'));
    } finally {
      setApproving(null);
    }
    // Whatever happened, the list shows what the server now holds.
    await reload();
  };

  /**
   * Every waiting request of one series, in place of the ones shown. The queue
   * keeps a series together in its order, so the loaded list still ends where
   * the next page begins and "Show more" carries on from its length.
   */
  const showAllOfSeries = async (batchId: string) => {
    setLoadingSeries(batchId);
    setSeriesError(null);
    try {
      const whole: AttendanceWaiverRequest[] = [];
      let total = 0;
      do {
        const next = await service.list({ state: 'pending', series: batchId, skip: whole.length, limit: SERIES_PAGE });
        whole.push(...next.items);
        total = next.total;
        if (next.items.length === 0) break;
      } while (whole.length < total);
      setPending((current) => ({
        items: [...current.items.filter((request) => request.series_batch_id !== batchId), ...whole],
        total: current.total,
      }));
      setWholeSeries((current) => new Set([...current, batchId]));
    } catch (err: unknown) {
      setSeriesError(getErrorMessage(err, 'The rest of the series could not be loaded.'));
    } finally {
      setLoadingSeries(null);
    }
  };

  const showMore = async (state: 'pending' | 'decided') => {
    const current = state === 'pending' ? pending : decided;
    const set = state === 'pending' ? setPending : setDecided;
    // Loading a series rewrites the waiting list; paging it meanwhile would
    // append to a list that is about to change.
    if (state === 'pending' && (loadingSeries !== null || approving !== null)) return;
    setLoadingMore(state);
    setMoreError(null);
    try {
      const next = await fetchPage(state, current.items.length);
      set((latest) => ({ items: [...latest.items, ...next.items], total: next.total }));
    } catch (err: unknown) {
      setMoreError({ state, message: getErrorMessage(err, 'More requests could not be loaded.') });
    } finally {
      setLoadingMore(null);
    }
  };

  const showMoreButton = (state: 'pending' | 'decided', list: QueueList, label: string) =>
    list.items.length < list.total &&
    (moreError?.state === state && loadingMore !== state ? (
      <LoadFailedNotice className="mt-2" message={moreError.message} onRetry={() => void showMore(state)} />
    ) : (
      <button
        type="button"
        onClick={() => void showMore(state)}
        disabled={loadingMore !== null || (state === 'pending' && (loadingSeries !== null || approving !== null))}
        className="btn-secondary mt-2 text-sm font-medium disabled:opacity-50"
      >
        {loadingMore === state ? 'Loading…' : label}
      </button>
    ));

  // Only the series the loaded page ends in can continue on the next one.
  const lastPending = pending.items[pending.items.length - 1];
  const openBatch =
    pending.items.length < pending.total &&
    lastPending?.series_batch_id &&
    !wholeSeries.has(lastPending.series_batch_id)
      ? lastPending.series_batch_id
      : null;

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="space-y-4" role="status" aria-live="polite">
        <span className="sr-only">Loading waiver requests…</span>
        <SkeletonCard />
      </div>
    );
  } else if (error) {
    body = (
      <div className="alert-danger rounded-lg p-4 text-sm" role="alert">
        {error}
      </div>
    );
  } else if (pending.items.length === 0 && decided.items.length === 0) {
    body = (
      <EmptyState
        icon={CalendarX}
        title="No waiver requests for you"
        description={`When a member asks to be excused from a ${workflow.sessionNoun} and you are one of the people who decide, the request appears here.`}
      />
    );
  } else {
    body = (
      <div className="space-y-6">
        <section aria-labelledby="waiver-queue-pending">
          <h2 id="waiver-queue-pending" className="text-theme-text-primary mb-2 text-lg font-semibold">
            Waiting for a decision ({pending.total})
          </h2>
          {seriesError && (
            <div className="alert-danger mb-3 rounded-lg p-4 text-sm" role="alert">
              {seriesError}
            </div>
          )}
          {leftNotice && (
            <div className="alert-warning mb-3 rounded-lg p-4 text-sm" role="status">
              <p>
                {leftNotice.count === 1 ? '1 request is' : `${leftNotice.count} requests are`} still waiting, to be
                decided on {leftNotice.count === 1 ? 'its' : 'their'} own:
              </p>
              <ul className="mt-1 list-disc pl-5">
                {leftNotice.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          )}
          {pending.items.length === 0 ? (
            <p className="text-theme-text-secondary text-sm">Nothing is waiting for you.</p>
          ) : (
            <ul className="card divide-theme-surface-border divide-y">
              {groupSeries(pending.items, openBatch).map((entry) =>
                entry.kind === 'one' ? (
                  <RequestRow
                    key={entry.request.id}
                    request={entry.request}
                    timezone={tz}
                    path={workflow.requestPath(entry.request.id)}
                  />
                ) : (
                  <SeriesGroup
                    key={entry.batchId}
                    batchId={entry.batchId}
                    requests={entry.requests}
                    timezone={tz}
                    pathFor={workflow.requestPath}
                    busy={approving === entry.batchId}
                    // One change to the waiting list at a time: approving,
                    // loading a series and paging it each rewrite it.
                    disabled={approving !== null || loadingSeries !== null || loadingMore === 'pending'}
                    onApproveAll={(batchId, requests) => void approveAll(batchId, requests)}
                    incomplete={entry.batchId === openBatch}
                    loadingRest={loadingSeries === entry.batchId}
                    onShowAll={(batchId) => void showAllOfSeries(batchId)}
                  />
                )
              )}
            </ul>
          )}
          {showMoreButton('pending', pending, 'Show more waiting requests')}
        </section>

        {decided.items.length > 0 && (
          <section aria-labelledby="waiver-queue-decided">
            <h2 id="waiver-queue-decided" className="text-theme-text-primary mb-2 text-lg font-semibold">
              Decided and closed
            </h2>
            <ul className="card divide-theme-surface-border divide-y">
              {decided.items.map((request) => (
                <RequestRow key={request.id} request={request} timezone={tz} path={workflow.requestPath(request.id)} />
              ))}
            </ul>
            {showMoreButton('decided', decided, 'Show more decided requests')}
          </section>
        )}
      </div>
    );
  }

  if (embedded) return <div className="py-6">{body}</div>;

  return (
    // The page column, not the list's: a 4xl root centred the section strip
    // 25px in from every other page's. The list keeps its reading width below.
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <workflow.PageHeader
        icon={CalendarX}
        title="Attendance waiver requests"
        subtitle={`Members asking to be excused from a ${workflow.sessionNoun}`}
      />
      <div className="mx-auto mt-6 max-w-4xl">{body}</div>
    </div>
  );
};

export default AttendanceWaiverQueuePage;
