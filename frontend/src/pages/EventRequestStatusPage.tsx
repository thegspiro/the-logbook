/**
 * Event Request Status Page (Public)
 *
 * Token-based public page for community members to check
 * the status of their event request. No authentication required.
 *
 * Features:
 * - Progress stepper with status visualization
 * - Flexible date preference display
 * - Optional pipeline progress (if department enables it)
 * - Self-service cancellation
 * - Postponed state display
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { ClipboardList, Clock, CheckCircle, XCircle, Calendar, Loader2, Pause } from 'lucide-react';
import { eventRequestService } from '../services/api';
import { formatCalendarDate, formatDate, formatDateTime } from '../utils/dateFormatting';
import { toAppError } from '../utils/errorHandling';
import { useTimezone } from '../hooks/useTimezone';
import type { EventRequestPublicStatus, EventRequestStatus } from '../types/event';
import RequestFeedbackForm from './event-request-status/RequestFeedbackForm';

const STATUS_STEPS: { key: EventRequestStatus; label: string; icon: React.ElementType }[] = [
  { key: 'submitted', label: 'Submitted', icon: ClipboardList },
  { key: 'in_progress', label: 'In Progress', icon: Clock },
  { key: 'scheduled', label: 'Scheduled', icon: Calendar },
  { key: 'completed', label: 'Completed', icon: CheckCircle },
];

const STATUS_ORDER: Record<string, number> = {
  submitted: 0,
  in_progress: 1,
  scheduled: 2,
  completed: 3,
};

const DATE_FLEXIBILITY_LABELS: Record<string, string> = {
  specific_dates: 'Specific Dates',
  general_timeframe: 'General Timeframe',
  flexible: 'Flexible',
};

const NOT_FOUND = {
  title: 'Request Not Found',
  message: 'Check that you opened the full status link, then try again.',
};

const EventRequestStatusPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const tz = useTimezone();
  const [data, setData] = useState<EventRequestPublicStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  // Kept apart from the page's load error, which replaces the whole page with
  // "Request Not Found": a failed cancel is not a missing request.
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelledNotice, setCancelledNotice] = useState(false);

  useEffect(() => {
    if (!token) return;
    // The router keeps this page mounted when only the token changes; one
    // request's cancel state must not show on the next.
    setCancelError(null);
    setCancelledNotice(false);
    setShowCancelConfirm(false);
    setCancelReason('');

    const fetchStatus = async () => {
      try {
        setLoading(true);
        setError(null);
        const result = await eventRequestService.checkPublicStatus(token);
        setData(result);
      } catch (err: unknown) {
        setError(
          toAppError(err).status === 404
            ? NOT_FOUND
            : {
                title: 'Could Not Load Your Request',
                message: 'Your request is still on file. Wait a minute, then reload this page.',
              }
        );
      } finally {
        setLoading(false);
      }
    };

    void fetchStatus();
  }, [token]);

  // Stable, so the feedback form's load effect does not re-run on each render.
  const markFeedbackSent = useCallback(() => {
    setData((prev) => (prev ? { ...prev, feedback_offered: false, feedback_sent: true } : prev));
  }, []);

  const handleCancel = async () => {
    if (!token) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await eventRequestService.publicCancelRequest(token, {
        reason: cancelReason || undefined,
      });
    } catch {
      setCancelError('We could not cancel your request. Try again.');
      setCancelling(false);
      return;
    }
    setShowCancelConfirm(false);
    setCancelReason('');
    setCancelledNotice(true);
    // The cancel is done; a failed refresh only means the status shown is
    // older than it, so it is marked cancelled here rather than reported as
    // a failed cancel.
    try {
      setData(await eventRequestService.checkPublicStatus(token));
    } catch {
      setData((prev) => (prev ? { ...prev, status: 'cancelled', can_cancel: false } : prev));
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <main
        id="main-content"
        className="from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br"
      >
        {/* Live region on a child: `role="status"` on the <main> would override
            its implicit landmark role and leave the skip link's target inert. */}
        <div role="status" aria-live="polite">
          <Loader2 className="text-theme-accent-red h-8 w-8 animate-spin" />
          <span className="sr-only">Loading request status...</span>
        </div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main
        id="main-content"
        className="from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br px-4"
      >
        <div className="bg-theme-surface w-full max-w-md rounded-xl p-8 text-center shadow-lg">
          <XCircle className="text-theme-accent-red mx-auto mb-4 h-12 w-12" />
          <h1 className="text-theme-text-primary mb-2 text-xl font-bold">{(error ?? NOT_FOUND).title}</h1>
          <p className="text-theme-text-secondary">{(error ?? NOT_FOUND).message}</p>
        </div>
      </main>
    );
  }

  const isTerminal = data.status === 'declined' || data.status === 'cancelled';
  const isPostponed = data.status === 'postponed';
  const currentStep = STATUS_ORDER[data.status] ?? -1;
  // The department's clock, not the visitor's: a requester reading this on a
  // phone set to another zone, or a laptop left on UTC, must see the time the
  // department will turn up.
  const departmentTz = data.timezone || tz;

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to min-h-screen bg-linear-to-br px-4 py-12">
      <main id="main-content" className="mx-auto max-w-2xl">
        {/* Header */}
        <div className="mb-8 text-center">
          <div className="bg-theme-accent-red-muted mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full">
            <ClipboardList className="text-theme-accent-red h-8 w-8" />
          </div>
          <h1 className="text-theme-text-primary text-2xl font-bold">Event Request Status</h1>
          <p className="text-theme-text-secondary mt-1">
            {data.outreach_type_label} — requested by {data.contact_name}
          </p>
        </div>

        {/* Status card */}
        <div className="bg-theme-surface overflow-hidden rounded-xl shadow-lg">
          {/* Terminal states */}
          {isTerminal ? (
            <div
              className={`p-6 ${data.status === 'declined' ? 'bg-theme-accent-red-muted' : 'bg-theme-surface-secondary'}`}
            >
              <div className="mb-3 flex items-center gap-3">
                <XCircle
                  className={`h-6 w-6 ${data.status === 'declined' ? 'text-theme-accent-red' : 'text-theme-text-muted'}`}
                />
                <h2
                  className={`text-lg font-semibold ${data.status === 'declined' ? 'text-theme-accent-red' : 'text-theme-text-secondary'}`}
                >
                  Request {data.status === 'declined' ? 'Declined' : 'Cancelled'}
                </h2>
              </div>
              {data.decline_reason && <p className="text-theme-text-secondary mt-2 text-sm">{data.decline_reason}</p>}
            </div>
          ) : isPostponed ? (
            <div className="bg-theme-accent-orange-muted p-6">
              <div className="mb-3 flex items-center gap-3">
                <Pause className="text-theme-accent-orange h-6 w-6" />
                <h2 className="text-theme-accent-orange text-lg font-semibold">Request Postponed</h2>
              </div>
              <p className="text-theme-text-secondary text-sm">
                This event has been postponed.{' '}
                {data.event_date
                  ? `A tentative new date has been set for ${formatDateTime(data.event_date, departmentTz)}.`
                  : 'A new date has not been set yet. It will show here once it is.'}
              </p>
            </div>
          ) : (
            /* Progress stepper */
            <div className="p-6">
              <div className="flex items-center justify-between">
                {STATUS_STEPS.map((step, idx) => {
                  const isActive = currentStep >= idx;
                  const isCurrent = currentStep === idx;
                  const StepIcon = step.icon;

                  return (
                    <React.Fragment key={step.key}>
                      <div className="flex flex-col items-center">
                        <div
                          className={`flex h-10 w-10 items-center justify-center rounded-full ${
                            isCurrent
                              ? 'ring-theme-accent-red-muted bg-red-800 text-white ring-4'
                              : isActive
                                ? 'bg-green-700 text-white'
                                : 'bg-theme-surface-hover text-theme-text-muted'
                          }`}
                        >
                          <StepIcon className="h-5 w-5" />
                        </div>
                        <span
                          className={`mt-2 text-xs font-medium ${
                            isCurrent
                              ? 'text-theme-accent-red'
                              : isActive
                                ? 'text-theme-accent-green'
                                : 'text-theme-text-muted'
                          }`}
                        >
                          {step.label}
                        </span>
                      </div>
                      {idx < STATUS_STEPS.length - 1 && (
                        <div
                          className={`mx-2 h-0.5 flex-1 ${
                            currentStep > idx ? 'bg-green-500' : 'bg-theme-surface-hover'
                          }`}
                        />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          )}

          {/* Task progress (if department enables public visibility) */}
          {data.task_progress && !isTerminal && (
            <div className="border-theme-surface-border border-t p-6">
              <h3 className="text-theme-text-secondary mb-3 text-sm font-semibold">
                Planning Progress ({data.task_progress.completed}/{data.task_progress.total})
              </h3>
              <div className="bg-theme-surface-hover mb-3 h-2 w-full rounded-full">
                <div
                  className="h-2 rounded-full bg-green-500 transition-all"
                  style={{
                    width: `${data.task_progress.total > 0 ? (data.task_progress.completed / data.task_progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <div className="space-y-1">
                {data.task_progress.tasks.map((task, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-sm">
                    {task.completed ? (
                      <CheckCircle className="h-4 w-4 shrink-0 text-green-500" />
                    ) : (
                      <div className="border-theme-surface-border h-4 w-4 shrink-0 rounded-full border-2" />
                    )}
                    <span className={task.completed ? 'text-theme-accent-green' : 'text-theme-text-secondary'}>
                      {task.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Details */}
          <div className="border-theme-surface-border space-y-4 border-t p-6">
            <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
              <div>
                <span className="text-theme-text-muted mb-0.5 block">Submitted</span>
                <span className="text-theme-text-primary font-medium">{formatDate(data.created_at, departmentTz)}</span>
              </div>
              <div>
                <span className="text-theme-text-muted mb-0.5 block">Last Updated</span>
                <span className="text-theme-text-primary font-medium">{formatDate(data.updated_at, departmentTz)}</span>
              </div>
              {data.date_flexibility && (
                <div>
                  <span className="text-theme-text-muted mb-0.5 block">Date Preference</span>
                  <span className="text-theme-text-primary font-medium">
                    {DATE_FLEXIBILITY_LABELS[data.date_flexibility] || data.date_flexibility}
                  </span>
                </div>
              )}
              {data.preferred_date_start && (
                <div>
                  <span className="text-theme-text-muted mb-0.5 block">Preferred Date</span>
                  <span className="text-theme-text-primary font-medium">
                    {formatCalendarDate(data.preferred_date_start)}
                    {data.preferred_date_end && ` — ${formatCalendarDate(data.preferred_date_end)}`}
                  </span>
                </div>
              )}
              {!data.preferred_date_start && data.preferred_date_end && (
                <div>
                  <span className="text-theme-text-muted mb-0.5 block">Preferred Date</span>
                  <span className="text-theme-text-primary font-medium">
                    By {formatCalendarDate(data.preferred_date_end)}
                  </span>
                </div>
              )}
              {data.preferred_timeframe && (
                <div>
                  <span className="text-theme-text-muted mb-0.5 block">Timeframe</span>
                  <span className="text-theme-text-primary font-medium">{data.preferred_timeframe}</span>
                </div>
              )}
              {data.event_date && !isPostponed && (
                <div>
                  <span className="text-theme-text-muted mb-0.5 block">Scheduled Date</span>
                  <span className="text-theme-accent-green font-semibold">
                    {formatDateTime(data.event_date, departmentTz)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Feedback, once the request is complete */}
          {data.feedback_offered && token && (
            <div className="border-theme-surface-border border-t p-6">
              <RequestFeedbackForm token={token} onSent={markFeedbackSent} />
            </div>
          )}
          {data.feedback_sent && (
            <div className="border-theme-surface-border border-t p-6">
              <p className="text-theme-text-secondary flex items-center gap-2 text-sm">
                <CheckCircle className="text-theme-accent-green h-4 w-4 shrink-0" aria-hidden="true" />
                Thank you for your feedback. It has been sent to the department.
              </p>
            </div>
          )}

          {cancelledNotice && (
            <p className="alert-success mx-6 mt-6 text-sm" role="status">
              Your request was cancelled.
            </p>
          )}

          {/* Cancel action */}
          {data.can_cancel && !isTerminal && (
            <div className="border-theme-surface-border border-t p-6">
              {!showCancelConfirm ? (
                <button
                  type="button"
                  onClick={() => setShowCancelConfirm(true)}
                  className="text-theme-text-muted hover:text-theme-accent-red text-sm transition-colors"
                >
                  Need to cancel this request?
                </button>
              ) : (
                <div className="space-y-3">
                  <p className="text-theme-text-secondary text-sm font-medium">
                    Are you sure you want to cancel this request?
                  </p>
                  <input
                    type="text"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Reason for cancelling (optional)"
                    aria-label="Reason for cancelling (optional)"
                    className="form-input"
                  />
                  {cancelError && (
                    <p className="text-sm text-red-700 dark:text-red-400" role="alert">
                      {cancelError}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCancel()}
                      disabled={cancelling}
                      className="btn-primary text-sm font-medium"
                    >
                      {cancelling ? 'Cancelling...' : 'Yes, Cancel Request'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCancelConfirm(false);
                        setCancelReason('');
                      }}
                      className="text-theme-text-secondary hover:text-theme-text-primary px-4 py-2 text-sm font-medium transition-colors"
                    >
                      Keep Request
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <p className="text-theme-text-muted mt-8 text-center text-xs">
          {data.email_updates
            ? 'We email you when there is news about your request. This page always shows where it stands.'
            : 'Keep the link to this page: it always shows where your request stands.'}
        </p>
      </main>
    </div>
  );
};

export default EventRequestStatusPage;
