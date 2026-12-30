/**
 * The scheduling board: a month of shifts, and the day you have selected.
 *
 * One job — make it obvious which shifts still need people, and make claiming
 * one take a single tap. Everything the calendar and the panel render comes
 * from a single month fetch that carries the roster, so selecting a day costs
 * no request and the colour of a cell is decided from the same data as the
 * seat list beside it.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { schedulingService } from '../../../modules/scheduling';
import type { ShiftRecord } from '../../../modules/scheduling';
import type { SwapRequest } from '../../../types/scheduling';
import { StandingShiftPeriod } from '../../../modules/scheduling';
import {
  daySummary,
  memberSignupClosedReason,
  monthMatrix,
  shiftPeriodLetter,
  shiftEndInstant,
  shiftStatusInfo,
  memberUnavailableReason,
  DEFAULT_LEAVE_STOPS,
  leaveSeatReason,
  seatUnavailableReason,
  toDateKey,
  weekDates,
  type BoardFilter,
  type LeaveSpan,
  type LeaveStops,
  type TimeOffSpan,
} from '../../../modules/scheduling/utils/shiftBoard';
import {
  schedulingClockInstant,
  useSchedulingClock,
  useSignupWindow,
} from '../../../modules/scheduling/hooks/useSignupWindow';
import { shiftMatchesTileFilter, type StaffingTileFilter } from '../../../modules/scheduling/utils/staffingTileFilter';
import { apparatusEventService, memberStatusService, organizationService } from '../../../services/api';
import { useAuthStore } from '../../../stores/authStore';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatCalendarDate, localToUTC, toLocalDateString } from '../../../utils/dateFormatting';
import type { CalendarOutreachItem } from '../../../types/apparatusEvent';
import { getErrorMessage } from '../../../utils/errorHandling';
import { displayNameOf } from '../../../utils/memberName';
import DayDetailPanel from './DayDetailPanel';
import GiveUpShiftModal from './GiveUpShiftModal';
import MonthGrid from './MonthGrid';
import PhoneDaySheet from './PhoneDaySheet';
import PhoneMonth from './PhoneMonth';
import StandingShiftModal from './StandingShiftModal';
import { OUTREACH_STYLE, STATUS_STYLES, legendFor } from './statusStyles';
import { useTablist } from '../../../hooks/useTablist';
import { BACKGROUND_REQUEST_CONFIG } from '../../../utils/backgroundRequest';

/**
 * How often a visible board re-reads its range.
 *
 * Two minutes: long enough that a station full of phones is not hammering the
 * endpoint, short enough that "3 open" on a screen somebody is looking at is
 * not half an hour stale.
 */
const BOARD_REFRESH_MS = 120_000;

/** How many shifts past an empty range are read to find one that is not cancelled. */
const NEXT_SCHEDULED_LOOKAHEAD = 10;

/** The Sunday that starts the week containing `date`, as "YYYY-MM-DD". */
const weekStartKey = (date: Date): string => toDateKey(weekDates(date)[0] ?? date);

const FILTERS: { value: BoardFilter; label: string }[] = [
  { value: 'all', label: 'All shifts' },
  { value: 'needs', label: 'Needs staffing' },
  { value: 'mine', label: 'My shifts' },
];

export type BoardView = 'month' | 'week';

export interface ShiftBoardProps {
  /** Month or week; the cells and the panel are the same either way. */
  view: BoardView;
  visibleDate: Date;
  onVisibleDateChange: (date: Date) => void;
  onViewChange: (view: BoardView) => void;
  /**
   * Offered under the grid when the range holds no shifts at all. A month with
   * nothing on it is not an error state — but a department that has never
   * created one needs somewhere to start, and the header button is easy to
   * miss on the first visit.
   */
  emptyAction?: React.ReactNode;
  /**
   * Bumped by the page when something outside the board changed the roster —
   * a shift created from the header, a detail panel closed after an edit.
   * The board owns its data, so this is how it is told to re-read it.
   */
  refreshKey?: number;
  /**
   * Open the full shift detail panel. The board handles claiming and giving
   * up a seat; editing a shift, managing its attendance and finalizing it
   * live in that panel, and an officer looking at a fully staffed shift they
   * are not on needs a way into it from the calendar.
   */
  onViewShift?: ((shift: ShiftRecord) => void) | undefined;
  /** What a dashboard staffing tile counted; the board then shows only those shifts. */
  tileFilter?: StaffingTileFilter | null;
}

export const ShiftBoard: React.FC<ShiftBoardProps> = ({
  view,
  visibleDate,
  onVisibleDateChange,
  onViewChange,
  emptyAction,
  refreshKey = 0,
  onViewShift,
  tileFilter = null,
}) => {
  const tablist = useTablist();
  const signupWindow = useSignupWindow();
  const { user, checkPermission } = useAuthStore();
  const timezone = useTimezone();
  const currentUserId = user?.id ?? null;
  // Apparatus outreach is an event, so it is shown to whoever can see events.
  const seesOutreach = checkPermission('events.view');

  const [loadedShifts, setLoadedShifts] = useState<ShiftRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<BoardFilter>('all');
  // The department's day, as `today` below is: the browser's clock opened a
  // device in another timezone on a different day near midnight.
  //
  // A link or a refresh can open the board on a week or month that today is
  // not in. The day in the link is selected then: left on today, the panel
  // named a day that was not on screen and read "No shifts scheduled".
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    const todayAtNoon = new Date(`${toLocalDateString(new Date(), timezone)}T12:00:00`);
    const todayIsOnScreen =
      view === 'week'
        ? weekStartKey(todayAtNoon) === weekStartKey(visibleDate)
        : todayAtNoon.getFullYear() === visibleDate.getFullYear() && todayAtNoon.getMonth() === visibleDate.getMonth();
    return todayIsOnScreen ? todayAtNoon : new Date(visibleDate);
  });
  const [eligibleByShift, setEligibleByShift] = useState<Record<string, string[]>>({});
  const [pendingShiftId, setPendingShiftId] = useState<string | null>(null);
  const [giveUp, setGiveUp] = useState<{ shift: ShiftRecord; choice: 'drop' | 'trade' } | null>(null);
  const [standingSeed, setStandingSeed] = useState<ShiftRecord | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [confirmedShift, setConfirmedShift] = useState<ShiftRecord | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [myOffers, setMyOffers] = useState<SwapRequest[]>([]);
  const [myTimeOff, setMyTimeOff] = useState<TimeOffSpan[]>([]);
  const [myLeaves, setMyLeaves] = useState<LeaveSpan[]>([]);
  const [leaveStops, setLeaveStops] = useState<LeaveStops>(DEFAULT_LEAVE_STOPS);
  const [nextScheduled, setNextScheduled] = useState<ShiftRecord | null>(null);
  const [outreach, setOutreach] = useState<CalendarOutreachItem[]>([]);

  // "Today" is the department's calendar day, re-read on every clock tick.
  // Frozen at first render, a board left open overnight on a station tablet
  // kept yesterday ringed, offered yesterday's shift as "your next shift" and
  // counted last week's gaps after Saturday rolled to Sunday; read from the
  // browser's clock, it disagreed with My Shifts for anyone whose device is
  // not set to the department's timezone. The Date is built at local noon of
  // that day so `toDateKey` hands the same key back to every helper.
  const clock = useSchedulingClock();
  const now = useMemo(() => schedulingClockInstant(clock), [clock]);
  const todayKey = useMemo(() => toLocalDateString(now, timezone), [now, timezone]);
  const today = useMemo(() => new Date(`${todayKey}T12:00:00`), [todayKey]);

  const shifts = useMemo(
    () =>
      tileFilter
        ? loadedShifts.filter((shift) => shiftMatchesTileFilter(shift, tileFilter, todayKey, timezone))
        : loadedShifts,
    [loadedShifts, tileFilter, todayKey, timezone]
  );

  const days = useMemo(
    () => (view === 'week' ? weekDates(visibleDate) : monthMatrix(visibleDate.getFullYear(), visibleDate.getMonth())),
    [view, visibleDate]
  );

  const shiftsByDate = useMemo(() => {
    const map = new Map<string, ShiftRecord[]>();
    for (const shift of shifts) {
      const list = map.get(shift.shift_date);
      if (list) list.push(shift);
      else map.set(shift.shift_date, [shift]);
    }
    return map;
  }, [shifts]);

  const selectedShifts = useMemo(() => shiftsByDate.get(toDateKey(selectedDate)) ?? [], [shiftsByDate, selectedDate]);

  // Keyed by the department's calendar day of each night's start, the same
  // day the shift chips are keyed by.
  const outreachByDate = useMemo(() => {
    const map = new Map<string, CalendarOutreachItem[]>();
    // Outreach events are not shifts, so none of them is what a tile counted.
    for (const item of tileFilter ? [] : outreach) {
      const key = toLocalDateString(new Date(item.start_datetime), timezone);
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [outreach, timezone, tileFilter]);
  const selectedOutreach = useMemo(
    () => outreachByDate.get(toDateKey(selectedDate)) ?? [],
    [outreachByDate, selectedDate]
  );

  // Only explain the "crew size not set" colour when something on screen is
  // in that state; a correctly configured department never sees the entry.
  const hasUnsizedShift = useMemo(
    () => shifts.some((shift) => shiftStatusInfo(shift, currentUserId, new Date(), signupWindow).capacity === null),
    [shifts, currentUserId, signupWindow]
  );

  // Pending offers, split by which way they point. Keyed by shift so the seat
  // list can ask "is anything waiting on me here" without scanning.
  const offersToMe = useMemo(() => {
    const map: Record<string, SwapRequest> = {};
    for (const offer of myOffers) {
      // An exchange is answered on the Requests tab, which shows both dates.
      // The banner here hands over one seat and says "Take the shift".
      if (offer.requesting_shift_id) continue;
      if (String(offer.target_user_id ?? '') === String(currentUserId ?? '')) {
        map[offer.offering_shift_id] = offer;
      }
    }
    return map;
  }, [myOffers, currentUserId]);

  const offersFromMe = useMemo(() => {
    const map: Record<string, SwapRequest> = {};
    for (const offer of myOffers) {
      if (String(offer.requesting_user_id ?? '') === String(currentUserId ?? '')) {
        map[offer.offering_shift_id] = offer;
      }
    }
    return map;
  }, [myOffers, currentUserId]);

  // Shifts the member asked to have off, keyed by shift, so a seat on one is
  // shown as unavailable rather than offered and then refused by the server,
  // and shifts inside a leave of absence (owner decision 2026-12-27).
  const unavailableByShift = useMemo(() => {
    const map: Record<string, string> = {};
    for (const shift of loadedShifts) {
      const reason = seatUnavailableReason(shift, myLeaves, myTimeOff, leaveStops);
      if (reason) map[shift.id] = reason;
    }
    return map;
  }, [loadedShifts, myLeaves, myTimeOff, leaveStops]);
  // Accepting a trade offer is not the member's own signup, so the server
  // still refuses it during leave as well as on a day off.
  const offerBlockedByShift = useMemo(() => {
    const map: Record<string, string> = {};
    for (const shift of loadedShifts) {
      const reason = memberUnavailableReason(shift, myLeaves, myTimeOff);
      if (reason) map[shift.id] = reason;
    }
    return map;
  }, [loadedShifts, myLeaves, myTimeOff]);
  const onLeaveByShift = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const shift of loadedShifts) {
      if (leaveSeatReason(shift, myLeaves)) map[shift.id] = true;
    }
    return map;
  }, [loadedShifts, myLeaves]);

  const openSeatsThisMonth = useMemo(
    () =>
      shifts.reduce(
        (total, shift) => total + shiftStatusInfo(shift, currentUserId, new Date(), signupWindow).openSeats,
        0
      ),
    [shifts, currentUserId, signupWindow]
  );

  /**
   * The days the fetch covers — the month, not the grid's spill-over days, or
   * the week. Anything computed "for this week" or "next" from `shifts` is only
   * true when the days it is about lie inside this span.
   */
  const rangeStartKey = useMemo(() => {
    if (view === 'week') return toDateKey(weekDates(visibleDate)[0] ?? visibleDate);
    return toDateKey(new Date(visibleDate.getFullYear(), visibleDate.getMonth(), 1));
  }, [view, visibleDate]);
  const rangeEndKey = useMemo(() => {
    if (view === 'week') return toDateKey(weekDates(visibleDate)[6] ?? visibleDate);
    return toDateKey(new Date(visibleDate.getFullYear(), visibleDate.getMonth() + 1, 0));
  }, [view, visibleDate]);

  const urgentDaysThisWeek = useMemo(() => {
    const week = weekDates(today).map(toDateKey);
    // A week straddling the fetched range would be counted from the days that
    // happen to be loaded and still be labelled "this week".
    const firstDay = week[0] ?? todayKey;
    const lastDay = week[6] ?? todayKey;
    if (firstDay < rangeStartKey || lastDay > rangeEndKey) return 0;
    return week.filter((key) => daySummary(shiftsByDate.get(key) ?? [], currentUserId, signupWindow).openSeats > 0)
      .length;
  }, [shiftsByDate, currentUserId, today, todayKey, rangeStartKey, rangeEndKey, signupWindow]);

  const nextShift = useMemo(() => {
    // Only the range on screen is loaded: paged to next month, its first shift
    // is not the member's next one when they have one this week.
    if (todayKey < rangeStartKey || todayKey > rangeEndKey) return null;
    const nowMs = now.getTime();
    // The member's own next shift, whatever the board is filtered to.
    return (
      loadedShifts
        .filter((shift) => {
          if (!shiftStatusInfo(shift, currentUserId, now, signupWindow).isMine) return false;
          // "Next" means not yet over. A day shift worked this morning is still
          // dated today at 21:00, and offering Give up on it hands the member a
          // button the server refuses once the roster locks.
          const end = shiftEndInstant(shift, signupWindow);
          return end !== null ? end > nowMs : shift.shift_date >= todayKey;
        })
        .sort((a, b) => a.start_time.localeCompare(b.start_time))[0] ?? null
    );
  }, [loadedShifts, currentUserId, now, todayKey, rangeStartKey, rangeEndKey, signupWindow]);

  const refreshSeq = useRef(0);

  /**
   * Re-read the visible range. Returns the shifts so a caller that has just
   * mutated the roster can act on the server's answer rather than on the
   * optimistic copy it wrote a moment ago.
   */
  const refresh = useCallback(
    async (options?: { background?: boolean }): Promise<ShiftRecord[]> => {
      // Only the newest request may write the board: two quick "Next week"
      // taps, or a poll landing after navigation, otherwise left one week's
      // shifts under another week's header, where none match a visible day.
      refreshSeq.current += 1;
      const ticket = refreshSeq.current;
      // Only the timer's own poll says it is in the background. A handler that
      // passes this function an event object reads as "not background".
      const config = options?.background === true ? BACKGROUND_REQUEST_CONFIG : undefined;
      const [data, offers, timeOff, leaves] = await Promise.all([
        view === 'week'
          ? schedulingService.getWeekCalendar(weekStartKey(visibleDate), config)
          : schedulingService.getMonthCalendar(visibleDate.getFullYear(), visibleDate.getMonth() + 1, config),
        // Non-critical: without it the offer banners simply do not appear, and
        // the roster below them is still correct.
        schedulingService.getMySwapRequests('pending', config).catch(() => [] as SwapRequest[]),
        // Non-critical for the same reason, both of them: without either a
        // seat on a day off or on leave is offered as before, and the server
        // still refuses the signup.
        currentUserId
          ? schedulingService.getApprovedTimeOffFor(String(currentUserId), config).catch(() => [] as TimeOffSpan[])
          : Promise.resolve([] as TimeOffSpan[]),
        memberStatusService.getMyLeaves(config).catch(() => [] as LeaveSpan[]),
      ]);
      // Outreach is read after the roster and apart from it: it is not a
      // shift, nothing on the board is computed from it, and a failure here
      // must never blank the calendar it sits on.
      const firstKey = toDateKey(days[0] ?? visibleDate);
      const lastDay = days[days.length - 1] ?? visibleDate;
      const dayAfterLast = toDateKey(new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1, 12));
      // Wrapped in a .then so a throw before the request is made is caught
      // exactly like a failed request: the roster above is already in hand.
      const outreachItems = seesOutreach
        ? await Promise.resolve()
            .then(() =>
              apparatusEventService.getCalendar(
                localToUTC(`${firstKey}T00:00`, timezone),
                localToUTC(`${dayAfterLast}T00:00`, timezone),
                config
              )
            )
            .catch(() => [] as CalendarOutreachItem[])
        : [];
      if (ticket !== refreshSeq.current) return data;
      setLoadedShifts(data);
      setOutreach(outreachItems);
      setMyOffers(offers);
      setMyTimeOff(timeOff);
      setMyLeaves(leaves);
      return data;
    },
    [view, visibleDate, currentUserId, days, seesOutreach, timezone]
  );

  const fetchShifts = useCallback(async () => {
    setLoading(true);
    setError(null);
    // `refresh` takes its ticket before its first await, so this is its ticket.
    const pending = refresh();
    const ticket = refreshSeq.current;
    try {
      await pending;
    } catch (err) {
      if (ticket === refreshSeq.current) setError(getErrorMessage(err, 'Could not load the schedule.'));
    } finally {
      if (ticket === refreshSeq.current) setLoading(false);
    }
  }, [refresh]);

  useEffect(() => {
    void fetchShifts();
  }, [fetchShifts, refreshKey]);

  // What the department lets a member on leave sign up for. Asked only of a
  // member who has a leave; a failure keeps the default and the server decides.
  const hasLeave = myLeaves.length > 0;
  useEffect(() => {
    if (!hasLeave) return;
    let cancelled = false;
    organizationService
      .getSettings()
      .then((settings) => {
        const chosen = settings.clearance?.stops.on_leave;
        if (cancelled || !chosen) return;
        setLeaveStops({
          shifts: chosen.shift_signup ?? DEFAULT_LEAVE_STOPS.shifts,
          events: chosen.events ?? DEFAULT_LEAVE_STOPS.events,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hasLeave]);

  /**
   * The first shift after an empty range, so the empty state can point at it.
   *
   * Without it a blank week reads as "nothing has been published" — to the
   * member, and to the officer who has just created a shift for next Monday
   * and is left looking at "Create the first shift" beside a total of one.
   * The range end is the fetch's own end (the month, not the grid's spill-over
   * days), so the shift offered is never one already in the data on screen.
   */
  const rangeIsEmpty = !loading && !error && loadedShifts.length === 0;

  useEffect(() => {
    if (!rangeIsEmpty) {
      setNextScheduled(null);
      return;
    }
    let cancelled = false;
    const [y, m, d] = rangeEndKey.split('-').map(Number);
    const after = toDateKey(new Date(y ?? 0, (m ?? 1) - 1, (d ?? 0) + 1));
    schedulingService
      // A few rather than one: the list carries cancelled shifts, and pointing
      // a member at a day whose only shift is not happening is no hint at all.
      .getShifts({ start_date: after, limit: NEXT_SCHEDULED_LOOKAHEAD })
      .then((page) => {
        if (!cancelled) setNextScheduled(page.shifts.find((shift) => shift.status !== 'cancelled') ?? null);
      })
      .catch(() => {
        // Only a hint: without it the empty state reads as it always has.
        if (!cancelled) setNextScheduled(null);
      });
    return () => {
      cancelled = true;
    };
  }, [rangeIsEmpty, rangeEndKey, refreshKey]);

  const goToNextScheduled = useCallback(() => {
    if (!nextScheduled) return;
    const date = new Date(`${nextScheduled.shift_date}T12:00:00`);
    setSelectedDate(date);
    onVisibleDateChange(date);
  }, [nextScheduled, onVisibleDateChange]);

  /**
   * Re-read while the board is on screen.
   *
   * Two members working the same day otherwise see each other's claims only
   * after navigating: the seat counts on a board left open all morning are
   * whatever they were at breakfast, which is exactly when somebody claims the
   * last seat twice. Refreshing on focus covers the common case (tab away,
   * tab back) and the interval covers a board left visible.
   *
   * It is a quiet refresh — no spinner, no error banner — because it is not
   * something the member asked for, and a failed poll is not news. It also
   * holds off while anything is in flight or a modal is open, so it cannot
   * pull the roster out from under a decision being made on it.
   */
  const canQuietlyRefresh = pendingShiftId === null && giveUp === null && standingSeed === null;
  const quietRefreshRef = useRef(canQuietlyRefresh);
  quietRefreshRef.current = canQuietlyRefresh;

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== 'visible' || !quietRefreshRef.current) return;
      void refresh({ background: true }).catch(() => {
        /* A failed background poll leaves the last good data on screen. */
      });
    };
    const interval = window.setInterval(tick, BOARD_REFRESH_MS);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [refresh]);

  // Eligibility only matters for the day on screen, so it is fetched for the
  // selected day rather than the whole month — and in one request rather than
  // one per shift, because the expensive part of the answer (rank, training,
  // the org's open positions) is about the member and identical across them.
  const eligibilityRef = useRef<Record<string, string[]>>({});
  const [eligibilityFailed, setEligibilityFailed] = useState(false);
  const [eligibilityAttempt, setEligibilityAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const missing = selectedShifts.filter((shift) => !(shift.id in eligibilityRef.current));
    if (missing.length === 0) return;

    void schedulingService
      .getEligiblePositionsBulk(missing.map((shift) => shift.id))
      .then((answers) => {
        if (cancelled) return;
        setEligibilityFailed(false);
        const next = { ...eligibilityRef.current };
        for (const shift of missing) next[shift.id] = answers[shift.id] ?? [];
        eligibilityRef.current = next;
        setEligibleByShift(next);
      })
      // Not recorded as an answer: "no seats" would then stand for the rest of
      // the visit. The day stays unanswered, which offers no seat, says the
      // lookup failed and asks again on the next refresh.
      .catch(() => {
        if (!cancelled) setEligibilityFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedShifts, eligibilityAttempt]);

  const step = (direction: number) => {
    const next = new Date(visibleDate);
    if (view === 'week') {
      next.setDate(next.getDate() + direction * 7);
      setSelectedDate(weekDates(next)[selectedDate.getDay()] ?? next);
    } else {
      next.setMonth(next.getMonth() + direction, 1);
      const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
      next.setDate(Math.min(selectedDate.getDate(), lastDay));
      setSelectedDate(next);
    }
    setConfirmedShift(null);
    onVisibleDateChange(next);
  };

  const handleViewChange = (nextView: BoardView) => {
    if (
      view === 'week' &&
      nextView === 'month' &&
      selectedDate.getMonth() !== visibleDate.getMonth() &&
      weekStartKey(selectedDate) === weekStartKey(visibleDate)
    ) {
      onVisibleDateChange(selectedDate);
    }
    onViewChange(nextView);
  };

  const openGiveUp = (shift: ShiftRecord, choice: 'drop' | 'trade' = 'drop') => {
    setGiveUp({ shift, choice });
  };

  const handleSelect = (date: Date) => {
    setSelectedDate(date);
    setConfirmedShift(null);
    setSheetOpen(true);
  };

  const handleClaim = async (shift: ShiftRecord, position: string | null, outreachRole?: string | null) => {
    // Checked before the optimistic update below, not only in the buttons that
    // reach here: painting the member into a seat the server is about to
    // refuse would seat them and then snap them back out.
    const closed = memberSignupClosedReason(shift, signupWindow);
    if (closed) {
      toast.error(`${closed} Ask a duty officer to add you.`);
      return;
    }
    const unavailable = unavailableByShift[shift.id];
    if (unavailable) {
      toast.error(unavailable);
      return;
    }

    const eligible = eligibleByShift[shift.id] ?? [];
    const seat = position ?? eligible[0];
    if (!seat) {
      toast.error('You are not cleared for a seat on this shift.');
      return;
    }

    const before = loadedShifts;
    setPendingShiftId(shift.id);
    // Optimistic: the chip, the badge and the CTA all move at once, because
    // they read the same roster.
    const optimistic = loadedShifts.map((s) =>
      s.id === shift.id
        ? {
            ...s,
            attendee_count: (s.attendee_count ?? 0) + 1,
            roster: [
              ...(s.roster ?? []),
              {
                assignment_id: `pending-${shift.id}`,
                user_id: String(currentUserId),
                user_name: (user ? displayNameOf(user) : '') || 'You',
                position: seat,
                status: 'assigned',
              },
            ],
          }
        : s
    );
    setLoadedShifts(optimistic);

    try {
      await schedulingService.signupForShift(shift.id, {
        position: seat,
        ...(outreachRole ? { outreach_role: outreachRole } : {}),
      });
      const fresh = await refresh();
      const updated = fresh.find((s) => s.id === shift.id) ?? shift;
      setConfirmedShift(updated);
      setAnnouncement(
        `You are on the ${formatCalendarDate(shift.shift_date, { month: 'long', day: 'numeric' })} shift.`
      );
      const info = shiftStatusInfo(updated, currentUserId, new Date(), signupWindow);
      if (info.capacity !== null && info.filled > info.capacity) {
        // An officer can seat a crew past its planned size deliberately, so a
        // member arriving on an over-full shift is told rather than left to
        // read a roster that silently disagrees with the seat count.
        toast('This crew is over its planned size — the duty officer can rebalance it.', { icon: '⚠️' });
      } else {
        toast.success('Seat claimed.');
      }
    } catch (err) {
      setLoadedShifts(before);
      // The server is authoritative on whether a seat was still free, and its
      // message names which race was lost — the position going, or the last
      // seat. The fallback only covers a request that never got an answer.
      toast.error(getErrorMessage(err, 'The seat could not be claimed. The calendar has been refreshed.'));
      void fetchShifts();
    } finally {
      setPendingShiftId(null);
    }
  };

  const handleAnswerOffer = async (offer: SwapRequest, accept: boolean) => {
    // Accepting seats the member, so the server refuses it on a day off too.
    const unavailable = accept ? offerBlockedByShift[offer.offering_shift_id] : undefined;
    if (unavailable) {
      toast.error(unavailable);
      return;
    }
    setPendingShiftId(offer.offering_shift_id);
    try {
      await schedulingService.respondToSwapOffer(offer.id, accept);
      await refresh();
      toast.success(accept ? 'The shift is yours.' : 'Offer declined.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not answer that offer.'));
      void refresh();
    } finally {
      setPendingShiftId(null);
    }
  };

  const handleCancelOffer = async (offer: SwapRequest) => {
    setPendingShiftId(offer.offering_shift_id);
    try {
      await schedulingService.cancelSwapRequest(offer.id);
      await refresh();
      toast.success('Offer withdrawn — the shift is still yours.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not withdraw that offer.'));
    } finally {
      setPendingShiftId(null);
    }
  };

  const handleAddToCalendar = async () => {
    try {
      const feed = await schedulingService.getCalendarFeed();
      await navigator.clipboard.writeText(`${window.location.origin}${feed.feed_path}`);
      toast.success('Calendar link copied — subscribe to it in Google, Apple or Outlook Calendar.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not copy your calendar link.'));
    }
  };

  const rangeLabel =
    view === 'week'
      ? `${formatCalendarDate(toDateKey(days[0] ?? visibleDate), {
          month: 'short',
          day: 'numeric',
        })} – ${formatCalendarDate(toDateKey(days[6] ?? visibleDate), {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })}`
      : formatCalendarDate(toDateKey(visibleDate), { month: 'long', year: 'numeric' });

  const gridProps = {
    days,
    // The week view's seven days routinely straddle a month boundary, so it
    // must not drop the ones outside the "visible" month.
    visibleMonth: view === 'week' ? null : visibleDate.getMonth(),
    shiftsByDate,
    selectedDate,
    currentUserId,
    timezone,
    filter,
    today,
    hasUnsizedShift,
    outreachByDate,
    onSelect: handleSelect,
  };

  return (
    <div>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {/* Header: navigation, then the filters. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => step(-1)}
          className="btn-secondary btn-icon-sm"
          aria-label={view === 'week' ? 'Previous week' : 'Previous month'}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => step(1)}
          className="btn-secondary btn-icon-sm"
          aria-label={view === 'week' ? 'Next week' : 'Next month'}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
        <h2 className="text-theme-text-primary min-w-[190px] text-[22px] font-bold">{rangeLabel}</h2>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onVisibleDateChange(new Date(today));
              setSelectedDate(new Date(today));
            }}
            className="btn-secondary btn-sm rounded-full px-3.5 text-[13px] font-semibold"
          >
            Today
          </button>
          {/* The filter row already scrolls; the marker is what declares that
              deliberate. At 320px "My shifts" ends 2px past the edge, which the
              reflow check reads as content stranded off-screen. Buttons inside,
              so no tabIndex of its own. */}
          <div
            className="segmented-group hscroll flex rounded-full"
            role="group"
            aria-label="Calendar filter"
            data-mobile-scroll-region
          >
            {FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setFilter(option.value)}
                aria-pressed={filter === option.value}
                className={`touch:min-h-[44px] min-h-[30px] shrink-0 rounded-full px-3.5 text-[13px] font-semibold transition-colors ${
                  filter === option.value
                    ? 'bg-red-800 text-white'
                    : 'text-theme-text-secondary hover:bg-theme-surface-hover'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          {/* Kept as a tablist rather than a pressed-button group: the two
              ranges are alternative views of the same panel, and this is the
              accessible name the page has always exposed. */}
          <div
            className="segmented-group hidden rounded-full sm:flex"
            role="tablist"
            {...tablist}
            aria-label="Calendar view mode"
          >
            {(['month', 'week'] as BoardView[]).map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                onClick={() => handleViewChange(option)}
                aria-selected={view === option}
                className={`touch:min-h-[44px] min-h-[30px] rounded-full px-3.5 text-[13px] font-semibold transition-colors ${
                  view === option ? 'bg-red-800 text-white' : 'text-theme-text-secondary hover:bg-theme-surface-hover'
                }`}
              >
                {option === 'month' ? 'Month' : 'Week'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="alert-danger mb-3 flex items-center gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        </div>
      )}

      {loading ? (
        <div className="card p-12 text-center" role="status" aria-live="polite">
          <Loader2 className="mx-auto mb-3 h-8 w-8 animate-spin text-red-600 dark:text-red-400" aria-hidden="true" />
          <p className="text-theme-text-secondary">Loading the schedule…</p>
        </div>
      ) : (
        <>
          {/* Shown to everyone, not only to whoever can fill it: a member
              looking at a blank grid cannot otherwise tell "nothing published
              yet" from a page that failed to load. Never beside a load error,
              where the empty list is not the answer. */}
          {shifts.length === 0 && loadedShifts.length > 0 && !error && (
            <div className="card mb-3 p-6 text-center">
              <p className="text-theme-text-secondary text-sm">
                No shifts this {view === 'week' ? 'week' : 'month'} match the filter. Clear it to see the full schedule.
              </p>
            </div>
          )}
          {loadedShifts.length === 0 && !error && (
            <div className="card mb-3 p-6 text-center">
              <p className="text-theme-text-secondary text-sm">
                Nothing is scheduled for this {view === 'week' ? 'week' : 'month'} yet.
              </p>
              {nextScheduled ? (
                <>
                  <p className="text-theme-text-muted mt-1 text-sm">
                    The next shift on the schedule is on{' '}
                    {formatCalendarDate(nextScheduled.shift_date, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    })}
                    .
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <button type="button" onClick={goToNextScheduled} className="btn-secondary rounded-lg">
                      Go to the next shift
                    </button>
                    {emptyAction}
                  </div>
                </>
              ) : emptyAction ? (
                <div className="mt-3">{emptyAction}</div>
              ) : (
                <p className="text-theme-text-muted mt-1 text-sm">
                  Your scheduling officer has not published shifts for these dates. Once they do, shifts with open seats
                  show up here and you can sign up for them.
                </p>
              )}
            </div>
          )}

          {/* Phone: grid, then the selected day as a sheet beneath it. */}
          <div className="md:hidden">
            {urgentDaysThisWeek > 0 && (
              <div className="alert-warning mb-3 flex items-start gap-3">
                <AlertTriangle
                  className="mt-0.5 h-[18px] w-[18px] shrink-0 text-amber-700 dark:text-amber-400"
                  aria-hidden="true"
                />
                <p className="text-sm text-amber-800 dark:text-amber-200">
                  {urgentDaysThisWeek} day{urgentDaysThisWeek === 1 ? '' : 's'} this week still need people
                </p>
              </div>
            )}
            <div className="card p-3">
              <PhoneMonth {...gridProps} />
            </div>
            {sheetOpen && (
              <div className="card mt-3 overflow-hidden">
                <PhoneDaySheet
                  selectedDate={selectedDate}
                  shifts={selectedShifts}
                  outreach={selectedOutreach}
                  currentUserId={currentUserId}
                  timezone={timezone}
                  eligibleByShift={eligibleByShift}
                  eligibilityFailed={eligibilityFailed}
                  onRetryEligibility={() => setEligibilityAttempt((n) => n + 1)}
                  unavailableByShift={unavailableByShift}
                  offerBlockedByShift={offerBlockedByShift}
                  onLeaveByShift={onLeaveByShift}
                  pendingShiftId={pendingShiftId}
                  confirmedShift={confirmedShift}
                  onClose={() => setSheetOpen(false)}
                  onClaim={(shift, position, role) => void handleClaim(shift, position, role)}
                  onRelease={openGiveUp}
                  onOpenStanding={setStandingSeed}
                  offersToMe={offersToMe}
                  offersFromMe={offersFromMe}
                  onAnswerOffer={(offer, accept) => void handleAnswerOffer(offer, accept)}
                  onCancelOffer={(offer) => void handleCancelOffer(offer)}
                  onAddToCalendar={user?.station ? undefined : () => void handleAddToCalendar()}
                  onDismissConfirmation={() => setConfirmedShift(null)}
                  onViewShift={onViewShift}
                />
              </div>
            )}
          </div>

          {/* Desktop: calendar beside the day panel from xl; stacked between md
              and xl. Beside the 16rem side navigation the content column is
              the viewport less 256px, so the 400px panel left the calendar
              ~200px at 820px (seven 18px day cells) and still ~280px at 1024px,
              an iPad on its side (33px cells). From 1280px it has ~600px. */}
          <div className="hidden gap-5 md:grid xl:grid-cols-[1fr_400px]">
            <div className="flex min-h-0 flex-col">
              <div
                className="card mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3.5 py-2.5"
                data-testid="board-legend"
              >
                {legendFor(hasUnsizedShift).map((status) => (
                  <span key={status} className="flex items-center gap-1.5">
                    <span className={`h-3 w-3 rounded-sm border ${STATUS_STYLES[status].swatch}`} aria-hidden="true" />
                    <span className="text-theme-text-secondary text-xs">{STATUS_STYLES[status].label}</span>
                  </span>
                ))}
                {outreachByDate.size > 0 && (
                  <span className="flex items-center gap-1.5">
                    <span className={`h-3 w-3 rounded-sm border ${OUTREACH_STYLE.swatch}`} aria-hidden="true" />
                    <span className="text-theme-text-secondary text-xs">{OUTREACH_STYLE.label}</span>
                  </span>
                )}
                <span className="text-theme-text-secondary ml-auto text-xs" data-testid="month-open-seats">
                  <span className="font-mono font-bold text-red-700 dark:text-red-400">{openSeatsThisMonth}</span> open
                  seat{openSeatsThisMonth === 1 ? '' : 's'} {view === 'week' ? 'this week' : 'this month'}
                </span>
              </div>
              <MonthGrid {...gridProps} />
            </div>

            <DayDetailPanel
              selectedDate={selectedDate}
              shifts={selectedShifts}
              outreach={selectedOutreach}
              nextShift={nextShift}
              currentUserId={currentUserId}
              timezone={timezone}
              eligibleByShift={eligibleByShift}
              eligibilityFailed={eligibilityFailed}
              onRetryEligibility={() => setEligibilityAttempt((n) => n + 1)}
              unavailableByShift={unavailableByShift}
              offerBlockedByShift={offerBlockedByShift}
              onLeaveByShift={onLeaveByShift}
              pendingShiftId={pendingShiftId}
              onClaim={(shift, position, role) => void handleClaim(shift, position, role)}
              onRelease={openGiveUp}
              onOpenStanding={setStandingSeed}
              offersToMe={offersToMe}
              offersFromMe={offersFromMe}
              onAnswerOffer={(offer, accept) => void handleAnswerOffer(offer, accept)}
              onCancelOffer={(offer) => void handleCancelOffer(offer)}
              onViewShift={onViewShift}
            />
          </div>
        </>
      )}

      {giveUp && (
        <GiveUpShiftModal
          shift={giveUp.shift}
          initialChoice={giveUp.choice}
          currentUserId={currentUserId}
          timezone={timezone}
          onClose={() => setGiveUp(null)}
          onChanged={() => void refresh()}
        />
      )}

      {standingSeed && (
        <StandingShiftModal
          initialWeekday={new Date(`${standingSeed.shift_date}T12:00:00`).getDay()}
          initialPeriod={
            shiftPeriodLetter(standingSeed, timezone) === 'N' ? StandingShiftPeriod.NIGHT : StandingShiftPeriod.DAY
          }
          initialPosition={
            (standingSeed.roster ?? []).find((seat) => String(seat.user_id) === String(currentUserId))?.position ??
            eligibleByShift[standingSeed.id]?.[0] ??
            'firefighter'
          }
          apparatusId={standingSeed.apparatus_id}
          apparatusLabel={standingSeed.apparatus_unit_number || standingSeed.apparatus_name || undefined}
          // The series is anchored on the shift the member tapped, not on
          // today. Biweekly parity and the monthly ordinal are both read off
          // the first matching weekday from the start date, so anchoring on
          // today builds a fortnight that skips the very shift they opened
          // this from, and turns "the first Sunday" into whichever ordinal
          // this week happens to be.
          anchorDate={standingSeed.shift_date}
          timezone={timezone}
          onClose={() => setStandingSeed(null)}
          onCreated={() => void refresh()}
        />
      )}
    </div>
  );
};

export default ShiftBoard;
