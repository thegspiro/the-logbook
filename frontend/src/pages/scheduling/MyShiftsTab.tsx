/**
 * My Shifts Tab
 *
 * Shows the current user's upcoming and past shift assignments.
 * Allows confirming/declining assignments, requesting swaps, and requesting time off.
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { DialogPanel } from '../../components/ux/DialogPanel';
import {
  Clock,
  Check,
  XCircle,
  ArrowLeftRight,
  CalendarOff,
  Loader2,
  ChevronDown,
  AlertTriangle,
  Bell,
  LogIn,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import toast from 'react-hot-toast';
import { schedulingService } from '../../modules/scheduling/services/api';
import type { MemberHoursMonth, ShiftRecord, ShiftAttendanceRecord } from '../../modules/scheduling/services/api';
import type { ExchangeCandidate } from '../../modules/scheduling/types';
import type { Assignment } from '../../types/scheduling';
import { useTimezone } from '../../hooks/useTimezone';
import { formatCalendarDate, formatTime, getTodayLocalDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { formatHours } from '../../utils/hoursFormatting';
import { enumLabel } from '../../utils/displayValue';
import { useConfirm } from '../../contexts/ConfirmContext';
import { AssignmentStatus } from '../../constants/enums';
import { ASSIGNMENT_STATUS_COLORS } from '../../constants/statusColors';
import { useAuthStore } from '../../stores/authStore';
import { useSchedulingStore } from '../../modules/scheduling/store/schedulingStore';
import { positionLabel } from '../../modules/scheduling/utils/positionLabels';
import OutreachTag from '../../modules/scheduling/components/OutreachTag';
import { outreachTitle, rosterLocked } from '../../modules/scheduling/utils/shiftBoard';
import { useSignupWindow } from '../../modules/scheduling/hooks/useSignupWindow';
import { CalendarSubscribeCard } from './CalendarSubscribeCard';
import { MyHoursSummary } from './MyHoursSummary';
import { PastShiftsHistory } from './PastShiftsHistory';
import { buildPastRows, groupByMonth, monthHeading } from './pastShiftsModel';

/** How many upcoming shifts the swap "Specific shift" picker reads. */
const SWAP_TARGET_LIMIT = 50;

interface SwapFormState {
  mode: 'open' | 'shift' | 'exchange';
  target_shift_id: string;
  exchange_key: string;
  reason: string;
}

const EMPTY_SWAP_FORM: SwapFormState = { mode: 'open', target_shift_id: '', exchange_key: '', reason: '' };

// A member can hold one seat per shift, so shift + member names an exchange.
const exchangeKey = (c: ExchangeCandidate) => `${c.shift_id}:${c.user_id}`;

interface MyShiftsTabProps {
  onViewShift?: (shift: ShiftRecord) => void;
  /** Bumped by the page when the shift panel changes a shift, so this list re-reads. */
  refreshKey?: number;
}

export const MyShiftsTab: React.FC<MyShiftsTabProps> = ({ onViewShift, refreshKey = 0 }) => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const platoon = useAuthStore((s) => s.user?.platoon);
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const platoonsEnabled = useSchedulingStore((s) => s.platoonsEnabled);
  const loadSettings = useSchedulingStore((s) => s.loadSettings);
  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);
  const signupWindow = useSignupWindow();
  const settingsLoaded = useSchedulingStore((s) => s.settingsLoaded);
  const canManageSchedules = useAuthStore((s) => s.checkPermission('scheduling.manage'));
  // Upcoming keeps a shift until midnight, but its roster locks at the shift's
  // end plus the grace period, and the server then refuses confirm and decline
  // for anyone but a scheduling admin. The same rule Shift Details applies
  // (`isRosterLocked` there), so a shift worked this morning stops offering
  // buttons that only earn an error. Unknown settings mean unlocked.
  const isLocked = (a: Assignment): boolean =>
    !!a.shift &&
    (a.shift.is_finalized ||
      (settingsLoaded && rosterLocked(a.shift, signupWindow, { canAssign: false, canManage: canManageSchedules })));
  const [searchParams] = useSearchParams();
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  // Said on the page: "No upcoming shifts" to a member whose list did not load
  // tells them they are not working.
  const [loadError, setLoadError] = useState<string | null>(null);
  const viewParam = searchParams.get('view');
  const [view, setView] = useState<'upcoming' | 'past' | 'hours'>(
    viewParam === 'past' || viewParam === 'hours' ? viewParam : 'upcoming'
  );

  // Attendance history for hours display, keyed by shift_id.
  const [attendanceMap, setAttendanceMap] = useState<Map<string, ShiftAttendanceRecord>>(new Map());
  // Credited hours by month, the Hours tab's figures, for the Past view's
  // totals. Null when they could not be loaded.
  const [creditHistory, setCreditHistory] = useState<MemberHoursMonth[] | null>(null);

  // Swap request modal
  const [showSwapModal, setShowSwapModal] = useState(false);
  const [swapAssignment, setSwapAssignment] = useState<Assignment | null>(null);
  const [swapForm, setSwapForm] = useState<SwapFormState>(EMPTY_SWAP_FORM);
  const [submittingSwap, setSubmittingSwap] = useState(false);
  const [availableShifts, setAvailableShifts] = useState<ShiftRecord[]>([]);
  const [availableShiftsLoading, setAvailableShiftsLoading] = useState(false);
  const [availableShiftsTruncated, setAvailableShiftsTruncated] = useState(false);
  const [availableShiftsFailed, setAvailableShiftsFailed] = useState(false);
  // Exchange picker: seats the server says both members qualify for. `null`
  // until loaded, so "loading" and "nobody qualifies" read differently.
  const [exchangeCandidates, setExchangeCandidates] = useState<ExchangeCandidate[] | null>(null);
  const [exchangeError, setExchangeError] = useState<string | null>(null);

  // Time off modal
  const [showTimeOffModal, setShowTimeOffModal] = useState(false);
  const [timeOffForm, setTimeOffForm] = useState({ start_date: '', end_date: '', reason: '' });
  const [submittingTimeOff, setSubmittingTimeOff] = useState(false);

  // Inline confirmation for decline
  const [confirmingDecline, setConfirmingDecline] = useState<string | null>(null);
  const decliningRef = useRef<Set<string>>(new Set());

  // Per-button loading states
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // Bulk selection for confirm/decline
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkActioning, setBulkActioning] = useState(false);

  // Refs for modal focus management
  const swapModalRef = useRef<HTMLDivElement>(null);
  const timeOffModalRef = useRef<HTMLDivElement>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [assignData, attHistory, hoursHistory] = await Promise.all([
        schedulingService.getMyAssignments(),
        schedulingService.getAllMyAttendanceHistory().catch(() => []),
        schedulingService.getMyHoursHistory().catch(() => null),
      ]);
      setAssignments(assignData);
      setCreditHistory(hoursHistory?.history ?? null);
      const map = new Map<string, ShiftAttendanceRecord>();
      for (const att of attHistory) {
        map.set(att.shift_id, att);
      }
      setAttendanceMap(map);
      setLoadError(null);
    } catch (err) {
      setLoadError(getErrorMessage(err, 'Failed to load your shifts'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const handleConfirm = async (assignmentId: string) => {
    setConfirmingId(assignmentId);
    try {
      await schedulingService.confirmAssignment(assignmentId);
      toast.success('Shift confirmed');
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to confirm shift'));
    } finally {
      setConfirmingId(null);
    }
  };

  const handleDecline = async (assignmentId: string) => {
    // A ref, not state: a second tap in the same tick sees it, where it would
    // not yet see a re-render. Without it the success toast was followed by
    // "Failed to decline shift" from the duplicate request.
    if (decliningRef.current.has(assignmentId)) return;
    decliningRef.current.add(assignmentId);
    try {
      await schedulingService.declineAssignment(assignmentId);
      toast.success('Shift declined');
      setConfirmingDecline(null);
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to decline shift'));
    } finally {
      decliningRef.current.delete(assignmentId);
    }
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Escape key closes modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSwapModal) setShowSwapModal(false);
        else if (showTimeOffModal) setShowTimeOffModal(false);
        else if (confirmingDecline) setConfirmingDecline(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showSwapModal, showTimeOffModal, confirmingDecline]);

  // Focus management: auto-focus first interactive element when modal opens
  useEffect(() => {
    if (showSwapModal) swapModalRef.current?.querySelector<HTMLElement>('select, input, textarea')?.focus();
  }, [showSwapModal]);
  useEffect(() => {
    if (showTimeOffModal) timeOffModalRef.current?.querySelector<HTMLElement>('input')?.focus();
  }, [showTimeOffModal]);

  const openSwapRequest = async (assignment: Assignment) => {
    setSwapAssignment(assignment);
    setSwapForm(EMPTY_SWAP_FORM);
    setExchangeCandidates(null);
    setExchangeError(null);
    setShowSwapModal(true);
    setAvailableShifts([]);
    setAvailableShiftsTruncated(false);
    setAvailableShiftsFailed(false);
    setAvailableShiftsLoading(true);
    // Load available shifts for the picker
    try {
      const today = getTodayLocalDate(tz);
      const data = await schedulingService.getShifts({ start_date: today, limit: SWAP_TARGET_LIMIT });
      // A cancelled shift is not happening, and a shift the member already
      // holds a seat on is not one they can swap into. The server files both
      // without complaint, so the request would reach an officer's queue only
      // to be refused there.
      const alreadyOn = new Set(
        assignments
          .filter((a) => a.status !== AssignmentStatus.DECLINED && a.status !== AssignmentStatus.CANCELLED)
          .map((a) => a.shift_id)
      );
      const shifts = data.shifts.filter(
        (s) => s.id !== assignment.shift_id && s.status !== 'cancelled' && !alreadyOn.has(s.id)
      );
      setAvailableShifts(shifts);
      setAvailableShiftsTruncated(data.total > data.shifts.length);
      // "Specific Shift" may have been chosen while the list was in flight,
      // which left it on the 'pick' placeholder; an unchosen target would be
      // filed as an open giveaway, so settle it on the first shift now.
      const first = shifts[0];
      if (first) {
        setSwapForm((p) =>
          p.mode === 'shift' && (p.target_shift_id === 'pick' || !p.target_shift_id)
            ? { ...p, target_shift_id: first.id }
            : p
        );
      }
    } catch {
      // An open swap can still be sent; asking for a specific shift says why not.
      setAvailableShiftsFailed(true);
    } finally {
      setAvailableShiftsLoading(false);
    }
  };

  const chooseExchange = async () => {
    setSwapForm((p) => ({ ...p, mode: 'exchange' }));
    if (!swapAssignment || exchangeCandidates !== null) return;
    setExchangeError(null);
    try {
      const candidates = await schedulingService.getExchangeCandidates(swapAssignment.shift_id);
      setExchangeCandidates(candidates);
      const first = candidates[0];
      if (first) setSwapForm((p) => ({ ...p, exchange_key: exchangeKey(first) }));
    } catch (err) {
      setExchangeCandidates([]);
      setExchangeError(getErrorMessage(err, 'Could not load who you can exchange with.'));
    }
  };

  const selectedExchange = exchangeCandidates?.find((c) => exchangeKey(c) === swapForm.exchange_key);

  const targetShiftChosen = availableShifts.some((s) => s.id === swapForm.target_shift_id);
  const swapBlockedReason =
    swapForm.mode === 'shift' && !targetShiftChosen
      ? availableShiftsLoading
        ? 'Loading shifts — choose one before submitting.'
        : availableShiftsFailed
          ? 'The list of shifts could not be loaded. Close this and try again, or choose Open Swap.'
          : 'No upcoming shift is available to ask for. Choose Open Swap instead.'
      : null;

  const handleSwapRequest = async () => {
    if (!swapAssignment) return;
    if (swapForm.mode === 'exchange' && !selectedExchange) {
      toast.error('Choose who to exchange with');
      return;
    }
    if (swapBlockedReason) {
      toast.error(swapBlockedReason);
      return;
    }
    setSubmittingSwap(true);
    try {
      await schedulingService.createSwapRequest({
        offering_shift_id: swapAssignment.shift_id,
        requesting_shift_id:
          swapForm.mode === 'exchange'
            ? selectedExchange?.shift_id
            : swapForm.mode === 'shift'
              ? swapForm.target_shift_id
              : undefined,
        target_user_id: swapForm.mode === 'exchange' ? selectedExchange?.user_id : undefined,
        reason: swapForm.reason || undefined,
      });
      toast.success('Swap request sent — track it on the Requests tab');
      setShowSwapModal(false);
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to submit swap request'));
    } finally {
      setSubmittingSwap(false);
    }
  };

  // Check for conflicting assignments during time-off date range
  const timeOffConflicts = useMemo(() => {
    if (!timeOffForm.start_date) return [];
    const start = timeOffForm.start_date;
    const end = timeOffForm.end_date || timeOffForm.start_date;
    return assignments.filter((a) => {
      const shiftDate = a.shift?.shift_date || '';
      return (
        shiftDate >= start &&
        shiftDate <= end &&
        a.status !== AssignmentStatus.DECLINED &&
        a.status !== AssignmentStatus.CANCELLED
      );
    });
  }, [assignments, timeOffForm.start_date, timeOffForm.end_date]);

  const handleTimeOffRequest = async () => {
    if (!timeOffForm.start_date) {
      toast.error('Start date is required');
      return;
    }
    setSubmittingTimeOff(true);
    try {
      await schedulingService.createTimeOff({
        start_date: timeOffForm.start_date,
        end_date: timeOffForm.end_date || timeOffForm.start_date,
        reason: timeOffForm.reason || undefined,
      });
      toast.success('Time off request sent — track it on the Requests tab');
      setShowTimeOffModal(false);
      setTimeOffForm({ start_date: '', end_date: '', reason: '' });
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to submit time off request'));
    } finally {
      setSubmittingTimeOff(false);
    }
  };

  const today = getTodayLocalDate(tz);
  // A shift is filed under the date it starts. An overnight one is still being
  // worked after midnight, so it stays in Upcoming, with its actions, until it
  // ends.
  const isPast = (a: Assignment): boolean => {
    if ((a.shift?.shift_date || '') >= today) return false;
    const end = a.shift?.end_time ? new Date(a.shift.end_time).getTime() : NaN;
    return !(end > Date.now());
  };
  // Soonest first, so the month sections read in calendar order. start_time
  // breaks ties between two shifts on one day.
  const upcoming = assignments
    .filter((a) => {
      return !isPast(a) && a.status !== AssignmentStatus.DECLINED && a.status !== AssignmentStatus.CANCELLED;
    })
    .sort(
      (a, b) =>
        (a.shift?.shift_date ?? '').localeCompare(b.shift?.shift_date ?? '') ||
        (a.shift?.start_time ?? '').localeCompare(b.shift?.start_time ?? '')
    );
  // The same calendar grouping the Past view uses. No attendance is passed: an
  // upcoming shift has no hours yet, so its headers count shifts only.
  const upcomingMonths = groupByMonth(buildPastRows(upcoming, new Map()), 'soonest');
  // A declined or cancelled seat is a shift the member did not work, so it is
  // not part of their history. If attendance shows they worked it anyway, the
  // attendance-only path below still lists it, with its hours.
  const pastAssignments = assignments.filter((a) => {
    return isPast(a) && a.status !== AssignmentStatus.DECLINED && a.status !== AssignmentStatus.CANCELLED;
  });

  // Past shifts may exist as ShiftAttendance records without a corresponding
  // ShiftAssignment row (walk-on attendance, deleted assignments). Synthesize
  // assignment-shaped entries for those so the Past list matches the hours
  // counted on the dashboard. The synthetic 'completed' status isn't in the
  // backend AssignmentStatus enum, so we cast through unknown.
  const assignedShiftIds = new Set(
    [...pastAssignments, ...upcoming].map((a) => a.shift_id).filter((id): id is string => Boolean(id))
  );
  const attendanceOnlyPast = [...attendanceMap.entries()]
    .filter(([shiftId, att]) => {
      if (assignedShiftIds.has(shiftId)) return false;
      const date = att.shift_date || '';
      return date && date < today;
    })
    .map(([shiftId, att]) => ({
      id: `attendance-${att.id}`,
      user_id: '',
      shift_id: shiftId,
      position: '—',
      status: 'completed',
      shift: {
        id: shiftId,
        shift_date: att.shift_date || '',
        start_time: att.shift_start_time || '',
        end_time: att.shift_end_time,
      },
    })) as unknown as Assignment[];

  const past = [...pastAssignments, ...attendanceOnlyPast].sort((a, b) => {
    const dateA = a.shift?.shift_date || '';
    const dateB = b.shift?.shift_date || '';
    return dateB.localeCompare(dateA);
  });

  // Bulk selection helpers — must be after 'upcoming' is defined
  const pendingAssigned = upcoming.filter((a) => a.status === AssignmentStatus.ASSIGNED && !isLocked(a));
  const allPendingSelected = pendingAssigned.length > 0 && pendingAssigned.every((a) => selectedIds.has(a.id));

  const toggleSelectAll = () => {
    if (allPendingSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(pendingAssigned.map((a) => a.id)));
    }
  };

  // Only seats still waiting for an answer. A row answered by its own button
  // stays in `selectedIds`, and Decline All would then give up the shift the
  // member had just confirmed.
  const selected = pendingAssigned.filter((a) => selectedIds.has(a.id));

  const handleBulkConfirm = async () => {
    setBulkActioning(true);
    let count = 0;
    let failed = 0;
    for (const { id } of selected) {
      try {
        await schedulingService.confirmAssignment(id);
        count++;
      } catch {
        failed++;
      }
    }
    if (count > 0) toast.success(`${count} shift${count > 1 ? 's' : ''} confirmed`);
    if (failed > 0) toast.error(`${failed} shift${failed > 1 ? 's' : ''} could not be confirmed`);
    setSelectedIds(new Set());
    setBulkActioning(false);
    void loadData();
  };

  const handleBulkDecline = async () => {
    const shifts = selected.length === 1 ? 'this shift' : `these ${selected.length} shifts`;
    const agreed = await confirm({
      title: `Decline ${shifts}?`,
      message: `You give up your seat on ${shifts}, which then opens for someone else.`,
      confirmLabel: 'Decline',
      cancelLabel: selected.length === 1 ? 'Keep it' : 'Keep them',
    });
    if (!agreed) return;
    setBulkActioning(true);
    let count = 0;
    let failed = 0;
    for (const { id } of selected) {
      try {
        await schedulingService.declineAssignment(id);
        count++;
      } catch {
        failed++;
      }
    }
    if (count > 0) toast.success(`${count} shift${count > 1 ? 's' : ''} declined`);
    if (failed > 0) toast.error(`${failed} shift${failed > 1 ? 's' : ''} could not be declined`);
    setSelectedIds(new Set());
    setBulkActioning(false);
    void loadData();
  };

  const inputCls = 'form-input py-2.5 focus:ring-violet-500';

  if (loading) {
    return (
      <div
        className="flex items-center justify-center py-20"
        role="status"
        aria-live="polite"
        aria-label="Loading shifts"
      >
        <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
        <span className="sr-only">Loading your shifts…</span>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
        <p>Your shifts could not be loaded. {loadError}</p>
        <button type="button" className="btn-secondary btn-sm" onClick={() => void loadData()}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!atStation && <CalendarSubscribeCard />}
      {/* Actions Bar */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <div className="bg-theme-input-bg flex rounded-lg p-1">
            <button
              onClick={() => setView('upcoming')}
              className={`flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-colors sm:flex-none ${view === 'upcoming' ? 'bg-violet-700 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
            >
              Upcoming ({upcoming.length})
            </button>
            <button
              onClick={() => setView('past')}
              className={`flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-colors sm:flex-none ${view === 'past' ? 'bg-violet-700 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
            >
              Past ({past.length})
            </button>
            <button
              onClick={() => setView('hours')}
              className={`flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-colors sm:flex-none ${view === 'hours' ? 'bg-violet-700 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
            >
              Hours
            </button>
          </div>
          {platoonsEnabled && platoon && (
            <span className="rounded-lg border border-violet-500/20 bg-violet-500/10 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-violet-700 dark:text-violet-300">
              Platoon {platoon}
            </span>
          )}
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <button
            onClick={() => {
              setTimeOffForm({ start_date: '', end_date: '', reason: '' });
              setShowTimeOffModal(true);
            }}
            className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 flex flex-1 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm transition-colors sm:flex-none"
          >
            <CalendarOff className="h-4 w-4" /> Request Time Off
          </button>
          <Link
            to="/notifications?filter=schedule_change"
            className="text-theme-text-muted hover:bg-theme-surface-hover touch-target-phone flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm transition-colors hover:text-violet-600 dark:hover:text-violet-400"
            title="View scheduling notification history"
            // On a phone the link is only a bell; a `title` is not a
            // dependable accessible name there.
            aria-label="View scheduling notification history"
          >
            <Bell className="h-4 w-4" />
            <span className="hidden sm:inline">Alerts</span>
          </Link>
        </div>
      </div>

      {/* Bulk action bar */}
      {view === 'upcoming' && pendingAssigned.length > 1 && (
        <div className="bg-theme-surface-hover/50 border-theme-surface-border flex items-center justify-between gap-3 rounded-lg border p-3">
          <label className="text-theme-text-secondary flex cursor-pointer items-center gap-2 text-sm select-none">
            <input
              type="checkbox"
              checked={allPendingSelected}
              onChange={toggleSelectAll}
              className="border-theme-input-border h-4 w-4 rounded text-violet-600 focus:ring-violet-500"
            />
            {/* "pending" contradicted the Assigned badge on every row it
                covered. These are assigned shifts awaiting the member's own
                confirmation, so say that. */}
            {selected.length > 0
              ? `${selected.length} selected`
              : `Select all ${pendingAssigned.length} awaiting your confirmation`}
          </label>
          {selected.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  void handleBulkConfirm();
                }}
                disabled={bulkActioning}
                className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-800 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" /> Confirm All
              </button>
              <button
                onClick={() => {
                  void handleBulkDecline();
                }}
                disabled={bulkActioning}
                className="inline-flex items-center gap-1 rounded-lg bg-red-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-900 disabled:opacity-50"
              >
                <XCircle className="h-3.5 w-3.5" /> Decline All
              </button>
            </div>
          )}
        </div>
      )}

      {view === 'hours' && <MyHoursSummary />}

      {view === 'past' && (
        <PastShiftsHistory
          past={past}
          attendanceByShift={attendanceMap}
          creditHistory={creditHistory}
          onViewShift={onViewShift}
        />
      )}

      {/* Upcoming shift list */}
      {view === 'upcoming' &&
        (upcoming.length === 0 ? (
          <div className="border-theme-surface-border rounded-xl border border-dashed py-16 text-center">
            <Clock className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
            <h3 className="text-theme-text-primary mb-1 text-lg font-medium">No upcoming shifts</h3>
            <p className="text-theme-text-muted mx-auto max-w-sm text-sm">
              You have no shifts coming up. Find one to sign up for on the Open Shifts tab.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {upcomingMonths.map((group) => (
              <section key={group.key} aria-labelledby={`upcoming-shifts-${group.key}-heading`} className="space-y-3">
                <div className="surface-secondary-opaque border-theme-surface-border mobile-header-inset sticky z-10 flex items-baseline justify-between gap-3 rounded-lg border px-4 py-2 md:top-[env(safe-area-inset-top)]">
                  <h3
                    id={`upcoming-shifts-${group.key}-heading`}
                    className="text-theme-text-primary text-sm font-semibold tracking-wide uppercase"
                  >
                    {monthHeading(group)}
                  </h3>
                  <span className="text-theme-text-muted text-xs">
                    {`${group.shifts} ${group.shifts === 1 ? 'shift' : 'shifts'}`}
                  </span>
                </div>
                {group.rows.map(({ assignment }) => {
                  const shift = assignment.shift;
                  const statusColor = ASSIGNMENT_STATUS_COLORS[assignment.status] || ASSIGNMENT_STATUS_COLORS.assigned;
                  // A calendar date, not an instant: formatted as written, so a viewer
                  // whose browser is hours from the department still sees its day.
                  const shiftDay = shift?.shift_date
                    ? formatCalendarDate(shift.shift_date, { weekday: 'short', month: 'short', day: 'numeric' })
                    : null;
                  // Every row carries the same four actions, so each needs the
                  // shift in its name or a screen reader hears "Confirm" per row
                  // with nothing to tell them apart.
                  const when = shiftDay
                    ? `${shiftDay}${shift?.start_time ? `, ${formatTime(shift.start_time, tz)}` : ''}`
                    : 'an unknown date';

                  return (
                    <div key={assignment.id} className="card hover:border-theme-text-muted/30 p-4 sm:p-5">
                      {/* Stacks on a phone so the actions get a full-width row of
                    their own. They carry visible labels, and a phone has no
                    hover to reveal a title attribute — four bare glyphs on the
                    screen members open most is where a mis-tap costs a seat on
                    the truck. */}
                      <div className="split-row gap-3 sm:items-center">
                        <div className="split-row-main flex items-center gap-3 sm:gap-4">
                          {assignment.status === AssignmentStatus.ASSIGNED &&
                            !isLocked(assignment) &&
                            pendingAssigned.length > 1 && (
                              <input
                                type="checkbox"
                                checked={selectedIds.has(assignment.id)}
                                onChange={() => toggleSelection(assignment.id)}
                                className="border-theme-input-border h-4 w-4 shrink-0 rounded text-violet-600 focus:ring-violet-500"
                                aria-label={`Select shift for ${shiftDay ?? 'unknown date'}`}
                              />
                            )}
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-500/10 sm:h-12 sm:w-12">
                            <Clock className="h-5 w-5 text-violet-500 sm:h-6 sm:w-6" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-theme-text-primary truncate text-sm font-semibold sm:text-base">
                              {shiftDay ?? 'Unknown Date'}
                            </p>
                            <p className="text-theme-text-secondary text-xs sm:text-sm">
                              {shift?.start_time
                                ? `${formatTime(shift.start_time, tz)}${shift.end_time ? ` - ${formatTime(shift.end_time, tz)}` : ''}`
                                : ''}
                            </p>
                            {shift && outreachTitle(shift) && (
                              <p className="text-theme-text-primary mt-0.5 flex flex-wrap items-center gap-2 text-xs font-medium sm:text-sm">
                                {outreachTitle(shift)}
                                <OutreachTag />
                              </p>
                            )}
                            <div className="mt-0.5 flex flex-wrap items-center gap-2">
                              {/* Keyed on either field, not on the name. `unit_number`
                            is the required department identifier ("Engine 5")
                            and `name` an optional nickname ("Old Reliable"), so
                            gating on the name hid the rig entirely for any
                            apparatus without one — the exact fact this row was
                            changed to show. */}
                              {(shift?.apparatus_unit_number || shift?.apparatus_name) && (
                                <p className="text-theme-text-secondary text-xs font-medium">
                                  {[shift.apparatus_unit_number, shift.apparatus_name].filter(Boolean).join(' — ')}
                                </p>
                              )}
                              {/* On an outreach signup sheet the seat is a plain
                            `volunteer` and the job the member chose lives on
                            outreach_role — showing the position alone tells
                            them they are a Volunteer and loses the role. */}
                              <p className="text-theme-text-muted text-xs capitalize">
                                {assignment.outreach_role_label ? (
                                  `Role: ${assignment.outreach_role_label}`
                                ) : (
                                  <>Position: {positionLabel(assignment.position)}</>
                                )}
                              </p>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize sm:hidden ${statusColor}`}
                              >
                                {enumLabel(assignment.status)}
                              </span>
                              {(() => {
                                const att = shift ? attendanceMap.get(shift.id) : undefined;
                                if (!att) return null;
                                if (att.checked_out_at && att.duration_minutes) {
                                  const hrs = formatHours(att.duration_minutes / 60);
                                  return (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-green-800 dark:text-green-400">
                                      <Clock className="h-3 w-3" aria-hidden="true" /> {hrs}h worked
                                    </span>
                                  );
                                }
                                if (att.checked_in_at) {
                                  return (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-400">
                                      <LogIn className="h-3 w-3" /> Checked in
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                            </div>
                          </div>
                        </div>
                        <div className="split-row-aside border-theme-surface-border flex flex-wrap items-center gap-2 border-t pt-3 sm:border-0 sm:pt-0">
                          <span
                            className={`hidden rounded-full border px-2.5 py-1 text-xs font-medium capitalize sm:inline-block ${statusColor}`}
                          >
                            {enumLabel(assignment.status)}
                          </span>
                          {assignment.status === AssignmentStatus.ASSIGNED &&
                            !isLocked(assignment) &&
                            confirmingDecline !== assignment.id && (
                              <>
                                <button
                                  onClick={() => {
                                    void handleConfirm(assignment.id);
                                  }}
                                  disabled={confirmingId === assignment.id}
                                  className="mobile-touch-target flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-green-700 transition-colors hover:bg-green-500/10 dark:text-green-400 dark:hover:bg-green-500/20"
                                  title="Confirm you are working this shift"
                                  aria-label={`Confirm shift on ${when}`}
                                >
                                  {confirmingId === assignment.id ? (
                                    <Loader2 className="h-5 w-5 animate-spin" />
                                  ) : (
                                    <Check className="h-5 w-5" />
                                  )}
                                  {/* Same verb as the bulk bar and the status badge —
                                a third phrasing for one action is the drift
                                this module already has too much of. */}
                                  <span>Confirm</span>
                                </button>
                                <button
                                  onClick={() => setConfirmingDecline(assignment.id)}
                                  className="mobile-touch-target flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
                                  title="Give this shift up so it can be re-filled"
                                  aria-label={`Decline shift on ${when}`}
                                >
                                  <XCircle className="h-5 w-5" />
                                  <span>Decline</span>
                                </button>
                              </>
                            )}
                          {confirmingDecline === assignment.id && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs text-red-500 dark:text-red-400">Decline?</span>
                              <button
                                onClick={() => {
                                  void handleDecline(assignment.id);
                                }}
                                className="btn-primary rounded-md px-2 py-1 text-xs"
                                aria-label="Confirm decline"
                              >
                                Yes
                              </button>
                              <button
                                onClick={() => setConfirmingDecline(null)}
                                className="text-theme-text-muted hover:text-theme-text-primary px-2 py-1 text-xs"
                                aria-label="Cancel decline"
                              >
                                No
                              </button>
                            </div>
                          )}
                          <button
                            onClick={() => {
                              void openSwapRequest(assignment);
                            }}
                            className="text-theme-text-secondary mobile-touch-target flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-violet-500/10 hover:text-violet-600"
                            title="Ask someone to swap shifts with you"
                            aria-label={`Swap shift on ${when}`}
                          >
                            <ArrowLeftRight className="h-5 w-5" />
                            <span>Swap</span>
                          </button>
                          {shift && onViewShift && (
                            <button
                              onClick={() => onViewShift(shift)}
                              className="text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-surface-hover mobile-touch-target flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors"
                              title="Open the full shift details"
                              aria-label={`Details for shift on ${when}`}
                            >
                              <ChevronDown className="h-5 w-5" />
                              <span>Details</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        ))}

      {/* Swap Request Modal */}
      {showSwapModal && (
        <div
          className="modal-overlay z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Request shift swap"
        >
          <DialogPanel
            onClose={() => setShowSwapModal(false)}
            ref={swapModalRef}
            className="modal-panel-scroll w-full max-w-md"
          >
            <div className="border-theme-surface-border border-b p-6">
              <h2 className="text-theme-text-primary text-lg font-bold">Request Shift Swap</h2>
              <p className="text-theme-text-secondary mt-1 text-sm">
                {swapAssignment?.shift?.shift_date
                  ? `Ask to swap your shift on ${formatCalendarDate(swapAssignment.shift.shift_date, { weekday: 'short', month: 'short', day: 'numeric' })}`
                  : 'Ask to swap your shift'}
              </p>
            </div>
            <div className="space-y-4 p-6">
              {/* Swap type selector */}
              <div>
                <p id="swap-type-label" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                  Swap Type
                </p>
                <div role="group" aria-labelledby="swap-type-label" className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={swapForm.mode === 'open'}
                    onClick={() => setSwapForm((p) => ({ ...p, mode: 'open', target_shift_id: '' }))}
                    className={`rounded-lg border p-3 text-left text-sm transition-colors ${
                      swapForm.mode === 'open'
                        ? 'text-theme-text-primary border-violet-500 bg-violet-500/10'
                        : 'border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover'
                    }`}
                  >
                    <span className="block font-medium">Open Swap</span>
                    {/* Offered on the Requests tab to every member the signup
                        eligibility rule clears for this seat; the first to pick
                        it up takes the seat (W33-4). */}
                    <span className="text-theme-text-muted text-xs">
                      Offered to members cleared for your seat; it stays yours until one picks it up
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={swapForm.mode === 'shift'}
                    onClick={() =>
                      setSwapForm((p) => ({ ...p, mode: 'shift', target_shift_id: availableShifts[0]?.id ?? 'pick' }))
                    }
                    className={`rounded-lg border p-3 text-left text-sm transition-colors ${
                      swapForm.mode === 'shift'
                        ? 'text-theme-text-primary border-violet-500 bg-violet-500/10'
                        : 'border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover'
                    }`}
                  >
                    <span className="block font-medium">Specific Shift</span>
                    <span className="text-theme-text-muted text-xs">Choose which shift you want</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={swapForm.mode === 'exchange'}
                    onClick={() => {
                      void chooseExchange();
                    }}
                    className={`col-span-2 rounded-lg border p-3 text-left text-sm transition-colors ${
                      swapForm.mode === 'exchange'
                        ? 'text-theme-text-primary border-violet-500 bg-violet-500/10'
                        : 'border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover'
                    }`}
                  >
                    <span className="block font-medium">Exchange With a Member</span>
                    <span className="text-theme-text-muted text-xs">Trade seats: you take theirs, they take yours</span>
                  </button>
                </div>
              </div>
              {/* Exchange picker — the server lists only seats both members qualify for */}
              {swapForm.mode === 'exchange' && (
                <div>
                  <label htmlFor="swap-exchange" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                    Exchange With
                  </label>
                  {exchangeCandidates === null ? (
                    <p className="text-theme-text-muted text-sm">Loading who you can exchange with…</p>
                  ) : exchangeError ? (
                    <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                      {exchangeError}
                    </p>
                  ) : exchangeCandidates.length === 0 ? (
                    <p className="text-theme-text-muted text-sm">
                      No upcoming seat you could exchange for. Both members must be qualified for the seat they would
                      take.
                    </p>
                  ) : (
                    <>
                      <select
                        id="swap-exchange"
                        value={swapForm.exchange_key}
                        onChange={(e) => setSwapForm((p) => ({ ...p, exchange_key: e.target.value }))}
                        className={inputCls}
                      >
                        {exchangeCandidates.map((c) => (
                          <option key={exchangeKey(c)} value={exchangeKey(c)}>
                            {formatCalendarDate(c.shift_date, { weekday: 'short', month: 'short', day: 'numeric' })}
                            {c.start_time ? ` ${formatTime(c.start_time, tz)}` : ''} — {c.user_name || 'Member'}
                            {c.position ? ` (${positionLabel(c.position)})` : ''}
                          </option>
                        ))}
                      </select>
                      <p className="text-theme-text-muted mt-1 text-xs">
                        Only members qualified for your seat, on seats you are qualified for, are listed.
                      </p>
                    </>
                  )}
                </div>
              )}
              {/* Target shift picker — only shown when "Specific Shift" is selected */}
              {swapForm.mode === 'shift' && (
                <div>
                  <label
                    htmlFor="swap-target-shift"
                    className="text-theme-text-secondary mb-1 block text-sm font-medium"
                  >
                    Select Shift
                  </label>
                  <select
                    id="swap-target-shift"
                    value={swapForm.target_shift_id}
                    onChange={(e) => setSwapForm((p) => ({ ...p, target_shift_id: e.target.value }))}
                    className={inputCls}
                  >
                    {availableShifts.length === 0 && (
                      <option value="pick" disabled>
                        {availableShiftsLoading
                          ? 'Loading shifts…'
                          : availableShiftsFailed
                            ? 'Shifts not loaded'
                            : 'No shifts available'}
                      </option>
                    )}
                    {availableShifts.map((s) => {
                      return (
                        <option key={s.id} value={s.id}>
                          {formatCalendarDate(s.shift_date, { weekday: 'short', month: 'short', day: 'numeric' })}{' '}
                          {formatTime(s.start_time, tz)}
                          {s.end_time ? ` - ${formatTime(s.end_time, tz)}` : ''}
                          {s.apparatus_unit_number ? ` (${s.apparatus_unit_number})` : ''}
                        </option>
                      );
                    })}
                  </select>
                  {availableShiftsTruncated && (
                    <p className="text-theme-text-muted mt-1 text-xs">
                      Only the next {SWAP_TARGET_LIMIT} shifts are listed; shifts further out are not shown.
                    </p>
                  )}
                </div>
              )}
              <div>
                <label htmlFor="swap-reason" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                  Reason
                </label>
                <textarea
                  id="swap-reason"
                  value={swapForm.reason}
                  onChange={(e) => setSwapForm((p) => ({ ...p, reason: e.target.value }))}
                  rows={3}
                  placeholder="Reason for swap request"
                  className={inputCls + ' resize-none'}
                />
              </div>
            </div>
            <div className="border-theme-surface-border flex flex-wrap items-center justify-end gap-3 border-t p-6">
              {swapBlockedReason && (
                <p id="swap-blocked-reason" className="text-theme-text-muted mr-auto text-sm">
                  {swapBlockedReason}
                </p>
              )}
              <button
                onClick={() => setShowSwapModal(false)}
                className="text-theme-text-secondary touch:min-h-11 px-4 py-2"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  void handleSwapRequest();
                }}
                disabled={
                  submittingSwap || (swapForm.mode === 'exchange' && !selectedExchange) || swapBlockedReason !== null
                }
                aria-describedby={swapBlockedReason ? 'swap-blocked-reason' : undefined}
                className="touch:min-h-11 rounded-lg bg-violet-700 px-4 py-2 text-white hover:bg-violet-800 disabled:opacity-50"
              >
                {submittingSwap ? 'Submitting…' : 'Submit Request'}
              </button>
            </div>
          </DialogPanel>
        </div>
      )}

      {/* Time Off Modal */}
      {showTimeOffModal && (
        <div
          className="modal-overlay z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Request time off"
        >
          <DialogPanel
            onClose={() => setShowTimeOffModal(false)}
            ref={timeOffModalRef}
            className="modal-panel-scroll w-full max-w-md"
          >
            <div className="border-theme-surface-border border-b p-6">
              <h2 className="text-theme-text-primary text-lg font-bold">Request Time Off</h2>
            </div>
            <div className="space-y-4 p-6">
              <div className="form-grid-2">
                <div>
                  <label htmlFor="timeoff-start" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                    Start Date *
                  </label>
                  <input
                    id="timeoff-start"
                    type="date"
                    value={timeOffForm.start_date}
                    onChange={(e) => setTimeOffForm((p) => ({ ...p, start_date: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="timeoff-end" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                    End Date
                  </label>
                  <input
                    id="timeoff-end"
                    type="date"
                    value={timeOffForm.end_date}
                    onChange={(e) => setTimeOffForm((p) => ({ ...p, end_date: e.target.value }))}
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="timeoff-reason" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                  Reason
                </label>
                <textarea
                  id="timeoff-reason"
                  value={timeOffForm.reason}
                  onChange={(e) => setTimeOffForm((p) => ({ ...p, reason: e.target.value }))}
                  rows={3}
                  placeholder="Reason for time off (helps your officer understand the request)"
                  className={inputCls + ' resize-none'}
                />
              </div>
              {timeOffConflicts.length > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <div className="text-sm text-amber-700 dark:text-amber-300">
                    <p className="font-medium">
                      You have {timeOffConflicts.length} shift{timeOffConflicts.length > 1 ? 's' : ''} during this
                      period:
                    </p>
                    <ul className="mt-1 space-y-0.5 text-xs">
                      {timeOffConflicts.map((a) => (
                        <li key={a.id}>
                          {a.shift?.shift_date
                            ? formatCalendarDate(a.shift.shift_date, {
                                weekday: 'short',
                                month: 'short',
                                day: 'numeric',
                              })
                            : 'Unknown date'}
                          {a.shift?.start_time ? ` at ${formatTime(a.shift.start_time, tz)}` : ''}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs">
                      If this is approved, you are taken off these shifts and an officer will need to fill them.
                    </p>
                  </div>
                </div>
              )}
            </div>
            <div className="border-theme-surface-border flex justify-end gap-3 border-t p-6">
              <button
                onClick={() => setShowTimeOffModal(false)}
                className="text-theme-text-secondary touch:min-h-11 px-4 py-2"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  void handleTimeOffRequest();
                }}
                disabled={submittingTimeOff || !timeOffForm.start_date}
                className="touch:min-h-11 rounded-lg bg-violet-700 px-4 py-2 text-white hover:bg-violet-800 disabled:opacity-50"
              >
                {submittingTimeOff ? 'Submitting…' : 'Submit Request'}
              </button>
            </div>
          </DialogPanel>
        </div>
      )}
    </div>
  );
};

export default MyShiftsTab;
