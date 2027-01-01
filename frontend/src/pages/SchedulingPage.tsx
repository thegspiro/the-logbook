import React, { useState, useEffect, useMemo, Suspense, useCallback } from 'react';
import { useDialog } from '../hooks/useDialog';
import { useDiscardGuard } from '../hooks/useDiscardGuard';
import { useFieldErrors, type FieldErrors, type FieldSpecs } from '../hooks/useFieldErrors';
import { FormField } from '../components/ux/FormField';
import {
  Clock,
  CalendarDays,
  Plus,
  AlertCircle,
  X,
  Loader2,
  Users,
  UserPlus,
  ArrowLeftRight,
  Settings,
  FileText,
  Truck,
  ChevronDown,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuthStore } from '../stores/authStore';
import { useTimezone } from '../hooks/useTimezone';
import { formatTimeOfDay, localToUTC, toLocalDateString } from '../utils/dateFormatting';
import { enumLabel } from '../utils/displayValue';
import { schedulingService, useSchedulingStore } from '../modules/scheduling';
import type { ShiftRecord, ShiftTemplateRecord } from '../modules/scheduling';
import { resolveTemplatePositions } from '../modules/scheduling/services/api';
import { FilteredToChip } from '../modules/scheduling/components/FilteredToChip';
import { useStaffingTileFilter } from '../modules/scheduling/hooks/useStaffingTileFilter';
import { positionLabel } from '../modules/scheduling/utils/positionLabels';
import { trainingModuleConfigService } from '../services/api';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import TimeQuarterHour from '../components/ux/TimeQuarterHour';
import { SkeletonText } from '../components/ux/Skeleton';
import { SchedulingPageHeader } from '../components/scheduling/SchedulingPageHeader';
import ShiftBoard from './scheduling/board/ShiftBoard';
import { TrainingShiftFields } from './scheduling/TrainingShiftFields';
import { ORDINARY_SHIFT, trainingSeatRequests } from '../modules/scheduling/utils/trainingShift';
import { StatGrid } from '../components/ux/StatGrid';
import { getCachedShiftSettings } from '../modules/scheduling/services/shiftSettingsApi';
import { newShiftCrew } from '../modules/scheduling/utils/newShiftCrew';

// Lazy-loaded tab components
const MyShiftsTab = lazyWithRetry(() => import('./scheduling/MyShiftsTab'));
const OpenShiftsTab = lazyWithRetry(() => import('./scheduling/OpenShiftsTab'));
const RequestsTab = lazyWithRetry(() => import('./scheduling/RequestsTab'));
const ShiftDetailPanel = lazyWithRetry(() => import('./scheduling/ShiftDetailPanel'));
const ShiftReportsTab = lazyWithRetry(() => import('./scheduling/ShiftReportsTab'));

type TabId = 'schedule' | 'my-shifts' | 'open-shifts' | 'requests' | 'shift-reports';
type ViewMode = 'week' | 'month';

const TAB_IDS: TabId[] = ['schedule', 'my-shifts', 'open-shifts', 'requests', 'shift-reports'];

const isTabId = (value: string | null): value is TabId => value !== null && (TAB_IDS as string[]).includes(value);
const isViewMode = (value: string | null): value is ViewMode => value === 'week' || value === 'month';

const parseCalendarDate = (value: string | null): Date | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) || formatDateISO(date) !== value ? null : date;
};

// Fallback templates when no backend templates are configured
const FALLBACK_TEMPLATES: ShiftTemplateRecord[] = [
  {
    id: '_day',
    name: 'Day Shift',
    start_time_of_day: '07:00',
    end_time_of_day: '19:00',
    duration_hours: 12,
    min_staffing: 4,
    is_default: true,
    is_active: true,
  },
  {
    id: '_night',
    name: 'Night Shift',
    start_time_of_day: '19:00',
    end_time_of_day: '07:00',
    duration_hours: 12,
    min_staffing: 4,
    is_default: false,
    is_active: true,
  },
  {
    id: '_24hr',
    name: '24 Hour',
    start_time_of_day: '07:00',
    end_time_of_day: '07:00',
    duration_hours: 24,
    min_staffing: 4,
    is_default: false,
    is_active: true,
  },
];

const formatDateISO = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** The calendar day `days` after a YYYY-MM-DD date. */
const nextCalendarDay = (isoDate: string, days = 1): string => {
  const nextDay = new Date(isoDate + 'T12:00:00'); // noon to avoid DST edge cases
  nextDay.setDate(nextDay.getDate() + days);
  return formatDateISO(nextDay);
};

const minutesOfDay = (time: string): number => {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/**
 * Whole days a template's stated length runs past its clock times: 07:00 to
 * 07:00 stated as 48 hours is one day longer than the times alone say. Mirrors
 * `_extra_tour_days` in the server's scheduling service, so a shift made here
 * is as long as one a pattern makes from the same template.
 */
const extraTourDays = (template: ShiftTemplateRecord): number => {
  const minutes = minutesOfDay(template.end_time_of_day) - minutesOfDay(template.start_time_of_day);
  const span = (minutes > 0 ? minutes : minutes + 24 * 60) / 60;
  const days = (template.duration_hours - span) / 24;
  return days >= 1 && Math.abs(days - Math.round(days)) < 0.01 ? Math.round(days) : 0;
};

const calendarDaysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/**
 * The end date for a shift, from the times it will actually be sent with: a
 * custom start or end time replaces the template's, so an 08:00-16:00 shift
 * made from the Night template ends the day it starts. Hours and minutes are
 * compared, as the server compares them.
 */
const computeEndDate = (
  startDate: string,
  template: ShiftTemplateRecord | undefined,
  customStartTime = '',
  customEndTime = ''
): string => {
  if (!startDate || !template) return '';
  const startTime = customStartTime || template.start_time_of_day;
  const endTime = customEndTime || template.end_time_of_day;
  const custom = Boolean(customStartTime || customEndTime);
  const overnight = minutesOfDay(endTime) > minutesOfDay(startTime) ? 0 : 1;
  return nextCalendarDay(startDate, overnight + (custom ? 0 : extraTourDays(template)));
};

const TAB_CONFIG: {
  id: TabId;
  label: string;
  icon: React.ElementType;
}[] = [
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'my-shifts', label: 'My Shifts', icon: Clock },
  { id: 'open-shifts', label: 'Open Shifts', icon: UserPlus },
  { id: 'requests', label: 'Requests', icon: ArrowLeftRight },
  { id: 'shift-reports', label: 'Shift Reports', icon: FileText },
];

const TabLoadingFallback = () => (
  <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
    <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
  </div>
);

type CreateShiftField = 'start_date' | 'end_date' | 'apparatus' | 'shift_officer' | 'notes';

// The Create Shift fields a check or the server can report against. `start_time`
// and `end_time` are built from the dates, so a refusal of either is the
// date's to show.
const CREATE_SHIFT_FIELDS: FieldSpecs<CreateShiftField> = {
  start_date: { id: 'create-shift-start-date', label: 'Start date', apiKeys: ['shift_date', 'start_time'] },
  end_date: { id: 'create-shift-end-date', label: 'End date', apiKeys: ['end_time'] },
  apparatus: { id: 'create-shift-apparatus', label: 'Apparatus', apiKeys: ['apparatus_id'] },
  shift_officer: { id: 'create-shift-officer', label: 'Shift officer', apiKeys: ['shift_officer_id'] },
  notes: { id: 'create-shift-notes', label: 'Notes' },
};

// Collapsed by default under "Advanced options"; a flagged one must be opened
// before it can take focus.
const ADVANCED_SHIFT_FIELDS: readonly CreateShiftField[] = ['shift_officer', 'notes'];

const SchedulingPage: React.FC = () => {
  const { checkPermission } = useAuthStore();
  const navigate = useNavigate();
  const tz = useTimezone();
  const canManage = checkPermission('scheduling.manage');

  const [shiftReportsEnabled, setShiftReportsEnabled] = useState(true);
  const visibleTabs = useMemo(
    () => TAB_CONFIG.filter((tab) => shiftReportsEnabled || tab.id !== 'shift-reports'),
    [shiftReportsEnabled]
  );
  const [searchParams, setSearchParams] = useSearchParams();
  // Read here for the calendar; the other tabs a dashboard tile opens read it
  // themselves, beside the list each one filters.
  const { filter: tileFilter, clear: clearTileFilter } = useStaffingTileFilter();

  // Shared store — members, templates, apparatus loaded once and cached
  const {
    members: membersList,
    templates: backendTemplates,
    templatesLoaded,
    templatesError,
    loadTemplates,
    invalidateTemplates,
    shiftApparatus: apparatusList,
    summary,
    summaryError,
    loadInitialData,
    loadSummary,
  } = useSchedulingStore();

  // Tab state — honour ?tab= query param for deep-linking
  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<TabId>(isTabId(initialTabParam) ? initialTabParam : 'schedule');

  // Clicking a tab writes the choice to the URL as well as to state, so the
  // sync effect below reads back the tab the user just picked. An earlier
  // version only set state; the effect then saw no ?tab= (i.e. "schedule"),
  // decided state had drifted, and snapped every tab straight back to Schedule
  // — no tab but Schedule could be opened at all.
  const handleTabChange = useCallback(
    (tabId: TabId) => {
      setActiveTab(tabId);
      const next = new URLSearchParams(searchParams);
      if (tabId === 'schedule') {
        next.delete('tab');
      } else {
        next.set('tab', tabId);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  // A tab can disappear after the page has already opened it: both the module
  // switch and the shift-reports flag resolve asynchronously, and ?tab= is
  // deep-linked from notification emails that were sent while the tab existed.
  // Without this the tab strip loses the button and the body renders nothing,
  // which reads as a broken page rather than a disabled feature.
  useEffect(() => {
    if (visibleTabs.some((tab) => tab.id === activeTab)) return;
    handleTabChange('schedule');
  }, [visibleTabs, activeTab, handleTabChange]);

  // Sync tab state when the URL changes underneath us: a deep link, the back
  // button, or the section strip, whose links are the only way between views.
  // A missing ?tab= is the Schedule view — the strip's Schedule link is the
  // bare /scheduling — so it selects Schedule rather than leaving the last view
  // up. Every writer of ?tab= sets state to match, so this never fights it.
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    setActiveTab(isTabId(tabParam) ? tabParam : 'schedule');
  }, [searchParams]);

  // The views as the section strip draws them. Each link carries the rest of
  // the query (the calendar's date and view) as a tab click always has, so
  // leaving the calendar and coming back lands on the same week. A `?shift=`
  // deep link is not carried: it opens one shift's panel, once.
  const tabSections = useMemo(() => {
    const hrefFor = (tabId: TabId) => {
      const next = new URLSearchParams(searchParams);
      next.delete('shift');
      if (tabId === 'schedule') next.delete('tab');
      else next.set('tab', tabId);
      const query = next.toString();
      return query ? `/scheduling?${query}` : '/scheduling';
    };
    return visibleTabs.map((tab) => ({
      id: tab.id,
      label: tab.label,
      path: hrefFor(tab.id),
      icon: tab.icon,
      replace: true,
    }));
  }, [searchParams, visibleTabs]);
  const activeSectionPath = tabSections.find((tab) => tab.id === activeTab)?.path;

  // Load shift reports feature flag. Failure here must not blank the page —
  // a single config-endpoint regression should leave the rest of scheduling
  // usable, so we fall back to the default and surface the error in the
  // console for diagnosability.
  useEffect(() => {
    trainingModuleConfigService
      .getConfig()
      .then((cfg) => setShiftReportsEnabled(cfg.shift_reports_enabled ?? true))
      .catch((err: unknown) => {
        console.warn(
          'SchedulingPage: failed to load training module config; defaulting shift_reports_enabled=true',
          err
        );
      });
  }, []);

  // Calendar state
  const initialViewParam = searchParams.get('view');
  const [viewMode, setViewMode] = useState<ViewMode>(isViewMode(initialViewParam) ? initialViewParam : 'week');
  // With no date in the link, open on the department's day, not the device's.
  const [currentDate, setCurrentDate] = useState(
    () =>
      parseCalendarDate(searchParams.get('date')) ?? parseCalendarDate(toLocalDateString(new Date(), tz)) ?? new Date()
  );
  const [showCreateShift, setShowCreateShift] = useState(false);

  // `?create=shift` is Scheduling Administration's Create Shift: the dialog
  // lives here, beside the board it adds to. The query is a one-time request,
  // so it is dropped once read — left in place, a refresh or the back button
  // would open the dialog again. Without the grant it opens nothing, as the
  // page's own Create Shift button is not drawn for that viewer either.
  useEffect(() => {
    if (searchParams.get('create') !== 'shift') return;
    const next = new URLSearchParams(searchParams);
    next.delete('create');
    setSearchParams(next, { replace: true });
    if (canManage) setShowCreateShift(true);
  }, [searchParams, setSearchParams, canManage]);

  // The calendar's own data lives in ShiftBoard: it fetches the visible range
  // with the roster attached and mutates it optimistically, so a second copy
  // up here could only ever be the stale one. `boardRefreshKey` is how this
  // page asks it to re-read after creating a shift. My Shifts and Open Shifts
  // keep their own lists too, and read the same key: a change made in the
  // shift panel must reach whichever tab the panel was opened from.
  const [boardRefreshKey, setBoardRefreshKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const createErrors = useFieldErrors(CREATE_SHIFT_FIELDS);
  // Dismissing the dialog (X, Escape, Cancel) discards its errors, so the next
  // Create Shift opens clean. Keyed on the request to show it, not on whether
  // it is drawn: withdrawn behind the shift-detail dialog, it keeps them.
  const clearCreateErrors = createErrors.clear;
  useEffect(() => {
    if (!showCreateShift) clearCreateErrors();
  }, [showCreateShift, clearCreateErrors]);
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [templateSearch, setTemplateSearch] = useState('');

  // Shift detail panel
  const [selectedShift, setSelectedShift] = useState<ShiftRecord | null>(null);
  // The deep link's own failure state. Nothing else on this page can report it:
  // the board draws the range it fetched, so a shift that would not load simply
  // is not there, and an officer sent here by a link lands on a generic board
  // with no sign anything went wrong.
  const [deepLinkFailed, setDeepLinkFailed] = useState<string | null>(null);
  // Bumped by Retry. The effect keys on the search params, and the whole point
  // of the fix is that a failure *keeps* them — so without this there is no
  // change for it to react to.
  const [deepLinkAttempt, setDeepLinkAttempt] = useState(0);

  // Deep-link: open shift detail panel when ?shift=<id> is in the URL.
  // Skip if a specific tab is targeted (e.g. shift-reports from a notification)
  // so the shift panel doesn't obscure the tab content.
  useEffect(() => {
    const shiftId = searchParams.get('shift');
    const targetTab = searchParams.get('tab');
    if (!shiftId) return;
    if (targetTab && targetTab !== 'schedule') return;

    let cancelled = false;
    const openShift = async () => {
      try {
        const shift = await schedulingService.getShift(shiftId);
        if (cancelled) return;
        setDeepLinkFailed(null);
        setSelectedShift(shift);
        // Stripped only on success. The parameter is the request; dropping it
        // on failure discards what the officer asked for and leaves the URL
        // describing a page they did not ask to be on.
        searchParams.delete('shift');
        setSearchParams(searchParams, { replace: true });
      } catch {
        // Said, not swallowed. This is the destination of the close-out queue's
        // "Open the shift to close it", so the failure lands on an officer who
        // was sent here to do something specific — and the old behaviour put
        // them on the generic board with no error and no way back to the shift.
        if (cancelled) return;
        setDeepLinkFailed(shiftId);
      }
    };
    void openShift();
    return () => {
      cancelled = true;
    };
  }, [searchParams, deepLinkAttempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Effective templates: backend if available, otherwise fallbacks
  const effectiveTemplates = useMemo(() => {
    const active = backendTemplates.filter((t) => t.is_active);
    if (active.length > 0) return active;
    // The built-in shift types staff to the department's default minimum
    // (Scheduling Settings → Department Defaults) rather than a fixed four.
    const staffing = getCachedShiftSettings().defaultMinStaffing;
    return FALLBACK_TEMPLATES.map((t) => ({ ...t, min_staffing: staffing > 0 ? staffing : t.min_staffing }));
  }, [backendTemplates]);

  const usingFallbackTemplates =
    backendTemplates.filter((t) => t.is_active).length === 0 && templatesLoaded && !templatesError;
  // Until the department's templates have loaded, the built-in ones stand in for
  // them on screen only: a shift made from one has no seats and no checklists,
  // so none is created (SCH2-8, owner decision 2026-12-15).
  const templatesReady = templatesLoaded && !templatesError;

  const defaultTemplate = useMemo(() => {
    return effectiveTemplates.find((t) => t.is_default) || effectiveTemplates[0];
  }, [effectiveTemplates]);

  const [shiftForm, setShiftForm] = useState({
    shiftTemplate: '',
    startDate: '',
    // Null until the scheduler picks one: the end date then follows the start,
    // the template and any custom times.
    endDate: null as string | null,
    notes: '',
    apparatus_id: '',
    shift_officer_id: '',
    customStartTime: '',
    customEndTime: '',
    training: ORDINARY_SHIFT,
  });

  // The template the form is on: the one picked, or the default while none is.
  // The select shows this one too. Showing its first option instead would name
  // one template and create the shift from another.
  const selectedTemplate = effectiveTemplates.find((t) => t.id === shiftForm.shiftTemplate) || defaultTemplate;
  // An event's crew stands at the event; it need not ride a vehicle.
  const needsApparatus = apparatusList.length > 0 && selectedTemplate?.category !== 'event';

  // Worked out as it is shown, not stored: templates can load after the start
  // date is entered, and the built-in ones that stand in until then have other
  // hours. Unknown until the department's own have loaded.
  const automaticEndDate = templatesReady
    ? computeEndDate(shiftForm.startDate, selectedTemplate, shiftForm.customStartTime, shiftForm.customEndTime)
    : '';
  const shownEndDate = shiftForm.endDate ?? automaticEndDate;

  // The seats the new shift will have, for the training shift's seat list.
  const newShiftSeats = useMemo(() => {
    const apparatus = apparatusList.find((a) => a.id === shiftForm.apparatus_id);
    const slots = newShiftCrew(selectedTemplate, apparatus).seats;
    const onApparatus = apparatus?.seating_capacity || apparatus?.positions?.length || null;
    return {
      slots,
      hasSpare: onApparatus === null || onApparatus > slots.length,
      seatsShort: onApparatus === null ? 0 : Math.max(slots.length - onApparatus, 0),
    };
  }, [apparatusList, selectedTemplate, shiftForm.apparatus_id]);

  // A custom time can move the end across midnight, so the end date follows it.
  const setCustomTimes = (times: { customStartTime?: string; customEndTime?: string }) => {
    setShiftForm((prev) => ({ ...prev, ...times, endDate: null }));
  };

  // Load shared reference data once via the Zustand store
  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  // Keep the calendar location shareable and preserve it across browser history.
  // Only while the calendar is the tab on screen: `view` is also how the Shift
  // Reports tab is deep-linked (`?tab=shift-reports&view=create`, the training
  // module's hand-off), and rewriting it to `week` on mount replaced that before
  // the lazily loaded tab could read it, so every such link landed on the
  // default list instead.
  useEffect(() => {
    if (activeTab !== 'schedule') return;
    const next = new URLSearchParams(searchParams);
    next.set('view', viewMode);
    next.set('date', formatDateISO(currentDate));
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  }, [activeTab, currentDate, searchParams, setSearchParams, viewMode]);

  // Fetch summary on mount via the store
  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const focusCreateError = (errors: FieldErrors<CreateShiftField>) => {
    const first = (Object.keys(CREATE_SHIFT_FIELDS) as CreateShiftField[]).find((name) => errors[name]);
    if (first && ADVANCED_SHIFT_FIELDS.includes(first)) {
      setShowAdvancedOptions(true);
      // The section renders on the next commit; focus once it is there.
      window.setTimeout(() => document.getElementById(CREATE_SHIFT_FIELDS[first].id)?.focus(), 0);
      return;
    }
    createErrors.focusFirst(errors);
  };

  const handleCreateShift = async () => {
    // The button is never disabled for a missing value (forms review F-3);
    // pressing it says what is missing, on the field, and moves focus there.
    const missing: FieldErrors<CreateShiftField> = {};
    if (!shiftForm.startDate) missing.start_date = 'Choose the date the shift starts.';
    if (needsApparatus && !shiftForm.apparatus_id) {
      missing.apparatus = 'Choose the apparatus for this shift.';
    }
    createErrors.setFormError(null);
    if (Object.keys(missing).length > 0) {
      // Merged, not replaced: a refusal the server gave another field still
      // stands, since nothing was sent to settle it. Editing a field clears
      // its own error.
      const merged = { ...createErrors.errors, ...missing };
      createErrors.setErrors(merged);
      focusCreateError(merged);
      return;
    }

    if (!templatesReady) return;

    setCreating(true);

    try {
      const template = effectiveTemplates.find((t) => t.id === shiftForm.shiftTemplate) || defaultTemplate;
      if (!template) {
        createErrors.setFormError('No shift template is available. Create a template first.');
        setCreating(false);
        return;
      }
      const startTime = shiftForm.customStartTime || template.start_time_of_day;
      const endTime = shiftForm.customEndTime || template.end_time_of_day;

      // Use the form's end date (auto-computed or user-overridden)
      const endDate = shiftForm.endDate || automaticEndDate || shiftForm.startDate;

      // Convert local times to UTC so the backend stores correct values
      const startDateTime = localToUTC(`${shiftForm.startDate}T${startTime}`, tz);
      let endDateTime = localToUTC(`${endDate}T${endTime}`, tz);
      // Overnight guard: if the end falls on/before the start (e.g. 19:00 →
      // 07:00 on the same date), move it to the same wall-clock time on the
      // next day. Adding 24 UTC hours instead ends the shift an hour off on
      // the night the clocks change.
      if (new Date(endDateTime) <= new Date(startDateTime)) {
        endDateTime = localToUTC(`${nextCalendarDay(endDate)}T${endTime}`, tz);
      }

      const selectedApparatus = apparatusList.find((a) => a.id === shiftForm.apparatus_id);
      const crew = newShiftCrew(template, selectedApparatus);
      // No training seat is offered while the crew overfills the apparatus.
      const trainingPositions = newShiftSeats.seatsShort > 0 ? [] : trainingSeatRequests(shiftForm.training);

      // The fallback templates exist only in this file, so their ids name no
      // row the backend could resolve; only a stored template carries the
      // equipment checklists the shift should inherit.
      const isStoredTemplate = backendTemplates.some((t) => t.id === template.id);

      await schedulingService.createShift({
        shift_date: shiftForm.startDate,
        start_time: startDateTime,
        end_time: endDateTime,
        ...(isStoredTemplate ? { template_id: template.id } : {}),
        ...(shiftForm.notes ? { notes: shiftForm.notes } : {}),
        ...(shiftForm.apparatus_id ? { apparatus_id: shiftForm.apparatus_id } : {}),
        ...(shiftForm.shift_officer_id ? { shift_officer_id: shiftForm.shift_officer_id } : {}),
        ...(template.color ? { color: template.color } : {}),
        ...(crew.seats.length > 0 ? { positions: crew.seats } : {}),
        ...(trainingPositions.length > 0 ? { training_positions: trainingPositions } : {}),
        ...(crew.minStaffing ? { min_staffing: crew.minStaffing } : {}),
      });

      // Tell the board to re-read the range it is showing, and refresh the
      // department totals above it.
      setBoardRefreshKey((key) => key + 1);
      void loadSummary();
      // Show the officer the shift they just made. Left on the current range,
      // a shift for next week vanished behind an unchanged empty board.
      const createdOn = parseCalendarDate(shiftForm.startDate);
      if (createdOn) setCurrentDate(createdOn);

      setShiftForm({
        shiftTemplate: defaultTemplate?.id || '',
        startDate: '',
        endDate: null,
        notes: '',
        apparatus_id: '',
        shift_officer_id: '',
        customStartTime: '',
        customEndTime: '',
        training: ORDINARY_SHIFT,
      });
      setShowCreateShift(false);
    } catch (err: unknown) {
      // A refusal lands on the field it names; anything else becomes the
      // dialog's message, through getErrorMessage rather than err.message,
      // which for an API error is axios's "Request failed with status code".
      focusCreateError(createErrors.setFromApiError(err, 'Could not create the shift. Try again.'));
    } finally {
      setCreating(false);
    }
  };

  const handleShiftClick = (shift: ShiftRecord) => {
    setSelectedShift(shift);
  };

  /**
   * Create Shift withdraws while the shift-detail dialog is up.
   *
   * Both are body-level dialogs asserting `aria-modal`, and they can be open at
   * once without either opening the other: a `?shift=` deep link resolves into
   * `selectedShift` on its own schedule, which may land while this form is
   * open. Two modal roots leave assistive technology to guess which is current,
   * so only the topmost keeps its semantics.
   *
   * Withdrawing rather than closing: `shiftForm` is state on this page, not in
   * the modal, so nothing typed is lost and the form returns exactly as it was
   * once the detail dialog closes. Clearing `showCreateShift` would discard a
   * half-filled form on an event the user did not initiate.
   *
   * The hook is gated as well as the markup — left on `showCreateShift` it
   * would hold a registration in the dialog stack, and the body scroll lock
   * with it, for a dialog that is not rendered.
   *
   * `canManage` belongs here rather than on the markup for the same reason.
   * Creating a shift is scheduling.manage-gated on the server, and both
   * controls that open this form are already withheld from a member — but the
   * form rendered on its own open state alone, so losing the permission while
   * it was open left a Create Shift button that would 403.
   */
  const createShiftOpen = canManage && showCreateShift && !selectedShift;

  // Anything typed beyond the template the dialog opens on is unsaved work:
  // Escape, the X and Cancel ask before discarding it (forms review F-6).
  // Closing clears the errors through the effect keyed on showCreateShift.
  const createShiftDirty = Boolean(
    shiftForm.startDate ||
    shiftForm.endDate ||
    shiftForm.notes ||
    shiftForm.apparatus_id ||
    shiftForm.training.position ||
    shiftForm.shift_officer_id ||
    shiftForm.customStartTime ||
    shiftForm.customEndTime
  );
  const requestCloseCreateShift = useDiscardGuard({
    isDirty: createShiftDirty,
    onClose: () => setShowCreateShift(false),
  });
  const dialogRef = useDialog<HTMLDivElement>({ isOpen: createShiftOpen, onClose: requestCloseCreateShift });

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        {deepLinkFailed && (
          <div className="alert-warning mb-4 flex flex-wrap items-center gap-2 text-sm" role="alert">
            <span className="min-w-0 flex-1">
              That shift could not be opened. The full schedule is shown below instead.
            </span>
            <button
              type="button"
              className="mobile-touch-target px-2 font-semibold underline"
              onClick={() => setDeepLinkAttempt((n) => n + 1)}
            >
              Retry
            </button>
            <button
              type="button"
              className="mobile-touch-target px-2 font-semibold underline"
              onClick={() => {
                setDeepLinkFailed(null);
                searchParams.delete('shift');
                setSearchParams(searchParams, { replace: true });
              }}
            >
              Dismiss
            </button>
          </div>
        )}
        <SchedulingPageHeader
          icon={Clock}
          title="Shift Scheduling"
          subtitle="See the schedule, sign up for shifts, and request swaps and time off"
          sections={tabSections}
          section={activeSectionPath}
          actions={
            canManage && activeTab === 'schedule' ? (
              <button
                onClick={() => setShowCreateShift(true)}
                className="btn-primary flex w-full items-center justify-center space-x-2 sm:w-auto"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create Shift</span>
              </button>
            ) : undefined
          }
        />

        {/* Tab Content */}
        {activeTab === 'schedule' && (
          <>
            {/* Summary Stats. Drawn from the first paint, placeholders where
                the figures go — the summary is always fetched on mount, and
                the row appearing with it pushed the board ~180px down. A failed
                summary drops the row. */}
            {!summaryError && (
              <StatGrid columns={4} className="mb-6">
                {/* Each label names its own window and whose figure it is. Three
                    of these count scheduled shifts over different spans and the
                    fourth sums hours the department actually worked; under
                    "Scheduled Shifts" / "This Month" the first and third read as
                    the same measure, and matched exactly whenever every shift on
                    record happened to fall in the current month. */}
                <div className="card p-3 sm:p-4">
                  <p className="text-theme-text-muted text-xs sm:text-sm">Shifts on record (all dates)</p>
                  <p className="text-theme-text-primary text-xl font-bold sm:text-2xl">
                    {summary ? summary.shifts_scheduled : <SkeletonText className="w-10" />}
                  </p>
                </div>
                <div className="card p-3 sm:p-4">
                  <p className="text-theme-text-muted text-xs sm:text-sm">Shifts this week</p>
                  <p className="text-theme-text-primary text-xl font-bold sm:text-2xl">
                    {summary ? summary.shifts_scheduled_this_week : <SkeletonText className="w-10" />}
                  </p>
                </div>
                <div className="card p-3 sm:p-4">
                  <p className="text-theme-text-muted text-xs sm:text-sm">Shifts this month</p>
                  <p className="text-theme-text-primary text-xl font-bold sm:text-2xl">
                    {summary ? summary.shifts_scheduled_this_month : <SkeletonText className="w-10" />}
                  </p>
                </div>
                <div className="card p-3 sm:p-4">
                  <p className="text-theme-text-muted text-xs sm:text-sm">Department hours this month</p>
                  <p className="text-theme-text-primary text-xl font-bold sm:text-2xl">
                    {summary ? summary.hours_worked_this_month : <SkeletonText className="w-10" />}
                  </p>
                </div>
              </StatGrid>
            )}

            {/* The board: month grid, day panel, and one-tap claim. Replaces
                the old month/week grid of ShiftCards — a card told you a shift
                existed; the board tells you whether it still needs somebody
                and lets you be that somebody without leaving the page. */}
            {tileFilter && (
              <div className="mb-3">
                <FilteredToChip filter={tileFilter} onClear={clearTileFilter} />
              </div>
            )}
            <ShiftBoard
              tileFilter={tileFilter}
              view={viewMode === 'week' ? 'week' : 'month'}
              visibleDate={currentDate}
              onVisibleDateChange={setCurrentDate}
              onViewChange={setViewMode}
              refreshKey={boardRefreshKey}
              onViewShift={handleShiftClick}
              emptyAction={
                canManage ? (
                  <button
                    onClick={() => setShowCreateShift(true)}
                    className="btn-primary inline-flex items-center gap-2 rounded-lg"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {/* "First" only while it is true: an officer whose
                        shifts sit outside this range is not starting from
                        nothing, and the board says where the next one is. */}
                    <span>{summary?.shifts_scheduled ? 'Create a shift' : 'Create the first shift'}</span>
                  </button>
                ) : undefined
              }
            />
          </>
        )}

        {/* Other Tabs */}
        {activeTab !== 'schedule' && (
          <Suspense fallback={<TabLoadingFallback />}>
            {activeTab === 'my-shifts' && <MyShiftsTab onViewShift={handleShiftClick} refreshKey={boardRefreshKey} />}
            {activeTab === 'open-shifts' && (
              <OpenShiftsTab onViewShift={handleShiftClick} refreshKey={boardRefreshKey} />
            )}
            {activeTab === 'requests' && <RequestsTab />}
            {activeTab === 'shift-reports' && <ShiftReportsTab />}
          </Suspense>
        )}

        {/* Shift Detail Panel */}
        {selectedShift && (
          <Suspense fallback={null}>
            <ShiftDetailPanel
              shift={selectedShift}
              onClose={() => setSelectedShift(null)}
              onRefresh={() => setBoardRefreshKey((key) => key + 1)}
            />
          </Suspense>
        )}

        {/* Create Shift Modal */}
        {createShiftOpen && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-schedule-title"
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <div ref={dialogRef} className="modal-panel relative w-full max-w-lg">
                {/* A real form, so Enter in a field creates the shift (forms review F-7). */}
                <form
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleCreateShift();
                  }}
                >
                  <div className="px-6 pt-5 pb-4">
                    <div className="mb-4 flex items-center justify-between">
                      <h3 id="create-schedule-title" className="text-theme-text-primary text-lg font-medium">
                        Create Shift
                      </h3>
                      <button
                        type="button"
                        onClick={requestCloseCreateShift}
                        className="text-theme-text-muted hover:text-theme-text-primary"
                        aria-label="Close dialog"
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="space-y-4">
                      <div>
                        <label htmlFor="create-shift-template" className="form-label">
                          Shift Template
                        </label>
                        {templatesError && (
                          <div
                            role="alert"
                            className="alert-danger mb-2 flex flex-wrap items-center justify-between gap-2 text-sm"
                          >
                            <span>
                              Your shift templates could not be loaded, so a shift cannot be created yet.{' '}
                              {templatesError}
                            </span>
                            <button
                              type="button"
                              className="btn-secondary text-sm"
                              onClick={() => {
                                invalidateTemplates();
                                void loadTemplates();
                              }}
                            >
                              Try again
                            </button>
                          </div>
                        )}
                        {templatesReady && effectiveTemplates.length > 5 && (
                          <input
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            type="text"
                            placeholder="Search templates…"
                            aria-label="Search shift templates"
                            value={templateSearch}
                            onChange={(e) => setTemplateSearch(e.target.value)}
                            className="form-input mb-2 text-sm focus:ring-violet-500"
                          />
                        )}
                        <select
                          id="create-shift-template"
                          disabled={!templatesReady}
                          value={templatesReady ? (selectedTemplate?.id ?? '') : ''}
                          onChange={(e) => {
                            const tmpl = effectiveTemplates.find((t) => t.id === e.target.value);
                            setShiftForm((prev) => ({
                              ...prev,
                              shiftTemplate: e.target.value,
                              endDate: null,
                              apparatus_id:
                                tmpl?.apparatus_id && apparatusList.some((a) => a.id === tmpl.apparatus_id)
                                  ? tmpl.apparatus_id
                                  : prev.apparatus_id,
                              training: ORDINARY_SHIFT,
                            }));
                          }}
                          className="form-input focus:ring-violet-500"
                          size={
                            templatesReady && effectiveTemplates.length > 5
                              ? Math.min(8, effectiveTemplates.length)
                              : undefined
                          }
                        >
                          {(() => {
                            if (!templatesReady) {
                              return (
                                <option value="">
                                  {templatesError ? 'Templates not loaded' : 'Loading templates…'}
                                </option>
                              );
                            }
                            const q = templateSearch.toLowerCase();
                            const filtered = q
                              ? effectiveTemplates.filter(
                                  (t) =>
                                    t.name.toLowerCase().includes(q) ||
                                    (t.apparatus_type ?? '').toLowerCase().includes(q) ||
                                    (t.category ?? '').toLowerCase().includes(q)
                                )
                              : effectiveTemplates;

                            const standard = filtered.filter((t) => !t.category || t.category === 'standard');
                            const specialty = filtered.filter((t) => t.category === 'specialty');
                            const event = filtered.filter((t) => t.category === 'event');
                            return (
                              <>
                                {standard.length > 0 && (
                                  <optgroup label="Standard Shifts">
                                    {standard.map((t) => (
                                      <option key={t.id} value={t.id}>
                                        {t.name}
                                        {t.apparatus_type ? ` — ${enumLabel(t.apparatus_type)}` : ''} (
                                        {formatTimeOfDay(t.start_time_of_day)} - {formatTimeOfDay(t.end_time_of_day)})
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {specialty.length > 0 && (
                                  <optgroup label="Specialty Vehicle">
                                    {specialty.map((t) => (
                                      <option key={t.id} value={t.id}>
                                        {t.name} ({formatTimeOfDay(t.start_time_of_day)} -{' '}
                                        {formatTimeOfDay(t.end_time_of_day)})
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {event.length > 0 && (
                                  <optgroup label="Event / Special">
                                    {event.map((t) => (
                                      <option key={t.id} value={t.id}>
                                        {t.name} ({formatTimeOfDay(t.start_time_of_day)} -{' '}
                                        {formatTimeOfDay(t.end_time_of_day)})
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {standard.length === 0 &&
                                  specialty.length === 0 &&
                                  event.length === 0 &&
                                  filtered.length > 0 &&
                                  filtered.map((t) => (
                                    <option key={t.id} value={t.id}>
                                      {t.name} ({formatTimeOfDay(t.start_time_of_day)} -{' '}
                                      {formatTimeOfDay(t.end_time_of_day)})
                                    </option>
                                  ))}
                                {filtered.length === 0 && (
                                  <option value="" disabled>
                                    No templates match &ldquo;{templateSearch}&rdquo;
                                  </option>
                                )}
                              </>
                            );
                          })()}
                        </select>
                        {/* Template info preview */}
                        {(() => {
                          if (!templatesReady) return null;
                          const tmpl =
                            effectiveTemplates.find((t) => t.id === shiftForm.shiftTemplate) || defaultTemplate;
                          if (!tmpl) return null;
                          const flatPositions = resolveTemplatePositions(tmpl.positions);
                          const hasPositions = flatPositions.length > 0;
                          const catLabel =
                            tmpl.category === 'specialty' ? 'Specialty' : tmpl.category === 'event' ? 'Event' : null;
                          return (
                            <div className="bg-theme-surface-hover/50 mt-2 space-y-1.5 rounded-lg p-2.5">
                              <div className="flex items-center justify-between text-xs">
                                <div className="flex items-center gap-2">
                                  <span className="text-theme-text-muted">
                                    Duration:{' '}
                                    <span className="text-theme-text-primary font-medium">{tmpl.duration_hours}h</span>
                                  </span>
                                  {catLabel && (
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                        tmpl.category === 'specialty'
                                          ? 'bg-orange-500/10 text-orange-800 dark:text-orange-400'
                                          : 'bg-purple-500/10 text-purple-700 dark:text-purple-400'
                                      }`}
                                    >
                                      {catLabel}
                                    </span>
                                  )}
                                </div>
                                <span className="text-theme-text-muted">
                                  Min staffing:{' '}
                                  <span className="text-theme-text-primary font-medium">
                                    {
                                      newShiftCrew(
                                        tmpl,
                                        apparatusList.find((a) => a.id === shiftForm.apparatus_id)
                                      ).minStaffing
                                    }
                                  </span>
                                </span>
                              </div>
                              {tmpl.apparatus_type && (
                                <p className="text-theme-text-muted flex items-center gap-1 text-xs">
                                  <Truck className="h-3 w-3" /> Vehicle type:{' '}
                                  <span className="text-theme-text-primary font-medium">
                                    {enumLabel(tmpl.apparatus_type)}
                                  </span>
                                </p>
                              )}
                              {hasPositions && (
                                <div>
                                  <p className="text-theme-text-muted mb-1 text-xs">Required positions:</p>
                                  <div className="flex flex-wrap gap-1">
                                    {flatPositions.map((slot, i) => (
                                      <span
                                        key={i}
                                        className={`rounded-sm px-2 py-0.5 text-[10px] font-medium capitalize ${slot.required ? 'bg-violet-500/10 text-violet-700 dark:text-violet-300' : 'bg-theme-surface-hover text-theme-text-muted'}`}
                                      >
                                        {positionLabel(slot.position)}
                                        {!slot.required && ' (opt)'}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                        {usingFallbackTemplates && (
                          <p className="text-theme-text-muted mt-1.5 text-xs">
                            Using default templates.{' '}
                            <button
                              type="button"
                              onClick={() => {
                                setShowCreateShift(false);
                                void navigate('/scheduling/admin/planning/templates');
                              }}
                              className="text-violet-600 hover:underline dark:text-violet-400"
                            >
                              Configure your own
                            </button>{' '}
                            on the Templates page.
                          </p>
                        )}
                      </div>

                      {/* Start / End Date — always visible */}
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <FormField
                          id={CREATE_SHIFT_FIELDS.start_date.id}
                          label="Start Date"
                          required
                          error={createErrors.errors.start_date}
                        >
                          {(field) => (
                            <input
                              {...field}
                              type="date"
                              value={shiftForm.startDate}
                              onChange={(e) => {
                                const newStart = e.target.value;
                                if (newStart) createErrors.setError('start_date', null);
                                setShiftForm((prev) => ({ ...prev, startDate: newStart, endDate: null }));
                              }}
                              className="form-input focus:ring-violet-500"
                            />
                          )}
                        </FormField>
                        <div>
                          <FormField
                            id={CREATE_SHIFT_FIELDS.end_date.id}
                            label="End Date"
                            error={createErrors.errors.end_date}
                          >
                            {(field) => (
                              <input
                                {...field}
                                type="date"
                                value={shownEndDate}
                                onChange={(e) => {
                                  createErrors.setError('end_date', null);
                                  setShiftForm({
                                    ...shiftForm,
                                    endDate: e.target.value,
                                  });
                                }}
                                className="form-input focus:ring-violet-500"
                              />
                            )}
                          </FormField>
                          {templatesReady &&
                            shiftForm.startDate &&
                            shownEndDate &&
                            (() => {
                              const tmpl =
                                effectiveTemplates.find((t) => t.id === shiftForm.shiftTemplate) || defaultTemplate;
                              if (!tmpl) return null;
                              const days = calendarDaysBetween(shiftForm.startDate, shownEndDate);
                              return (
                                <p className="text-theme-text-muted mt-1 text-xs">
                                  {formatTimeOfDay(shiftForm.customStartTime || tmpl.start_time_of_day)} &rarr;{' '}
                                  {formatTimeOfDay(shiftForm.customEndTime || tmpl.end_time_of_day)} (
                                  {days === 0 ? 'same day' : days === 1 ? 'next day' : `${days} days later`})
                                </p>
                              );
                            })()}
                        </div>
                      </div>

                      {/* Apparatus Selection */}
                      {apparatusList.length > 0 && (
                        <div>
                          <FormField
                            id={CREATE_SHIFT_FIELDS.apparatus.id}
                            label={
                              <span className="inline-flex items-center gap-1.5">
                                <Truck className="h-4 w-4" aria-hidden="true" /> Apparatus
                              </span>
                            }
                            required={needsApparatus}
                            error={createErrors.errors.apparatus}
                          >
                            {(field) => (
                              <select
                                {...field}
                                value={shiftForm.apparatus_id}
                                onChange={(e) => {
                                  if (e.target.value) createErrors.setError('apparatus', null);
                                  setShiftForm({
                                    ...shiftForm,
                                    apparatus_id: e.target.value,
                                    // It named a seat on the last crew's rig.
                                    training: ORDINARY_SHIFT,
                                  });
                                }}
                                className="form-input focus:ring-violet-500"
                              >
                                <option value="">{needsApparatus ? 'Select apparatus…' : 'No apparatus'}</option>
                                {apparatusList.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.unit_number} — {a.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </FormField>
                          {(() => {
                            const selected = apparatusList.find((a) => a.id === shiftForm.apparatus_id);
                            const crew = newShiftCrew(selectedTemplate, selected);
                            if (crew.from === 'apparatus' && selected?.positions) {
                              return (
                                <div className="mt-2 rounded-lg border border-violet-500/20 bg-violet-500/5 p-2.5">
                                  <p className="mb-1.5 text-xs font-medium text-violet-700 dark:text-violet-400">
                                    Positions on {selected.unit_number}:
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {selected.positions.map((slot, i) => (
                                      <span
                                        key={i}
                                        className="rounded-sm bg-violet-500/10 px-2 py-0.5 text-xs text-violet-700 dark:text-violet-300"
                                      >
                                        {positionLabel(slot.position)}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              );
                            }
                            if (shiftForm.apparatus_id && crew.from === null) {
                              return (
                                <p className="text-theme-text-muted mt-1 text-xs">
                                  No positions defined — members can sign up with any position.
                                </p>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      )}

                      <TrainingShiftFields
                        slots={newShiftSeats.slots}
                        hasSpare={newShiftSeats.hasSpare}
                        seatsShort={newShiftSeats.seatsShort}
                        apparatusChosen={shiftForm.apparatus_id !== ''}
                        value={shiftForm.training}
                        onChange={(training) => setShiftForm((prev) => ({ ...prev, training }))}
                      />

                      {/* Collapsible additional options */}
                      <div className="border-theme-surface-border overflow-hidden rounded-lg border">
                        <button
                          type="button"
                          onClick={() => setShowAdvancedOptions(!showAdvancedOptions)}
                          className="text-theme-text-secondary hover:bg-theme-surface-hover flex w-full items-center justify-between px-4 py-2.5 text-left text-sm font-medium transition-colors"
                        >
                          <span className="flex items-center gap-1.5">
                            <Settings className="h-3.5 w-3.5" />
                            Additional Options
                            {(shiftForm.apparatus_id ||
                              shiftForm.shift_officer_id ||
                              shiftForm.customStartTime ||
                              shiftForm.customEndTime ||
                              shiftForm.notes) && <span className="h-1.5 w-1.5 rounded-full bg-violet-500" />}
                          </span>
                          <ChevronDown
                            className={`text-theme-text-muted h-4 w-4 transition-transform duration-200 ${showAdvancedOptions ? 'rotate-180' : ''}`}
                            aria-hidden="true"
                          />
                        </button>
                        {showAdvancedOptions && (
                          <div className="border-theme-surface-border space-y-4 border-t px-4 pt-1 pb-4">
                            {/* Custom Time Override */}
                            <div role="group" aria-labelledby="create-shift-custom-times">
                              <span id="create-shift-custom-times" className="form-label">
                                <span className="flex items-center gap-1.5">
                                  <Clock className="h-4 w-4" /> Custom Times
                                </span>
                              </span>
                              <p className="text-theme-text-muted mb-2 text-xs">
                                Override the template times for this shift
                              </p>
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label
                                    htmlFor="create-shift-start-time"
                                    className="text-theme-text-muted mb-1 block text-xs"
                                  >
                                    Start Time
                                  </label>
                                  <TimeQuarterHour
                                    id="create-shift-start-time"
                                    aria-label="Start Time"
                                    value={shiftForm.customStartTime}
                                    onChange={(e) => setCustomTimes({ customStartTime: e.target.value })}
                                    className="form-input"
                                  />
                                </div>
                                <div>
                                  <label
                                    htmlFor="create-shift-end-time"
                                    className="text-theme-text-muted mb-1 block text-xs"
                                  >
                                    End Time
                                  </label>
                                  <TimeQuarterHour
                                    id="create-shift-end-time"
                                    aria-label="End Time"
                                    value={shiftForm.customEndTime}
                                    onChange={(e) => setCustomTimes({ customEndTime: e.target.value })}
                                    className="form-input"
                                  />
                                </div>
                              </div>
                              {(shiftForm.customStartTime || shiftForm.customEndTime) && (
                                <button
                                  type="button"
                                  onClick={() => setCustomTimes({ customStartTime: '', customEndTime: '' })}
                                  className="text-theme-text-muted mt-1 text-xs hover:text-violet-500"
                                >
                                  Reset to template times
                                </button>
                              )}
                            </div>

                            {/* Shift Officer Selection */}
                            {membersList.length > 0 && (
                              <FormField
                                id={CREATE_SHIFT_FIELDS.shift_officer.id}
                                label={
                                  <span className="inline-flex items-center gap-1.5">
                                    <Users className="h-4 w-4" aria-hidden="true" /> Shift Officer
                                  </span>
                                }
                                error={createErrors.errors.shift_officer}
                              >
                                {(field) => (
                                  <select
                                    {...field}
                                    value={shiftForm.shift_officer_id}
                                    onChange={(e) => {
                                      createErrors.setError('shift_officer', null);
                                      setShiftForm({
                                        ...shiftForm,
                                        shift_officer_id: e.target.value,
                                      });
                                    }}
                                    className="form-input focus:ring-violet-500"
                                  >
                                    <option value="">No shift officer</option>
                                    {membersList.map((m) => (
                                      <option key={m.id} value={m.id}>
                                        {m.label}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </FormField>
                            )}

                            {/* Notes */}
                            <FormField
                              id={CREATE_SHIFT_FIELDS.notes.id}
                              label="Notes"
                              error={createErrors.errors.notes}
                            >
                              {(field) => (
                                <textarea
                                  {...field}
                                  value={shiftForm.notes}
                                  onChange={(e) => {
                                    createErrors.setError('notes', null);
                                    setShiftForm({ ...shiftForm, notes: e.target.value });
                                  }}
                                  rows={2}
                                  className="form-input resize-none focus:ring-violet-500"
                                  placeholder="Optional notes for this shift…"
                                />
                              )}
                            </FormField>
                          </div>
                        )}
                      </div>
                      {createErrors.formError && (
                        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3">
                          <div className="flex items-start space-x-2">
                            <AlertCircle
                              className="mt-0.5 h-4 w-4 shrink-0 text-red-800 dark:text-red-300"
                              aria-hidden="true"
                            />
                            <p className="text-sm text-red-800 dark:text-red-300">{createErrors.formError}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="bg-theme-input-bg flex justify-end space-x-3 rounded-b-lg px-6 py-3">
                    <button
                      type="button"
                      onClick={requestCloseCreateShift}
                      className="border-theme-input-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={creating || !templatesReady}
                      className={`inline-flex items-center space-x-2 rounded-lg px-4 py-2 transition-colors ${
                        creating || !templatesReady
                          ? 'cursor-not-allowed bg-violet-700 text-white opacity-50'
                          : 'bg-violet-700 text-white hover:bg-violet-800'
                      }`}
                    >
                      {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>{creating ? 'Creating…' : 'Create Shift'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SchedulingPage;
