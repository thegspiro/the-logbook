/**
 * Open Shifts Tab
 *
 * Browse upcoming shifts with unfilled positions and sign up for them.
 * Members can see available positions and volunteer for shifts they're qualified for.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { DialogPanel } from '../../components/ux/DialogPanel';
import { Clock, Users, UserPlus, Truck, Loader2, CalendarDays, Filter, Check, MapPin } from 'lucide-react';
import toast from 'react-hot-toast';
import { schedulingService } from '../../modules/scheduling/services/api';
import type { ShiftRecord } from '../../modules/scheduling/services/api';
import { useAuthStore } from '../../stores/authStore';
import { useTimezone } from '../../hooks/useTimezone';
import { formatCalendarDate, formatTime, getTodayLocalDate } from '../../utils/dateFormatting';
import { getErrorMessage, toAppError } from '../../utils/errorHandling';
import { roleOpenings } from '../../utils/outreachRoles';
import { positionLabel } from '../../modules/scheduling/utils/positionLabels';
import { useEligiblePositions } from '../../hooks/useEligiblePositions';
import { HELD_FOR_LINE_NOTE } from '../../modules/scheduling/components/OutreachRoleSignup';
import OutreachTag from '../../modules/scheduling/components/OutreachTag';
import {
  outreachTitle,
  shiftEndInstant,
  shiftNoun,
  shiftNounTitle,
  signupClosedReason,
} from '../../modules/scheduling/utils/shiftBoard';
import { FilteredToChip } from '../../modules/scheduling/components/FilteredToChip';
import { useStaffingTileFilter } from '../../modules/scheduling/hooks/useStaffingTileFilter';
import { staffingTileParams, staffingTileLastDay } from '../../modules/scheduling/utils/staffingTileFilter';
import { useSignupWindow } from '../../modules/scheduling/hooks/useSignupWindow';
import ApparatusUnavailableNotice from '../../modules/scheduling/components/ApparatusUnavailableNotice';

interface OpenShiftsTabProps {
  onViewShift?: (shift: ShiftRecord) => void;
  /** Bumped by the page when the shift panel changes a shift, so this list re-reads. */
  refreshKey?: number;
}

export const OpenShiftsTab: React.FC<OpenShiftsTabProps> = ({ onViewShift, refreshKey = 0 }) => {
  const { user, checkPermission } = useAuthStore();
  const canManage = checkPermission('scheduling.manage');
  // scheduling.manage does not imply scheduling.assign: the assignment
  // fallback below would only earn a manage-only officer a second 403.
  const canAssign = checkPermission('scheduling.assign');
  // The outreach manager's grant: it seats members on a community outreach
  // signup sheet and on no other shift, so it is asked per shift.
  const canAssignSheets = checkPermission('scheduling.assign_outreach');
  const canAssignOn = useCallback(
    (shift: ShiftRecord | undefined): boolean => canAssign || (canAssignSheets && shift?.is_outreach === true),
    [canAssign, canAssignSheets]
  );
  const tz = useTimezone();
  const signupWindow = useSignupWindow();
  const { filter: tileFilter, clear: clearTileFilter } = useStaffingTileFilter();

  // A scheduling admin is never bounded by the signup window — that is the
  // records path — so `signupClosedReason` alone left a live Sign Up button on
  // a shift that had already run, for exactly the viewer whose fallback
  // (`createAssignment`) the server accepts. This board offers seats to fill;
  // once a shift is over there is nothing left to fill, for anyone. The server
  // stops listing ended shifts too; this covers a board left open past the end.
  const boardClosedReason = useCallback(
    (shift: ShiftRecord): string | null => {
      const end = shiftEndInstant(shift, signupWindow);
      if (end !== null && end <= Date.now()) return 'This shift has already run.';
      // The window is actor-relative, and this screen has a `createAssignment`
      // fallback for anyone who can seat crew — so gating the *action* on the
      // member cutoff would block an officer inside the grace period, and a
      // scheduling admin always, on a path the server accepts.
      return signupClosedReason(shift, signupWindow, { canAssign: canAssignOn(shift), canManage });
    },
    [signupWindow, canAssignOn, canManage]
  );

  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const loadSeq = useRef(0);
  const [dateFilter, setDateFilter] = useState('');
  const [signupShiftId, setSignupShiftId] = useState<string | null>(null);
  const [signupPosition, setSignupPosition] = useState('');
  const [signupRole, setSignupRole] = useState('');
  const [signingUp, setSigningUp] = useState(false);

  const signupShift = shifts.find((s) => s.id === signupShiftId);
  // An outreach signup sheet asks what job you will do, not which seat you
  // will ride. Only roles with a seat left are offered.
  // A role with a line holds its open seats for that line, and the server
  // refuses a direct signup for it, so it is not offered.
  const sheetRoles = signupShift?.outreach_roles ?? [];
  const openRoles = sheetRoles.filter((r) => r.remaining > 0 && !(r.waiting ?? 0));
  const isOutreachSignup = Boolean(signupShift?.is_outreach) && openRoles.length > 0;
  const heldForLine =
    Boolean(signupShift?.is_outreach) &&
    openRoles.length === 0 &&
    sheetRoles.some((r) => r.remaining > 0 && (r.waiting ?? 0) > 0);

  // Fetch eligible positions for the currently selected shift
  // `openPositions` and not `positions`: a seat someone already holds is one
  // the server refuses, and offering it produced a signup error describing a
  // race that had not happened. `positions` is still read, to tell a member who
  // is not cleared for this shift apart from one whose seats are simply taken.
  const {
    positions: eligiblePositions,
    openPositions: claimablePositions,
    isExcluded,
    loading: eligibilityLoading,
  } = useEligiblePositions(signupShiftId ?? undefined);
  const seatsAllTaken = !isExcluded && eligiblePositions.length > 0 && claimablePositions.length === 0;

  useEffect(() => {
    if (!signupShiftId) {
      setSignupPosition('');
      setSignupRole('');
      return;
    }

    if (!eligibilityLoading) {
      setSignupPosition((current) => (claimablePositions.includes(current) ? current : (claimablePositions[0] ?? '')));
    }
  }, [signupShiftId, claimablePositions, eligibilityLoading]);

  useEffect(() => {
    setSignupRole((current) => (openRoles.some((r) => r.role === current) ? current : (openRoles[0]?.role ?? '')));
    // openRoles is derived from the selected shift each render; keying the
    // effect on the shift (not the array identity) avoids resetting the
    // member's choice on every re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signupShiftId, signupShift?.outreach_roles]);

  const closeSignupModal = () => {
    setSignupShiftId(null);
    setSignupPosition('');
    setSignupRole('');
  };

  const loadShifts = useCallback(async () => {
    // Typing a year into the date box fires a load per keystroke; only the
    // newest may paint the list, or an earlier date's shifts can win.
    loadSeq.current += 1;
    const ticket = loadSeq.current;
    setLoading(true);
    try {
      // No fallback to the plain shifts list. This tab used to swap one in
      // whenever /shifts/open failed, and that list is filtered by neither
      // open seats nor the member's positions — so a failure quietly repainted
      // the board with fully-staffed shifts, which is the very thing a member
      // then gets refused for signing up to. An empty board with an error is
      // honest; a full one that lies is not.
      const today = getTodayLocalDate(tz);
      const lastDay = staffingTileLastDay(tileFilter, today);
      // A From date past the filtered window leaves nothing to ask for, and
      // the server refuses a range that ends before it starts.
      const data =
        lastDay && dateFilter > lastDay
          ? []
          : await schedulingService.getOpenShifts({
              start_date: dateFilter || undefined,
              ...(lastDay ? { end_date: lastDay } : {}),
              ...staffingTileParams(tileFilter),
            });
      if (ticket !== loadSeq.current) return;
      setShifts(data);
      setLoadFailed(false);
    } catch (err) {
      if (ticket !== loadSeq.current) return;
      setShifts([]);
      setLoadFailed(true);
      toast.error(getErrorMessage(err, 'Failed to load shifts'));
    } finally {
      if (ticket === loadSeq.current) setLoading(false);
    }
  }, [dateFilter, tileFilter, tz]);

  useEffect(() => {
    void loadShifts();
  }, [loadShifts, refreshKey]);

  const surfaceWarnings = (res: { evoc_warnings?: { message: string }[]; overtime_warnings?: string[] }) => {
    const messages = [...(res.evoc_warnings ?? []).map((w) => w.message), ...(res.overtime_warnings ?? [])];
    if (messages.length > 0) toast(messages.join(' '), { icon: '⚠️' });
  };

  const handleSignup = async (shiftId: string) => {
    const target = shifts.find((s) => s.id === shiftId);
    const closed = target ? boardClosedReason(target) : null;
    if (closed) {
      toast.error(canAssignOn(target) ? closed : `${closed} Ask a duty officer to add you.`);
      return;
    }
    setSigningUp(true);
    try {
      const res = await schedulingService.signupForShift(shiftId, {
        position: signupPosition,
        ...(isOutreachSignup ? { outreach_role: signupRole } : {}),
      });
      toast.success('Signed up for shift');
      surfaceWarnings(res);
      closeSignupModal();
      void loadShifts();
    } catch (signupErr) {
      const appError = toAppError(signupErr);
      if (canAssignOn(target) && user?.id && (appError.status === 403 || appError.status === 404)) {
        try {
          const res = await schedulingService.createAssignment(shiftId, {
            user_id: user.id,
            position: signupPosition,
            outreach_role: isOutreachSignup ? signupRole : undefined,
          });
          toast.success('Signed up for shift');
          surfaceWarnings(res);
          closeSignupModal();
          void loadShifts();
          return;
        } catch {
          // Both paths failed — fall through to show original error
        }
      }
      toast.error(getErrorMessage(signupErr, 'Failed to sign up for shift'));
    } finally {
      setSigningUp(false);
    }
  };

  const groupedByDate = shifts.reduce<Record<string, ShiftRecord[]>>((acc, shift) => {
    const date = shift.shift_date;
    if (!acc[date]) acc[date] = [];
    acc[date].push(shift);
    return acc;
  }, {});

  const sortedDates = Object.keys(groupedByDate).sort();

  return (
    <div className="space-y-6">
      {tileFilter && <FilteredToChip filter={tileFilter} onClear={clearTileFilter} />}
      {/* Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex flex-1 items-center gap-2">
          <Filter className="text-theme-text-muted h-4 w-4 shrink-0" />
          <span className="text-theme-text-secondary shrink-0 text-sm">From:</span>
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            aria-label="Filter open shifts from date"
            // `form-input` carries w-full. Under `sm:flex-none` that resolves
            // against the whole row rather than the space left beside the icon
            // and the "From:" label, so the field overflowed its container by
            // exactly their width and painted over the Refresh button. An
            // explicit desktop width is also all a date field needs.
            className="form-input flex-1 sm:w-44 sm:flex-none"
          />
        </div>
        <button
          onClick={() => {
            void loadShifts();
          }}
          className="w-full rounded-lg px-3 py-2 text-sm text-violet-600 transition-colors hover:bg-violet-500/10 sm:w-auto dark:text-violet-400"
        >
          Refresh
        </button>
      </div>

      {/* Info */}
      <div className="flex items-start gap-3 rounded-xl border border-violet-500/20 bg-violet-500/5 p-4">
        <UserPlus className="mt-0.5 h-5 w-5 shrink-0 text-violet-600 dark:text-violet-400" />
        <div className="text-theme-text-secondary text-sm">
          <p>Shifts with open seats. Sign up for one and it goes straight onto your schedule.</p>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
          <span className="sr-only">Loading open shifts…</span>
        </div>
      ) : loadFailed ? (
        /* Distinct from the empty state on purpose: "we could not ask" and
           "there is nothing" look identical to a member, and only one of them
           is worth retrying. */
        <div className="border-theme-surface-border rounded-xl border border-dashed py-16 text-center">
          <CalendarDays className="text-theme-text-muted mx-auto mb-3 h-12 w-12" aria-hidden="true" />
          <h3 className="text-theme-text-primary mb-1 text-lg font-medium">Could not load open shifts</h3>
          <p className="text-theme-text-muted mb-4 text-sm">
            The list of open shifts is unavailable right now. Nothing has changed on your schedule.
          </p>
          <button onClick={() => void loadShifts()} className="btn-primary">
            Try again
          </button>
        </div>
      ) : sortedDates.length === 0 ? (
        <div className="border-theme-surface-border rounded-xl border border-dashed py-16 text-center">
          <CalendarDays className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <h3 className="text-theme-text-primary mb-1 text-lg font-medium">No open shifts available</h3>
          <p className="text-theme-text-muted text-sm">
            {tileFilter
              ? 'No open shifts match the filter. Clear it to see every open shift.'
              : 'Check back later, or change the From date.'}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {sortedDates.map((date) => {
            const dayShifts = groupedByDate[date];

            return (
              <div key={date}>
                <h3 className="text-theme-text-secondary mb-3 text-sm font-semibold tracking-wider uppercase">
                  {formatCalendarDate(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                </h3>
                <div className="space-y-3">
                  {dayShifts?.map((shift) => {
                    const signupClosed = boardClosedReason(shift);
                    // Already on this shift: the server refuses a second seat,
                    // but only after the member has filled in the signup
                    // dialog. Released seats are not in the roster, so a
                    // member who gave theirs up is offered it again.
                    const alreadySignedUp = Boolean(
                      user?.id && shift.roster?.some((seat) => String(seat.user_id) === String(user.id))
                    );
                    // Named per shift: a day can carry several, and every row's
                    // buttons otherwise read alike to a screen reader.
                    const when = `${formatCalendarDate(date, { weekday: 'short', month: 'short', day: 'numeric' })}, ${formatTime(shift.start_time, tz)}${shift.apparatus_unit_number ? ` (${shift.apparatus_unit_number})` : ''}`;
                    return (
                      <div key={shift.id} className="card p-4 hover:border-violet-500/30 sm:p-5">
                        <div className="flex items-start justify-between gap-3 sm:items-center">
                          <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-500/10 sm:h-12 sm:w-12">
                              <Clock className="h-5 w-5 text-violet-500 sm:h-6 sm:w-6" />
                            </div>
                            <div className="min-w-0">
                              {outreachTitle(shift) && (
                                <p className="text-theme-text-primary mb-0.5 flex flex-wrap items-center gap-2 text-sm font-semibold sm:text-base">
                                  {outreachTitle(shift)}
                                  <OutreachTag />
                                </p>
                              )}
                              <p className="text-theme-text-primary text-sm font-semibold sm:text-base">
                                {formatTime(shift.start_time, tz)}
                                {shift.end_time ? ` - ${formatTime(shift.end_time, tz)}` : ''}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                <span className="text-theme-text-muted flex items-center gap-1 text-xs">
                                  <Users className="h-3 w-3" />
                                  {shift.apparatus_positions && shift.apparatus_positions.length > 0
                                    ? `${shift.attendee_count} / ${shift.apparatus_positions.length} filled`
                                    : `${shift.attendee_count} assigned`}
                                </span>
                                {shift.apparatus_unit_number && (
                                  <span className="text-theme-text-muted flex items-center gap-1 text-xs">
                                    <Truck className="h-3 w-3" /> {shift.apparatus_unit_number}
                                    {shift.apparatus_name && (
                                      <span className="hidden sm:inline"> — {shift.apparatus_name}</span>
                                    )}
                                  </span>
                                )}
                                {shift.shift_officer_name && (
                                  <span className="text-theme-text-muted hidden items-center gap-1 text-xs sm:flex">
                                    <MapPin className="h-3 w-3" /> {shift.shift_officer_name}
                                  </span>
                                )}
                              </div>
                              {shift.notes && (
                                <p className="text-theme-text-muted mt-1 truncate text-xs">{shift.notes}</p>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                            {/* This button had no gating at all — not even a
                              past-date check — so the open list offered a
                              signup on a shift that had already gone out. */}
                            {alreadySignedUp ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-green-800 sm:text-sm dark:text-green-300">
                                <Check className="h-4 w-4" aria-hidden="true" /> You&rsquo;re signed up
                              </span>
                            ) : signupClosed ? (
                              <span className="text-theme-text-muted max-w-[9rem] text-right text-xs sm:text-sm">
                                {signupClosed}
                              </span>
                            ) : (
                              <button
                                onClick={() => {
                                  setSignupPosition('');
                                  setSignupShiftId(shift.id);
                                }}
                                className="touch:min-h-11 flex items-center justify-center gap-1.5 rounded-lg bg-violet-700 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-violet-800 sm:text-sm"
                                aria-label={`Sign up for ${shiftNoun(shift)} on ${when}`}
                              >
                                <UserPlus className="h-4 w-4" /> <span className="hidden sm:inline">Sign Up</span>
                                <span className="sm:hidden">Join</span>
                              </button>
                            )}
                            {onViewShift && (
                              <button
                                onClick={() => onViewShift(shift)}
                                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 rounded-lg border px-3 py-2 text-xs transition-colors sm:text-sm"
                                aria-label={`Details for ${shiftNoun(shift)} on ${when}`}
                              >
                                Details
                              </button>
                            )}
                          </div>
                        </div>
                        {shift.apparatus_unavailable && (
                          <div className="mt-3">
                            <ApparatusUnavailableNotice
                              unitLabel={shift.apparatus_unit_number || shift.apparatus_name || 'This apparatus'}
                              unavailable={shift.apparatus_unavailable}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {/* Signup Modal */}
      {signupShiftId &&
        (() => {
          const targetShift = shifts.find((s) => s.id === signupShiftId);
          return (
            <div
              className="modal-overlay z-50 flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
              aria-label={`Sign up for ${targetShift ? shiftNoun(targetShift) : 'shift'}`}
              onKeyDown={(e) => {
                if (e.key === 'Escape') closeSignupModal();
              }}
            >
              <DialogPanel onClose={closeSignupModal} className="modal-panel-scroll w-full max-w-sm">
                <div className="border-theme-surface-border border-b p-5">
                  <h2 className="text-theme-text-primary text-lg font-bold">
                    Sign Up for {targetShift ? shiftNounTitle(targetShift) : 'Shift'}
                  </h2>
                  {targetShift && (
                    <p className="text-theme-text-secondary mt-1 text-sm">
                      {formatCalendarDate(targetShift.shift_date, { weekday: 'short', month: 'short', day: 'numeric' })}{' '}
                      {formatTime(targetShift.start_time, tz)}
                      {targetShift.end_time ? ` - ${formatTime(targetShift.end_time, tz)}` : ''}
                      {targetShift.apparatus_unit_number ? ` (${targetShift.apparatus_unit_number})` : ''}
                    </p>
                  )}
                </div>
                <div className="space-y-4 p-5">
                  {targetShift?.apparatus_unavailable && (
                    <ApparatusUnavailableNotice
                      unitLabel={targetShift.apparatus_unit_number || targetShift.apparatus_name || 'This apparatus'}
                      unavailable={targetShift.apparatus_unavailable}
                    />
                  )}
                  {eligibilityLoading ? (
                    <div className="flex items-center justify-center py-4">
                      <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
                    </div>
                  ) : isExcluded || eligiblePositions.length === 0 ? (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                      <p className="text-sm text-amber-700 dark:text-amber-400">
                        You are not eligible to sign up for this shift. Ask a scheduling admin if you think that is
                        wrong.
                      </p>
                    </div>
                  ) : heldForLine ? (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                      <p className="text-sm text-amber-700 dark:text-amber-400">{HELD_FOR_LINE_NOTE}</p>
                    </div>
                  ) : seatsAllTaken && !isOutreachSignup ? (
                    /* Cleared for this shift, but every seat at those positions
                       is taken. Saying "not eligible" here sends the member to
                       an admin about qualifications that are perfectly fine. */
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                      <p className="text-sm text-amber-700 dark:text-amber-400">
                        Every seat you are cleared for on this shift has been filled. Other positions may still be open,
                        but not ones you are qualified to ride.
                      </p>
                    </div>
                  ) : isOutreachSignup ? (
                    <div>
                      <label htmlFor="signup-role" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                        What would you like to do?
                      </label>
                      <select
                        id="signup-role"
                        value={signupRole}
                        onChange={(e) => setSignupRole(e.target.value)}
                        className="form-input"
                      >
                        {openRoles.map((role) => (
                          <option key={role.role} value={role.role}>
                            {role.label} ({roleOpenings(role)})
                          </option>
                        ))}
                      </select>
                      <p className="text-theme-text-muted mt-2 text-xs">
                        This is an event's volunteer sign-up sheet, so you are signing up for a role rather than a
                        riding position.
                      </p>
                    </div>
                  ) : (
                    <div>
                      <label
                        htmlFor="signup-position"
                        className="text-theme-text-secondary mb-1 block text-sm font-medium"
                      >
                        Position
                      </label>
                      <select
                        id="signup-position"
                        value={signupPosition}
                        onChange={(e) => setSignupPosition(e.target.value)}
                        className="form-input"
                      >
                        {claimablePositions.map((pos) => (
                          <option key={pos} value={pos}>
                            {positionLabel(pos)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <div className="border-theme-surface-border flex justify-end gap-3 border-t p-5">
                  <button
                    onClick={closeSignupModal}
                    className="text-theme-text-secondary hover:text-theme-text-primary px-4 py-2 text-sm"
                  >
                    Cancel
                  </button>
                  {!isExcluded &&
                    eligiblePositions.length > 0 &&
                    !heldForLine &&
                    (isOutreachSignup || !seatsAllTaken) && (
                      <button
                        onClick={() => {
                          void handleSignup(signupShiftId);
                        }}
                        disabled={
                          signingUp ||
                          eligibilityLoading ||
                          (targetShift ? boardClosedReason(targetShift) !== null : false) ||
                          (isOutreachSignup ? !signupRole : !eligiblePositions.includes(signupPosition))
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-violet-700 px-4 py-2 text-sm font-medium text-white hover:bg-violet-800 disabled:opacity-50"
                      >
                        {signingUp ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        Confirm Sign Up
                      </button>
                    )}
                </div>
              </DialogPanel>
            </div>
          );
        })()}
    </div>
  );
};

export default OpenShiftsTab;
