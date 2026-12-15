/**
 * A member's own requests to be excused from training sessions, on My Training.
 *
 * Renders nothing until the member has made one: a department that does not
 * take requests, and a member who never asked, should not see an empty card.
 * The caller supplies the card around the list (`wrap`), so this sits in My
 * Training's collapsible sections like every other list there; `wrap` is told
 * when a question waits on the member, so the section can open itself.
 *
 * A decider's question is answered here: the open one with its answer form,
 * and every earlier round beneath the request, so it stays readable.
 *
 * A request whose session moved waits on the member (`can_confirm`): it asks
 * whether the new date still needs a waiver, with Confirm and Withdraw.
 *
 * The requests one series submission made are shown together, earliest
 * session first, with "Withdraw all" while two or more still wait (owner
 * decision 2026-12-15). It withdraws the waiting requests shown and no
 * others, and the officers get one email naming every session withdrawn.
 */

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { attendanceWaiverService } from '../../services/attendanceWaiverService';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useTimezone } from '../../hooks/useTimezone';
import { ATTENDANCE_WAIVER_STATUS_COLORS, ATTENDANCE_WAIVER_STATUS_LABELS } from '../../constants/enums';
import type { AttendanceWaiverRequest } from '../../types/attendanceWaiver';
import { formatCalendarDate, formatDateTime } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { closesUndecidedText, openQuestion } from '../../utils/attendanceWaivers';

/** A request on its own, or the requests of one series submission. */
type Entry =
  | { kind: 'one'; request: AttendanceWaiverRequest }
  | { kind: 'series'; batchId: string; requests: AttendanceWaiverRequest[] };

/**
 * The list with each series' requests together, where its first one falls,
 * earliest session first. A series with one request is shown as that request.
 */
const groupSeries = (items: AttendanceWaiverRequest[]): Entry[] => {
  const entries: Entry[] = [];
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
    if (entry.requests.length === 1 && only) return { kind: 'one', request: only };
    return {
      ...entry,
      requests: [...entry.requests].sort((a, b) => a.session_date.localeCompare(b.session_date)),
    };
  });
};

/** The session's title when the series has one, as a series usually does. */
const sessionsOf = (requests: AttendanceWaiverRequest[]): string => {
  const titles = new Set(requests.map((r) => r.event_title));
  const [title] = titles;
  return titles.size === 1 && title ? title : `${requests.length} sessions`;
};

/** "Nov 20, 2026, Nov 27, 2026 and Dec 4, 2026" */
const listDates = (requests: AttendanceWaiverRequest[]): string => {
  const days = requests.map((r) =>
    formatCalendarDate(r.session_date, { month: 'short', day: 'numeric', year: 'numeric' })
  );
  const last = days.pop() ?? '';
  return days.length > 0 ? `${days.join(', ')} and ${last}` : last;
};
import { AttendanceWaiverAnswerForm, AttendanceWaiverConversation } from './AttendanceWaiverConversation';

interface MyAttendanceWaiverRequestsProps {
  /** `needsAnswer`: at least one request has a question waiting on the member. */
  wrap: (list: React.ReactNode, needsAnswer: boolean) => React.ReactNode;
}

export const MyAttendanceWaiverRequests: React.FC<MyAttendanceWaiverRequestsProps> = ({ wrap }) => {
  const tz = useTimezone();
  const [requests, setRequests] = useState<AttendanceWaiverRequest[]>([]);

  const replace = (updated: AttendanceWaiverRequest) =>
    setRequests((current) => current.map((r) => (r.id === updated.id ? updated : r)));

  // After a refusal the request may have been decided meanwhile; the
  // server's copy replaces ours.
  const reload = () => {
    attendanceWaiverService
      .listMine()
      .then(setRequests)
      .catch(() => {
        // Keep what is on screen; the refusal is already shown.
      });
  };

  useEffect(() => {
    let cancelled = false;
    attendanceWaiverService
      .listMine()
      .then((mine) => {
        if (!cancelled) setRequests(mine);
      })
      .catch(() => {
        // Secondary to the page: the rest of My Training still loads.
        if (!cancelled) setRequests([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [busyId, setBusyId] = useState<string | null>(null);
  const { confirm } = useConfirm();

  // After a refusal the request may have moved on (expired, or the session
  // was cancelled); the server's list replaces ours.
  const refresh = async () => {
    try {
      setRequests(await attendanceWaiverService.listMine());
    } catch {
      // Keep what is on screen; the refusal is already shown.
    }
  };

  const handleConfirm = async (request: AttendanceWaiverRequest) => {
    setBusyId(request.id);
    try {
      replace(await attendanceWaiverService.confirm(request.id));
      toast.success('Confirmed; your request is back with the officers');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your request could not be confirmed'));
      await refresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleWithdrawMoved = async (request: AttendanceWaiverRequest) => {
    const confirmed = await confirm({
      title: 'Withdraw your request?',
      message: `You will no longer be asking to be excused from ${request.event_title}, and it will count toward your attendance requirement.`,
      confirmLabel: 'Withdraw request',
      cancelLabel: 'Keep it',
      variant: 'warning',
    });
    if (!confirmed) return;
    setBusyId(request.id);
    try {
      replace(await attendanceWaiverService.withdraw(request.id));
      toast.success('Request withdrawn');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your request could not be withdrawn'));
      await refresh();
    } finally {
      setBusyId(null);
    }
  };

  const [withdrawingSeries, setWithdrawingSeries] = useState<string | null>(null);

  const handleWithdrawAll = async (batchId: string, waiting: AttendanceWaiverRequest[]) => {
    const confirmed = await confirm({
      title: `Withdraw ${waiting.length} requests?`,
      message: `You will no longer be asking to be excused from ${sessionsOf(waiting)} on ${listDates(waiting)}, and each will count toward your attendance requirement. The officers get one email naming every session withdrawn. You can ask again for any of them before its deadline.`,
      confirmLabel: 'Withdraw all',
      cancelLabel: 'Keep them',
      variant: 'warning',
    });
    if (!confirmed) return;
    setWithdrawingSeries(batchId);
    try {
      // The waiting requests on screen, never the whole series: one decided
      // since the list loaded is left as it is.
      const withdrawn = await attendanceWaiverService.withdrawSeries(
        batchId,
        waiting.map((request) => request.id)
      );
      const done = `${withdrawn.length} request${withdrawn.length === 1 ? '' : 's'} withdrawn`;
      const skipped = waiting.length - withdrawn.length;
      if (skipped > 0) {
        // The server returns only what it withdrew. The rest were decided
        // meanwhile, and their rows would otherwise go on offering
        // Withdraw all on requests that are no longer pending.
        await refresh();
        toast.success(
          `${done}. ${skipped} had already been decided, so ${skipped === 1 ? 'it was' : 'they were'} left as ${skipped === 1 ? 'it is' : 'they are'}.`
        );
      } else {
        const byId = new Map(withdrawn.map((request) => [request.id, request]));
        setRequests((current) => current.map((request) => byId.get(request.id) ?? request));
        toast.success(done);
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your requests could not be withdrawn'));
      await refresh();
    } finally {
      setWithdrawingSeries(null);
    }
  };

  if (requests.length === 0) return null;

  const renderRow = (request: AttendanceWaiverRequest) => (
    <li key={request.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
      <span className="min-w-0 flex-1">
        {request.event_id ? (
          <Link
            to={`/events/${request.event_id}`}
            className="text-theme-text-primary font-medium underline-offset-2 hover:underline"
          >
            {request.event_title}
          </Link>
        ) : (
          <span className="text-theme-text-primary font-medium">{request.event_title}</span>
        )}
        <span className="text-theme-text-secondary block text-sm">
          {formatCalendarDate(request.session_date, { month: 'short', day: 'numeric', year: 'numeric' })}
          {request.category ? ` · ${request.category}` : ''}
          {request.decided_by_name ? ` · decided by ${request.decided_by_name}` : ''}
          {request.chief_override ? ' (Chief override)' : ''}
        </span>
        {closesUndecidedText(request, tz) && (
          <span className="text-theme-text-muted block text-xs">{closesUndecidedText(request, tz)}</span>
        )}
      </span>
      <span className={`badge border ${ATTENDANCE_WAIVER_STATUS_COLORS[request.status] ?? ''}`}>
        {ATTENDANCE_WAIVER_STATUS_LABELS[request.status] ?? request.status}
      </span>
      {request.can_confirm && (
        <div className="alert-warning split-row basis-full gap-3 rounded-lg p-3 text-sm sm:items-center">
          <span className="split-row-main">
            This session moved to {formatDateTime(request.event_start, tz)}. Do you still need to be excused?
          </span>
          <span className="split-row-aside flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleConfirm(request)}
              disabled={busyId === request.id}
              className="btn-primary text-sm font-medium disabled:opacity-50"
            >
              Confirm
            </button>
            {request.can_withdraw && (
              <button
                type="button"
                onClick={() => void handleWithdrawMoved(request)}
                disabled={busyId === request.id}
                className="btn-secondary text-sm font-medium disabled:opacity-50"
              >
                Withdraw
              </button>
            )}
          </span>
        </div>
      )}
      {request.can_respond ? (
        <div className="mt-2 w-full">
          <AttendanceWaiverAnswerForm request={request} onAnswered={replace} onRefused={reload} />
        </div>
      ) : null}
      <div className="w-full empty:hidden">
        <AttendanceWaiverConversation
          actions={
            request.can_respond
              ? // The open question is shown with its answer form above.
                request.actions.filter((entry) => entry.id !== openQuestion(request)?.id)
              : request.actions
          }
          timezone={tz}
        />
      </div>
    </li>
  );

  const renderSeries = (batchId: string, members: AttendanceWaiverRequest[]) => {
    const titles = new Set(members.map((r) => r.event_title));
    const what = titles.size === 1 ? `${members[0]?.event_title ?? 'Session'} series` : 'Series';
    const headingId = `my-waiver-series-${batchId}`;
    const waiting = members.filter((r) => r.can_withdraw);
    return (
      <li key={batchId} className="py-3">
        <div className="flex flex-wrap items-center gap-3">
          <span id={headingId} className="text-theme-text-primary min-w-0 flex-1 font-medium">
            {what} · {members.length} sessions
          </span>
          {waiting.length > 1 && (
            <button
              type="button"
              onClick={() => void handleWithdrawAll(batchId, waiting)}
              disabled={withdrawingSeries !== null}
              aria-describedby={headingId}
              className="btn-secondary text-sm font-medium disabled:opacity-50"
            >
              {withdrawingSeries === batchId ? 'Withdrawing…' : 'Withdraw all'}
            </button>
          )}
        </div>
        <ul aria-labelledby={headingId} className="border-theme-surface-border mt-1 border-l-2 pl-3">
          {members.map(renderRow)}
        </ul>
      </li>
    );
  };

  return (
    <>
      {wrap(
        <ul className="divide-theme-surface-border divide-y">
          {groupSeries(requests).map((entry) =>
            entry.kind === 'one' ? renderRow(entry.request) : renderSeries(entry.batchId, entry.requests)
          )}
        </ul>,
        requests.some((r) => r.can_respond)
      )}
    </>
  );
};

export default MyAttendanceWaiverRequests;
