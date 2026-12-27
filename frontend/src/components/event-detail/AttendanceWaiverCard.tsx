/**
 * "Request to be excused" on a training session's or a business meeting's
 * page (`workflow`).
 *
 * A member whose workflow has no list of their requests (business meetings)
 * works from here: an officer's question is answered on this card rather than
 * through a link to My Training, and a request made as part of a series offers
 * "Withdraw all" for the series' requests still waiting (owner decision
 * 2026-12-15), as My Training does for training sessions.
 *
 * Whether the member may ask is the server's answer (`GET .../eligibility`),
 * never worked out here (CLAUDE.md pitfall #29): it alone knows which
 * attendance requirements grade this member, whether they checked in, the
 * deadline and the cap. The card offers the button when the answer allows it,
 * shows the request once there is one, and otherwise says nothing unless the
 * refusal is one the member could act on or would want to know about.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router';
import { CalendarX } from 'lucide-react';
import { TRAINING_WAIVER_WORKFLOW, type AttendanceWaiverWorkflow } from '../../utils/attendanceWaiverWorkflows';
import { AttendanceWaiverAnswerForm } from '../training/AttendanceWaiverConversation';
import { useConfirm } from '../../contexts/ConfirmContext';
import { AttendanceWaiverStatus } from '../../constants/enums';
import type { AttendanceWaiverEligibility, AttendanceWaiverRequest } from '../../types/attendanceWaiver';
import { formatDateTime } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import {
  capSummary,
  latestDecisionNote,
  seriesDatesText,
  seriesSessionsText,
  seriesWithdrawnText,
} from '../../utils/attendanceWaivers';
import AttendanceWaiverRequestDialog from './AttendanceWaiverRequestDialog';

/**
 * Refusals worth telling the member about. Most say the session does count
 * against them but they can no longer ask. `no_decider` is the Chief's or
 * President's own request while the other office is vacant and no alternate
 * is named: they can fix it by asking. `not_counted` and `exempt` say there
 * is nothing to excuse; they are shown because a member who came to this page
 * to ask otherwise found no button and no reason, and could not tell "you do
 * not need to" from "you cannot". `disabled`, the department taking no
 * requests at all, is shown too (owner decision 2026-12-02): it stayed
 * silent, and a member who declined found no prompt and no reason, which read
 * as the feature being broken rather than switched off.
 */
const SHOWN_REFUSALS: ReadonlySet<string> = new Set([
  'disabled',
  'checked_in',
  'deadline_passed',
  'no_waivers_left',
  'no_decider',
  'not_counted',
  'exempt',
]);

interface AttendanceWaiverCardProps {
  eventId: string;
  eventTitle: string;
  timezone: string;
  /** Training sessions when omitted. */
  workflow?: AttendanceWaiverWorkflow;
  /**
   * Changed by the page after an RSVP, which can send or withdraw a request
   * (owner decision 2026-12-05): the card reads the server's answer again.
   */
  reloadKey?: number | undefined;
  /**
   * The server's answer, each time the card reads it (null when it could not
   * be read), so the page's RSVP form can require a note on a decline from a
   * session this card would let the member ask about.
   */
  onEligibility?: ((answer: AttendanceWaiverEligibility | null) => void) | undefined;
}

export const AttendanceWaiverCard: React.FC<AttendanceWaiverCardProps> = ({
  eventId,
  eventTitle,
  timezone,
  workflow = TRAINING_WAIVER_WORKFLOW,
  reloadKey,
  onEligibility,
}) => {
  const { service, sessionWord, attendanceMeasure } = workflow;
  const [eligibility, setEligibility] = useState<AttendanceWaiverEligibility | null>(null);
  const [request, setRequest] = useState<AttendanceWaiverRequest | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  /** This request's series, the requests in it that can still be withdrawn, earliest first. */
  const [seriesWaiting, setSeriesWaiting] = useState<AttendanceWaiverRequest[]>([]);
  const { confirm } = useConfirm();

  /**
   * The series' requests the member can still withdraw, when this pending
   * request is one of a series and the workflow has no list of requests to
   * do it from. Each one's `can_withdraw` is the server's answer; nothing is
   * worked out here. Empty, so no button, when the list cannot be read: the
   * single Withdraw still works.
   */
  const seriesStillWaiting = useCallback(
    async (existing: AttendanceWaiverRequest | null): Promise<AttendanceWaiverRequest[]> => {
      const batchId = existing?.series_batch_id;
      if (!existing || !batchId || workflow.memberListPath) return [];
      if (existing.status !== AttendanceWaiverStatus.PENDING) return [];
      try {
        const mine = await service.listMine();
        return mine
          .filter((r) => r.series_batch_id === batchId && r.can_withdraw)
          .sort((a, b) => a.session_date.localeCompare(b.session_date));
      } catch {
        return [];
      }
    },
    [service, workflow.memberListPath]
  );

  const load = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      try {
        const answer = await service.getEligibility(eventId);
        const existing = answer.existing_request_id ? await service.get(answer.existing_request_id) : null;
        const waiting = await seriesStillWaiting(existing);
        if (isCancelled()) return;
        setEligibility(answer);
        setRequest(existing);
        setSeriesWaiting(waiting);
        onEligibility?.(answer);
      } catch {
        // Non-critical: with no answer the page offers nothing rather than a
        // button the server may refuse.
        if (isCancelled()) return;
        setEligibility(null);
        setRequest(null);
        setSeriesWaiting([]);
        onEligibility?.(null);
      }
    },
    [eventId, service, onEligibility, seriesStillWaiting]
  );

  useEffect(() => {
    let cancelled = false;
    void load(() => cancelled);
    return () => {
      cancelled = true;
    };
    // reloadKey: the page asks for a fresh answer after an RSVP.
  }, [load, reloadKey]);

  const openDialog = () => {
    setShowDialog(true);
  };

  const handleSubmitted = (created: AttendanceWaiverRequest) => {
    setRequest(created);
    setShowDialog(false);
    toast.success('Request sent');
    void load();
  };

  const handleWithdraw = async () => {
    if (!request) return;
    const confirmed = await confirm({
      title: 'Withdraw your request?',
      message: `The officers will no longer be asked to excuse you from this ${sessionWord}. You can ask again before the deadline.`,
      confirmLabel: 'Withdraw request',
      cancelLabel: 'Keep it',
      variant: 'warning',
    });
    if (!confirmed) return;
    setWithdrawing(true);
    try {
      await service.withdraw(request.id);
      toast.success('Request withdrawn');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your request could not be withdrawn'));
    } finally {
      setWithdrawing(false);
    }
    // The server's answer replaces ours either way: after a refusal the
    // request may have been decided in the meantime.
    await load();
  };

  const handleWithdrawAll = async () => {
    const [first] = seriesWaiting;
    const batchId = first?.series_batch_id;
    if (!batchId) return;
    const confirmed = await confirm({
      title: `Withdraw ${seriesWaiting.length} requests?`,
      message: `You will no longer be asking to be excused from ${seriesSessionsText(seriesWaiting, sessionWord)} on ${seriesDatesText(seriesWaiting)}, and each will count toward ${attendanceMeasure}. The officers get one email naming every ${sessionWord} withdrawn. You can ask again for any of them before its deadline.`,
      confirmLabel: 'Withdraw all',
      cancelLabel: 'Keep them',
      variant: 'warning',
    });
    if (!confirmed) return;
    setWithdrawing(true);
    try {
      // The waiting requests the member was shown, never the whole series:
      // one decided since the card loaded is left as it is.
      const withdrawn = await service.withdrawSeries(
        batchId,
        seriesWaiting.map((r) => r.id)
      );
      toast.success(seriesWithdrawnText(withdrawn.length, seriesWaiting.length));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your requests could not be withdrawn'));
    } finally {
      setWithdrawing(false);
    }
    await load();
  };

  const handleConfirmMoved = async () => {
    if (!request) return;
    setWithdrawing(true);
    try {
      await service.confirm(request.id);
      toast.success('Confirmed; your request is back with the officers');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your request could not be confirmed'));
    } finally {
      setWithdrawing(false);
    }
    await load();
  };

  // Beside the single Withdraw in both pending views: a series that moved
  // waits on the member to confirm each meeting, and withdrawing all of it
  // must not need confirming any first.
  const withdrawAllButton = seriesWaiting.length > 1 && (
    <button
      type="button"
      onClick={() => void handleWithdrawAll()}
      disabled={withdrawing}
      className="btn-secondary text-sm font-medium disabled:opacity-50"
    >
      Withdraw all {seriesWaiting.length}
    </button>
  );

  if (request && request.can_confirm) {
    return (
      <div className="split-row alert-warning gap-3 rounded-lg p-4 text-sm sm:items-center" role="status">
        <span className="split-row-main">
          This {sessionWord} moved to {formatDateTime(request.event_start, timezone)}. Do you still need to be excused?
        </span>
        <span className="split-row-aside flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleConfirmMoved()}
            disabled={withdrawing}
            className="btn-primary text-sm font-medium disabled:opacity-50"
          >
            Confirm
          </button>
          {request.can_withdraw && (
            <button
              type="button"
              onClick={() => void handleWithdraw()}
              disabled={withdrawing}
              className="btn-secondary text-sm font-medium disabled:opacity-50"
            >
              Withdraw
            </button>
          )}
          {withdrawAllButton}
        </span>
      </div>
    );
  }

  if (request && request.status === AttendanceWaiverStatus.PENDING) {
    return (
      <div className="split-row alert-info gap-3 rounded-lg p-4 text-sm sm:items-center" role="status">
        <span className="split-row-main">
          You asked to be excused from this {sessionWord} on {formatDateTime(request.submitted_at, timezone)}. It is
          waiting for a decision.
          {request.can_decide && (
            <span className="mt-1 block font-medium">
              As {workflow.selfExcusingOffice} you can approve it yourself.{' '}
              <Link to={workflow.requestPath(request.id)} className="underline underline-offset-2">
                Open the request
              </Link>
            </span>
          )}
          {request.can_respond && workflow.memberListPath && (
            <span className="mt-1 block font-medium">
              An officer asked you a question about it.{' '}
              <Link to={workflow.memberListPath} className="underline underline-offset-2">
                Answer it on My Training
              </Link>
              .
            </span>
          )}
          {request.can_respond && !workflow.memberListPath && (
            <span className="mt-2 block w-full">
              <AttendanceWaiverAnswerForm
                request={request}
                workflow={workflow}
                onAnswered={(updated) => {
                  setRequest(updated);
                  void load();
                }}
                onRefused={() => void load()}
              />
            </span>
          )}
        </span>
        {(request.can_withdraw || seriesWaiting.length > 1) && (
          <span className="split-row-aside flex flex-wrap gap-2">
            {request.can_withdraw && (
              <button
                type="button"
                onClick={() => void handleWithdraw()}
                disabled={withdrawing}
                className="btn-secondary text-sm font-medium disabled:opacity-50"
              >
                {withdrawing ? 'Withdrawing...' : 'Withdraw request'}
              </button>
            )}
            {withdrawAllButton}
          </span>
        )}
      </div>
    );
  }

  if (request && request.status === AttendanceWaiverStatus.APPROVED) {
    const note = latestDecisionNote(request.actions);
    return (
      <div className="alert-success rounded-lg p-4 text-sm" role="status">
        You are excused from this {sessionWord}
        {request.decided_by_name ? `, approved by ${request.decided_by_name}` : ''}
        {request.chief_override ? ' on a Chief override' : ''}. It does not count toward {attendanceMeasure}.
        {note && <span className="mt-1 block">Note: {note}</span>}
      </div>
    );
  }

  if (request && request.status === AttendanceWaiverStatus.DENIED) {
    const note = latestDecisionNote(request.actions);
    return (
      <div className="alert-warning rounded-lg p-4 text-sm" role="status">
        Your request to be excused from this {sessionWord} was not approved
        {request.decided_by_name ? ` by ${request.decided_by_name}` : ''}. The {sessionWord} still counts toward{' '}
        {attendanceMeasure}.{note && <span className="mt-1 block">Reason: {note}</span>}
      </div>
    );
  }

  if (!eligibility) return null;

  if (!eligibility.allowed) {
    if (!eligibility.refusal || !SHOWN_REFUSALS.has(eligibility.refusal_code ?? '')) return null;
    return (
      <div className="card text-theme-text-secondary p-4 text-sm" role="status">
        {eligibility.refusal}
      </div>
    );
  }

  const cap = capSummary(eligibility);

  return (
    <>
      <div className="split-row card gap-3 p-4 sm:items-center">
        <div className="split-row-main text-theme-text-secondary space-y-1 text-sm">
          <p>
            This {sessionWord} counts toward {attendanceMeasure}. Can&apos;t make it? Ask to be excused.
          </p>
          {eligibility.deadline && <p>Ask by {formatDateTime(eligibility.deadline, timezone)}.</p>}
          {cap && <p>{cap}</p>}
          {eligibility.on_leave && eligibility.leave_notice && (
            <p className="text-theme-text-primary font-medium" role="note">
              {eligibility.leave_notice}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={openDialog}
          className="split-row-aside btn-secondary inline-flex shrink-0 items-center gap-2 text-sm font-medium"
        >
          <CalendarX className="h-4 w-4" aria-hidden="true" />
          Request to be excused
        </button>
      </div>

      {showDialog && (
        <AttendanceWaiverRequestDialog
          eventTitle={eventTitle}
          eligibility={eligibility}
          timezone={timezone}
          onClose={() => setShowDialog(false)}
          onSubmitted={handleSubmitted}
          workflow={workflow}
        />
      )}
    </>
  );
};

export default AttendanceWaiverCard;
