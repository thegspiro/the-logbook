/**
 * One past meeting's roll, ready to confirm.
 *
 * Ticks start from what the import found, so agreeing with it is one press.
 * Everyone neither ticked nor excused is recorded absent, which the running
 * tally beside the buttons says before anything is saved.
 */

import React, { useId, useMemo, useState } from 'react';
import { useAuthStore } from '../../../../stores/authStore';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { useLeaveGuard } from '../../../../hooks/useLeaveGuard';
import { useUnsavedChanges } from '../../../../hooks/useUnsavedChanges';
import { FIELD_ERROR_CLASS } from '../../../../components/ux/FormField';
import type {
  NameCandidate,
  PastMeetingConfirm,
  PastMeetingDetail,
  PastMeetingMember,
} from '../../../../types/pastMeeting';
import { formatNumber } from '../../../../utils/dateFormatting';
import { PasteNames } from './PasteNames';

/** Backend limits on `PastMeetingExcusal.reason`. */
const REASON_MIN = 5;
const REASON_MAX = 500;

interface AttendanceEditorProps {
  /** Render with `key={meeting.id}`: the roll is seeded once per meeting. */
  meeting: PastMeetingDetail;
  busy: boolean;
  error: string | null;
  onConfirm: (roll: PastMeetingConfirm, next: boolean) => void;
  onDismiss: () => void;
  /** Another meeting is waiting after this one. */
  hasNext: boolean;
  children?: React.ReactNode;
}

interface Roll {
  present: ReadonlySet<string>;
  /** Reasons typed here, by member. An approved request's is not among them. */
  excused: ReadonlyMap<string, string>;
}

const rollOf = (members: PastMeetingMember[]): Roll => ({
  present: new Set(members.filter((m) => m.present).map((m) => m.user_id)),
  excused: new Map(
    members
      .filter((m) => m.excused && !m.excused_by_request)
      .map((m): [string, string] => [m.user_id, m.excused_reason ?? ''])
  ),
});

const sameRoll = (a: Roll, b: Roll): boolean =>
  a.present.size === b.present.size &&
  a.excused.size === b.excused.size &&
  [...a.present].every((id) => b.present.has(id)) &&
  [...a.excused].every(([id, reason]) => b.excused.get(id) === reason);

export const AttendanceEditor: React.FC<AttendanceEditorProps> = ({
  meeting,
  busy,
  error,
  onConfirm,
  onDismiss,
  hasNext,
  children,
}) => {
  const id = useId();
  const { confirm } = useConfirm();
  const { user } = useAuthStore();
  const ownId = user?.id;
  const saved = useMemo(() => rollOf(meeting.members), [meeting.members]);
  const [roll, setRoll] = useState<Roll>(saved);
  const [search, setSearch] = useState('');
  const [checkReasons, setCheckReasons] = useState(false);

  const dirty = !sameRoll(roll, saved);
  useUnsavedChanges({ hasChanges: dirty });
  const leaveGuard = useLeaveGuard(dirty);

  const setPresent = (userIds: string[], present: boolean) =>
    setRoll((current) => {
      const ticked = new Set(current.present);
      const excused = new Map(current.excused);
      for (const userId of userIds) {
        if (present) {
          ticked.add(userId);
          excused.delete(userId);
        } else {
          ticked.delete(userId);
        }
      }
      return { present: ticked, excused };
    });

  const setReason = (userId: string, reason: string | null) =>
    setRoll((current) => {
      const excused = new Map(current.excused);
      if (reason === null) excused.delete(userId);
      else excused.set(userId, reason);
      return { ...current, excused };
    });

  const tooShort = (userId: string): boolean => (roll.excused.get(userId) ?? '').trim().length < REASON_MIN;
  const reasonId = (userId: string) => `${id}-reason-${userId}`;

  const excusedByRequest = meeting.members.filter((m) => m.excused_by_request && !roll.present.has(m.user_id)).length;
  const presentCount = roll.present.size;
  const excusedCount = roll.excused.size + excusedByRequest;
  const absentCount = meeting.members.filter(
    (m) => !m.joined_after && !roll.present.has(m.user_id) && !roll.excused.has(m.user_id) && !m.excused_by_request
  ).length;

  const submit = async (next: boolean) => {
    const missing = meeting.members.find((m) => roll.excused.has(m.user_id) && tooShort(m.user_id));
    if (missing) {
      setCheckReasons(true);
      setSearch('');
      // After the render that brings a row hidden by the search back.
      window.setTimeout(() => document.getElementById(reasonId(missing.user_id))?.focus(), 0);
      return;
    }
    if (
      presentCount === 0 &&
      !(await confirm({
        title: 'Confirm with nobody present?',
        message: 'No member is ticked, so this meeting will count as missed for everyone not excused.',
        confirmLabel: 'Confirm nobody present',
        cancelLabel: 'Keep checking',
        variant: 'warning',
      }))
    ) {
      return;
    }
    onConfirm(
      {
        present_user_ids: [...roll.present],
        excused: [...roll.excused].map(([user_id, reason]) => ({ user_id, reason: reason.trim() })),
      },
      next
    );
  };

  const wanted = search.trim().toLowerCase();
  const shown = meeting.members.filter((m) => !wanted || m.name.toLowerCase().includes(wanted));
  const onRoll = shown.filter((m) => !m.joined_after);
  const joinedAfter = shown.filter((m) => m.joined_after);

  const row = (member: PastMeetingMember) => {
    const uid = member.user_id;
    const present = roll.present.has(uid);
    const reason = roll.excused.get(uid);
    const invalid = checkReasons && reason !== undefined && tooShort(uid);
    // The office that approves excusals is the only one that may excuse itself.
    const mayExcuse = !member.excused_by_request && (uid !== ownId || meeting.may_excuse_self);
    return (
      <li key={uid} className="border-theme-surface-border border-b py-1">
        <div className="flex items-center gap-2">
          <label className="text-theme-text-primary touch-target-phone flex min-w-0 flex-1 items-center justify-start gap-3 py-1 text-sm">
            <input
              type="checkbox"
              className="form-checkbox shrink-0"
              checked={present}
              disabled={busy}
              onChange={(e) => setPresent([uid], e.target.checked)}
            />
            <span className="min-w-0 break-words">
              {member.name}
              {uid === ownId && ' (you)'}
            </span>
          </label>
          {!present && reason === undefined && mayExcuse && (
            <button
              type="button"
              className="text-theme-text-primary touch-target-phone px-2 text-sm underline"
              disabled={busy}
              aria-label={`Excuse ${member.name}`}
              onClick={() => setReason(uid, '')}
            >
              Excuse
            </button>
          )}
        </div>
        {!present && member.excused_by_request && (
          <p className="text-theme-text-secondary pb-2 text-sm">Excused by an approved request</p>
        )}
        {reason !== undefined && (
          <div className="pb-2">
            <label htmlFor={reasonId(uid)} className="form-label">
              Why {member.name} was excused
            </label>
            <div className="flex items-start gap-2">
              <input
                id={reasonId(uid)}
                className="form-input"
                value={reason}
                maxLength={REASON_MAX}
                disabled={busy}
                aria-required
                aria-invalid={invalid ? true : undefined}
                aria-describedby={invalid ? `${reasonId(uid)}-error` : undefined}
                onChange={(e) => setReason(uid, e.target.value)}
              />
              <button
                type="button"
                className="btn-secondary shrink-0"
                disabled={busy}
                aria-label={`Do not excuse ${member.name}`}
                onClick={() => setReason(uid, null)}
              >
                Undo
              </button>
            </div>
            {invalid && (
              <p id={`${reasonId(uid)}-error`} className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
                Enter a reason of at least {REASON_MIN} characters.
              </p>
            )}
          </div>
        )}
      </li>
    );
  };

  const listClass = 'grid grid-cols-1 gap-x-6 md:grid-cols-2 xl:grid-cols-3';
  const presentNames = new Map(
    meeting.members.filter((m) => roll.present.has(m.user_id)).map((m): [string, string] => [m.user_id, m.name])
  );

  return (
    <div className="space-y-4" onClickCapture={leaveGuard}>
      {children}
      <PasteNames
        meetingId={meeting.id}
        present={presentNames}
        disabled={busy}
        onPresent={(members: NameCandidate[]) =>
          setPresent(
            members.map((m) => m.user_id),
            true
          )
        }
      />

      <section className="card p-4" aria-labelledby={`${id}-roll`}>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 id={`${id}-roll`} className="text-theme-text-primary text-base font-semibold">
              Who was there
            </h3>
            <p className="text-theme-text-secondary text-sm">Tick everyone present. Anyone left unticked is absent.</p>
          </div>
          <div className="w-full sm:w-64">
            <label htmlFor={`${id}-search`} className="form-label">
              Find a member
            </label>
            <input
              id={`${id}-search`}
              type="search"
              className="form-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        {shown.length === 0 && <p className="text-theme-text-secondary text-sm">No member matches that name.</p>}
        <ul className={listClass} aria-label="Members">
          {onRoll.map(row)}
        </ul>
        {joinedAfter.length > 0 && (
          <>
            <h4 className="text-theme-text-primary mt-4 text-sm font-semibold">Joined after this meeting</h4>
            <p className="text-theme-text-secondary text-sm">
              Left off the record unless you tick them. If the minutes name one, their join date may be wrong.
            </p>
            <ul className={listClass} aria-label="Members who joined after this meeting">
              {joinedAfter.map(row)}
            </ul>
          </>
        )}
      </section>

      <div className="bg-theme-surface-modal border-theme-surface-border action-bar-safe sticky bottom-0 z-20 space-y-2 rounded-t-lg border px-4">
        {error && (
          <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-theme-text-primary mr-auto text-sm" aria-live="polite">
            {formatNumber(presentCount)} present, {formatNumber(excusedCount)} excused, {formatNumber(absentCount)}{' '}
            absent
          </p>
          <button type="button" className="btn-secondary" disabled={busy} onClick={onDismiss}>
            Not a meeting
          </button>
          <button
            type="button"
            className={hasNext ? 'btn-secondary' : 'btn-primary'}
            disabled={busy}
            onClick={() => void submit(false)}
          >
            Confirm
          </button>
          {hasNext && (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void submit(true)}>
              Confirm and next
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default AttendanceEditor;
