/**
 * Scheduled Email List Component
 *
 * Displays a list of scheduled emails with status and actions.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, Send, Trash2, XCircle, AlertTriangle, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { ConfirmDialog } from '../../../components/ux';
import { formatShortDateTime } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { useScheduledEmailsStore } from '../store/scheduledEmailsStore';
import { getErrorMessage } from '../../../utils/errorHandling';

const STATUS_CONFIG: Record<string, { icon: React.ElementType; color: string; label: string }> = {
  pending: { icon: Clock, color: 'text-yellow-500', label: 'Pending' },
  sending: { icon: Send, color: 'text-blue-500', label: 'Sending' },
  sent: { icon: CheckCircle2, color: 'text-green-500', label: 'Sent' },
  failed: { icon: AlertTriangle, color: 'text-red-500', label: 'Failed' },
  cancelled: { icon: XCircle, color: 'text-theme-text-muted', label: 'Cancelled' },
};

const ScheduledEmailList: React.FC = () => {
  const tz = useTimezone();
  const { scheduledEmails, isLoading, fetchScheduledEmails, cancelScheduledEmail, isSaving } =
    useScheduledEmailsStore();
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  // Snapshotted from the store's `error` straight after a load, and kept
  // apart from it: a failed cancel sets that error too, and must not turn the
  // list into "could not be loaded". A failed load read "No scheduled emails
  // yet", so an admin scheduled a duplicate or left a queued one uncancelled.
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    await fetchScheduledEmails();
    setLoadFailed(useScheduledEmailsStore.getState().error !== null);
  }, [fetchScheduledEmails]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCancel = async () => {
    if (!cancelTarget) return;
    try {
      await cancelScheduledEmail(cancelTarget);
      toast.success('Scheduled email cancelled');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not cancel the scheduled email. It may still be sent.'));
    } finally {
      setCancelTarget(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8" role="status" aria-live="polite">
        <RefreshCw className="text-theme-text-secondary h-5 w-5 animate-spin" />
        <span className="text-theme-text-secondary ml-2 text-sm">Loading scheduled emails...</span>
      </div>
    );
  }

  if (loadFailed && scheduledEmails.length === 0) {
    return (
      <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
        <p>The scheduled emails could not be loaded, so any still queued are not shown.</p>
        <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  if (scheduledEmails.length === 0) {
    return (
      <div className="py-8 text-center">
        <CalendarClock className="text-theme-text-secondary mx-auto h-10 w-10 opacity-50" />
        <p className="text-theme-text-secondary mt-2 text-sm">No scheduled emails yet</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {scheduledEmails.map((email) => {
        const fallback = STATUS_CONFIG['pending'] as (typeof STATUS_CONFIG)[string];
        const statusInfo = STATUS_CONFIG[email.status] ?? fallback;
        const StatusIcon = statusInfo.icon;

        return (
          <div key={email.id} className="card flex items-center justify-between p-4">
            <div className="flex items-start gap-3">
              <StatusIcon className={`mt-0.5 h-5 w-5 ${statusInfo.color}`} />
              <div>
                <div className="text-theme-text-primary text-sm font-medium">
                  {email.template_type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                </div>
                <div className="text-theme-text-secondary mt-0.5 text-xs">To: {email.to_emails.join(', ')}</div>
                {email.cc_emails && email.cc_emails.length > 0 && (
                  <div className="text-theme-text-secondary mt-0.5 text-xs">CC: {email.cc_emails.join(', ')}</div>
                )}
                {email.bcc_emails && email.bcc_emails.length > 0 && (
                  <div className="text-theme-text-secondary mt-0.5 text-xs">BCC: {email.bcc_emails.join(', ')}</div>
                )}
                <div className="text-theme-text-secondary mt-0.5 text-xs">
                  <CalendarClock className="mr-1 inline h-3 w-3" />
                  {formatShortDateTime(email.scheduled_at, tz)}
                </div>
                {email.error_message && <div className="mt-1 text-xs text-red-500">{email.error_message}</div>}
                {email.sent_at && (
                  <div className="mt-0.5 text-xs text-green-700 dark:text-green-600">
                    Sent: {formatShortDateTime(email.sent_at, tz)}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  email.status === 'pending'
                    ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300'
                    : email.status === 'sending'
                      ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300'
                      : email.status === 'sent'
                        ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300'
                        : email.status === 'failed'
                          ? 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300'
                          : 'bg-theme-surface-secondary text-theme-text-muted'
                }`}
              >
                {statusInfo.label}
              </span>
              {email.status === 'pending' && (
                <button
                  onClick={() => setCancelTarget(email.id)}
                  disabled={isSaving}
                  className="rounded-sm p-1 text-red-500 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-900/20"
                  aria-label="Cancel scheduled email"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        );
      })}

      <ConfirmDialog
        isOpen={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => void handleCancel()}
        title="Cancel Scheduled Email"
        message="This email will not be sent. You cannot undo this."
        confirmLabel="Cancel Email"
        cancelLabel="Keep it"
        variant="danger"
        loading={isSaving}
      />
    </div>
  );
};

export default ScheduledEmailList;
