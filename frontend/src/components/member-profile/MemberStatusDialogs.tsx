import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { memberStatusService } from '../../services/api';
import { SEPARATED_STATUSES, UserStatus, userStatusLabel } from '../../constants/enums';
import { useDialog } from '../../hooks/useDialog';
import { useRejoinServiceOptions } from '../../hooks/useRejoinServiceOptions';
import { getTodayLocalDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { displayNameOf } from '../../utils/memberName';
import { ACCESS_REMOVED_NOTICE } from '../../utils/rejoinAccess';
import type { MemberStatusDialog } from '../../utils/memberStatusDialog';
import type { UserWithRoles } from '../../types/role';
import { AnonymizeMemberModal } from '../AnonymizeMemberModal';
import { ReactivateMemberModal } from '../ReactivateMemberModal';
import { RejoinServiceFields } from '../RejoinServiceFields';

const isSeparatedStatus = (status: string) => (SEPARATED_STATUSES as readonly string[]).includes(status);

/** What each status does, shown in the box where it is chosen. */
const STATUS_MEANINGS: Partial<Record<UserStatus, string>> = {
  active: 'A current member. They sign in and take part.',
  probationary: 'A current member still on probation. They sign in and take part like an active one.',
  suspended:
    'Kept off shifts and events, and out of the app unless your suspension settings allow it. They are still a member and can be brought back.',
  dropped_voluntary: 'They left on their own. They no longer sign in, and their property is asked for.',
  dropped_involuntary:
    'The department ended their membership. They no longer sign in, and their property is asked for.',
  deceased:
    'Takes them off the member total and their future shifts, and stops email to them. Their records are kept, and it can be undone if it was a mistake.',
};

interface ChangeStatusDialogProps {
  member: UserWithRoles;
  tz: string;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
}

const ChangeStatusDialog: React.FC<ChangeStatusDialogProps> = ({ member, tz, onClose, onChanged }) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newStatus, setNewStatus] = useState<string>(member.status);
  const [reason, setReason] = useState('');
  const [separationDate, setSeparationDate] = useState(() => getTodayLocalDate(tz));
  // What the server will take from the current status (W11-14). null until it
  // answers, or if it cannot: the dialog then offers every status, and the
  // server's refusal still explains a disallowed choice.
  const [allowedNextStatuses, setAllowedNextStatuses] = useState<string[] | null>(null);
  // Escape stays off mid-save so the dialog cannot vanish while the request
  // it started is still deciding the member's status.
  const dialogRef = useDialog<HTMLDivElement>({ isOpen: true, onClose, closeOnEscape: !saving });

  useEffect(() => {
    let cancelled = false;
    memberStatusService
      .getStatusChange(member.id)
      .then((record) => {
        if (!cancelled) setAllowedNextStatuses(record.allowed_next_statuses ?? null);
      })
      .catch(() => {
        // Non-critical: see allowedNextStatuses.
      });
    return () => {
      cancelled = true;
    };
  }, [member.id]);

  // A dropped member brought back opens a new service stint, so the
  // dialog asks how their earlier service counts. Loaded whenever the dialog
  // opens on such a member, and shown once the chosen status is a rejoin.
  const mayRejoin = isSeparatedStatus(member.status);
  const rejoin = useRejoinServiceOptions(member.id, mayRejoin, tz);
  const isRejoining = mayRejoin && !isSeparatedStatus(newStatus);
  // The reverse: a current member who leaves has their service stint
  // closed, on the date the officer gives here rather than always today.
  const isLeaving = !mayRejoin && isSeparatedStatus(newStatus);
  const blocked = newStatus === member.status || (isRejoining && (rejoin.loading || rejoin.hasInvalidDates));

  // Archiving has its own endpoint and preconditions; the status change
  // rejects it, so offering it here only produces an error.
  const offeredStatuses = Object.values(UserStatus)
    .filter((s) => s !== UserStatus.ARCHIVED)
    .filter((s) => !allowedNextStatuses || s === member.status || allowedNextStatuses.includes(s));

  const handleSave = async () => {
    if (blocked) return;
    try {
      setSaving(true);
      setError(null);
      const result = await memberStatusService.changeStatus(member.id, {
        new_status: newStatus,
        reason: reason.trim() || undefined,
        ...(isRejoining ? rejoin.options : {}),
        ...(isLeaving ? { separation_date: separationDate || undefined } : {}),
      });
      if (result.property_return_error) toast.error(result.property_return_error);
      if (result.access_removed) {
        toast.success(`This member is back as a regular member. ${ACCESS_REMOVED_NOTICE}`, { duration: 10000 });
      }
      onClose();
      await onChanged();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to change member status. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay z-50 flex items-center justify-center">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="status-dialog-title"
        className="bg-theme-surface-modal modal-panel-scroll mx-4 w-full max-w-md rounded-lg p-6 shadow-xl"
      >
        <h3 id="status-dialog-title" className="text-theme-text-primary mb-4 text-lg font-semibold">
          Change Member Status
        </h3>
        <div className="space-y-4">
          <div>
            <label htmlFor="status-new-status" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              New Status
            </label>
            <select
              id="status-new-status"
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value)}
              className="form-input px-3 text-sm focus:ring-blue-500"
            >
              {offeredStatuses.map((s) => (
                <option key={s} value={s}>
                  {userStatusLabel(s)}
                </option>
              ))}
            </select>
            <dl aria-label="What each status means" className="mt-2 space-y-1 text-xs">
              {offeredStatuses.map((s) => (
                <div key={s} className={s === newStatus ? 'text-theme-text-primary' : 'text-theme-text-muted'}>
                  <dt className="inline font-semibold">{userStatusLabel(s)}: </dt>
                  <dd className="inline">{STATUS_MEANINGS[s]}</dd>
                </div>
              ))}
            </dl>
            <p className="text-theme-text-muted mt-2 text-xs">
              To keep a member off shifts without changing their status, use Clearance to staff on their record. For a
              leave of absence, record the dates under Leave.
            </p>
            <p className="text-theme-text-muted mt-1 text-xs">
              Probationary follows the member&rsquo;s membership type: setting the type to Probationary on their record,
              or the tier ladder advancing them off it, moves this status on its own. A status set here holds until the
              type is next changed.
            </p>
          </div>
          <div>
            <label htmlFor="status-reason" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Reason (optional)
            </label>
            <textarea
              id="status-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="Why is the status changing?"
              className="form-input px-3 text-sm focus:ring-blue-500"
            />
          </div>
          {isRejoining && <RejoinServiceFields state={rejoin} disabled={saving} />}
          {isLeaving && (
            <div>
              <label
                htmlFor="status-separation-date"
                className="text-theme-text-secondary mb-1 block text-sm font-medium"
              >
                Effective date
              </label>
              <input
                id="status-separation-date"
                type="date"
                value={separationDate}
                min={member.hire_date ?? undefined}
                max={getTodayLocalDate(tz)}
                onChange={(e) => setSeparationDate(e.target.value)}
                disabled={saving}
                aria-describedby="status-separation-date-hint"
                className="form-input px-3 text-sm focus:ring-blue-500"
              />
              <p id="status-separation-date-hint" className="text-theme-text-muted mt-1 text-xs">
                {newStatus === UserStatus.DECEASED ? 'The day they died. ' : 'The day they left. '}Their service history
                ends on this date.
              </p>
            </div>
          )}
          {(newStatus === UserStatus.DROPPED_VOLUNTARY || newStatus === UserStatus.DROPPED_INVOLUNTARY) && (
            <p className="rounded-md border border-yellow-500/20 bg-yellow-500/10 p-2 text-xs text-yellow-800 dark:text-yellow-400">
              Dropping a member creates a property return report and may send an email notification.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-800 dark:text-red-300">
              {error}
            </p>
          )}
        </div>
        <div className="mt-6 flex gap-3">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || blocked}
            className="flex-1 rounded-md bg-red-800 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Update Status'}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="btn-secondary text-theme-text-secondary flex-1 text-sm font-medium transition"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

interface MemberStatusDialogsProps {
  member: UserWithRoles;
  open: MemberStatusDialog | null;
  onClose: () => void;
  tz: string;
  /** The member's record changed; the page reads it again. */
  onChanged: () => void | Promise<void>;
  onAnonymized: () => void | Promise<void>;
}

export const MemberStatusDialogs: React.FC<MemberStatusDialogsProps> = ({
  member,
  open,
  onClose,
  tz,
  onChanged,
  onAnonymized,
}) => {
  const named = { id: member.id, name: displayNameOf(member) || member.username };
  return (
    <>
      {open === 'change' && <ChangeStatusDialog member={member} tz={tz} onClose={onClose} onChanged={onChanged} />}
      <ReactivateMemberModal
        isOpen={open === 'reactivate'}
        onClose={onClose}
        member={named}
        onReactivated={onChanged}
      />
      <AnonymizeMemberModal
        isOpen={open === 'anonymize'}
        onClose={onClose}
        member={named}
        onAnonymized={onAnonymized}
      />
    </>
  );
};
