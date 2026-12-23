/**
 * An outreach event's volunteer seats on the event page, laid out as a shift's
 * crew board is in Scheduling (owner request, 2026-11-23): one row per seat,
 * with who holds it, or "Open position" and a button to take it.
 *
 * Read from GET /events/{id}/staffing/seats, which sits under `/staffing` so
 * the API cache never holds it: it names members, and a cached copy left
 * "Sign myself up" on screen after the signup it had just recorded. The same
 * board serves members and organizers.
 *
 * Every change goes through the scheduling endpoints the crew board uses, so
 * the signup window, eligibility and role caps are enforced in one place:
 * signing up, giving your own seat up, and (with `scheduling.assign`, as on the
 * crew board, or the sheet-only `scheduling.assign_outreach`) assigning someone
 * to an open seat.
 *
 * A member holding a seat can also offer it to a named colleague (owner
 * decision, 2026-12-12), through the schedule board's own give-up flow: the
 * offer holds the seat until they accept, so it is never left empty.
 *
 * Below the seats is the waiting list (2026-12-12): who is waiting, in order,
 * and for a member with no seat, a button to wait for each role the server
 * reports as one that can be waited for. The server seats whoever has waited longest when a seat
 * frees, so nothing here decides who is next.
 */

import React, { useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { ArrowLeftRight, Clock, Loader2, UserMinus, UserPlus } from 'lucide-react';
import { eventService } from '../../services/api';
import { schedulingService } from '../../modules/scheduling/services/api';
import { useSchedulingStore } from '../../modules/scheduling/store/schedulingStore';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useAuthStore } from '../../stores/authStore';
import type { EventVolunteerSeat, EventVolunteerSeatBoard } from '../../types/event';
import { getErrorMessage } from '../../utils/errorHandling';
import { readinessTone } from '../../pages/apparatus-events/tones';
import { GiveUpShiftModal } from '../../pages/scheduling/board/GiveUpShiftModal';
import type { ShiftRecord } from '../../modules/scheduling';
import { useTimezone } from '../../hooks/useTimezone';
import { useSignupWindow } from '../../modules/scheduling/hooks/useSignupWindow';
import { memberSignupClosedReason } from '../../modules/scheduling/utils/shiftBoard';

interface VolunteerSeatBoardProps {
  eventId: string;
  /** The event has ended, so no seat is offered, given up or assigned. */
  isPast: boolean;
  /** After any change to the seats, for a parent that shows its own counts. */
  onChanged?: () => void | Promise<void>;
}

/** The inline picker for one open seat; only one is open at a time. */
const AssignSeatForm: React.FC<{
  seat: EventVolunteerSeat;
  busy: boolean;
  onAssign: (userId: string) => void;
  onCancel: () => void;
}> = ({ seat, busy, onAssign, onCancel }) => {
  const selectId = useId();
  const members = useSchedulingStore((s) => s.members);
  const membersLoaded = useSchedulingStore((s) => s.membersLoaded);
  const loadMembers = useSchedulingStore((s) => s.loadMembers);
  const [userId, setUserId] = useState('');

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  return (
    <div className="border-theme-surface-border bg-theme-surface-hover/30 flex flex-wrap items-end gap-2 rounded-lg border p-3">
      <div className="min-w-0 flex-1">
        <label htmlFor={selectId} className="form-label">
          Assign someone as {seat.label}
        </label>
        <select
          id={selectId}
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          className="form-input"
          disabled={!membersLoaded}
        >
          <option value="">{membersLoaded ? 'Choose a member' : 'Loading members…'}</option>
          {members
            .filter((m) => m.outreachEligible)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
        </select>
      </div>
      <button
        type="button"
        onClick={() => onAssign(userId)}
        disabled={busy || !userId}
        className="btn-primary inline-flex items-center gap-2"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        Assign
      </button>
      <button type="button" onClick={onCancel} className="btn-secondary">
        Cancel
      </button>
    </div>
  );
};

const VolunteerSeatBoard: React.FC<VolunteerSeatBoardProps> = ({ eventId, isPast, onChanged }) => {
  const { confirm } = useConfirm();
  // The board is always a signup sheet, so the sheet-only grant is enough.
  const canAssign = useAuthStore(
    (s) => s.checkPermission('scheduling.assign') || s.checkPermission('scheduling.assign_outreach')
  );
  const currentUserId = useAuthStore((s) => s.user?.id ?? null);
  // The offer reads the sheet as a shift and files a swap request, and those
  // two endpoints have their own grants; a seat on the sheet implies neither.
  const canOffer = useAuthStore(
    (s) =>
      s.checkPermission('scheduling.swap') &&
      (s.checkPermission('scheduling.view') || s.checkPermission('scheduling.manage'))
  );
  const signupWindow = useSignupWindow();
  const tz = useTimezone();
  // The sheet as the schedule board reads it, while the offer dialog is open.
  const [offerShift, setOfferShift] = useState<ShiftRecord | null>(null);
  const [board, setBoard] = useState<EventVolunteerSeatBoard | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The row being changed, so only that row's button spins.
  const [busyIndex, setBusyIndex] = useState<number | null>(null);
  const [assigningIndex, setAssigningIndex] = useState<number | null>(null);
  // The waiting-list button in flight: a role's value, or 'leave'.
  const [waitBusy, setWaitBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBoard(await eventService.getVolunteerSeats(eventId));
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Could not load the volunteer seats.'));
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) {
    return (
      <p className="text-sm text-red-800 dark:text-red-300" role="alert">
        {loadError}
      </p>
    );
  }
  if (!board) {
    return (
      <p className="text-theme-text-muted flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading seats…
      </p>
    );
  }

  const change = async (index: number, action: () => Promise<unknown>, done: string, failed: string) => {
    setBusyIndex(index);
    try {
      await action();
      toast.success(done);
      setAssigningIndex(null);
      await load();
      await onChanged?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, failed));
    } finally {
      setBusyIndex(null);
    }
  };

  const signUp = (index: number, seat: EventVolunteerSeat) =>
    change(
      index,
      () => schedulingService.signupForShift(board.shift_id, { outreach_role: seat.role }),
      `Signed up as ${seat.label}.`,
      'Could not sign you up.'
    );

  const giveUp = async (index: number, seat: EventVolunteerSeat) => {
    const agreed = await confirm({
      title: 'Give up your spot?',
      message: `You will no longer be signed up as ${seat.label}. The spot opens for someone else to take.`,
      confirmLabel: 'Give up my spot',
      cancelLabel: 'Keep it',
    });
    if (!agreed) return;
    await change(
      index,
      () => schedulingService.withdrawSignup(board.shift_id),
      'You have given up your spot.',
      'Could not give up your spot.'
    );
  };

  const openOffer = async (index: number) => {
    setBusyIndex(index);
    try {
      const shift = await schedulingService.getShift(board.shift_id);
      // The colleague accepts within the member signup window, as if signing
      // up themselves, so an offer made after it closes could never be taken.
      const closed = memberSignupClosedReason(shift, signupWindow);
      if (closed) {
        toast.error(`${closed} A colleague could no longer accept your spot; ask a duty officer to reassign it.`);
        return;
      }
      setOfferShift(shift);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not open the offer.'));
    } finally {
      setBusyIndex(null);
    }
  };

  const assign = (index: number, seat: EventVolunteerSeat, userId: string) =>
    change(
      index,
      () =>
        schedulingService.createAssignment(board.shift_id, {
          user_id: userId,
          position: 'volunteer',
          outreach_role: seat.role,
        }),
      `Assigned as ${seat.label}.`,
      'Could not assign them.'
    );

  const changeWaitlist = async (key: string, action: () => Promise<unknown>, done: string, failed: string) => {
    setWaitBusy(key);
    try {
      await action();
      toast.success(done);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, failed));
    } finally {
      // Re-read either way: a refusal usually means the sheet moved on (a
      // seat opened, or the member was seated), and the board should say so.
      await load();
      await onChanged?.();
      setWaitBusy(null);
    }
  };

  const joinWaitlist = (role: { role: string; label: string }) =>
    changeWaitlist(
      role.role,
      () => schedulingService.joinSheetWaitlist(board.shift_id, role.role),
      `You are on the waiting list for ${role.label}.`,
      'Could not add you to the waiting list.'
    );

  const stopWaiting = () =>
    changeWaitlist(
      'leave',
      () => schedulingService.leaveSheetWaitlist(board.shift_id),
      'You have left the waiting list.',
      'Could not take you off the waiting list.'
    );

  const waitlist = board.waitlist ?? [];
  const waitableRoles = board.waitable_roles ?? [];
  // An open seat in a role members are waiting for goes to the first in line,
  // so it is not offered for a direct signup the server would refuse.
  const promised = new Set(waitlist.map((entry) => entry.role));
  const myWait = waitlist.find((entry) => entry.is_me);
  // Place in line among those waiting for the same role, which is the line
  // that decides who is seated.
  const myPlace = myWait
    ? waitlist.filter((entry) => entry.role === myWait.role).findIndex((entry) => entry.is_me) + 1
    : 0;
  const canWait = !board.signed_up && !isPast && !myWait && waitableRoles.length > 0;

  const filled = board.seats.filter((seat) => seat.member_name).length;
  const open = board.seats.length - filled;
  // Essential seats decide whether the day is staffed (owner decision,
  // 2026-11-23); the count only splits out when some seats are optional.
  const essential = board.seats.filter((seat) => seat.essential !== false);
  const essentialFilled = essential.filter((seat) => seat.member_name).length;
  const splitsOut = essential.length > 0 && essential.length < board.seats.length;
  const signupClosed = board.signup_closed_reason ?? null;
  const canSignUp = !board.signed_up && !isPast && !signupClosed;

  return (
    <div className="space-y-2">
      <p className="text-theme-text-secondary flex justify-between gap-3 text-sm">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${readinessTone(
            essentialFilled,
            essential.length,
            filled,
            board.seats.length
          )}`}
        >
          {splitsOut ? `Essential ${essentialFilled}/${essential.length} · ` : ''}
          {filled} of {board.seats.length} signed up
        </span>
        {open > 0 && <span className="font-medium text-amber-800 dark:text-amber-300">{open} open</span>}
      </p>
      <ul className="space-y-2">
        {board.seats.map((seat, index) => (
          // Seats carry no id of their own; their order is the server's.
          <li key={`${seat.role}-${index}`} className="space-y-2">
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 sm:p-3 ${
                seat.member_name
                  ? seat.is_me
                    ? 'border-violet-500/30 bg-violet-500/5'
                    : 'border-theme-surface-border bg-theme-surface-hover/30'
                  : 'border-theme-surface-border bg-theme-surface-hover/10 border-dashed'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                {seat.member_name ? (
                  <>
                    <div
                      className="bg-theme-surface-hover text-theme-text-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-medium"
                      aria-hidden="true"
                    >
                      {seat.member_name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      {/* Wraps rather than truncates: beside Give up and Offer on a
                          phone, an ellipsis swallowed the "(You)" that says
                          whose seat this is. */}
                      <p className="text-theme-text-primary text-sm font-medium wrap-break-word">
                        {seat.member_name}
                        {seat.is_me && <span className="ml-1 text-xs text-violet-700 dark:text-violet-300">(You)</span>}
                      </p>
                      <p className="text-theme-text-muted text-xs">
                        {seat.label}
                        {seat.essential === false && ' (optional)'}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className="border-theme-surface-border flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-dashed"
                      aria-hidden="true"
                    >
                      <UserPlus className="text-theme-text-muted h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-theme-text-muted text-sm">{seat.label}</p>
                      <p className="text-theme-text-muted text-xs">
                        {seat.essential === false ? 'Optional position' : 'Open position'}
                      </p>
                    </div>
                  </>
                )}
              </div>
              {!isPast && (
                <div className="flex shrink-0 items-center gap-1.5">
                  {seat.is_me && (
                    <button
                      type="button"
                      onClick={() => void giveUp(index, seat)}
                      disabled={busyIndex !== null}
                      aria-label={`Give up my spot as ${seat.label}`}
                      className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 sm:px-3"
                    >
                      {busyIndex === index ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserMinus className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span className="hidden sm:inline">Give up my spot</span>
                      <span className="sm:hidden">Give up</span>
                    </button>
                  )}
                  {seat.is_me && canOffer && (
                    <button
                      type="button"
                      onClick={() => void openOffer(index)}
                      disabled={busyIndex !== null}
                      aria-label={`Offer my spot as ${seat.label} to someone`}
                      className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 sm:px-3"
                    >
                      <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
                      <span className="hidden sm:inline">Offer to someone…</span>
                      <span className="sm:hidden">Offer</span>
                    </button>
                  )}
                  {!seat.member_name && canAssign && assigningIndex !== index && (
                    <button
                      type="button"
                      onClick={() => setAssigningIndex(index)}
                      disabled={busyIndex !== null}
                      aria-label={`Assign someone as ${seat.label}`}
                      className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg border border-violet-500/30 px-2.5 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-500/10 disabled:opacity-50 sm:px-3 dark:text-violet-300"
                    >
                      <UserPlus className="h-3 w-3" aria-hidden="true" />
                      <span className="hidden sm:inline">Assign someone</span>
                      <span className="sm:hidden">Assign</span>
                    </button>
                  )}
                  {!seat.member_name && canSignUp && !promised.has(seat.role) && (
                    <button
                      type="button"
                      onClick={() => void signUp(index, seat)}
                      disabled={busyIndex !== null}
                      aria-label={`Sign myself up as ${seat.label}`}
                      className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg bg-violet-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-violet-800 disabled:opacity-50 sm:px-3"
                    >
                      {busyIndex === index ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserPlus className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span className="hidden sm:inline">Sign myself up</span>
                      <span className="sm:hidden">Sign up</span>
                    </button>
                  )}
                </div>
              )}
            </div>
            {assigningIndex === index && !isPast && (
              <AssignSeatForm
                seat={seat}
                busy={busyIndex === index}
                onAssign={(userId) => void assign(index, seat, userId)}
                onCancel={() => setAssigningIndex(null)}
              />
            )}
          </li>
        ))}
      </ul>
      {signupClosed && !isPast && !board.signed_up && open > 0 && (
        <p className="text-theme-text-muted text-sm">{signupClosed}</p>
      )}
      {(waitlist.length > 0 || canWait) && (
        <div className="border-theme-surface-border space-y-2 rounded-lg border p-3">
          <h4 className="text-theme-text-primary flex items-center gap-2 text-sm font-semibold">
            <Clock className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
            Waiting list
          </h4>
          {waitlist.length > 0 ? (
            <ol className="text-theme-text-secondary list-decimal space-y-1 pl-5 text-sm">
              {waitlist.map((entry, index) => (
                // Entries carry no id of their own; their order is the server's.
                <li key={`${entry.role}-${index}`} className="min-w-0 break-words">
                  {entry.member_name}
                  {entry.is_me && <span className="ml-1 text-xs text-violet-700 dark:text-violet-300">(You)</span>}
                  <span className="text-theme-text-muted"> · {entry.label}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-theme-text-muted text-sm">Nobody is waiting yet.</p>
          )}
          {myWait && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-theme-text-secondary min-w-0 text-sm">
                You are number {myPlace} in line for {myWait.label}. You will be signed up and told as soon as a seat
                opens.
              </p>
              {!isPast && (
                <button
                  type="button"
                  onClick={() => void stopWaiting()}
                  disabled={waitBusy !== null}
                  className="btn-secondary touch:min-h-11 inline-flex items-center gap-2 text-xs"
                >
                  {waitBusy === 'leave' && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                  Leave the waiting list
                </button>
              )}
            </div>
          )}
          {canWait && (
            <div className="space-y-2">
              <p className="text-theme-text-secondary text-sm">
                Every seat in {waitableRoles.length === 1 ? 'this role' : 'these roles'} is taken or promised to someone
                waiting. Join the waiting list and you will be signed up automatically if a seat opens.
              </p>
              <div className="flex flex-wrap gap-2">
                {waitableRoles.map((role) => (
                  <button
                    key={role.role}
                    type="button"
                    onClick={() => void joinWaitlist(role)}
                    disabled={waitBusy !== null || busyIndex !== null}
                    className="touch:min-h-11 inline-flex items-center gap-1 rounded-lg border border-violet-500/30 px-2.5 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-500/10 disabled:opacity-50 sm:px-3 dark:text-violet-300"
                  >
                    {waitBusy === role.role ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Clock className="h-3 w-3" aria-hidden="true" />
                    )}
                    Wait for {role.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {board.signed_up && (
        <p className="text-theme-text-secondary text-sm">
          You are signed up{board.my_role_label ? ` as ${board.my_role_label}` : ''}. You can give your spot up above,
          or from{' '}
          <Link to="/scheduling?tab=my-shifts" className="font-medium text-blue-700 underline dark:text-blue-400">
            My Shifts
          </Link>
          .
        </p>
      )}
      {offerShift && (
        <GiveUpShiftModal
          shift={offerShift}
          initialChoice="trade"
          currentUserId={currentUserId}
          timezone={tz}
          onClose={() => setOfferShift(null)}
          onChanged={() => {
            void load();
            void onChanged?.();
          }}
        />
      )}
    </div>
  );
};

export default VolunteerSeatBoard;
