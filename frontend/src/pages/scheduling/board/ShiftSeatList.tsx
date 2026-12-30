/**
 * One shift's crew: the seat rows and the single action beneath them.
 *
 * Shared by the desktop day panel and the phone day sheet so the two cannot
 * drift into different answers about the same shift — the phone variant only
 * changes the sizes, never the rules about which seats are open or what the
 * button does.
 */

import React from 'react';
import { ArrowLeftRight, Plus } from 'lucide-react';
import type { ShiftRecord } from '../../../modules/scheduling';
import type { SwapRequest } from '../../../types/scheduling';
import type { ShiftSeat } from '../../../modules/scheduling/utils/shiftBoard';
import {
  LEAVE_SIGNUP_NOTE,
  buildSeats,
  canTakeSeat,
  firstClaimableSeat,
  memberInitials,
  memberSignupClosedReason,
  outreachTitle,
  shiftHeading,
  shiftNoun,
  shiftStatusInfo,
  statusBadgeLabel,
} from '../../../modules/scheduling/utils/shiftBoard';
import { useSignupWindow } from '../../../modules/scheduling/hooks/useSignupWindow';
import OutreachTag from '../../../modules/scheduling/components/OutreachTag';
import { shiftSeatLabel } from '../../../modules/scheduling/utils/positionLabels';
import { formatTime } from '../../../utils/dateFormatting';
import { STATUS_STYLES } from './statusStyles';

export interface ShiftSeatListProps {
  shift: ShiftRecord;
  currentUserId: string | null | undefined;
  timezone: string;
  /** Positions the member is cleared for; empty disables claiming. */
  eligiblePositions: string[];
  /** Whether that list is an answer yet. Until it is, no reason is given. */
  eligibility?: 'known' | 'loading' | 'failed';
  onRetryEligibility?: (() => void) | undefined;
  /**
   * Why the member cannot be seated on this shift even though they are
   * cleared for it — their own leave of absence or approved time off.
   * Disables every claim and says so, rather than offering a seat the server
   * will refuse.
   */
  unavailableReason?: string | null;
  /**
   * Why accepting an offer of this seat is refused: the member's leave or
   * time off. A trade is not their own signup, so leave still blocks it.
   */
  offerBlockedReason?: string | null;
  /**
   * The member is on leave this day. On an outreach sheet, which leave does
   * not stop, a note says they can still sign up; a shift is blocked through
   * ``unavailableReason`` (owner decision 2026-12-27).
   */
  onLeave?: boolean;
  /** True while a claim or release on this shift is in flight. */
  pending?: boolean;
  /**
   * Take a specific seat. `position` is null for an unnamed open seat. On a
   * community outreach sheet `outreachRole` is the job the member picked,
   * which the server requires because every seat there has one position.
   */
  onClaim: (shift: ShiftRecord, position: string | null, outreachRole?: string | null) => void;
  onRelease: (shift: ShiftRecord, choice?: 'drop' | 'trade') => void;
  /** Phone sheet: bigger avatars, a full-bleed action at the card's edge. */
  variant?: 'panel' | 'sheet';
  /** A pending offer of this seat to the current member, if there is one. */
  offerToMe?: SwapRequest | null;
  /** A pending offer the current member made of this seat. */
  offerFromMe?: SwapRequest | null;
  onAnswerOffer?: (offer: SwapRequest, accept: boolean) => void;
  onCancelOffer?: (offer: SwapRequest) => void;
}

export const ShiftSeatList: React.FC<ShiftSeatListProps> = ({
  shift,
  currentUserId,
  timezone,
  eligiblePositions,
  eligibility = 'known',
  onRetryEligibility,
  unavailableReason = null,
  offerBlockedReason = null,
  onLeave = false,
  pending = false,
  onClaim,
  onRelease,
  variant = 'panel',
  offerToMe = null,
  offerFromMe = null,
  onAnswerOffer,
  onCancelOffer,
}) => {
  const signupWindow = useSignupWindow();
  const info = shiftStatusInfo(shift, currentUserId, new Date(), signupWindow);
  const seats = buildSeats(shift, currentUserId);
  const claimable = firstClaimableSeat(shift, eligiblePositions, currentUserId, new Date(), signupWindow);
  // The server's own answer where the detail response supplied one, so the
  // panel and the API cannot disagree about why the button is gone.
  const signupClosed = shift.signup_closed_reason ?? memberSignupClosedReason(shift, signupWindow);
  // Accepting an offer seats the member, so it is refused for either reason.
  const acceptBlocked = signupClosed ?? offerBlockedReason ?? unavailableReason;
  const isSheet = variant === 'sheet';
  const isOutreach = outreachTitle(shift) !== null;
  const noun = shiftNoun(shift);
  const seatUnavailableReason = info.isMine ? `you already hold a seat on this ${noun}` : unavailableReason;
  // With more than one job still open the member has to say which they want,
  // so the single button below gives way to the seats themselves.
  const openRoleCount = (shift.outreach_roles ?? []).filter((slot) => slot.remaining > 0).length;
  const avatar = isSheet ? 'h-6 w-6 text-[10px]' : 'h-[26px] w-[26px] text-[10px]';

  // A duty seat is claimed by position alone, exactly as before; only an
  // outreach seat carries a role for the server to check.
  const claim = (seat: ShiftSeat) => {
    if (seat.outreachRole) onClaim(shift, seat.position, seat.outreachRole);
    else onClaim(shift, seat.position);
  };

  const timeRange = shift.end_time
    ? `${formatTime(shift.start_time, timezone)} – ${formatTime(shift.end_time, timezone)}`
    : formatTime(shift.start_time, timezone);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1">
        <h4 className="text-theme-text-primary text-[15px] font-bold">{shiftHeading(shift, timezone)}</h4>
        {/* The phone sheet already carries the tag as the card's eyebrow. */}
        {isOutreach && !isSheet && <OutreachTag />}
        <span className="text-theme-text-muted font-mono text-xs">{timeRange}</span>
        <span
          className={`ml-auto rounded-full border px-2.5 py-[3px] text-[11px] font-bold ${STATUS_STYLES[info.status].chip}`}
        >
          {statusBadgeLabel(info)}
        </span>
      </div>

      <ul className="mb-3 flex flex-col gap-1.5">
        {seats.map((seat, index) => {
          const key = seat.member?.assignment_id ?? `open-${index}`;
          const named =
            seat.outreachRoleLabel ??
            (seat.position ? shiftSeatLabel({ position: seat.position, besideTrainee: seat.besideTrainee }) : null);
          const label = named ?? 'Open seat';

          if (seat.member) {
            return (
              <li
                key={key}
                className={`flex items-center gap-2 rounded-md border px-2.5 py-[7px] ${
                  seat.isMine
                    ? 'border-blue-300 bg-blue-50 dark:border-blue-500/40 dark:bg-blue-500/10'
                    : 'border-theme-surface-border bg-theme-surface'
                }`}
              >
                <span
                  className={`flex shrink-0 items-center justify-center rounded-full font-mono font-bold ${avatar} ${
                    seat.isMine ? 'bg-blue-600 text-white' : 'bg-theme-surface-hover text-theme-text-secondary'
                  }`}
                  aria-hidden="true"
                >
                  {seat.isMine ? 'YOU' : memberInitials(seat.member.user_name)}
                </span>
                <span className="text-theme-text-primary min-w-0 text-[13px] font-medium break-words">
                  {seat.isMine ? 'You' : (seat.member.user_name ?? 'Assigned member')}
                </span>
                <span className="text-theme-text-muted ml-auto shrink-0 text-[11px] font-bold tracking-[0.08em] uppercase">
                  {label}
                </span>
              </li>
            );
          }

          const takeable =
            !pending && info.isOpen && !seatUnavailableReason && canTakeSeat(seat.position, eligiblePositions);
          return (
            <li key={key}>
              <button
                type="button"
                disabled={!takeable}
                onClick={() => claim(seat)}
                className={`bg-theme-surface-secondary border-theme-input-border mobile-touch-target flex w-full items-center gap-2 rounded-md border border-dashed px-2.5 py-[7px] text-left transition-colors ${
                  takeable ? 'hover:border-red-400 hover:bg-red-50 dark:hover:bg-red-500/10' : 'cursor-default'
                }`}
                aria-label={
                  takeable
                    ? `Take the ${named ?? 'open'} seat on this ${noun}`
                    : !info.isOpen
                      ? `${named ?? 'Open'} seat — this ${noun} is closed to signups`
                      : seatUnavailableReason
                        ? `${named ?? 'Open'} seat — ${seatUnavailableReason}`
                        : `${named ?? 'Open'} seat — you are not cleared for it`
                }
                title={
                  takeable
                    ? undefined
                    : !info.isOpen
                      ? (signupClosed ?? undefined)
                      : (seatUnavailableReason ?? undefined)
                }
              >
                <span
                  className={`border-theme-input-border text-theme-text-muted flex shrink-0 items-center justify-center rounded-full border border-dashed ${avatar}`}
                  aria-hidden="true"
                >
                  <Plus className="h-3 w-3" />
                </span>
                <span className="text-theme-text-muted text-[13px]">Open seat</span>
                {named && (
                  <span className="text-theme-text-muted ml-auto shrink-0 text-[11px] font-bold tracking-[0.08em] uppercase">
                    {label}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      {offerToMe && onAnswerOffer && (
        <div className="alert-info mb-3">
          <p className="text-theme-text-primary flex items-center gap-1.5 text-sm font-bold">
            <ArrowLeftRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            {offerToMe.requesting_user_name ?? 'A member'} offered you this seat
          </p>
          <p className="text-theme-text-secondary mt-0.5 text-xs">
            They stay on the roster until you answer, so the seat is never left empty.
          </p>
          {/* Accepting an offer is bounded by the same member deadline as
              signing up — it *is* the offerer withdrawing and the accepter
              signing up — so past it the server refuses. Declining stays
              available: the offerer is owed an answer either way. */}
          {acceptBlocked && (
            <p className="text-theme-text-secondary mt-2 text-xs font-medium">
              {acceptBlocked} You can still decline so they know.
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap gap-2">
            {!acceptBlocked && (
              <button
                type="button"
                disabled={pending}
                onClick={() => onAnswerOffer(offerToMe, true)}
                className="btn-primary btn-sm rounded-lg px-3 font-semibold"
              >
                Take the {noun}
              </button>
            )}
            <button
              type="button"
              disabled={pending}
              onClick={() => onAnswerOffer(offerToMe, false)}
              className="btn-secondary btn-sm rounded-lg px-3 font-semibold"
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {offerFromMe && (
        <div className="alert-warning mb-3">
          <p className="text-theme-text-primary text-sm font-bold">
            {offerFromMe.requesting_shift_id ? 'Exchange asked of' : 'Offered to'}{' '}
            {offerFromMe.target_user_name ?? 'a member'}
          </p>
          <p className="text-theme-text-secondary mt-0.5 text-xs">
            {offerFromMe.requesting_shift_id
              ? `The ${noun} is still yours until they accept and an officer approves.`
              : `The ${noun} is still yours until they accept.`}{' '}
            Nobody else can claim the seat while the offer stands.
          </p>
          {onCancelOffer && (
            <button
              type="button"
              disabled={pending}
              onClick={() => onCancelOffer(offerFromMe)}
              className="btn-secondary btn-sm mt-2.5 rounded-lg px-3 font-semibold"
            >
              Withdraw the offer
            </button>
          )}
        </div>
      )}

      {!info.isOpen ? (
        <p className="text-theme-text-muted border-theme-surface-border rounded-lg border border-dashed px-3 py-3 text-center text-[13px]">
          {/* Cancelled and finalized are more informative than "already
              started", and they mirror the backend rule's own precedence —
              its window check defers to the mutability check for both. */}
          {info.isCancelled
            ? `This ${noun} was cancelled.`
            : shift.is_finalized
              ? `This ${noun} has been finalized.`
              : (signupClosed ?? `This ${noun} has already run.`)}
        </p>
      ) : info.isMine ? (
        // While an offer of this seat stands, the only move is the banner's
        // Withdraw. Releasing it to the open list — or offering it to somebody
        // else — would leave the first recipient holding an offer that can no
        // longer be honoured, and two members each told the seat is theirs to
        // accept.
        offerFromMe ? null : (
          <button
            type="button"
            disabled={pending}
            onClick={() => onRelease(shift)}
            className={`btn-secondary w-full justify-center rounded-lg text-sm font-bold ${
              isSheet ? 'min-h-[52px]' : 'min-h-[44px]'
            }`}
          >
            Give up this {noun}
          </button>
        )
      ) : info.capacity !== null && info.openSeats === 0 && !claimable ? (
        <p className="text-theme-text-muted border-theme-surface-border rounded-lg border border-dashed px-3 py-3 text-center text-[13px]">
          {info.shortBy > 0
            ? 'Every seat is taken, and the crew is short: a trainee is using a seat they are not cleared for.'
            : 'This crew is full. Nothing to claim here.'}
        </p>
      ) : unavailableReason ? (
        <p className="text-theme-text-muted border-theme-surface-border rounded-lg border border-dashed px-3 py-3 text-center text-[13px]">
          {unavailableReason}
        </p>
      ) : claimable && openRoleCount > 1 ? (
        <div className="space-y-2">
          {onLeave && (
            <p role="note" className="text-theme-text-secondary text-center text-[13px]">
              {LEAVE_SIGNUP_NOTE}
            </p>
          )}
          <p className="text-theme-text-muted border-theme-surface-border rounded-lg border border-dashed px-3 py-3 text-center text-[13px]">
            Choose a role above to sign up.
          </p>
        </div>
      ) : claimable ? (
        <div className="space-y-2">
          {onLeave && (
            <p role="note" className="text-theme-text-secondary text-center text-[13px]">
              {LEAVE_SIGNUP_NOTE}
            </p>
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() => claim(claimable)}
            className={`btn-primary w-full justify-center rounded-lg text-sm font-bold ${
              isSheet ? 'min-h-[52px]' : 'min-h-[44px]'
            }`}
          >
            {pending
              ? 'Working…'
              : claimable.outreachRoleLabel
                ? `Sign up as ${claimable.outreachRoleLabel}`
                : info.capacity === null
                  ? `Join this ${noun}`
                  : `Take a seat on this ${noun}`}
          </button>
        </div>
      ) : eligibility === 'loading' ? (
        <p role="status" className="text-theme-text-muted px-3 py-3 text-center text-[13px]">
          Checking which seats you can take…
        </p>
      ) : eligibility === 'failed' ? (
        <div className="alert-warning flex flex-wrap items-center justify-between gap-2 text-[13px]" role="alert">
          <p>We could not check which seats you can take.</p>
          {onRetryEligibility && (
            <button type="button" className="btn-secondary btn-sm" onClick={onRetryEligibility}>
              Try again
            </button>
          )}
        </div>
      ) : (
        // Naming the reason matters: a greyed-out button with no explanation
        // reads as a broken page rather than as a qualification the member
        // has not earned yet.
        <p className="text-theme-text-muted border-theme-surface-border rounded-lg border border-dashed px-3 py-3 text-center text-[13px]">
          {eligiblePositions.length === 0
            ? `You are not cleared for any seat on this ${noun}.`
            : 'The open seats need a qualification you do not hold yet.'}
        </p>
      )}
    </div>
  );
};

export default ShiftSeatList;
