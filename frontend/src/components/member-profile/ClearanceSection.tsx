/**
 * Whether the member is cleared to staff an apparatus, and why not.
 *
 * Everyone who can open the profile learns that a member is not cleared. Why
 * is shown only when the server sent it: to the member, whoever confirms
 * clearance, and members-managers (owner decision 2026-12-27). The buttons
 * follow `can_change`, which is never true on one's own profile.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '../Modal';
import { ClearanceDialogButtons, EndHoldDialog, NOTE_MAX_LENGTH, type ClearanceDialogProps } from './ClearanceDialogs';
import { ClearanceLapseDates } from './ClearanceLapseDates';
import { FormField } from '../ux/FormField';
import { staffingClearanceService } from '../../services/staffingClearanceService';
import { CLEARANCE_ACTIVITY_LABELS, CLEARANCE_REASON_LABELS, ClearanceActivity } from '../../constants/clearance';
import { organizationService } from '../../services/userServices';
import type { ClearanceStops } from '../../types/user';
import { ClearanceReason } from '../../constants/enums';
import type {
  ClearanceChange,
  ClearanceHold,
  ClearanceHoldReason,
  MemberClearance,
} from '../../types/staffingClearance';
import { formatCalendarDate, formatDateCustom } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';

/** The same style as the calendar days beside them. */
const DAY = { month: 'short', day: 'numeric', year: 'numeric' } as const;

const HOLD_REASONS: readonly { value: ClearanceHoldReason; hint: string }[] = [
  { value: ClearanceReason.OUT_OF_COMPLIANCE, hint: 'A certification, physical or training requirement has lapsed.' },
  { value: ClearanceReason.IN_TRAINING, hint: 'They are not ready to take a crew seat yet.' },
  { value: ClearanceReason.OFFICER_DECISION, hint: 'Any other reason. Say what it is in the message.' },
];

/** "ride in a training seat, attend events or place a store order" */
const listStopped = (stops: readonly ClearanceActivity[]): string => {
  // In the declared order, so the same choices always read the same way.
  const labels = Object.values(ClearanceActivity)
    .filter((activity) => stops.includes(activity))
    .map((activity) => CLEARANCE_ACTIVITY_LABELS[activity]);
  const last = labels.pop() ?? '';
  return labels.length > 0 ? `${labels.join(', ')} or ${last}` : last;
};

interface ClearanceSectionProps {
  userId: string;
  memberName: string;
  isSelf: boolean;
  tz: string;
}

export const ClearanceSection: React.FC<ClearanceSectionProps> = ({ userId, memberName, isSelf, tz }) => {
  const [data, setData] = useState<MemberClearance | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [ending, setEnding] = useState<ClearanceHold | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await staffingClearanceService.get(userId));
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Could not load whether this member is cleared to staff.'));
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const settle = (change: ClearanceChange, done: string) => {
    setData(change.clearance);
    setMarking(false);
    setEnding(null);
    if (change.email_sent) {
      toast.success(`${done} ${memberName} was emailed.`);
    } else {
      // Never silent: the officer has to pass it on when the email could not.
      toast.error(`${done} The email to ${memberName} did not go out, so please tell them yourself.`);
    }
  };

  if (loadError) {
    return (
      <section className="card p-6" aria-labelledby="clearance-heading">
        <h2 id="clearance-heading" className="text-theme-text-primary text-lg font-semibold">
          Cleared to staff
        </h2>
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
          {loadError}
        </p>
        <button type="button" className="btn-secondary mt-3 text-sm" onClick={() => void load()}>
          Try again
        </button>
      </section>
    );
  }
  if (!data?.applies) return null;
  // A colleague needs to know only the exception, as with the account status.
  if (data.cleared && !data.can_see_reason) return null;

  const current = data.holds.filter((hold) => hold.state === 'in_effect');
  const past = data.holds.filter((hold) => hold.state === 'ended');

  return (
    <section className="card p-6" aria-labelledby="clearance-heading">
      <h2 id="clearance-heading" className="text-theme-text-primary text-lg font-semibold">
        Cleared to staff
      </h2>
      <p className="text-theme-text-primary mt-2 flex items-center gap-2 text-sm font-medium">
        {data.cleared ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-green-800 dark:text-green-400" aria-hidden="true" />
        ) : (
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-800 dark:text-amber-400" aria-hidden="true" />
        )}
        {data.cleared ? 'Cleared to staff' : 'Not cleared to staff'}
      </p>

      {!data.cleared && data.can_see_reason && (
        <ul className="mt-3 space-y-3">
          {data.reasons.includes(ClearanceReason.ON_LEAVE) && (
            <li className="border-theme-surface-border rounded-lg border p-3 text-sm">
              <p className="text-theme-text-primary font-medium">{CLEARANCE_REASON_LABELS.on_leave}</p>
              {data.leave_start && (
                <p className="text-theme-text-secondary mt-1">
                  {data.leave_end
                    ? `${formatCalendarDate(data.leave_start)} to ${formatCalendarDate(data.leave_end)}. This ends by itself with the leave.`
                    : `Since ${formatCalendarDate(data.leave_start)}, with no end date set.`}
                </p>
              )}
            </li>
          )}
          {current.map((hold) => (
            <li key={hold.id} className="border-theme-surface-border rounded-lg border p-3 text-sm">
              <p className="text-theme-text-primary font-medium">{CLEARANCE_REASON_LABELS[hold.reason]}</p>
              {hold.label && <p className="text-theme-text-primary mt-1 break-words">{hold.label}</p>}
              {hold.fixed_at && (
                <p className="text-theme-text-secondary mt-1">
                  Fixed on {formatDateCustom(hold.fixed_at, DAY, tz)}. An officer has to confirm it.
                </p>
              )}
              {hold.note && (
                <p className="text-theme-text-secondary mt-1 break-words whitespace-pre-line">{hold.note}</p>
              )}
              <p className="text-theme-text-muted mt-1 text-xs">
                {hold.placed_by_name ?? (hold.automatic ? 'Set when they joined' : 'A former member')}
                {hold.effective_at && `, ${formatDateCustom(hold.effective_at, DAY, tz)}`}
              </p>
              {data.can_change && (
                <button type="button" className="btn-secondary mt-2 text-sm" onClick={() => setEnding(hold)}>
                  This is resolved
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {isSelf && !data.cleared && (
        <p className="text-theme-text-secondary mt-3 text-sm">
          You can still sign in and sign up for classes.{' '}
          {current.length > 0 && 'Each reason above has to be resolved before you can take a crew seat on a shift.'}
          {data.stops.length > 0 && ` For now you also cannot ${listStopped(data.stops)}.`}
        </p>
      )}

      {data.lapses.length > 0 && (
        <div className="mt-4">
          <h3 className="text-theme-text-primary text-sm font-semibold">
            {isSelf ? 'Fix these to stay cleared' : 'Could cost them their clearance'}
          </h3>
          <ul className="mt-2 space-y-2">
            {data.lapses.map((lapse) => (
              <li key={lapse.id} className="border-theme-surface-border rounded-lg border p-3 text-sm">
                <p className="text-theme-text-primary font-medium break-words">{lapse.label}</p>
                <ClearanceLapseDates lapse={lapse} tz={tz} />
              </li>
            ))}
          </ul>
          {data.can_change && (
            <Link
              to="/members/admin/clearance"
              className="touch:min-h-11 mt-2 inline-flex items-center text-sm font-medium text-blue-800 hover:underline dark:text-blue-300"
            >
              Decide on the Clearance to Staff page
            </Link>
          )}
        </div>
      )}

      {data.can_add && (
        <button type="button" className="btn-secondary mt-3 text-sm" onClick={() => setMarking(true)}>
          {data.cleared ? 'Mark not cleared' : 'Add another reason'}
        </button>
      )}

      {past.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="text-theme-text-secondary cursor-pointer">Earlier ({past.length})</summary>
          <ul className="mt-2 space-y-2">
            {past.map((hold) => (
              <li key={hold.id} className="text-theme-text-secondary">
                <span className="text-theme-text-primary">{CLEARANCE_REASON_LABELS[hold.reason]}</span>
                {hold.label && ` (${hold.label})`}
                {hold.effective_at && hold.ended_at && (
                  <>
                    , {formatDateCustom(hold.effective_at, DAY, tz)} to {formatDateCustom(hold.ended_at, DAY, tz)}
                  </>
                )}
                {hold.note && <p className="break-words whitespace-pre-line">{hold.note}</p>}
                <p className="text-theme-text-muted text-xs">
                  {hold.ended_by_name
                    ? `Resolved by ${hold.ended_by_name}`
                    : hold.fixed_at
                      ? 'Resolved automatically'
                      : 'Resolved by a former member'}
                  {hold.end_note && `: ${hold.end_note}`}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}

      {marking && (
        <MarkNotClearedDialog
          userId={userId}
          memberName={memberName}
          taken={current.map((hold) => hold.reason)}
          onClose={() => setMarking(false)}
          onDone={(change) => {
            const shifts = change.shifts_released;
            settle(
              change,
              shifts > 0
                ? `Marked not cleared, and taken off ${shifts} ${shifts === 1 ? 'shift' : 'shifts'}.`
                : 'Marked not cleared.'
            );
          }}
        />
      )}
      {ending && (
        <EndHoldDialog
          userId={userId}
          memberName={memberName}
          hold={ending}
          lastReason={data.reasons.length === 1}
          onClose={() => setEnding(null)}
          onDone={(change) => settle(change, change.clearance.cleared ? 'Cleared to staff.' : 'Reason resolved.')}
        />
      )}
    </section>
  );
};

const MarkNotClearedDialog: React.FC<ClearanceDialogProps & { taken: ClearanceHoldReason[] }> = ({
  userId,
  memberName,
  taken,
  onClose,
  onDone,
}) => {
  const choices = HOLD_REASONS.filter(({ value }) => !taken.includes(value));
  const [reason, setReason] = useState<ClearanceHoldReason | ''>('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Null until loaded, and after a failure: the dialog then says nothing about
  // the department's choices rather than guessing them.
  const [policy, setPolicy] = useState<ClearanceStops | null>(null);

  useEffect(() => {
    let cancelled = false;
    organizationService
      .getSettings()
      .then((settings) => {
        if (!cancelled) setPolicy(settings.clearance?.stops ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const chosen = reason && policy ? policy[reason] : undefined;
  const alsoStopped = Object.values(ClearanceActivity).filter((activity) => chosen?.[activity]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!reason || !note.trim()) return;
    try {
      setSaving(true);
      setError(null);
      onDone(await staffingClearanceService.markNotCleared(userId, { reason, note: note.trim() }));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The change was not saved.'));
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Mark ${memberName} not cleared to staff`}
      isDirty={Boolean(reason || note)}
      onSubmit={(event) => void submit(event)}
      noValidate
      footer={<ClearanceDialogButtons saving={saving} label="Mark not cleared and email them" onClose={onClose} />}
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">
          They can still sign in and attend classes. They are taken off shifts that have not started, and cannot take
          another crew seat until an officer clears them.
        </p>
        <FormField
          label="Reason"
          required
          error={tried && !reason ? 'Choose a reason.' : null}
          hint={choices.find(({ value }) => value === reason)?.hint}
        >
          {(field) => (
            <select
              {...field}
              className="form-input"
              value={reason}
              onChange={(event) => setReason(event.target.value as ClearanceHoldReason | '')}
            >
              <option value="">Choose a reason</option>
              {choices.map(({ value }) => (
                <option key={value} value={value}>
                  {CLEARANCE_REASON_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </FormField>
        {chosen && (
          <p className="text-theme-text-secondary text-sm">
            {alsoStopped.length > 0
              ? `Your department also decided that for this reason they cannot ${listStopped(alsoStopped)}.`
              : 'They can still ride in a training seat, attend events and use everything else.'}
          </p>
        )}
        <FormField
          label="Message to the member"
          required
          maxLength={NOTE_MAX_LENGTH}
          count={note.length}
          error={tried && !note.trim() ? 'Say why, so the member can be told.' : null}
          hint="Emailed to them as you write it. Say what is wrong and what they need to do."
        >
          {(field) => (
            <textarea
              {...field}
              className="form-input"
              rows={4}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </FormField>
        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
};
