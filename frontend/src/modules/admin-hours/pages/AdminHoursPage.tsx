/**
 * Admin Hours Page
 *
 * Personal view for members to see their logged admin hours, their progress
 * against the department's requirements, their active session, and to submit
 * hours manually.
 */

import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListChecks,
  LogOut,
  Pencil,
  Plus,
  Target,
  Timer,
  Undo2,
} from 'lucide-react';
import { useAdminHoursStore } from '../store/adminHoursStore';
import type { AdminHoursComplianceItem, AdminHoursEntry, AdminHoursEntryCreate } from '../types';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';
import { addCalendarDays, formatDate, formatTime, getTodayLocalDate, localToUTC } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { useFirstLoadHold } from '../../../hooks/useFirstLoadHold';
import { useAuthStore } from '../../../stores/authStore';
import { useConfirm } from '../../../contexts/ConfirmContext';
import DateTimeQuarterHour from '../../../components/ux/DateTimeQuarterHour';
import { FormField } from '../../../components/ux/FormField';
import { mapServerFieldErrors, type ServerFieldSpec } from '../../../utils/serverFieldErrors';
import { NfcTapButton } from '../../../components/nfc/NfcTapButton';
import { formatDuration } from '../utils/formatDuration';
import { QUARTER_HOUR, formatHours, formatHoursExact, roundHoursToQuarter } from '../../../utils/hoursFormatting';
import { endOfReportingDayUTC, startOfReportingDayUTC } from '../utils/reportingRange';
import { addHoursExact, syncEndToStartExact, resolveEndUtc, type DerivedEndTime } from '../utils/entryTimes';
import QuickDurationButtons from '../components/QuickDurationButtons';
import { NOTE_MAX_LENGTH } from '../components/categoryFields';
import MyEntryEditForm from '../components/MyEntryEditForm';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';

type ManualField = 'category_id' | 'clock_in_at' | 'clock_out_at' | 'description';

/** The manual entry's fields as a 422 names them; `AdminHoursEntryCreate` is snake_case with no max_length. */

// A compliance period's end arrives as the exclusive bound, the department's
// midnight that opens the next period; the last day of this one is the
// instant before it. Formatting the bound itself named January 1.
const lastInstantBefore = (exclusiveEnd: string): string => new Date(Date.parse(exclusiveEnd) - 1).toISOString();

const MANUAL_SERVER_FIELDS: Record<ManualField, ServerFieldSpec> = {
  category_id: { label: 'Category' },
  clock_in_at: { label: 'Start Time' },
  clock_out_at: { label: 'End Time' },
  description: { label: 'Description', maxLength: NOTE_MAX_LENGTH },
};

const MANUAL_FIELD_IDS: Record<ManualField, string> = {
  category_id: 'manual-category',
  clock_in_at: 'manual-clock-in',
  clock_out_at: 'manual-clock-out',
  description: 'manual-description',
};
import { entryMethodLabel } from '../utils/entryMethod';
import { EntrySystemMarks } from '../components/EntrySystemMarks';
import { entryStatusLabel } from '../utils/entryStatus';
import { leaveReductionNote } from '../utils/leaveReduction';

const PAGE_SIZE = 20;

// `phrase` reads as a trailing clause ("No hours logged <phrase>"), which is
// the only form that stays grammatical across a named window and all time.
const PERIOD_OPTIONS = [
  { value: 'month', label: 'This month', phrase: 'this month' },
  { value: '30-days', label: 'Last 30 days', phrase: 'in the last 30 days' },
  { value: 'year', label: 'This year', phrase: 'this year' },
  { value: 'all', label: 'All time', phrase: 'yet' },
] as const;

type ReportingPeriod = (typeof PERIOD_OPTIONS)[number]['value'];

/**
 * Reporting periods are derived from the department's calendar date rather
 * than the browser's: a member in a station west of the browser's timezone
 * would otherwise see "this month" start a day early on the first of a month.
 */
const reportingDaysFor = (period: ReportingPeriod, timezone: string): { start: string; end: string } | null => {
  if (period === 'all') return null;
  const today = getTodayLocalDate(timezone);
  if (period === 'year') return { start: `${today.slice(0, 4)}-01-01`, end: today };
  if (period === 'month') return { start: `${today.slice(0, 7)}-01`, end: today };
  return { start: addCalendarDays(today, -29), end: today };
};

const pluralEntries = (count: number): string => `${count} ${count === 1 ? 'entry' : 'entries'}`;

// A member may still change an entry nobody has credited: one awaiting review,
// or one an officer rejected, which is how hours are sent back for correction.
// Approved hours are an officer's to change.
const isOpenToMember = (entry: AdminHoursEntry): boolean => entry.status === 'pending' || entry.status === 'rejected';

// Hours credited from event attendance follow the event's check-in record and
// are rewritten when the event is resynced, so they are withdrawn, not edited.
const isEditableByMember = (entry: AdminHoursEntry): boolean =>
  isOpenToMember(entry) && entry.entryMethod !== 'event_attendance';

const complianceStatusStyle = (status: string): { label: string; badge: string; bar: string } => {
  switch (status) {
    case 'compliant':
      return {
        label: 'On track',
        badge: 'bg-green-500/20 text-green-800 dark:text-green-400',
        bar: 'bg-green-500',
      };
    case 'at_risk':
      return {
        label: 'At risk',
        badge: 'bg-amber-500/20 text-amber-800 dark:text-amber-400',
        bar: 'bg-amber-500',
      };
    default:
      return {
        label: 'Behind',
        badge: 'bg-red-500/20 text-red-800 dark:text-red-400',
        bar: 'bg-red-500',
      };
  }
};

const AdminHoursPage: React.FC = () => {
  const tz = useTimezone();
  const currentUserId = useAuthStore((s) => s.user?.id);
  const { confirm } = useConfirm();
  const {
    categories,
    myEntries,
    myEntriesTotal,
    entriesLoading,
    activeSession,
    activeSessionLoading,
    mySummary,
    mySummaryLoading,
    mySummaryLoadFailed,
    myEntriesLoadFailed,
    error,
    fetchCategories,
    fetchMyEntries,
    fetchActiveSession,
    clockOut,
    fetchMySummary,
    clearError,
  } = useAdminHoursStore();

  const [showManualForm, setShowManualForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [clockingOut, setClockingOut] = useState(false);
  const [manualData, setManualData] = useState<AdminHoursEntryCreate>({
    category_id: '',
    clock_in_at: '',
    clock_out_at: '',
    description: '',
  });
  // The exact UTC instant behind `manualData.clock_out_at`, when it was
  // derived by a duration preset or a start-date shift rather than typed
  // directly. Kept so the real elapsed duration a member picked survives a
  // DST fall-back fold instead of being re-derived (and silently shortened)
  // from the ambiguous wall-clock string alone — see `resolveEndUtc`.
  const [manualEndPin, setManualEndPin] = useState<DerivedEndTime | null>(null);
  const [manualErrors, setManualErrors] = useState<Partial<Record<ManualField, string>>>({});
  const clearManualError = (field: ManualField) =>
    setManualErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });

  // Filters
  // The month people are currently reporting against is what they open this
  // page to check; the selector widens it from there.
  const [period, setPeriod] = useState<ReportingPeriod>('month');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [page, setPage] = useState(0);

  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [withdrawingEntryId, setWithdrawingEntryId] = useState<string | null>(null);
  const entriesSectionRef = useRef<HTMLElement>(null);
  const entriesHeadingRef = useRef<HTMLHeadingElement>(null);

  const [compliance, setCompliance] = useState<AdminHoursComplianceItem[]>([]);
  // Bumped to read requirement progress again once new hours are recorded: a
  // clock-out on a category that approves automatically credits them at once.
  const [complianceReads, setComplianceReads] = useState(0);
  const rereadCompliance = () => setComplianceReads((n) => n + 1);

  // The period drives both the totals and the entry list, so they are always
  // describing the same window — a summary that disagreed with the list under
  // it is the reading people trust least.
  const dateBounds = useMemo(() => {
    const days = reportingDaysFor(period, tz);
    if (!days) return {};
    return {
      startDate: startOfReportingDayUTC(days.start, tz),
      endDate: endOfReportingDayUTC(days.end, tz),
    };
  }, [period, tz]);

  const periodOption = useMemo(
    () => PERIOD_OPTIONS.find((option) => option.value === period) ?? PERIOD_OPTIONS[0],
    [period]
  );

  const entryQuery = useMemo(
    () => ({
      status: statusFilter || undefined,
      categoryId: categoryFilter || undefined,
      ...dateBounds,
      skip: page * PAGE_SIZE,
      limit: PAGE_SIZE,
    }),
    [statusFilter, categoryFilter, dateBounds, page]
  );

  // Three loads, each on what it depends on. Re-fetching the running session
  // with every filter or page change hid the clocked-in card while it loaded,
  // and the page jumped by its height and back.
  useEffect(() => {
    void fetchCategories();
    void fetchActiveSession();
  }, [fetchCategories, fetchActiveSession]);

  useEffect(() => {
    void fetchMyEntries(entryQuery);
  }, [fetchMyEntries, entryQuery]);

  useEffect(() => {
    // The summary endpoint returns organization-wide totals when no user is
    // named, so a member holding admin_hours.manage saw the whole department's
    // hours under "My Admin Hours". Always scope this page to the signed-in
    // member.
    if (currentUserId) {
      void fetchMySummary({ userId: currentUserId, ...dateBounds });
    }
  }, [fetchMySummary, currentUserId, dateBounds]);

  // The clocked-in card is drawn only while a session is open, ~150-230px
  // above everything else, so the rest waits for this visit's first answer
  // rather than being pushed down by it (see useFirstLoadHold). The store's
  // flag is shared and starts false, so the answer is the flag falling after
  // it rose, not the flag being false.
  const sessionRequested = useRef(false);
  const [sessionChecked, setSessionChecked] = useState(false);
  useEffect(() => {
    if (activeSessionLoading) sessionRequested.current = true;
    else if (sessionRequested.current) setSessionChecked(true);
  }, [activeSessionLoading]);
  const held = useFirstLoadHold(!sessionChecked);

  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    void (async () => {
      const { adminHoursComplianceService } = await import('../services/api');
      try {
        const items = await adminHoursComplianceService.getUserCompliance(currentUserId);
        if (!cancelled) setCompliance(items);
      } catch {
        // Requirements are supplementary context; a department that has not
        // configured a compliance profile is the common case, and the rest of
        // the page must still render.
        if (!cancelled) setCompliance([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUserId, complianceReads]);

  // Refresh active session timer using local state
  const [localElapsed, setLocalElapsed] = useState<number | null>(null);

  useEffect(() => {
    if (!activeSession) {
      setLocalElapsed(null);
      return;
    }
    // Anchored to the wall clock rather than counted in ticks: a phone
    // suspends timers while locked or in the background, so a member back
    // after two hours saw minutes, and the session-limit warning fired late.
    // The server's elapsed figure at fetch time is the base, not the device's
    // reading of clockInAt, so a skewed device clock does not shift it.
    const fetchedAt = Date.now();
    const base = activeSession.elapsedMinutes;
    const recompute = () => setLocalElapsed(base + Math.floor((Date.now() - fetchedAt) / 60000));
    recompute();
    const interval = setInterval(recompute, 60000);
    document.addEventListener('visibilitychange', recompute);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', recompute);
    };
  }, [activeSession]);

  useEffect(() => {
    if (error) {
      toast.error(error);
      clearError();
    }
  }, [error, clearError]);

  const handleClockOut = async () => {
    if (!activeSession || clockingOut) return;
    setClockingOut(true);
    try {
      await clockOut(activeSession.id);
      toast.success('Clocked out');
      rereadCompliance();
      // The store's clockOut refetches without params. Re-request the list the
      // member is actually looking at, or a filtered view silently reverts to
      // every entry they have ever logged.
      void fetchMyEntries(entryQuery);
      if (currentUserId) {
        void fetchMySummary({ userId: currentUserId, ...dateBounds });
      }
    } catch {
      // error handled by store
    } finally {
      setClockingOut(false);
    }
  };

  const handleManualStartChange = (value: string) => {
    const { local, pin } = syncEndToStartExact(
      manualData.clock_in_at,
      value,
      manualData.clock_out_at ?? '',
      manualEndPin,
      tz
    );
    setManualData({ ...manualData, clock_in_at: value, clock_out_at: local });
    setManualEndPin(pin);
  };

  const handleManualDuration = (hours: number) => {
    const derived = addHoursExact(manualData.clock_in_at, hours, tz);
    setManualData({ ...manualData, clock_out_at: derived?.local ?? '' });
    setManualEndPin(derived);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    const { adminHoursEntryService } = await import('../services/api');
    try {
      // DateTimeQuarterHour emits local wall-clock strings; the API stores UTC
      // instants, so convert exactly once here on submit. Sending the bare
      // string would record the hours shifted by the org's UTC offset.
      await adminHoursEntryService.createManual({
        ...manualData,
        clock_in_at: localToUTC(manualData.clock_in_at, tz),
        clock_out_at: resolveEndUtc(manualData.clock_out_at, manualEndPin, tz),
        description: manualData.description?.trim() || undefined,
      });
      toast.success('Hours submitted for review');
      rereadCompliance();
      setShowManualForm(false);
      setManualData({ category_id: '', clock_in_at: '', clock_out_at: '', description: '' });
      setManualEndPin(null);
      setManualErrors({});
      void fetchMyEntries(entryQuery);
      if (currentUserId) {
        void fetchMySummary({ userId: currentUserId, ...dateBounds });
      }
    } catch (err) {
      // An entry is created only once nothing is refused, so each refusal
      // goes on its field (forms review F-2).
      const mapped = mapServerFieldErrors(err, MANUAL_SERVER_FIELDS);
      const keys = Object.keys(mapped?.fieldErrors ?? {}) as ManualField[];
      if (mapped && keys[0]) {
        setManualErrors(mapped.fieldErrors);
        document.getElementById(MANUAL_FIELD_IDS[keys[0]])?.focus();
        if (mapped.unmatched.length > 0) toast.error(mapped.unmatched.join(' '));
        return;
      }
      toast.error(getErrorMessage(err, 'Failed to submit hours'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Re-request exactly what the member is looking at: the list under its
  // current filters and the totals for the same period.
  const refreshEntriesAndSummary = () => {
    void fetchMyEntries(entryQuery);
    if (currentUserId) {
      void fetchMySummary({ userId: currentUserId, ...dateBounds });
    }
  };

  const handleEntrySaved = () => {
    setEditingEntryId(null);
    refreshEntriesAndSummary();
  };

  const handleWithdraw = async (entry: AdminHoursEntry) => {
    if (withdrawingEntryId) return;
    const ok = await confirm({
      title: 'Withdraw these hours?',
      message: `${entry.categoryName ?? 'This entry'} on ${formatDate(entry.clockInAt, tz)} (${formatDuration(
        entry.durationMinutes
      )}) will no longer count toward your hours or go to an approver. It stays in your history as withdrawn.`,
      confirmLabel: 'Withdraw',
      cancelLabel: 'Keep it',
    });
    if (!ok) return;
    setWithdrawingEntryId(entry.id);
    const { adminHoursEntryService } = await import('../services/api');
    try {
      await adminHoursEntryService.withdrawMine(entry.id);
      toast.success('Entry withdrawn');
      if (editingEntryId === entry.id) setEditingEntryId(null);
      refreshEntriesAndSummary();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to withdraw entry'));
    } finally {
      setWithdrawingEntryId(null);
    }
  };

  // The "Awaiting review" card points at the entries it counts: filter the
  // list to them, bring it into view and move focus to it so keyboard and
  // screen-reader users land where sighted users are scrolled to.
  const showAwaitingReview = () => {
    setStatusFilter('pending');
    setPage(0);
    entriesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    entriesHeadingRef.current?.focus({ preventScroll: true });
  };

  const statusColor = (status: string) => {
    switch (status) {
      case 'approved':
        return 'bg-green-500/20 text-green-800 dark:text-green-400';
      case 'pending':
        return 'bg-yellow-500/20 text-yellow-800 dark:text-yellow-400';
      case 'rejected':
        return 'bg-red-500/20 text-red-800 dark:text-red-400';
      case 'active':
        return 'bg-blue-500/20 text-blue-700 dark:text-blue-400';
      case 'withdrawn':
        return 'bg-theme-surface-hover text-theme-text-secondary';
      default:
        return 'bg-theme-surface-hover text-theme-text-muted';
    }
  };

  // Duration preview for manual entry form
  const manualDurationMinutes = useMemo(() => {
    if (!manualData.clock_in_at || !manualData.clock_out_at) return null;
    const start = new Date(localToUTC(manualData.clock_in_at, tz)).getTime();
    const end = new Date(resolveEndUtc(manualData.clock_out_at, manualEndPin, tz)).getTime();
    if (isNaN(start) || isNaN(end) || end <= start) return null;
    return Math.floor((end - start) / 60000);
  }, [manualData.clock_in_at, manualData.clock_out_at, manualEndPin, tz]);

  // Its own flag rather than a branch inside the duration preview: that memo is
  // null for exactly the case this warns about, so the message never rendered.
  const manualEndBeforeStart = useMemo(() => {
    if (!manualData.clock_in_at || !manualData.clock_out_at) return false;
    const start = new Date(localToUTC(manualData.clock_in_at, tz)).getTime();
    const end = new Date(resolveEndUtc(manualData.clock_out_at, manualEndPin, tz)).getTime();
    return !isNaN(start) && !isNaN(end) && end <= start;
  }, [manualData.clock_in_at, manualData.clock_out_at, manualEndPin, tz]);

  const manualFormValid = useMemo(() => {
    if (!manualData.category_id || !manualData.clock_in_at || !manualData.clock_out_at) return false;
    const start = new Date(localToUTC(manualData.clock_in_at, tz)).getTime();
    const end = new Date(resolveEndUtc(manualData.clock_out_at, manualEndPin, tz)).getTime();
    return !isNaN(start) && !isNaN(end) && end > start;
  }, [manualData, manualEndPin, tz]);

  // Stale session warning
  const isSessionNearLimit = useMemo(() => {
    if (!activeSession?.maxSessionMinutes || localElapsed === null) return false;
    return localElapsed >= activeSession.maxSessionMinutes * 0.8;
  }, [activeSession, localElapsed]);

  const loggedCategories = useMemo(
    () => [...(mySummary?.byCategory ?? [])].sort((a, b) => b.totalMinutes - a.totalMinutes),
    [mySummary]
  );

  const loggedMinutesTotal = useMemo(
    () => loggedCategories.reduce((total, category) => total + category.totalMinutes, 0),
    [loggedCategories]
  );

  // Named rather than tiled: an empty category is worth one muted line telling
  // a member where they have logged nothing, not a stat box reading zero.
  const untouchedCategoryNames = useMemo(() => {
    const logged = new Set(loggedCategories.map((category) => category.categoryId));
    return categories.filter((category) => !logged.has(category.id)).map((category) => category.name);
  }, [categories, loggedCategories]);

  const hasAnyHours = (mySummary?.totalEntries ?? 0) > 0;
  const totalPages = Math.ceil(myEntriesTotal / PAGE_SIZE);

  return (
    // While held, everything after the header — its first child — is invisible.
    <div
      data-testid="admin-hours-page"
      className={`mx-auto max-w-4xl p-6 ${held ? '[&>*:not(:first-child)]:invisible' : ''}`}
    >
      <div className="page-header mb-6 gap-4 sm:items-center">
        <div className="page-header-title">
          <h1 className="text-theme-text-primary text-3xl font-bold">My Admin Hours</h1>
          <p className="text-theme-text-secondary mt-1">Log your administrative hours and see what has been approved</p>
        </div>
        {/* self-start: in the column this header stacks into on a phone, a
            stretched button read as an empty full-width bar. */}
        <NfcTapButton label="Tap a tag to clock in" className="self-start sm:self-auto" />
      </div>

      {/* Active Session Card */}
      {!activeSessionLoading && activeSession && (
        <div
          className={`mb-6 rounded-xl border p-6 ${isSessionNearLimit ? 'border-orange-500/30 bg-orange-500/10' : 'border-blue-500/30 bg-blue-500/10'}`}
        >
          <div className="flex flex-col gap-5 md:flex-row md:items-center">
            {/* Left: icon + info */}
            <div className="flex min-w-0 flex-1 items-start gap-4">
              <div className="relative shrink-0">
                <div
                  className={`flex h-14 w-14 items-center justify-center rounded-full ${isSessionNearLimit ? 'bg-orange-500/20' : 'bg-blue-500/20'}`}
                >
                  <Timer
                    className={`h-7 w-7 ${isSessionNearLimit ? 'text-orange-700 dark:text-orange-400' : 'text-blue-700 dark:text-blue-400'}`}
                  />
                </div>
                <span className="border-theme-surface-secondary absolute top-0 right-0 h-3.5 w-3.5 animate-pulse rounded-full border-2 bg-green-500" />
              </div>
              <div className="min-w-0">
                <p
                  className={`text-lg font-bold ${isSessionNearLimit ? 'text-orange-700 dark:text-orange-300' : 'text-blue-700 dark:text-blue-300'}`}
                >
                  Currently Clocked In
                </p>
                <div className="mt-1 flex items-center gap-2">
                  <div
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: activeSession.categoryColor ?? '#6B7280' }}
                  />
                  <span className="text-theme-text-primary truncate font-medium">{activeSession.categoryName}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span
                    className={
                      isSessionNearLimit ? 'text-orange-700 dark:text-orange-400' : 'text-blue-700 dark:text-blue-400'
                    }
                  >
                    <span className="font-medium">Elapsed:</span>{' '}
                    <span className="text-lg font-bold">
                      {formatDuration(localElapsed ?? activeSession.elapsedMinutes)}
                    </span>
                  </span>
                  <span className="text-theme-text-muted">Started at {formatTime(activeSession.clockInAt, tz)}</span>
                  {activeSession.maxSessionMinutes && (
                    <span className="text-theme-text-muted">
                      Limit: {formatDuration(activeSession.maxSessionMinutes)}
                    </span>
                  )}
                </div>
                {isSessionNearLimit && (
                  <p className="mt-2 flex items-center gap-1.5 text-sm text-orange-700 dark:text-orange-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Near the session limit &mdash; clock out soon, or the session closes at the limit and goes to an
                    officer for review
                  </p>
                )}
              </div>
            </div>

            {/* Right: clock-out button */}
            <button
              onClick={() => {
                void handleClockOut();
              }}
              disabled={clockingOut}
              className="btn-primary flex w-full items-center justify-center gap-2 rounded-xl px-8 py-4 text-lg font-semibold transition focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:w-auto"
            >
              <LogOut className="h-5 w-5" />
              {clockingOut ? 'Clocking Out...' : 'Clock Out'}
            </button>
          </div>
        </div>
      )}

      {/* Requirements progress — only departments that configured admin hours
          requirements for this member's profile get this section. */}
      {compliance.length > 0 && (
        <section className="card mb-6 p-5">
          <div className="flex items-start gap-2">
            <Target className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <div>
              <h2 className="text-theme-text-primary font-semibold">My requirements</h2>
              <p className="text-theme-text-secondary mt-0.5 text-sm">
                Approved hours counted against the requirements set for you. Hours awaiting review do not count yet.
              </p>
            </div>
          </div>
          <div className="mt-5 space-y-5">
            {compliance.map((item) => {
              const statusStyle = complianceStatusStyle(item.status);
              const style = item.excused ? { ...statusStyle, label: 'Excused' } : statusStyle;
              const exactProgress =
                item.requiredHours > 0 ? Math.min(100, (item.loggedHours / item.requiredHours) * 100) : 100;
              const progress = Math.round(exactProgress);
              // Whether the requirement is met is the server's decision, made on
              // the same quarter-hour figure this row shows (owner decision,
              // 2026-12-12), so the badge and "Requirement met" agree.
              const met = item.status === 'compliant';
              // An unmet requirement never *looks* met: should the server's
              // status and the shown figure ever disagree, the figure is held an
              // increment below the target. Floored at zero, because the column
              // takes any positive float and a target under a quarter would
              // otherwise print negative hours.
              const loggedHours = met
                ? roundHoursToQuarter(item.loggedHours)
                : Math.max(0, Math.min(roundHoursToQuarter(item.loggedHours), item.requiredHours - QUARTER_HOUR));
              const remaining = met ? 0 : item.requiredHours - loggedHours;
              return (
                <div key={`${item.categoryId}-${item.frequency}`}>
                  <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <span className="text-theme-text-primary flex items-center gap-2 text-sm font-medium">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: item.categoryColor ?? '#6B7280' }}
                      />
                      {item.categoryName}
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style.badge}`}>
                        {style.label}
                      </span>
                    </span>
                    <span className="text-theme-text-primary text-sm font-semibold">
                      {formatHours(loggedHours)} / {formatHoursExact(item.requiredHours)} hrs{' '}
                      <span className="text-theme-text-muted font-normal">
                        · {item.frequency === 'quarterly' ? 'this quarter' : 'this year'}
                      </span>
                    </span>
                  </div>
                  <div
                    className="bg-theme-surface-hover h-2 overflow-hidden rounded-full"
                    role="progressbar"
                    aria-label={`${item.categoryName}: ${progress}% of required hours`}
                    aria-valuenow={progress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${exactProgress}%` }} />
                  </div>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    {item.excused
                      ? 'On leave for the whole period'
                      : met
                        ? 'Requirement met'
                        : `${formatHoursExact(remaining)} hrs still needed`}{' '}
                    · period ends {formatDate(lastInstantBefore(item.periodEnd), tz)}
                  </p>
                  {leaveReductionNote(item) && (
                    <p className="text-theme-text-muted mt-0.5 text-xs">{leaveReductionNote(item)}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Reporting period */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="text-theme-text-secondary flex items-center gap-2 text-sm font-medium">
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
          <span>Showing</span>
          <select
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value as ReportingPeriod);
              setPage(0);
            }}
            className="form-input touch:min-h-[44px] min-w-40 px-3 py-1.5 text-sm"
          >
            {PERIOD_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* A failed load is not "no hours": the cards would read 0 and the
          empty state would tell the member they had logged nothing. */}
      {mySummaryLoadFailed && (
        <LoadFailedNotice
          className="mb-6"
          message="Your totals could not be loaded."
          onRetry={refreshEntriesAndSummary}
        />
      )}

      {/* Summary */}
      {!mySummaryLoadFailed && (
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <article className="card p-4">
            <div className="flex items-center justify-between">
              <p className="text-theme-text-secondary text-sm font-medium">Approved</p>
              <CheckCircle2 className="h-5 w-5 text-green-700 dark:text-green-600" aria-hidden="true" />
            </div>
            <p className="mt-2 text-3xl font-bold text-green-900 dark:text-green-300">
              {formatHours(mySummary?.approvedHours)}
              <span className="ml-1 text-base font-medium">hrs</span>
            </p>
            <p className="text-theme-text-muted mt-1 text-xs">
              {pluralEntries(mySummary?.approvedEntries ?? 0)} credited
            </p>
          </article>
          <button
            type="button"
            onClick={showAwaitingReview}
            aria-controls="my-hours"
            className="card block w-full p-4 text-left transition hover:ring-2 hover:ring-amber-500/40 focus-visible:ring-2 focus-visible:ring-amber-600 focus-visible:outline-none"
          >
            <div className="flex items-center justify-between">
              <p className="text-theme-text-secondary text-sm font-medium">Awaiting review</p>
              <ListChecks className="h-5 w-5 text-amber-700 dark:text-amber-600" aria-hidden="true" />
            </div>
            <p className="mt-2 text-3xl font-bold text-amber-900 dark:text-amber-300">
              {formatHours(mySummary?.pendingHours)}
              <span className="ml-1 text-base font-medium">hrs</span>
            </p>
            <p className="text-theme-text-muted mt-1 text-xs">
              {(mySummary?.pendingEntries ?? 0) === 0
                ? 'Nothing waiting on an approver'
                : `${pluralEntries(mySummary?.pendingEntries ?? 0)} with an approver`}
            </p>
            <p className="mt-2 text-xs font-medium text-amber-800 underline dark:text-amber-300">
              Show these entries below
            </p>
          </button>
          <article className="card p-4">
            <div className="flex items-center justify-between">
              <p className="text-theme-text-secondary text-sm font-medium">
                Logged &mdash; {periodOption.label.toLowerCase()}
              </p>
              <Clock className="h-5 w-5 text-blue-500" aria-hidden="true" />
            </div>
            <p className="text-theme-text-primary mt-2 text-3xl font-bold">
              {formatHours(mySummary?.totalHours)}
              <span className="ml-1 text-base font-medium">hrs</span>
            </p>
            <p className="text-theme-text-muted mt-1 text-xs">
              {pluralEntries(mySummary?.totalEntries ?? 0)}, approved and pending
            </p>
          </article>
        </div>
      )}

      {/* Category breakdown */}
      {hasAnyHours && !mySummaryLoadFailed && (
        <section className="card mb-6 p-5">
          <h2 className="text-theme-text-primary font-semibold">Where my hours went</h2>
          <p className="text-theme-text-secondary mt-0.5 text-sm">
            Approved and pending hours combined, ranked by category.
          </p>
          <div className="mt-5 space-y-4">
            {loggedCategories.map((category) => {
              // Shares divide exact minutes, not the independently rounded
              // totalHours: with small totals the rounded basis is materially
              // wrong (two 1-minute categories each showed as 67%).
              const exactShare = loggedMinutesTotal > 0 ? (category.totalMinutes / loggedMinutesTotal) * 100 : 0;
              const share = Math.round(exactShare);
              return (
                <div key={category.categoryId}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-4">
                    <span className="text-theme-text-primary flex items-center gap-2 text-sm font-medium">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: category.categoryColor ?? '#6B7280' }}
                      />
                      {category.categoryName}
                    </span>
                    <span className="text-theme-text-primary text-sm font-semibold">
                      {formatHours(category.totalHours)} hrs{' '}
                      <span className="text-theme-text-muted font-normal">
                        · {category.entryCount} {category.entryCount === 1 ? 'entry' : 'entries'} · {share}%
                      </span>
                    </span>
                  </div>
                  <div
                    className="bg-theme-surface-hover h-2 overflow-hidden rounded-full"
                    role="progressbar"
                    aria-label={`${category.categoryName}: ${share}% of my logged hours`}
                    aria-valuenow={share}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${exactShare}%`, backgroundColor: category.categoryColor ?? '#6B7280' }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {untouchedCategoryNames.length > 0 && (
            <p className="text-theme-text-muted mt-5 text-xs">
              No hours {periodOption.phrase} for: {untouchedCategoryNames.join(', ')}
            </p>
          )}
        </section>
      )}

      {!hasAnyHours && !mySummaryLoading && !mySummaryLoadFailed && (
        <div className="card mb-6 px-4 py-10 text-center">
          <Clock className="text-theme-text-muted mx-auto mb-3 h-10 w-10" aria-hidden="true" />
          <p className="text-theme-text-secondary">No hours logged {periodOption.phrase}</p>
          <p className="text-theme-text-muted mt-1 text-sm">
            Scan a category QR code to clock in, or log hours manually below.
          </p>
        </div>
      )}

      {/* Actions */}
      <div className="mb-6 flex gap-3">
        <button
          onClick={() => setShowManualForm(!showManualForm)}
          className="btn-secondary touch:min-h-[44px] flex items-center gap-2 transition"
        >
          <Plus className="h-4 w-4" />
          Log Hours Manually
        </button>
      </div>

      {/* Manual Entry Form */}
      {showManualForm && (
        <div className="bg-theme-surface mb-6 rounded-lg p-6 shadow-md">
          <h3 className="text-theme-text-primary mb-1 text-lg font-semibold">Log Hours Manually</h3>
          <p className="text-theme-text-secondary mb-4 text-sm">
            Hours logged manually go to an officer for review before they count, whatever the category. Clock in and out
            instead to have eligible hours approved automatically.
          </p>
          <form
            onSubmit={(e) => {
              void handleManualSubmit(e);
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField
                className="md:col-span-2"
                id={MANUAL_FIELD_IDS.category_id}
                label="Category"
                required
                error={manualErrors.category_id}
              >
                {(field) => (
                  <select
                    {...field}
                    value={manualData.category_id}
                    onChange={(e) => {
                      setManualData({ ...manualData, category_id: e.target.value });
                      clearManualError('category_id');
                    }}
                    className="form-input md:max-w-sm"
                  >
                    <option value="">Select category...</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                        {cat.maxHoursPerSession ? ` (max ${cat.maxHoursPerSession}h)` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </FormField>
              <FormField id={MANUAL_FIELD_IDS.clock_in_at} label="Start Time" required error={manualErrors.clock_in_at}>
                {(field) => (
                  <DateTimeQuarterHour
                    {...field}
                    timeLabel="Start time"
                    value={manualData.clock_in_at}
                    onChange={(value) => {
                      handleManualStartChange(value);
                      clearManualError('clock_in_at');
                    }}
                    required
                    className="form-input"
                    timezone={tz}
                  />
                )}
              </FormField>
              <FormField id={MANUAL_FIELD_IDS.clock_out_at} label="End Time" required error={manualErrors.clock_out_at}>
                {(field) => (
                  <DateTimeQuarterHour
                    {...field}
                    timeLabel="End time"
                    value={manualData.clock_out_at}
                    onChange={(val) => {
                      setManualData({ ...manualData, clock_out_at: val });
                      setManualEndPin(null);
                      clearManualError('clock_out_at');
                    }}
                    required
                    className="form-input"
                    timezone={tz}
                  />
                )}
              </FormField>
            </div>

            <QuickDurationButtons onSelect={handleManualDuration} disabled={!manualData.clock_in_at} />

            {/* Duration preview */}
            {manualDurationMinutes !== null && (
              <div className="text-theme-text-secondary text-sm">
                Duration:{' '}
                <span className="text-theme-text-primary font-medium">{formatDuration(manualDurationMinutes)}</span>
              </div>
            )}
            {manualEndBeforeStart && (
              <p className="text-sm text-red-700 dark:text-red-400" role="alert">
                End time must be after start time
              </p>
            )}

            <FormField id={MANUAL_FIELD_IDS.description} label="Description" error={manualErrors.description}>
              {(field) => (
                <input
                  {...field}
                  type="text"
                  autoComplete="off"
                  value={manualData.description ?? ''}
                  maxLength={NOTE_MAX_LENGTH}
                  onChange={(e) => {
                    setManualData({ ...manualData, description: e.target.value });
                    clearManualError('description');
                  }}
                  className="form-input"
                  placeholder="What did you work on?"
                />
              )}
            </FormField>
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={!manualFormValid || isSubmitting}
                className="btn-info transition disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting...' : 'Submit for review'}
              </button>
              <button
                type="button"
                onClick={() => setShowManualForm(false)}
                className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg px-4 py-2 transition"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Filters */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(0);
          }}
          aria-label="Filter entries by status"
          className="form-input touch:min-h-[44px] px-3 py-1.5 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="approved">Approved</option>
          <option value="pending">Pending</option>
          <option value="rejected">Rejected</option>
          <option value="withdrawn">Withdrawn</option>
          <option value="active">Active</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(0);
          }}
          aria-label="Filter entries by category"
          className="form-input touch:min-h-[44px] px-3 py-1.5 text-sm"
        >
          <option value="">All Categories</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>
        {myEntriesTotal > 0 && (
          <span className="text-theme-text-muted ml-auto text-xs">
            Showing {page * PAGE_SIZE + 1}-{Math.min((page + 1) * PAGE_SIZE, myEntriesTotal)} of {myEntriesTotal}
          </span>
        )}
      </div>

      {/* Entries List */}
      <section
        id="my-hours"
        ref={entriesSectionRef}
        aria-labelledby="my-hours-heading"
        className="bg-theme-surface scroll-mt-4 rounded-lg shadow-md"
      >
        <div className="border-theme-surface-border flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
          <h2
            id="my-hours-heading"
            ref={entriesHeadingRef}
            tabIndex={-1}
            className="text-theme-text-primary font-semibold focus:outline-none"
          >
            My Hours
          </h2>
          <span className="text-theme-text-muted text-xs">{periodOption.label}</span>
        </div>
        {entriesLoading ? (
          <div className="text-theme-text-secondary py-8 text-center">Loading...</div>
        ) : myEntriesLoadFailed ? (
          <div className="p-4">
            <LoadFailedNotice message="Your entries could not be loaded." onRetry={refreshEntriesAndSummary} />
          </div>
        ) : myEntries.length === 0 ? (
          <div className="py-12 text-center">
            <Clock className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
            <p className="text-theme-text-secondary">No hours match these filters</p>
            <p className="text-theme-text-muted mt-1 text-sm">
              Try a wider reporting period, or clear the status and category filters.
            </p>
          </div>
        ) : (
          <>
            <div className="divide-theme-surface-border divide-y" role="list" aria-label="My hours entries">
              {myEntries.map((entry) => (
                <div
                  key={entry.id}
                  role="listitem"
                  className={`flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 ${entry.status === 'rejected' ? 'bg-red-500/5' : ''}`}
                >
                  <div
                    className="mt-1.5 h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: entry.categoryColor ?? '#6B7280' }}
                  />
                  {/* A basis rather than a breakpoint: the actions go under the text
                      wherever the row is too narrow for both, which includes a tablet
                      with the side navigation open. */}
                  <div className="min-w-0 flex-1 basis-52">
                    {/* Wraps so the badge drops under a long category name on a
                      phone; on one line it kept its width and ran beneath the
                      action column beside it. */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-theme-text-primary font-medium">{entry.categoryName}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusColor(entry.status)}`}>
                        {entryStatusLabel(entry.status)}
                      </span>
                    </div>
                    <div className="text-theme-text-muted text-sm">
                      {formatDate(entry.clockInAt, tz)} | {formatDuration(entry.durationMinutes)} |{' '}
                      {entryMethodLabel(entry.entryMethod)}
                    </div>
                    <EntrySystemMarks entry={entry} />
                    {entry.description && <p className="text-theme-text-muted truncate text-sm">{entry.description}</p>}
                    {entry.rejectionReason && (
                      <p className="mt-0.5 text-sm text-red-700 dark:text-red-400">
                        Rejected: {entry.rejectionReason}
                        {entry.status === 'rejected' &&
                          (isEditableByMember(entry)
                            ? ' — edit and resubmit it, or withdraw it.'
                            : ' — withdraw it, or ask an officer to correct the event attendance.')}
                      </p>
                    )}
                    {entry.approverName && entry.status !== 'active' && entry.status !== 'pending' && (
                      <p className="text-theme-text-muted mt-0.5 text-xs">
                        {entry.status === 'approved' ? 'Approved' : 'Reviewed'} by {entry.approverName}
                        {entry.approvedAt && ` on ${formatDate(entry.approvedAt, tz)}`}
                      </p>
                    )}
                    {editingEntryId === entry.id && (
                      <MyEntryEditForm
                        entry={entry}
                        categories={categories}
                        timezone={tz}
                        onSaved={handleEntrySaved}
                        onCancel={() => setEditingEntryId(null)}
                      />
                    )}
                  </div>
                  {isOpenToMember(entry) && editingEntryId !== entry.id && (
                    <div className="ml-4 flex flex-wrap gap-1">
                      {isEditableByMember(entry) && (
                        <button
                          type="button"
                          onClick={() => setEditingEntryId(entry.id)}
                          aria-label={`Edit ${entry.categoryName ?? 'entry'} on ${formatDate(entry.clockInAt, tz)}`}
                          className="text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary mobile-touch-target flex items-center gap-1 rounded-md px-2 py-1 text-sm"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                          {entry.status === 'rejected' ? 'Edit & resubmit' : 'Edit'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          void handleWithdraw(entry);
                        }}
                        disabled={withdrawingEntryId === entry.id}
                        aria-label={`Withdraw ${entry.categoryName ?? 'entry'} on ${formatDate(entry.clockInAt, tz)}`}
                        className="text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary mobile-touch-target flex items-center gap-1 rounded-md px-2 py-1 text-sm disabled:opacity-50"
                      >
                        <Undo2 className="h-4 w-4" aria-hidden="true" />
                        Withdraw
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="border-theme-surface-border flex items-center justify-center gap-4 border-t px-4 py-3">
                <button
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={page === 0}
                  className="text-theme-text-secondary hover:text-theme-text-primary flex items-center gap-1 px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" /> Previous
                </button>
                <span className="text-theme-text-muted text-sm">
                  Page {page + 1} of {totalPages}
                </span>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={page >= totalPages - 1}
                  className="text-theme-text-secondary hover:text-theme-text-primary flex items-center gap-1 px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};

export default AdminHoursPage;
