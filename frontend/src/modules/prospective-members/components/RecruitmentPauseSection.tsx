/**
 * Pausing recruitment on one pipeline, and re-opening it.
 *
 * A pause decides two things the department chooses each time: what happens to
 * an application that arrives meanwhile (kept on file, or the form closed),
 * and whether applicants already in the pipeline are frozen too. Re-opening
 * releases everything the pause held and emails each held applicant.
 *
 * The counts and the wording shown to applicants come from the server's
 * status, which is also what the public form reads.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, PauseCircle, PlayCircle, Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { FormField } from '../../../components/ux/FormField';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDateTime, formatForDateTimeInput, localToUTC } from '../../../utils/dateFormatting';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';
import { blankToNull, numberOrNull } from '../../../utils/formValues';
import { recruitmentService } from '../services/api';
import { RecruitmentPauseMode } from '../types';
import type { RecruitmentStatus } from '../types';

const MAX_MESSAGE_LENGTH = 1000;
// The server's bounds, repeated so the mistake is caught before the request.
const MIN_RETENTION_DAYS = 30;
const MAX_RETENTION_DAYS = 730;

const MODES: { value: RecruitmentPauseMode; label: string; detail: string }[] = [
  {
    value: RecruitmentPauseMode.HOLD,
    label: 'Keep new applications on file',
    detail:
      'The application form stays open. Each applicant is emailed that the application was received and will be kept until recruitment re-opens, and none of the usual stage emails are sent.',
  },
  {
    value: RecruitmentPauseMode.CLOSED,
    label: 'Close the application form',
    detail: 'The form shows your message in place of its questions, and nothing is collected.',
  },
];

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

interface Props {
  pipelineId: string;
}

export const RecruitmentPauseSection: React.FC<Props> = ({ pipelineId }) => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const [status, setStatus] = useState<RecruitmentStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<RecruitmentPauseMode>(RecruitmentPauseMode.HOLD);
  const [freeze, setFreeze] = useState(false);
  const [message, setMessage] = useState('');
  const [reopensAt, setReopensAt] = useState('');
  const [retentionDays, setRetentionDays] = useState('');
  const [retentionError, setRetentionError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<'save' | 'reopen' | null>(null);
  // A date that has passed is waiting for the hourly task, not upcoming.
  // Judged when the status arrives rather than at render, which must not
  // read the clock.
  const [reopenOverdue, setReopenOverdue] = useState(false);
  // The section is reused when the officer picks another pipeline, and the
  // pipeline list stays clickable while a pause or re-open is in flight. A
  // late answer for the pipeline they left would otherwise be shown — and its
  // mode, message and freeze saved — under the one they moved to.
  const shownPipeline = useRef(pipelineId);

  const adopt = useCallback(
    (next: RecruitmentStatus) => {
      setStatus(next);
      setReopenOverdue(next.paused && !!next.reopens_at && Date.parse(next.reopens_at) <= Date.now());
      setMode(next.mode);
      setFreeze(next.paused ? next.freeze_applicants : false);
      setMessage(next.message ?? '');
      setReopensAt(next.paused ? formatForDateTimeInput(next.reopens_at, tz) : '');
      setRetentionDays(next.retention_days === null ? '' : String(next.retention_days));
      setRetentionError(undefined);
    },
    [tz]
  );

  useEffect(() => {
    let cancelled = false;
    shownPipeline.current = pipelineId;
    setStatus(null);
    setLoadError(null);
    setBusy(null);
    recruitmentService
      .getStatus(pipelineId)
      .then((next) => {
        if (!cancelled) adopt(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Failed to load the recruitment status'));
      });
    return () => {
      cancelled = true;
    };
  }, [pipelineId, adopt]);

  const reload = async (requested: string) => {
    try {
      const next = await recruitmentService.getStatus(requested);
      if (shownPipeline.current === requested) adopt(next);
    } catch (err: unknown) {
      if (shownPipeline.current !== requested) return;
      setStatus(null);
      setLoadError(getErrorMessage(err, 'Failed to load the recruitment status'));
    }
  };

  const submit = async (successMessage: string) => {
    if (!status) return;
    const requested = pipelineId;
    setBusy('save');
    try {
      const next = await recruitmentService.pause(requested, {
        mode,
        freeze_applicants: freeze,
        message: blankToNull(message),
        reopens_at: localToUTC(reopensAt, tz) || null,
        retention_days: numberOrNull(retentionDays),
        expect_paused: status.paused,
      });
      if (shownPipeline.current !== requested) return;
      adopt(next);
      toast.success(successMessage);
    } catch (err: unknown) {
      if (shownPipeline.current !== requested) return;
      toast.error(getErrorMessage(err, 'Failed to save the recruitment pause'));
      // Another officer paused or re-opened it first. What is on screen is no
      // longer true, so show the pipeline as it is now.
      if (toAppError(err).status === 409) await reload(requested);
    } finally {
      if (shownPipeline.current === requested) setBusy(null);
    }
  };

  /** False, with the reason shown on the field, when the limit cannot be sent. */
  const retentionIsValid = (): boolean => {
    const days = numberOrNull(retentionDays);
    const valid = days === null || (Number.isInteger(days) && days >= MIN_RETENTION_DAYS && days <= MAX_RETENTION_DAYS);
    setRetentionError(
      valid
        ? undefined
        : `Enter a whole number of days from ${MIN_RETENTION_DAYS} to ${MAX_RETENTION_DAYS}, or leave it blank.`
    );
    return valid;
  };

  const handlePause = async () => {
    if (!status || !retentionIsValid()) return;
    const consequences = [
      mode === RecruitmentPauseMode.HOLD
        ? 'New applications will be kept on file and their applicants told so by email.'
        : 'The application form will stop taking applications.',
      freeze
        ? `${plural(status.active_count, 'applicant')} already in the pipeline will be put on hold until recruitment re-opens.`
        : 'Applicants already in the pipeline carry on as usual.',
      'You can still add an applicant by hand.',
    ];
    const days = numberOrNull(retentionDays);
    if (mode === RecruitmentPauseMode.HOLD && days !== null) {
      consequences.splice(
        1,
        0,
        `An application kept on file for ${days} days becomes inactive, after the coordinators are warned a week ahead.`
      );
    }
    const agreed = await confirm({
      title: 'Pause recruitment?',
      message: consequences.join(' '),
      confirmLabel: 'Pause recruitment',
      cancelLabel: 'Keep it open',
      variant: 'warning',
    });
    if (agreed) await submit('Recruitment paused');
  };

  const handleSaveSettings = async () => {
    if (retentionIsValid()) await submit('Pause settings saved');
  };

  const handleReopen = async () => {
    if (!status) return;
    const held = status.held_new_count + status.held_in_progress_count;
    const agreed = await confirm({
      title: 'Re-open recruitment?',
      message:
        held > 0
          ? `${plural(held, 'held applicant')} will be released and emailed that recruitment has re-opened. Applications kept on file enter the pipeline at its first stage.`
          : 'The application form will take applications again. No applicants are being held.',
      confirmLabel: 'Re-open recruitment',
      cancelLabel: 'Stay paused',
      variant: 'info',
    });
    if (!agreed) return;
    const requested = pipelineId;
    setBusy('reopen');
    try {
      const next = await recruitmentService.reopen(requested);
      if (shownPipeline.current !== requested) return;
      adopt(next);
      toast.success(held > 0 ? 'Recruitment re-opened. Held applicants are being released.' : 'Recruitment re-opened');
    } catch (err: unknown) {
      if (shownPipeline.current !== requested) return;
      toast.error(getErrorMessage(err, 'Failed to re-open recruitment'));
    } finally {
      if (shownPipeline.current === requested) setBusy(null);
    }
  };

  const paused = status?.paused ?? false;

  return (
    <div className="card bg-theme-input-bg p-5">
      <div className="mb-3 flex items-center gap-2">
        <PauseCircle className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
        <h3 className="text-theme-text-primary text-sm font-semibold">Pause Recruitment</h3>
      </div>
      <p className="text-theme-text-muted mb-4 text-xs">
        Stop taking applicants into this pipeline for a while. The two emails a pause sends, to an applicant whose
        application is kept on file and to held applicants when recruitment re-opens, can be reworded or switched off
        under Email Templates.
      </p>

      {loadError && (
        <p className="alert-danger text-sm" role="alert">
          {loadError}
        </p>
      )}

      {!status && !loadError && (
        <p className="text-theme-text-muted flex items-center gap-2 text-sm" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Loading recruitment status
        </p>
      )}

      {status && (
        <>
          {paused && (
            <div className="alert-warning mb-4 text-sm" role="status">
              <p className="font-medium">
                Recruitment is paused
                {status.paused_at ? ` since ${formatDateTime(status.paused_at, tz)}` : ''}.
              </p>
              <p className="mt-1">
                {status.reopens_at
                  ? reopenOverdue
                    ? `It was due to re-open on ${formatDateTime(status.reopens_at, tz)} and re-opens at the next hourly check.`
                    : `It re-opens automatically on ${formatDateTime(status.reopens_at, tz)}.`
                  : 'It stays paused until someone re-opens it.'}{' '}
                {plural(status.held_new_count, 'application')} kept on file
                {status.freeze_applicants
                  ? `, ${plural(status.held_in_progress_count, 'applicant')} in the pipeline on hold.`
                  : '.'}
              </p>
            </div>
          )}

          <fieldset className="mb-4">
            <legend className="form-label">New applications during the pause</legend>
            <div className="space-y-2">
              {MODES.map((option) => (
                <label key={option.value} className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name={`recruitment-pause-mode-${pipelineId}`}
                    value={option.value}
                    checked={mode === option.value}
                    onChange={() => setMode(option.value)}
                    className="mt-1"
                  />
                  <span>
                    <span className="text-theme-text-primary block text-sm">{option.label}</span>
                    <span className="text-theme-text-muted block text-xs">{option.detail}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="mb-4 flex items-start gap-2">
            <input
              type="checkbox"
              checked={freeze}
              disabled={paused}
              onChange={(e) => setFreeze(e.target.checked)}
              className="form-checkbox mt-0.5"
            />
            <span>
              <span className="text-theme-text-primary block text-sm">
                Also put applicants already in the pipeline on hold
              </span>
              <span className="text-theme-text-muted block text-xs">
                {paused
                  ? 'Set when the pause began. Re-open recruitment to change it.'
                  : `${plural(status.active_count, 'applicant')} in progress now. On hold, they cannot be moved and get no reminders until recruitment re-opens.`}
              </span>
            </span>
          </label>

          <div className="form-grid-2">
            <FormField
              label="Message on the application form"
              optional
              maxLength={MAX_MESSAGE_LENGTH}
              count={message.length}
              hint={message.trim() ? undefined : blankMessageHint(status, mode)}
            >
              {(field) => (
                <textarea
                  {...field}
                  rows={3}
                  maxLength={MAX_MESSAGE_LENGTH}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="form-input"
                />
              )}
            </FormField>
            <FormField
              label="Re-open automatically on"
              optional
              hint="Left blank, recruitment stays paused until someone re-opens it. Checked once an hour."
            >
              {(field) => (
                <input
                  {...field}
                  type="datetime-local"
                  value={reopensAt}
                  onChange={(e) => setReopensAt(e.target.value)}
                  className="form-input"
                />
              )}
            </FormField>
          </div>

          <FormField
            className="mt-4 max-w-xs"
            label="Keep applications on file for (days)"
            optional
            error={retentionError}
            hint="Left blank, they are kept until recruitment re-opens. Past the limit an application becomes inactive, not deleted: coordinators are emailed a week ahead and can reactivate it afterwards. An application already older than the limit becomes inactive within the hour, with no email first. Applicants already in the pipeline are not affected."
          >
            {(field) => (
              <input
                {...field}
                type="number"
                inputMode="numeric"
                min={MIN_RETENTION_DAYS}
                max={MAX_RETENTION_DAYS}
                step={1}
                value={retentionDays}
                onChange={(e) => setRetentionDays(e.target.value)}
                className="form-input"
              />
            )}
          </FormField>

          <div className="mt-4 flex flex-wrap justify-end gap-2">
            {paused && (
              <button
                type="button"
                onClick={() => {
                  void handleReopen();
                }}
                disabled={busy !== null}
                className="btn-secondary flex items-center gap-2 px-4 py-2 text-sm"
              >
                {busy === 'reopen' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Re-open Recruitment
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void (paused ? handleSaveSettings() : handlePause());
              }}
              disabled={busy !== null}
              className="btn-primary flex items-center gap-2 px-4 py-2 text-sm"
            >
              {busy === 'save' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : paused ? (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {paused ? 'Save Pause Settings' : 'Pause Recruitment'}
            </button>
          </div>
        </>
      )}
    </div>
  );
};

/**
 * The server reports its built-in wording only for the mode in force, so the
 * hint quotes it while the selected mode matches and stays general otherwise.
 */
function blankMessageHint(status: RecruitmentStatus, mode: RecruitmentPauseMode): string {
  if (status.mode === mode && !status.message) return `Left blank, the form says: "${status.effective_message}"`;
  return 'Left blank, the form shows a built-in notice.';
}
