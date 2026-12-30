/**
 * The right-hand column of the board: your next shift, then the selected day.
 *
 * Everything it renders comes from the month fetch the calendar already made,
 * so selecting a day never waits on the network — the panel updates in place
 * as fast as the click lands.
 */

import React from 'react';
import { ArrowLeftRight, CalendarDays, Info, Repeat } from 'lucide-react';
import type { ShiftRecord } from '../../../modules/scheduling';
import type { CalendarOutreachItem } from '../../../types/apparatusEvent';
import OutreachDayCard from './OutreachDayCard';
import ApparatusUnavailableNotice from '../../../modules/scheduling/components/ApparatusUnavailableNotice';
import type { SwapRequest } from '../../../types/scheduling';
import {
  isShiftClaimable,
  shiftHeading,
  shiftNoun,
  shiftNounTitle,
  shiftPeriodLetter,
  toDateKey,
} from '../../../modules/scheduling/utils/shiftBoard';
import { useSignupWindow } from '../../../modules/scheduling/hooks/useSignupWindow';
import { formatCalendarDate, formatTime } from '../../../utils/dateFormatting';
import ShiftSeatList from './ShiftSeatList';

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface DayDetailPanelProps {
  selectedDate: Date;
  shifts: ShiftRecord[];
  /** The day's apparatus outreach, shown apart from its shifts. */
  outreach?: CalendarOutreachItem[] | undefined;
  nextShift: ShiftRecord | null;
  currentUserId: string | null | undefined;
  timezone: string;
  eligibleByShift: Record<string, string[]>;
  /** The seat lookup for a shift missing from `eligibleByShift` failed. */
  eligibilityFailed?: boolean;
  onRetryEligibility?: () => void;
  /** Why the member cannot take a seat on a shift, keyed by shift; absent when they can. */
  unavailableByShift?: Record<string, string>;
  /** Shifts where accepting a trade offer is refused: leave or time off. */
  offerBlockedByShift?: Record<string, string>;
  /** Days the member is on leave: a note on an outreach sheet, which stays open (2026-12-27). */
  onLeaveByShift?: Record<string, boolean>;
  pendingShiftId: string | null;
  onClaim: (shift: ShiftRecord, position: string | null, outreachRole?: string | null) => void;
  onRelease: (shift: ShiftRecord, choice?: 'drop' | 'trade') => void;
  onOpenStanding: (shift: ShiftRecord) => void;
  /** Pending offers on the day's shifts, keyed by shift id. */
  offersToMe: Record<string, SwapRequest>;
  offersFromMe: Record<string, SwapRequest>;
  onAnswerOffer: (offer: SwapRequest, accept: boolean) => void;
  onCancelOffer: (offer: SwapRequest) => void;
  /**
   * Open the full shift detail panel. The board's own actions cover claiming
   * and giving up a seat; everything else an officer does to a shift — editing
   * it, managing attendance, finalizing it — lives in that panel, and without
   * a way in from the calendar a fully staffed shift the officer is not on
   * becomes unreachable.
   */
  onViewShift?: ((shift: ShiftRecord) => void) | undefined;
}

const shiftLocation = (shift: ShiftRecord | null | undefined): string => {
  if (!shift) return '';
  const unit = shift.apparatus_unit_number ?? shift.apparatus_name;
  return unit ? `${unit}` : '';
};

export const DayDetailPanel: React.FC<DayDetailPanelProps> = ({
  selectedDate,
  shifts,
  outreach = [],
  nextShift,
  currentUserId,
  timezone,
  eligibleByShift,
  eligibilityFailed = false,
  onRetryEligibility,
  unavailableByShift = {},
  offerBlockedByShift = {},
  onLeaveByShift = {},
  pendingShiftId,
  onClaim,
  onRelease,
  onOpenStanding,
  offersToMe,
  offersFromMe,
  onAnswerOffer,
  onCancelOffer,
  onViewShift,
}) => {
  const signupWindow = useSignupWindow();
  // A calendar day belongs to no timezone: pushing one through a
  // timezone-aware formatter renders "Aug 26" as "Aug 25" for any viewer west
  // of the department, so the panel and the cell that opened it disagree.
  const heading = formatCalendarDate(toDateKey(selectedDate), {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const weekdayName = WEEKDAY_NAMES[selectedDate.getDay()] ?? '';
  const units = Array.from(new Set(shifts.map(shiftLocation).filter(Boolean)));

  return (
    <div className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
      {nextShift && (
        <section className="card shrink-0 border-l-4 border-l-blue-600 p-4 dark:border-l-blue-400">
          <p className="text-theme-text-muted text-[10px] font-bold tracking-[0.12em] uppercase">
            Your next {shiftNoun(nextShift)}
          </p>
          <p className="text-theme-text-primary mt-1 text-base font-bold">
            {formatCalendarDate(nextShift.shift_date, { weekday: 'short', month: 'short', day: 'numeric' })}
            {' · '}
            <span className="font-mono">
              {formatTime(nextShift.start_time, timezone)}
              {nextShift.end_time ? `–${formatTime(nextShift.end_time, timezone)}` : ''}
            </span>
          </p>
          <p className="text-theme-text-secondary mt-0.5 flex items-center gap-1.5 text-[13px]">
            {nextShift.apparatus_unavailable && (
              <ApparatusUnavailableNotice
                unitLabel={shiftLocation(nextShift) || 'This apparatus'}
                unavailable={nextShift.apparatus_unavailable}
                compact
              />
            )}
            {[shiftLocation(nextShift), shiftHeading(nextShift, timezone)].filter(Boolean).join(' · ')}
          </p>
          {/* Both actions disappear while an offer of this seat stands: a
              second release or a second offer would strand the first
              recipient with an offer that can no longer be honoured. The
              day panel below carries the Withdraw button. */}
          {offersFromMe[nextShift.id] ? (
            <p className="text-theme-text-secondary mt-3 text-[13px]">
              Offered to {offersFromMe[nextShift.id]?.target_user_name ?? 'a member'} — still yours until they accept.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onRelease(nextShift)}
                className="btn-secondary min-h-[36px] justify-center rounded-lg px-2 text-sm"
              >
                Give up {shiftNoun(nextShift)}
              </button>
              <button
                type="button"
                onClick={() => onRelease(nextShift, 'trade')}
                className="btn-secondary inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-2 text-sm"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                Offer trade
              </button>
            </div>
          )}
        </section>
      )}

      <OutreachDayCard items={outreach} timezone={timezone} />

      <section className="card shrink-0 overflow-hidden">
        <header className="border-theme-surface-border border-b px-4 py-3.5">
          <h3 className="text-theme-text-primary text-lg font-bold">{heading}</h3>
          <p className="text-theme-text-secondary text-[13px]">
            {shifts.length === 0
              ? 'No shifts scheduled'
              : [
                  `${shifts.length} shift${shifts.length === 1 ? '' : 's'}`,
                  ...(units.length > 0 ? [units.join(' · ')] : []),
                ].join(' · ')}
          </p>
        </header>

        {shifts.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <CalendarDays className="text-theme-text-muted mx-auto mb-2 h-8 w-8" aria-hidden="true" />
            <p className="text-theme-text-muted text-sm">Nothing on the roster for this day.</p>
          </div>
        ) : (
          shifts.map((shift) => {
            const isNight = shiftPeriodLetter(shift, timezone) === 'N';
            return (
              <div key={shift.id} className="border-theme-surface-border border-b px-4 py-3.5 last:border-b-0">
                {shift.apparatus_unavailable && (
                  <div className="mb-2.5">
                    <ApparatusUnavailableNotice
                      unitLabel={shiftLocation(shift) || 'This apparatus'}
                      unavailable={shift.apparatus_unavailable}
                    />
                  </div>
                )}
                <ShiftSeatList
                  shift={shift}
                  currentUserId={currentUserId}
                  timezone={timezone}
                  eligiblePositions={eligibleByShift[shift.id] ?? []}
                  eligibility={eligibleByShift[shift.id] ? 'known' : eligibilityFailed ? 'failed' : 'loading'}
                  onRetryEligibility={onRetryEligibility}
                  unavailableReason={unavailableByShift[shift.id] ?? null}
                  offerBlockedReason={offerBlockedByShift[shift.id] ?? null}
                  onLeave={onLeaveByShift[shift.id] ?? false}
                  pending={pendingShiftId === shift.id}
                  onClaim={onClaim}
                  onRelease={onRelease}
                  offerToMe={offersToMe[shift.id] ?? null}
                  offerFromMe={offersFromMe[shift.id] ?? null}
                  onAnswerOffer={onAnswerOffer}
                  onCancelOffer={onCancelOffer}
                />
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                  {/* The shortcut into a standing series. It opens the editor
                      rather than committing on a checkbox: the number of dates
                      a member is signing up for is the one fact they need to
                      see before agreeing to it. Hidden on a shift nobody can
                      sign up for, where it would only lead to an empty
                      preview. */}
                  {isShiftClaimable(shift, signupWindow) && (
                    <button
                      type="button"
                      onClick={() => onOpenStanding(shift)}
                      className="text-theme-text-secondary mobile-touch-target inline-flex items-center gap-1.5 text-xs hover:text-red-600 hover:underline dark:hover:text-red-400"
                    >
                      <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                      Make this every {weekdayName} {isNight ? 'night' : 'day'}…
                    </button>
                  )}
                  {onViewShift && (
                    <button
                      type="button"
                      onClick={() => onViewShift(shift)}
                      className="text-theme-text-secondary mobile-touch-target inline-flex items-center gap-1.5 text-xs hover:text-red-600 hover:underline dark:hover:text-red-400"
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      {shiftNounTitle(shift)} details
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
};

export default DayDetailPanel;
