/**
 * Application Status Page (Public)
 *
 * Allows prospects to check their application status via a unique token link.
 * No authentication required. Read-only view of limited, public-safe data.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  CheckCircle2,
  Circle,
  Clock,
  AlertTriangle,
  Loader2,
  FileText,
  CalendarClock,
  FileSignature,
  ClipboardPen,
  XCircle,
  MapPin,
  Download,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { publicStatusService } from '../services/api';
import type { CurrentStageAction, NextMeeting } from '../types';
import { formatDate, formatDateCustom } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { isSafeExternalUrl } from '../../../utils/safeUrl';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';
import ApplicantUploadCard from '../components/ApplicantUploadCard';

const FOLLOW_UP_FORM_PATH = /^\/application-form\/[A-Za-z0-9_-]{10,64}$/;

/**
 * The in-app path of a follow-up form link, or null for anything else. The
 * backend builds the link from FRONTEND_URL, which need not be the host this
 * page was opened on, so only the path is followed — and only one shaped like
 * a form link, so the card can never send the applicant somewhere else.
 */
function followUpFormPath(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const { pathname } = new URL(url, window.location.origin);
    return FOLLOW_UP_FORM_PATH.test(pathname) ? pathname : null;
  } catch {
    return null;
  }
}
import { PromptDialog } from '../../../components/ux';

interface StatusData {
  first_name: string;
  last_name: string;
  status: string;
  current_stage_name?: string | undefined;
  pipeline_name?: string | undefined;
  /** Null when the department hides stages the applicant has not reached. */
  total_stages: number | null;
  stage_timeline: { stage_name: string; status: string; completed_at?: string | undefined }[];
  applied_at?: string | undefined;
  current_stage_action?: CurrentStageAction | undefined;
  next_meeting?: NextMeeting | null | undefined;
  /** Set by the backend: only an application still open may be withdrawn. */
  can_withdraw?: boolean | undefined;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  active: {
    label: 'In Progress',
    color: 'text-emerald-800 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  },
  on_hold: { label: 'On Hold', color: 'text-amber-800 dark:text-amber-400 bg-amber-500/10 border-amber-500/30' },
  approved: { label: 'Approved', color: 'text-blue-700 dark:text-blue-400 bg-blue-500/10 border-blue-500/30' },
  rejected: { label: 'Not Accepted', color: 'text-red-700 dark:text-red-400 bg-red-500/10 border-red-500/30' },
  withdrawn: { label: 'Withdrawn', color: 'text-theme-text-muted bg-theme-surface-hover border-theme-surface-border' },
  inactive: { label: 'Inactive', color: 'text-theme-text-muted bg-theme-surface-hover border-theme-surface-border' },
  transferred: {
    label: 'Accepted',
    color: 'text-emerald-800 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  },
};

export const ApplicationStatusPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const tz = useTimezone();
  const [data, setData] = useState<StatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'not_found' | 'unavailable' | null>(null);
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  const load = useCallback(() => {
    if (!token) {
      setError('not_found');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    publicStatusService
      .getApplicationStatus(token)
      .then((result) => setData(result))
      .catch((err: unknown) => {
        // Only the server's own answers about the link mean it does not work:
        // 404 (unknown, expired or switched off) and 400/422 (malformed).
        // An outage or a dropped connection said "Application not found" too,
        // which tells an applicant whose application is open that it is gone.
        const status = toAppError(err).status;
        setError(status === 404 || status === 400 || status === 422 ? 'not_found' : 'unavailable');
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const handleWithdraw = async (reason: string) => {
    if (!token) return;
    setWithdrawing(true);
    try {
      await publicStatusService.withdrawApplication(token, reason);
      setShowWithdraw(false);
      toast.success('Your application has been withdrawn.');
      // Re-read rather than patching local state, so the page shows exactly
      // what the department now sees. load() reports its own failure: the
      // withdrawal has gone through, and must not be called a refusal.
      load();
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(err, 'Your application could not be withdrawn. Contact the department to withdraw it.')
      );
    } finally {
      setWithdrawing(false);
    }
  };

  if (loading) {
    return (
      <main
        id="main-content"
        className="from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br"
      >
        {/* The live region is a child, not the landmark. `role="status"`
            overrides an element's implicit role, so putting it on the <main>
            leaves the page with no main landmark for a screen reader to skip
            to — the target the skip link names would exist in the DOM and mean
            nothing. */}
        <div role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
          <span className="sr-only">Loading application status...</span>
        </div>
      </main>
    );
  }

  if (error || !data) {
    const unavailable = error === 'unavailable';
    return (
      <main
        id="main-content"
        className="from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br p-4"
      >
        <div className="w-full max-w-md text-center">
          <AlertTriangle className="mx-auto mb-4 h-12 w-12 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <h1 className="text-theme-text-primary mb-2 text-xl font-bold">
            {unavailable ? 'Status Unavailable' : 'Application Not Found'}
          </h1>
          <p className="text-theme-text-secondary">
            {unavailable
              ? 'Your application status could not be loaded. Try again in a few minutes.'
              : 'This status link is not valid, has expired, or has been turned off. Check the link, or contact the department.'}
          </p>
          {unavailable && (
            <button type="button" onClick={load} className="btn-secondary mobile-touch-target mt-4 px-4">
              Try again
            </button>
          )}
        </div>
      </main>
    );
  }

  const statusInfo = STATUS_LABELS[data.status] ?? STATUS_LABELS.active ?? { label: 'Active', color: '' };
  const completedCount = data.stage_timeline.filter((s) => s.status === 'completed').length;

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to min-h-screen bg-linear-to-br px-4 py-8">
      <main id="main-content" className="mx-auto max-w-lg">
        {/* Header */}
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-red-500/10">
            <FileText className="h-7 w-7 text-red-700 dark:text-red-400" aria-hidden="true" />
          </div>
          <h1 className="text-theme-text-primary text-2xl font-bold">Application Status</h1>
          <p className="text-theme-text-muted mt-1">
            {data.first_name} {data.last_name}
          </p>
        </div>

        {/* Status Card */}
        <div className="card mb-4 p-6 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <p className="text-theme-text-muted text-xs tracking-wider uppercase">Current Status</p>
              <span
                className={`mt-1 inline-block rounded-full border px-3 py-1 text-sm font-medium ${statusInfo.color}`}
              >
                {statusInfo.label}
              </span>
            </div>
            <div className="text-right">
              <p className="text-theme-text-muted text-xs tracking-wider uppercase">Progress</p>
              <p className="text-theme-text-primary mt-1 text-lg font-bold">
                {data.total_stages === null
                  ? `${completedCount} completed`
                  : `${completedCount} / ${data.total_stages}`}
              </p>
            </div>
          </div>

          {data.current_stage_name && (
            <div className="bg-theme-surface-secondary mt-3 rounded-lg p-3">
              <p className="text-theme-text-muted text-xs">Current Stage</p>
              <p className="text-theme-text-primary text-sm font-medium">{data.current_stage_name}</p>
            </div>
          )}

          {data.applied_at && (
            <p className="text-theme-text-muted mt-3 text-xs">Applied {formatDate(data.applied_at, tz)}</p>
          )}
        </div>

        {/* Current stage action (self-scheduling / e-signature / follow-up form / documents) */}
        {data.current_stage_action && (
          <div className="card mb-4 border-blue-500/30 p-5 shadow-xs">
            {data.current_stage_action.type === 'document_upload' && token ? (
              <ApplicantUploadCard
                action={data.current_stage_action}
                token={token}
                onReceived={async () => setData(await publicStatusService.getApplicationStatus(token))}
              />
            ) : data.current_stage_action.type === 'calcom_scheduling' ? (
              <div className="flex items-start gap-3">
                <CalendarClock className="h-6 w-6 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                <div className="flex-1">
                  <p className="text-theme-text-primary text-sm font-medium">{data.current_stage_action.label}</p>
                  {data.current_stage_action.message && (
                    <p className="text-theme-text-muted mt-0.5 text-xs">{data.current_stage_action.message}</p>
                  )}
                  {data.current_stage_action.url && isSafeExternalUrl(data.current_stage_action.url) && (
                    <a
                      href={data.current_stage_action.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-900"
                    >
                      <CalendarClock className="h-4 w-4" aria-hidden="true" />
                      Schedule
                    </a>
                  )}
                </div>
              </div>
            ) : data.current_stage_action.type === 'follow_up_form' ? (
              <div className="flex items-start gap-3">
                <ClipboardPen className="h-6 w-6 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                <div className="flex-1">
                  <p className="text-theme-text-primary text-sm font-medium">{data.current_stage_action.label}</p>
                  {data.current_stage_action.message && (
                    <p className="text-theme-text-muted mt-0.5 text-xs">{data.current_stage_action.message}</p>
                  )}
                  {followUpFormPath(data.current_stage_action.url) && (
                    <Link
                      to={followUpFormPath(data.current_stage_action.url) ?? ''}
                      className="btn-primary mt-3 inline-flex items-center gap-1.5"
                    >
                      <ClipboardPen className="h-4 w-4" aria-hidden="true" />
                      Open the form
                    </Link>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-3">
                <FileSignature className="h-6 w-6 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                <div className="flex-1">
                  <p className="text-theme-text-primary text-sm font-medium">{data.current_stage_action.label}</p>
                  {data.current_stage_action.message && (
                    <p className="text-theme-text-muted mt-0.5 text-xs">{data.current_stage_action.message}</p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* The meeting to attend next. The backend names it, and replaces a
            missed one with the next as soon as it ends. */}
        {data.next_meeting && token && (
          <section className="card mb-4 border-blue-500/30 p-5 shadow-xs" aria-labelledby="next-meeting-heading">
            <div className="flex items-start gap-3">
              <CalendarClock className="h-6 w-6 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h2 id="next-meeting-heading" className="text-theme-text-muted text-xs">
                  Your next step: {data.next_meeting.stage_name}
                </h2>
                <p className="text-theme-text-primary text-sm font-medium break-words">{data.next_meeting.title}</p>
                <p className="text-theme-text-secondary mt-0.5 text-sm">
                  {/* In the department's zone, labelled, so an applicant
                      reading from elsewhere is not off by their offset. */}
                  {formatDateCustom(
                    data.next_meeting.start_datetime,
                    {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                      year: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZoneName: 'short',
                    },
                    data.next_meeting.timezone
                  )}
                </p>
                {(data.next_meeting.location_name || data.next_meeting.location_address) && (
                  <p className="text-theme-text-muted mt-1 flex items-start gap-1 text-xs break-words">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {[data.next_meeting.location_name, data.next_meeting.location_address]
                        .filter(Boolean)
                        .join(' — ')}
                    </span>
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <a
                    href={publicStatusService.nextMeetingCalendarUrl(token)}
                    download="next-meeting.ics"
                    className="btn-primary inline-flex items-center gap-1.5 text-sm font-medium"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Add to calendar
                  </a>
                  {(data.next_meeting.location_address || data.next_meeting.location_name) && (
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                        [data.next_meeting.location_name, data.next_meeting.location_address].filter(Boolean).join(', ')
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-secondary inline-flex items-center gap-1.5 text-sm font-medium"
                    >
                      <MapPin className="h-4 w-4" aria-hidden="true" />
                      Get directions
                    </a>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Timeline */}
        {data.stage_timeline.length > 0 && (
          <div className="card p-6 shadow-xs">
            <h2 className="text-theme-text-primary mb-4 text-sm font-semibold">Stage Progress</h2>
            <div className="space-y-3" role="list" aria-label="Application stage progress">
              {data.stage_timeline.map((stage, idx) => {
                const isCompleted = stage.status === 'completed';
                const isCurrent = stage.status === 'in_progress';
                return (
                  <div key={idx} className="flex items-start gap-3" role="listitem">
                    <div className="mt-0.5 shrink-0" aria-hidden="true">
                      {isCompleted ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
                      ) : isCurrent ? (
                        <Clock className="h-5 w-5 text-blue-700 dark:text-blue-400" />
                      ) : (
                        <Circle className="text-theme-text-muted h-5 w-5 opacity-40" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm ${isCompleted ? 'text-theme-text-primary' : isCurrent ? 'font-medium text-blue-700 dark:text-blue-400' : 'text-theme-text-muted'}`}
                      >
                        {stage.stage_name}
                        {isCompleted && <span className="sr-only"> (completed)</span>}
                        {isCurrent && <span className="sr-only"> (current stage)</span>}
                      </p>
                      {stage.completed_at && (
                        <p className="text-theme-text-muted mt-0.5 text-xs">{formatDate(stage.completed_at, tz)}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {data.can_withdraw && (
          <div className="card mt-4 p-5 shadow-xs">
            <h2 className="text-theme-text-primary text-sm font-semibold">No longer interested?</h2>
            <p className="text-theme-text-muted mt-1 text-xs">
              Withdrawing closes your application with the department. If you change your mind later, contact the
              department.
            </p>
            <button
              type="button"
              onClick={() => setShowWithdraw(true)}
              className="btn-warning mt-3 inline-flex items-center gap-1.5"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              Withdraw Application
            </button>
          </div>
        )}

        <PromptDialog
          isOpen={showWithdraw}
          onClose={() => setShowWithdraw(false)}
          onSubmit={(reason) => void handleWithdraw(reason)}
          title="Withdraw your application?"
          message="This closes your application with the department. It cannot be undone from this page."
          label="Reason"
          placeholder="Let the department know why, if you like"
          hint="Shared with the department's membership coordinator."
          required={false}
          multiline
          confirmLabel="Withdraw Application"
          cancelLabel="Keep My Application"
          confirmVariant="warning"
          loading={withdrawing}
        />

        {/* Footer */}
        <p className="text-theme-text-muted mt-6 text-center text-xs">
          Questions about your application? Contact the department directly.
        </p>
      </main>
    </div>
  );
};
