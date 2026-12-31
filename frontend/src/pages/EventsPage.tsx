/**
 * Events Page
 *
 * Lists all events with filtering by type, search, pagination,
 * and a toggle between upcoming and past events. `?range=next-30-days` opens
 * it on the next 30 department days, which is what the operations dashboard's
 * "Next 30 days" card counts and links to (DASH-37).
 */

import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { DialogPanel } from '../components/ux/DialogPanel';
import { Link, useNavigate, useSearchParams } from 'react-router';
import toast from 'react-hot-toast';
import {
  Calendar,
  List,
  Plus,
  Download,
  Upload,
  Search,
  SlidersHorizontal,
  User,
  Check,
  X,
  CheckSquare,
  XCircle,
  Bookmark,
  BookmarkPlus,
  Trash2,
  AlertCircle,
  MoreHorizontal,
  Settings,
  Hand,
} from 'lucide-react';
import { eventService } from '../services/api';
import { eventService as eventServiceDirect } from '../services/eventServices';
import type { CSVImportRowError } from '../services/eventServices';
import type { EventListItem, EventType, EventCategoryConfig, RSVPCreate, EventTemplate } from '../types/event';
import { getEventKindLabel, getEventTypeLabel, getEventUrgency, isUrgentEventState } from '../utils/eventHelpers';
import { loadAllEvents } from '../utils/loadAllEvents';
import { EventListCard } from '../components/events/EventListCard';
import { NeedsYouBand } from '../components/events/NeedsYouBand';
import { useAuthStore } from '../stores/authStore';
import { useTimezone } from '../hooks/useTimezone';
import { useDeclineWithWaiver } from '../hooks/useDeclineWithWaiver';
import { addCalendarDays, formatShortDateTime, getTodayLocalDate, localToUTC } from '../utils/dateFormatting';
import { getErrorMessage, getPhaseGateWarning } from '../utils/errorHandling';
import { useConfirm } from '../contexts/ConfirmContext';
import { errorTracker } from '../services/errorTracking';
import { buildCsv, downloadCsv } from '../utils/csv';
import { SkeletonCardGrid, EmptyState, Pagination } from '../components/ux';
import { EventsPageHeader } from '../components/events/EventsPageHeader';
import { NfcTapButton } from '../components/nfc/NfcTapButton';
import { useRegisterPullToRefresh } from '../hooks/useRegisterPullToRefresh';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import {
  DEFAULT_PAGE_SIZE,
  PAST_EVENTS_PAGE_SIZE,
  EVENT_MANDATORY_RSVP_WINDOW_DAYS,
  EVENT_MISSED_LOOKBACK_DAYS,
} from '../constants/config';
import { EventType as EventTypeEnum } from '../constants/enums';
import { CalendarView } from '../components/CalendarView';

// --- Filter Presets (localStorage) ---

const PRESETS_STORAGE_KEY = 'event-filter-presets';

interface FilterPreset {
  id: string;
  name: string;
  eventTypeFilter: string;
  sortField: string;
  searchQuery: string;
  myEventsOnly: boolean;
  viewMode: 'list' | 'calendar';
}

function loadPresets(): FilterPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as FilterPreset[];
  } catch {
    return [];
  }
}

function savePresets(presets: FilterPreset[]): void {
  localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(presets));
}

const ALL_EVENT_TYPES: EventType[] = [
  EventTypeEnum.BUSINESS_MEETING,
  EventTypeEnum.PUBLIC_EDUCATION,
  EventTypeEnum.TRAINING,
  EventTypeEnum.SOCIAL,
  EventTypeEnum.FUNDRAISER,
  EventTypeEnum.CEREMONY,
  EventTypeEnum.RECRUITMENT,
  EventTypeEnum.OTHER,
];

/* How often the page re-evaluates event urgency. A minute is fine: the only
   boundary that matters mid-session is a check-in window opening, and a member
   watching for it will not notice up to 60s of lag. */
const URGENCY_TICK_MS = 60_000;

const NEXT_30_DAYS = 'next-30-days';

/**
 * The window the dashboard's "Next 30 days" card counts: from midnight today
 * to midnight 30 days later, both on the department's calendar, so a DST
 * change inside the window moves neither end by an hour. Mirrors
 * get_operations_dashboard's `local_midnight` and `boundary`; the end is
 * exclusive there, and the list endpoint's `start_before` is inclusive, so the
 * caller drops an event starting exactly on it.
 */
const nextThirtyDaysWindow = (timezone: string): { start: string; end: string } => {
  const today = getTodayLocalDate(timezone);
  return {
    start: localToUTC(`${today}T00:00`, timezone),
    end: localToUTC(`${addCalendarDays(today, 30)}T00:00`, timezone),
  };
};

/* One row of the overflow menu. `max-md` grows it to the 44px touch minimum
   without inflating the same menu on a desktop pointer. */
const MENU_ITEM_CLASS =
  'text-theme-text-primary hover:bg-theme-surface-hover flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors touch:min-h-[44px]';

export const EventsPage: React.FC = () => {
  const [events, setEvents] = useState<EventListItem[]>([]);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [visibleTypes, setVisibleTypes] = useState<EventType[]>(ALL_EVENT_TYPES);
  const [mandatoryRsvpWindowDays, setMandatoryRsvpWindowDays] = useState(EVENT_MANDATORY_RSVP_WINDOW_DAYS);
  const [customCategories, setCustomCategories] = useState<EventCategoryConfig[]>([]);
  const categoryLabels = useMemo(
    () => Object.fromEntries(customCategories.map((c) => [c.value, c.label])),
    [customCategories]
  );
  const [visibleCustomCategories, setVisibleCustomCategories] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [showPastEvents, setShowPastEvents] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [nextThirtyDays, setNextThirtyDays] = useState(() => searchParams.get('range') === NEXT_30_DAYS);
  const [showMyEventsOnly, setShowMyEventsOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'date' | 'title' | 'rsvp_count'>('date');
  const [rsvpLoading, setRsvpLoading] = useState<Record<string, boolean>>({});
  const [rsvpChanging, setRsvpChanging] = useState<Record<string, boolean>>({});
  const [selectedEvents, setSelectedEvents] = useState<Set<string>>(new Set());
  /**
   * Bulk selection is a mode, entered from the overflow menu, rather than a
   * checkbox on every card. Bulk-cancelling is occasional; the checkbox was
   * permanent, and the 40px of gutter it claimed came out of the title on the
   * single-column phone layout.
   */
  const [selectionMode, setSelectionMode] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [bulkActionLoading, setBulkActionLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');

  /**
   * Recently-ended mandatory events the member has no check-in against, for
   * the band's "missed" rows. Fetched separately because the grid only holds
   * past events while the Past toggle is on, and the band must work either way.
   */
  const [pastMandatoryEvents, setPastMandatoryEvents] = useState<EventListItem[]>([]);

  /**
   * Shared clock for every urgency decision on the page, so a card and the
   * band row pointing at it can never straddle a boundary. It ticks because a
   * check-in window opening is the one state change that must appear without a
   * reload — that is what the band's aria-live is there to announce.
   */
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), URGENCY_TICK_MS);
    return () => clearInterval(id);
  }, []);

  const gridRef = React.useRef<HTMLDivElement>(null);

  // Templates offered inside the overflow menu (quick-create)
  const [templates, setTemplates] = useState<EventTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);

  // Header overflow menu, and the phone-only disclosure over the secondary
  // filters. Both are open-by-intent: on a desktop pointer the filters are
  // laid out inline and the disclosure button is not rendered at all.
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const moreMenuRef = React.useRef<HTMLDivElement>(null);
  const moreTriggerRef = React.useRef<HTMLButtonElement>(null);

  // CSV Import state
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importResult, setImportResult] = useState<{ importedCount: number; errors: CSVImportRowError[] } | null>(null);
  const importFileRef = React.useRef<HTMLInputElement>(null);

  // Filter presets
  const [presets, setPresets] = useState<FilterPreset[]>(loadPresets);
  const [showPresetMenu, setShowPresetMenu] = useState(false);
  const [showSavePresetInput, setShowSavePresetInput] = useState(false);
  const [presetName, setPresetName] = useState('');
  const presetMenuRef = React.useRef<HTMLDivElement>(null);
  const presetTriggerRef = React.useRef<HTMLButtonElement>(null);

  const handleSavePreset = useCallback(() => {
    const name = presetName.trim();
    if (!name) return;
    const newPreset: FilterPreset = {
      id: crypto.randomUUID(),
      name,
      eventTypeFilter: typeFilter,
      sortField: sortBy,
      searchQuery,
      myEventsOnly: showMyEventsOnly,
      viewMode,
    };
    const updated = [...presets, newPreset];
    setPresets(updated);
    savePresets(updated);
    setPresetName('');
    setShowSavePresetInput(false);
    toast.success(`Preset “${name}” saved`);
  }, [presetName, typeFilter, sortBy, searchQuery, showMyEventsOnly, viewMode, presets]);

  const handleLoadPreset = useCallback((preset: FilterPreset) => {
    setTypeFilter(preset.eventTypeFilter);
    setSortBy(preset.sortField as 'date' | 'title' | 'rsvp_count');
    setSearchQuery(preset.searchQuery);
    setShowMyEventsOnly(preset.myEventsOnly);
    setViewMode(preset.viewMode);
    setShowPresetMenu(false);
    toast.success(`Loaded preset “${preset.name}”`);
  }, []);

  const handleDeletePreset = useCallback(
    (presetId: string) => {
      const updated = presets.filter((p) => p.id !== presetId);
      setPresets(updated);
      savePresets(updated);
    },
    [presets]
  );

  // Close preset menu on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (presetMenuRef.current && !presetMenuRef.current.contains(e.target as Node)) {
        setShowPresetMenu(false);
        setShowSavePresetInput(false);
        setPresetName('');
      }
    };
    if (showPresetMenu) {
      document.addEventListener('mousedown', handler);
    }
    return () => document.removeEventListener('mousedown', handler);
  }, [showPresetMenu]);

  // Close the overflow menu on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    if (showMoreMenu) {
      document.addEventListener('mousedown', handler);
    }
    return () => document.removeEventListener('mousedown', handler);
  }, [showMoreMenu]);

  const closeMoreMenu = useCallback(() => setShowMoreMenu(false), []);
  const closePresetMenu = useCallback(() => {
    setShowPresetMenu(false);
    setShowSavePresetInput(false);
    setPresetName('');
  }, []);
  useEscapeToClose(showMoreMenu, closeMoreMenu, moreMenuRef, moreTriggerRef);
  useEscapeToClose(showPresetMenu, closePresetMenu, presetMenuRef, presetTriggerRef);

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedEvents(new Set());
  }, []);

  const navigate = useNavigate();
  const { checkPermission, user } = useAuthStore();
  const canManage = checkPermission('events.manage');
  // Drafts are asked for by anyone who may see some: an events manager sees
  // every draft, a training manager Training drafts (the server decides
  // which, draft_visibility.py).
  const seesDrafts = canManage || checkPermission('training.manage');
  const tz = useTimezone();
  const { confirm } = useConfirm();

  // Fetch event templates on mount for quick-create dropdown
  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    const fetchTemplates = async () => {
      setTemplatesLoading(true);
      try {
        const data = await eventServiceDirect.getTemplates();
        if (!cancelled) {
          setTemplates(data.filter((t) => t.is_active));
        }
      } catch {
        // Silently fail — quick-create is optional enhancement
      } finally {
        if (!cancelled) setTemplatesLoading(false);
      }
    };
    void fetchTemplates();
    return () => {
      cancelled = true;
    };
  }, [canManage]);

  // Requests sent to the viewer: their own events and any a fallback step
  // routed to them. Most members get an empty list, so the link appears only
  // for someone with something to decide; a failed load simply leaves it out.
  // A shared station does not open them.
  const atStation = Boolean(user?.station);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  useEffect(() => {
    if (atStation) return;
    let cancelled = false;
    eventService
      .getPendingAttendancePetitions('mine')
      .then((pending) => {
        if (!cancelled) setPendingRequestCount(pending.length);
      })
      .catch(() => {
        if (!cancelled) setPendingRequestCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [atStation]);

  /**
   * Non-critical: the band simply renders without "missed" rows if this fails,
   * exactly as the templates fetch above degrades. It deliberately does not
   * touch `error`, which is the grid's own state.
   */
  useEffect(() => {
    let cancelled = false;
    const fetchPastMandatory = async () => {
      try {
        const data = await eventService.getMissedMandatoryEvents(EVENT_MISSED_LOOKBACK_DAYS);
        if (!cancelled) setPastMandatoryEvents(data);
      } catch {
        // Silently fail — the "missed" rows are an enhancement.
      }
    };
    void fetchPastMandatory();
    return () => {
      cancelled = true;
    };
  }, []);

  const tzAbbr = useMemo(() => {
    try {
      return (
        new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' })
          .formatToParts(new Date())
          .find((p) => p.type === 'timeZoneName')?.value ?? ''
      );
    } catch {
      return '';
    }
  }, [tz]);

  /**
   * @param background - refresh in place, for a list already on screen.
   *
   * The initial-load path swaps the whole grid for skeletons and, on failure,
   * replaces it with the full-page error. That is right when there is nothing
   * to show yet and wrong afterwards: a member who has just RSVP'd would watch
   * their answer vanish into skeletons, and a transient refresh failure would
   * replace a *saved* response with "Failed to load events". In background mode
   * the existing list stays put and a refresh failure is logged rather than
   * shown, because the RSVP itself succeeded and the only casualty is a
   * slightly stale seat count.
   */
  // Only the newest load may fill the grid: a slow answer for the tab the
  // member just left would otherwise land under the one they chose.
  const latestLoad = React.useRef(0);
  // Past events come a page at a time, newest first (EV2-12). The cutoff is
  // fixed when the list is loaded, so an event ending meanwhile cannot shift
  // the pages behind it.
  const pastCutoff = React.useRef('');
  const pastLoaded = React.useRef(0);
  const [hasOlderEvents, setHasOlderEvents] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const fetchEvents = useCallback(
    async (background = false) => {
      const load = ++latestLoad.current;
      const isLatest = () => load === latestLoad.current;
      try {
        if (!background) {
          setLoading(true);
          setError(null);
        }
        if (nextThirtyDays) {
          // By start, not by end: the card counts an event that began this
          // morning and is already over, which Upcoming's end_after leaves
          // out. The endpoint's maximum page, because the default 100 could
          // stop short of a busy month the card counted in full.
          const range = nextThirtyDaysWindow(tz);
          const data = await eventService.getEvents({
            start_after: range.start,
            start_before: range.end,
            include_drafts: seesDrafts,
            limit: 500,
          });
          if (!isLatest()) return;
          const end = new Date(range.end).getTime();
          setEvents(data.filter((e) => new Date(e.start_datetime).getTime() < end));
          return;
        }
        if (showPastEvents) {
          // A refresh keeps every page already on screen, up to the most the
          // endpoint returns at once.
          const limit = background
            ? Math.min(500, Math.max(PAST_EVENTS_PAGE_SIZE, pastLoaded.current))
            : PAST_EVENTS_PAGE_SIZE;
          pastCutoff.current = new Date().toISOString();
          const data = await eventService.getEvents({
            end_before: pastCutoff.current,
            include_drafts: seesDrafts,
            newest_first: true,
            limit,
          });
          if (!isLatest()) return;
          pastLoaded.current = data.length;
          setHasOlderEvents(data.length === limit);
          setEvents(data);
          return;
        }
        pastCutoff.current = '';
        setHasOlderEvents(false);
        const data = await loadAllEvents({ end_after: new Date().toISOString(), include_drafts: seesDrafts });
        if (isLatest()) setEvents(data);
      } catch (err: unknown) {
        if (background) {
          errorTracker.logError(
            err instanceof Error ? err : new Error(getErrorMessage(err, 'Failed to refresh events')),
            { additionalContext: { operation: 'fetchEvents:background' } }
          );
          return;
        }
        if (isLatest()) setError('Failed to load events.');
      } finally {
        // A background refresh can overtake the first load, and then it is the
        // one that ends the skeletons.
        if (isLatest()) setLoading(false);
      }
    },
    [showPastEvents, seesDrafts, nextThirtyDays, tz]
  );

  const loadOlderEvents = async () => {
    setLoadingOlder(true);
    const cutoff = pastCutoff.current;
    try {
      const older = await eventService.getEvents({
        end_before: cutoff,
        include_drafts: seesDrafts,
        newest_first: true,
        skip: pastLoaded.current,
        limit: PAST_EVENTS_PAGE_SIZE,
      });
      // The list was reloaded, or left for Upcoming, while this was in flight.
      if (cutoff !== pastCutoff.current) return;
      pastLoaded.current += older.length;
      setHasOlderEvents(older.length === PAST_EVENTS_PAGE_SIZE);
      setEvents((shown) => {
        const ids = new Set(shown.map((e) => e.id));
        return [...shown, ...older.filter((e) => !ids.has(e.id))];
      });
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to load older events.'));
    } finally {
      setLoadingOlder(false);
    }
  };

  /** Upcoming, Past and the chip's clear all leave the dashboard's window. */
  const loadBusyBlocks = useCallback((start: string, end: string) => eventService.getBusyBlocks(start, end), []);

  const clearNextThirtyDays = useCallback(() => {
    setNextThirtyDays(false);
    if (searchParams.has('range')) {
      const next = new URLSearchParams(searchParams);
      next.delete('range');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Pull-to-refresh is a deliberate reload, so it keeps the full-load UI.
  useRegisterPullToRefresh(() => fetchEvents());

  const declineWithWaiver = useDeclineWithWaiver(() => fetchEvents(true));
  const startDeclineWithWaiver = declineWithWaiver.start;

  const handleQuickRSVP = useCallback(
    async (eventId: string, status: 'going' | 'not_going') => {
      try {
        setRsvpLoading((prev) => ({ ...prev, [eventId]: true }));
        // A decline from a session that counts goes through the RSVP form, so
        // the member gives a reason and is offered the request to be excused.
        const target = events.find((e) => e.id === eventId) ?? pastMandatoryEvents.find((e) => e.id === eventId);
        if (status === 'not_going' && target && (await startDeclineWithWaiver(target))) {
          setRsvpChanging((prev) => ({ ...prev, [eventId]: false }));
          return;
        }
        // No guest_count: the server keeps the stored one when the key is
        // left out, and an explicit 0 released a member's guests' seats to
        // the waitlist when they tapped Going again.
        const rsvpData: RSVPCreate = { status };
        let saved;
        try {
          saved = await eventService.createOrUpdateRSVP(eventId, rsvpData);
        } catch (err: unknown) {
          // The same soft training-phase gate the RSVP form confirms; without
          // this, a quick Going on a later-phase session read as a failure.
          const warning = getPhaseGateWarning(err);
          if (!warning) throw err;
          const agreed = await confirm({
            title: 'RSVP anyway?',
            message: warning,
            confirmLabel: 'RSVP',
            cancelLabel: 'Not now',
            variant: 'warning',
          });
          if (!agreed) return;
          saved = await eventService.createOrUpdateRSVP(eventId, rsvpData, true);
        }
        // The server's status, not the requested one. Asking to go to a full
        // event returns `waitlisted`, and echoing the request back would show
        // the member a confident "Going" for a seat they did not get.
        const savedStatus = saved.status ?? status;
        // Reflect the answer immediately so the card does not look unresponsive,
        // then refetch. going_count, occupied_seats and waitlist_count are
        // interdependent and the client cannot derive occupied_seats at all — it
        // does not know the member's prior guest count, which a detail-page RSVP
        // may have set above zero. Patching two of three and guessing the third
        // is how the capacity label drifts further, not less.
        setEvents((prev) => prev.map((e) => (e.id === eventId ? { ...e, user_rsvp_status: savedStatus } : e)));
        if (savedStatus === 'waitlisted') {
          toast("This event is full. You're on the waitlist.", { icon: '⏳' });
        }
        setRsvpChanging((prev) => ({ ...prev, [eventId]: false }));
        // Background: the answer is already saved and on screen, so a refresh
        // must not swap the grid for skeletons or bury it under a page error.
        await fetchEvents(true);
      } catch (err: unknown) {
        // The card is only updated on success, so without this the tap looks
        // exactly like a tap that never registered — the member re-taps and
        // assumes the button is broken rather than that the RSVP was refused
        // (event locked, roster full, session expired).
        toast.error(getErrorMessage(err, 'Could not save your RSVP'));
      } finally {
        setRsvpLoading((prev) => ({ ...prev, [eventId]: false }));
      }
    },
    [fetchEvents, events, pastMandatoryEvents, startDeclineWithWaiver, confirm]
  );

  const handleStartChangeRsvp = useCallback((eventId: string) => {
    setRsvpChanging((prev) => ({ ...prev, [eventId]: true }));
  }, []);

  const handleCancelChangeRsvp = useCallback((eventId: string) => {
    setRsvpChanging((prev) => ({ ...prev, [eventId]: false }));
  }, []);

  /** The band's overflow link: narrow the grid to what needs a response. */
  const handleShowAllNeedsYou = useCallback(() => {
    setShowMyEventsOnly(true);
    setCurrentPage(1);
    gridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  /** Card and band buttons are plain handlers; the page owns the promise. */
  const handleQuickRSVPAction = useCallback(
    (eventId: string, status: 'going' | 'not_going') => {
      void handleQuickRSVP(eventId, status);
    },
    [handleQuickRSVP]
  );

  useEffect(() => {
    void fetchEvents();
    eventService
      .getVisibleEventTypesWithCategories()
      .then((data) => {
        // The axios response generic asserts this field exists rather than
        // proving it, so a payload without it would replace the default with
        // undefined and crash the whole page on the `.includes` below. `??`
        // rather than `||` so an explicitly empty list still means "no standard
        // types configured" (everything groups under the Other tab) instead of
        // silently re-enabling all of them.
        setVisibleTypes(data.visible_event_types ?? ALL_EVENT_TYPES);
        setCustomCategories(data.custom_event_categories || []);
        setVisibleCustomCategories(data.visible_custom_categories || []);
        // Absent from a backend that predates the setting; keep the default.
        if (typeof data.mandatory_rsvp_window_days === 'number') {
          setMandatoryRsvpWindowDays(data.mandatory_rsvp_window_days);
        }
      })
      .catch(() => {
        /* fall back to showing all types */
      });
  }, [fetchEvents]);

  // Types not marked visible are grouped under the "Other" tab
  const hiddenTypes = useMemo(() => ALL_EVENT_TYPES.filter((t) => !visibleTypes.includes(t)), [visibleTypes]);

  // Build filter tab keys: "all" + visible types + visible custom categories + "other"
  const filterTabs = useMemo(() => {
    const tabs: string[] = ['all', ...visibleTypes.filter((t) => t !== 'other')];
    // Add visible custom categories as tabs (prefixed with "cat:" to distinguish from event types)
    for (const catValue of visibleCustomCategories) {
      tabs.push(`cat:${catValue}`);
    }
    // Always include "other" at the end
    tabs.push('other');
    return tabs;
  }, [visibleTypes, visibleCustomCategories]);

  // Filter by type, then search, then paginate
  const typeFilteredEvents = useMemo(() => {
    if (typeFilter === 'all') return events;
    if (typeFilter.startsWith('cat:')) {
      const catValue = typeFilter.slice(4);
      return events.filter((e) => e.custom_category === catValue);
    }
    if (typeFilter === EventTypeEnum.OTHER) {
      return events.filter((e) => e.event_type === EventTypeEnum.OTHER || hiddenTypes.includes(e.event_type));
    }
    return events.filter((e) => e.event_type === typeFilter);
  }, [events, typeFilter, hiddenTypes]);

  const searchFilteredEvents = useMemo(() => {
    let filtered = typeFilteredEvents;
    if (showMyEventsOnly) {
      // "Mine" is not only what I have already answered. A mandatory event with
      // no RSVP is the most mine of all, and it is what the band's
      // "+N more need a response" link narrows the grid to — filtering on
      // user_rsvp_status alone would hide the very events that link promises.
      filtered = filtered.filter(
        (e) => e.user_rsvp_status || isUrgentEventState(getEventUrgency(e, now, mandatoryRsvpWindowDays))
      );
    }
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (e) =>
          e.title.toLowerCase().includes(query) ||
          (e.location ?? '').toLowerCase().includes(query) ||
          (e.location_name ?? '').toLowerCase().includes(query) ||
          (e.custom_category ?? '').toLowerCase().includes(query)
      );
    }
    return filtered;
  }, [typeFilteredEvents, searchQuery, showMyEventsOnly, now, mandatoryRsvpWindowDays]);

  const sortedEvents = useMemo(() => {
    const sorted = [...searchFilteredEvents];
    switch (sortBy) {
      case 'title':
        sorted.sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''));
        break;
      case 'rsvp_count':
        sorted.sort((a, b) => (b.going_count ?? 0) - (a.going_count ?? 0));
        break;
      case 'date':
      default:
        sorted.sort((a, b) => {
          const dateA = new Date(a.start_datetime).getTime();
          const dateB = new Date(b.start_datetime).getTime();
          return showPastEvents ? dateB - dateA : dateA - dateB;
        });
        break;
    }
    return sorted;
  }, [searchFilteredEvents, sortBy, showPastEvents]);

  /**
   * What a screen reader should hear when a check-in window opens while the
   * page is already sitting open.
   *
   * This has to live here, not on the band's row. An `aria-live` attribute on
   * an element that enters the DOM together with its text is not reliably
   * announced — assistive tech watches for changes *inside* a region that
   * already existed. The band itself renders nothing when it has no rows, so
   * it cannot host the region either: the whole band appears at the same
   * moment as the row. A region that is always mounted, and whose text changes,
   * is the shape that actually announces.
   */
  const liveEventAnnouncement = useMemo(() => {
    return events
      .flatMap((event) => {
        const urgency = getEventUrgency(event, now);
        if (urgency === 'live') return [`${event.title} is happening now. Check-in is open.`];
        if (urgency === 'check_in_open') return [`Check-in is open for ${event.title}.`];
        return [];
      })
      .join(' ');
  }, [events, now]);

  const paginatedEvents = useMemo(() => {
    const start = (currentPage - 1) * DEFAULT_PAGE_SIZE;
    return sortedEvents.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [sortedEvents, currentPage]);

  // Reset page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [typeFilter, searchQuery, showPastEvents, showMyEventsOnly, sortBy, nextThirtyDays]);

  // #48: CSV export for events
  /** One builder for both export paths, so a fix to either cannot miss the other. */
  const exportEventsToCsv = useCallback(
    (events: EventListItem[], filename: string) => {
      const headers = ['Title', 'Type', 'Date', 'Location', 'Mandatory', 'Cancelled', 'Source'];
      const rows = events.map((e) => [
        e.title,
        getEventKindLabel(e, categoryLabels),
        formatShortDateTime(e.start_datetime, tz),
        // A listed location is held as location_name, with location null.
        e.location_name || e.location || '',
        e.is_mandatory ? 'Yes' : 'No',
        e.is_cancelled ? 'Yes' : 'No',
        e.source_label || '',
      ]);
      downloadCsv(buildCsv([headers, ...rows]), filename);
    },
    [tz, categoryLabels]
  );

  const handleExportCSV = useCallback(() => {
    exportEventsToCsv(sortedEvents, `events-${getTodayLocalDate(tz)}.csv`);
  }, [exportEventsToCsv, sortedEvents, tz]);

  const handleExportFromMenu = useCallback(() => {
    setShowMoreMenu(false);
    handleExportCSV();
  }, [handleExportCSV]);

  // Drives the count on the phone-only filter button. Only the filters hidden
  // behind the disclosure are counted — the ones still on screen (upcoming/past,
  // list/calendar, search) say what they are without a badge.
  const activeFilterCount = (showMyEventsOnly ? 1 : 0) + (sortBy !== 'date' ? 1 : 0);

  // With no events to export and no management rights the menu has no rows, so
  // the trigger would open an empty panel.
  const hasMoreActions = canManage || sortedEvents.length > 0;

  // The empty card's default copy and its only action are both invitations to
  // create an event, so a member looking at a genuinely empty Upcoming list
  // gets an explanation of what will appear there (below) instead of a prompt
  // to do something they cannot. An empty result that follows from a search, a
  // filter or the Past toggle is still reported to everyone — that is feedback
  // on what they asked for, not an invitation.
  const listIsNarrowed =
    searchQuery !== '' || typeFilter !== 'all' || showPastEvents || showMyEventsOnly || nextThirtyDays;
  const showEmptyState = canManage || listIsNarrowed;

  const handleDuplicate = useCallback(
    async (eventId: string) => {
      try {
        const newEvent = await eventService.duplicateEvent(eventId);
        toast.success('Event duplicated as a draft');
        void navigate(`/events/${newEvent.id}`);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to duplicate event'));
      }
    },
    [navigate]
  );

  /** The card owns no promises; the page decides how a duplicate is awaited. */
  const handleDuplicateEvent = useCallback(
    (eventId: string) => {
      void handleDuplicate(eventId);
    },
    [handleDuplicate]
  );

  const toggleEventSelection = useCallback((eventId: string) => {
    setSelectedEvents((prev) => {
      const next = new Set(prev);
      if (next.has(eventId)) {
        next.delete(eventId);
      } else {
        next.add(eventId);
      }
      return next;
    });
  }, []);

  const handleExportSelectedCSV = useCallback(() => {
    const selected = sortedEvents.filter((e) => selectedEvents.has(e.id));
    if (selected.length === 0) return;
    exportEventsToCsv(selected, `events-selected-${getTodayLocalDate(tz)}.csv`);
  }, [exportEventsToCsv, sortedEvents, selectedEvents, tz]);

  const cancellableCount = sortedEvents.filter((e) => selectedEvents.has(e.id) && !e.is_cancelled).length;

  const handleCancelSelected = useCallback(async () => {
    const selected = sortedEvents.filter((e) => selectedEvents.has(e.id) && !e.is_cancelled);
    if (selected.length === 0) {
      toast.error('The selected events are already cancelled');
      setShowCancelConfirm(false);
      return;
    }

    try {
      setBulkActionLoading(true);
      let cancelled = 0;
      let failed = 0;
      for (const evt of selected) {
        try {
          await eventService.cancelEvent(evt.id, {
            cancellation_reason: 'Bulk cancelled by administrator',
            send_notifications: false,
          });
          cancelled++;
        } catch {
          // Keep going so one rejected event doesn't strand the rest, but count
          // it — reporting only the successes made a run where every cancel was
          // refused read as "Cancelled 0 events" in a success toast.
          failed++;
        }
      }
      if (cancelled > 0) toast.success(`Cancelled ${cancelled} event${cancelled !== 1 ? 's' : ''}`);
      if (failed > 0) toast.error(`${failed} event${failed !== 1 ? 's' : ''} could not be cancelled`);
      setSelectedEvents(new Set());
      setShowCancelConfirm(false);
      void fetchEvents();
    } catch {
      toast.error('Failed to cancel events');
    } finally {
      setBulkActionLoading(false);
    }
  }, [sortedEvents, selectedEvents, fetchEvents]);

  // CSV Import handlers
  const handleDownloadTemplate = useCallback(() => {
    const headers = 'title,event_type,start_datetime,end_datetime,location,description,is_mandatory';
    const sampleRow =
      'Monthly Business Meeting,business_meeting,2026-04-01 18:00,2026-04-01 20:00,Station 1,Regular monthly meeting,true';
    const csv = `${headers}\n${sampleRow}`;
    downloadCsv(csv, 'events-import-template.csv');
  }, []);

  const handleImportCSV = useCallback(async () => {
    if (!importFile) return;
    setImportLoading(true);
    setImportResult(null);
    try {
      const result = await eventServiceDirect.importEventsCSV(importFile);
      setImportResult({ importedCount: result.imported_count, errors: result.errors });
      if (result.imported_count > 0) {
        toast.success(`Imported ${result.imported_count} event${result.imported_count !== 1 ? 's' : ''}`);
        void fetchEvents();
      }
      if (result.errors.length > 0 && result.imported_count === 0) {
        toast.error('No events were imported. Check the errors below.');
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to import CSV file'));
    } finally {
      setImportLoading(false);
    }
  }, [importFile, fetchEvents]);

  const handleCloseImportModal = useCallback(() => {
    setShowImportModal(false);
    setImportFile(null);
    setImportResult(null);
    if (importFileRef.current) {
      importFileRef.current.value = '';
    }
    // The dialog was opened from an item in the More menu, which closed as it
    // opened, so there is no opener left to restore focus to. The trigger that
    // menu belonged to is where the user started; after the dialog's own
    // focus restore has had its turn.
    window.setTimeout(() => moreTriggerRef.current?.focus(), 0);
  }, []);

  // Clear selection when filters change
  useEffect(() => {
    setSelectedEvents(new Set());
  }, [typeFilter, searchQuery, showPastEvents, showMyEventsOnly, sortBy, nextThirtyDays]);

  // Loading and error keep the strip and title, so the page does not lose its
  // header until the list arrives. The actions wait for the list: their menu
  // reads the templates and the selection the list owns.
  const placeholderHeader = (
    <EventsPageHeader
      icon={Calendar}
      title="Events"
      subtitle="Department events, meetings, training sessions, and more"
    />
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {placeholderHeader}
        <SkeletonCardGrid count={6} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {placeholderHeader}
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4" role="alert" aria-live="assertive">
          <p className="text-red-700 dark:text-red-300">{error}</p>
          <button
            onClick={() => {
              void fetchEvents();
            }}
            className="mt-2 text-sm text-red-700 underline hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {declineWithWaiver.element}
        <EventsPageHeader
          icon={Calendar}
          title="Events"
          subtitle="Department events, meetings, training sessions, and more"
          actions={
            <>
              {/* One row at every width: the create action, with everything else
              behind a single overflow menu. As eight sibling buttons these
              wrapped to a column of full-width bars on a phone — and since
              each hid its label below 640px, a column of unlabelled ones —
              which pushed the first event most of a screen below the fold. */}
              <div className="flex items-center gap-2">
                <NfcTapButton />
                {canManage && (
                  <Link
                    to="/events/admin?tab=create"
                    className="btn-primary btn-auto inline-flex flex-1 items-center justify-center gap-2 sm:flex-none"
                  >
                    <Plus className="h-5 w-5" aria-hidden="true" />
                    Create Event
                  </Link>
                )}
                {hasMoreActions && (
                  <div className="relative shrink-0" ref={moreMenuRef}>
                    {/* p-2.5 makes the square 42px, Create Event's height on a
                        desktop: in the box its menu hangs from, the trigger is
                        out of reach of index.css's rule that levels an icon
                        button with the text button beside it. */}
                    <button
                      ref={moreTriggerRef}
                      type="button"
                      onClick={() => setShowMoreMenu((prev) => !prev)}
                      className="btn-secondary btn-auto btn-icon p-2.5"
                      aria-label="More event actions"
                      aria-expanded={showMoreMenu}
                    >
                      <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                    </button>
                    {showMoreMenu && (
                      <div className="popover-panel absolute right-0 z-50 mt-2 w-64">
                        {canManage && (
                          <div className="border-theme-surface-border border-b p-2">
                            <p className="text-theme-text-secondary px-3 py-1.5 text-xs font-semibold tracking-wider uppercase">
                              Create from Template
                            </p>
                            {templatesLoading ? (
                              <p className="text-theme-text-secondary px-3 py-2 text-sm">Loading templates…</p>
                            ) : templates.length === 0 ? (
                              <p className="text-theme-text-secondary px-3 py-2 text-sm">No templates available</p>
                            ) : (
                              <div className="max-h-48 overflow-y-auto">
                                {templates.map((template) => (
                                  <button
                                    key={template.id}
                                    onClick={() => {
                                      setShowMoreMenu(false);
                                      void navigate(`/events/admin?tab=create&template=${template.id}`);
                                    }}
                                    className={MENU_ITEM_CLASS}
                                  >
                                    <span className="min-w-0 flex-1">
                                      <span className="block truncate font-medium">{template.name}</span>
                                      {template.description && (
                                        <span className="text-theme-text-secondary block truncate text-xs">
                                          {template.description}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="p-2">
                          {canManage && sortedEvents.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowMoreMenu(false);
                                setSelectionMode(true);
                              }}
                              className={MENU_ITEM_CLASS}
                            >
                              <CheckSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
                              Select Events
                            </button>
                          )}
                          {sortedEvents.length > 0 && (
                            <button type="button" onClick={handleExportFromMenu} className={MENU_ITEM_CLASS}>
                              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                              Export to CSV
                            </button>
                          )}
                          {canManage && (
                            <>
                              {/* Nor add a whole file of events. */}
                              {!user?.station && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowMoreMenu(false);
                                    setShowImportModal(true);
                                  }}
                                  className={MENU_ITEM_CLASS}
                                >
                                  <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                                  Import from CSV
                                </button>
                              )}
                              {/* A shared station cannot change department settings. */}
                              {!user?.station && (
                                <Link
                                  to="/events/admin?tab=settings"
                                  onClick={closeMoreMenu}
                                  className={MENU_ITEM_CLASS}
                                >
                                  <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
                                  Event Settings
                                </Link>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          }
        />

        {/* Always mounted, so a check-in window opening mid-session is a text
            change inside an existing live region rather than a new region
            nobody is listening to. */}
        <div className="sr-only" role="status" aria-live="polite">
          {liveEventAnnouncement}
        </div>

        {pendingRequestCount > 0 && (
          <Link
            to="/events/attendance-requests"
            className="alert-info mb-4 flex items-center gap-2 text-sm font-medium hover:underline"
          >
            <Hand className="h-4 w-4 shrink-0" aria-hidden="true" />
            {pendingRequestCount === 1
              ? '1 attendance request is waiting for you'
              : `${pendingRequestCount} attendance requests are waiting for you`}
          </Link>
        )}

        {/* Only the events with something outstanding, each beside the control
            that clears it. Renders nothing when there is nothing to do. */}
        <NeedsYouBand
          events={events}
          pastMandatoryEvents={pastMandatoryEvents}
          timezone={tz}
          now={now}
          mandatoryRsvpWindowDays={mandatoryRsvpWindowDays}
          rsvpLoading={rsvpLoading}
          onQuickRSVP={handleQuickRSVPAction}
          onShowAll={handleShowAllNeedsYou}
        />

        {/* Mode + view + search stay on screen; the filters nobody changes on
            every visit sit behind a disclosure on phones, where each one cost
            a full-width row above the first event. */}
        <div className="mb-4 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
          <div className="flex items-center gap-2">
            <div className="segmented-group inline-flex shrink-0 items-center">
              <button
                onClick={() => {
                  setShowPastEvents(false);
                  clearNextThirtyDays();
                }}
                className={`touch:min-h-[44px] rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                  !showPastEvents
                    ? 'bg-red-800 text-white shadow-sm'
                    : 'text-theme-text-secondary hover:text-theme-text-primary'
                }`}
              >
                Upcoming
              </button>
              <button
                onClick={() => {
                  setShowPastEvents(true);
                  clearNextThirtyDays();
                }}
                className={`touch:min-h-[44px] rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                  showPastEvents
                    ? 'bg-red-800 text-white shadow-sm'
                    : 'text-theme-text-secondary hover:text-theme-text-primary'
                }`}
              >
                Past
              </button>
            </div>
            {nextThirtyDays && (
              <button
                type="button"
                onClick={clearNextThirtyDays}
                aria-label="Clear filter: next 30 days"
                className="touch:min-h-[44px] inline-flex shrink-0 items-center gap-1 rounded-full border border-red-600 bg-red-800 px-3 py-1 text-sm font-medium whitespace-nowrap text-white"
              >
                Next 30 days
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <div className="segmented-group inline-flex shrink-0 items-center">
              <button
                onClick={() => setViewMode('list')}
                className={`touch:min-h-[44px] touch:min-w-[44px] rounded-md p-1.5 transition-colors max-md:inline-flex max-md:items-center max-md:justify-center ${
                  viewMode === 'list'
                    ? 'bg-red-800 text-white shadow-sm'
                    : 'text-theme-text-secondary hover:text-theme-text-primary'
                }`}
                aria-label="List view"
                title="List view"
              >
                <List className="h-4 w-4" />
              </button>
              <button
                onClick={() => setViewMode('calendar')}
                className={`touch:min-h-[44px] touch:min-w-[44px] rounded-md p-1.5 transition-colors max-md:inline-flex max-md:items-center max-md:justify-center ${
                  viewMode === 'calendar'
                    ? 'bg-red-800 text-white shadow-sm'
                    : 'text-theme-text-secondary hover:text-theme-text-primary'
                }`}
                aria-label="Calendar view"
                title="Calendar view"
              >
                <Calendar className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* A floor, not `min-w-0`: in this wrapping row a basis-0 item never
              wraps, so beside the filters on a tablet the search box was
              crushed to its icon instead of moving to a line of its own. */}
          <div className="flex items-center gap-2 md:min-w-64 md:flex-1">
            <div className="relative min-w-0 flex-1 md:max-w-sm">
              <Search
                className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                type="text"
                aria-label="Search events…"
                placeholder="Search events…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="form-input pr-4 pl-10"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowFilters((prev) => !prev)}
              className="btn-secondary btn-auto btn-icon relative shrink-0 md:hidden"
              aria-controls="event-filter-options"
              aria-expanded={showFilters}
              aria-label={showFilters ? 'Hide filter options' : 'Show filter options'}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              {activeFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-800 px-1 text-xs font-semibold text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          <div
            id="event-filter-options"
            data-testid="event-filter-options"
            className={`${showFilters ? 'flex' : 'hidden'} flex-col gap-2 md:flex md:flex-row md:items-center md:gap-3`}
          >
            <button
              onClick={() => setShowMyEventsOnly((prev) => !prev)}
              className={`touch:min-h-[44px] inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors ${
                showMyEventsOnly
                  ? 'border-red-600 bg-red-800 text-white shadow-sm'
                  : 'bg-theme-surface text-theme-text-secondary border-theme-surface-border hover:text-theme-text-primary'
              }`}
            >
              <User className="h-4 w-4" aria-hidden="true" />
              My Events
            </button>
            <div className="relative">
              <SlidersHorizontal
                className="text-theme-text-muted pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
                aria-hidden="true"
              />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'date' | 'title' | 'rsvp_count')}
                className="form-input appearance-none pr-8 pl-9"
                aria-label="Sort events"
              >
                <option value="date">Sort by Date</option>
                <option value="title">Sort by Title</option>
                <option value="rsvp_count">Sort by RSVP Count</option>
              </select>
            </div>

            {/* Filter Presets */}
            <div className="relative" ref={presetMenuRef}>
              <button
                ref={presetTriggerRef}
                type="button"
                aria-expanded={showPresetMenu}
                onClick={() => {
                  setShowPresetMenu((prev) => !prev);
                  setShowSavePresetInput(false);
                  setPresetName('');
                }}
                className="btn-secondary text-theme-text-secondary hover:text-theme-text-primary touch:min-h-[44px] inline-flex w-full items-center justify-center gap-1.5 px-3 text-sm font-medium"
                title="Filter presets"
              >
                <Bookmark className="h-4 w-4" aria-hidden="true" />
                Presets
              </button>

              {showPresetMenu && (
                <div className="popover-panel absolute top-full right-0 z-40 mt-1 w-72">
                  <div className="border-theme-surface-border border-b p-2">
                    {!showSavePresetInput ? (
                      <button
                        onClick={() => setShowSavePresetInput(true)}
                        className="text-theme-text-primary hover:bg-theme-surface-hover inline-flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors"
                      >
                        <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
                        Save Current Filters
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <input
                          aria-label="Preset name"
                          type="text"
                          value={presetName}
                          onChange={(e) => setPresetName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSavePreset();
                            if (e.key === 'Escape') {
                              setShowSavePresetInput(false);
                              setPresetName('');
                            }
                          }}
                          placeholder="Preset name…"
                          className="form-input-sm flex-1"
                          autoFocus
                        />
                        <button
                          onClick={handleSavePreset}
                          disabled={!presetName.trim()}
                          className="rounded-md bg-red-800 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-red-900 disabled:opacity-50"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="max-h-60 overflow-y-auto">
                    {presets.length === 0 ? (
                      <p className="text-theme-text-muted px-3 py-4 text-center text-sm">No saved presets yet</p>
                    ) : (
                      <ul className="py-1">
                        {presets.map((preset) => (
                          <li key={preset.id} className="flex items-center gap-1 px-2">
                            <button
                              onClick={() => handleLoadPreset(preset)}
                              className="text-theme-text-primary hover:bg-theme-surface-hover flex-1 truncate rounded-md px-2 py-2 text-left text-sm transition-colors"
                              title={`Load “${preset.name}”`}
                            >
                              {preset.name}
                            </button>
                            <button
                              onClick={() => handleDeletePreset(preset.id)}
                              className="text-theme-text-muted hover:bg-theme-surface-hover shrink-0 rounded-md p-1.5 transition-colors hover:text-red-600 dark:hover:text-red-400"
                              title={`Delete “${preset.name}”`}
                              aria-label={`Delete preset ${preset.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="border-theme-surface-border -mx-4 mb-6 border-b px-4 sm:mx-0 sm:px-0">
          <nav
            className="-mb-px flex scrollbar-thin space-x-4 overflow-x-auto pb-px sm:space-x-8"
            data-mobile-scroll-region
            aria-label="Event filters"
            tabIndex={0}
          >
            {filterTabs.map((filter) => (
              <button
                key={filter}
                onClick={() => setTypeFilter(filter)}
                className={`${
                  typeFilter === filter
                    ? 'border-red-500 text-red-700 dark:text-red-400'
                    : 'text-theme-text-muted hover:text-theme-text-primary hover:border-theme-surface-border border-transparent'
                } touch:min-w-[44px] shrink-0 border-b-2 px-1 py-3 text-sm font-medium whitespace-nowrap sm:py-4`}
              >
                {filter === 'all'
                  ? 'All Events'
                  : filter.startsWith('cat:')
                    ? customCategories.find((c) => c.value === filter.slice(4))?.label || filter.slice(4)
                    : getEventTypeLabel(filter)}
              </button>
            ))}
          </nav>
        </div>

        {/* Events: Calendar or List View */}
        {viewMode === 'calendar' ? (
          <CalendarView
            events={sortedEvents}
            timezone={tz}
            categoryLabels={categoryLabels}
            loadBusyBlocks={loadBusyBlocks}
          />
        ) : paginatedEvents.length === 0 ? (
          showEmptyState ? (
            <EmptyState
              icon={Calendar}
              title={listIsNarrowed ? 'No events found' : 'No upcoming events yet'}
              description={
                searchQuery
                  ? `No events matching “${searchQuery}”.`
                  : typeFilter === 'all'
                    ? showPastEvents
                      ? 'No past events found.'
                      : nextThirtyDays
                        ? 'No events in the next 30 days.'
                        : // An instruction to create, so only for someone who can.
                          // Reachable by a member with "my events only" on, which
                          // narrows the list without changing this branch.
                          canManage
                          ? 'Get started by creating a new event.'
                          : undefined
                    : typeFilter.startsWith('cat:')
                      ? `No events in “${customCategories.find((c) => c.value === typeFilter.slice(4))?.label || typeFilter.slice(4)}” category.`
                      : `No ${getEventTypeLabel(typeFilter).toLowerCase()} events found.`
              }
              actions={
                canManage && !showPastEvents
                  ? [
                      {
                        label: 'Create Event',
                        onClick: () => void navigate('/events/admin?tab=create'),
                        icon: Plus,
                      },
                    ]
                  : undefined
              }
              className="bg-theme-surface-secondary rounded-lg"
            />
          ) : (
            <EmptyState
              icon={Calendar}
              title="No upcoming events yet"
              description="Meetings, training sessions and other department events show up here once they are scheduled. Open one to RSVP, add it to your calendar, and check in when you arrive."
              className="bg-theme-surface-secondary rounded-lg"
            >
              <Link
                to="/learning/events"
                className="mobile-touch-target mt-2 text-sm font-medium text-red-800 hover:underline dark:text-red-300"
              >
                Take the short walkthrough in the Learning Center
              </Link>
            </EmptyState>
          )
        ) : (
          <>
            {/* The 22rem floor keeps the title clear of the manager chips: at
                three ~330px columns they left it under 200px. */}
            <div ref={gridRef} data-testid="events-grid" className="card-grid gap-4 [--card-grid-min:22rem]">
              {paginatedEvents.map((event) => (
                <EventListCard
                  key={event.id}
                  event={event}
                  urgency={getEventUrgency(event, now, mandatoryRsvpWindowDays)}
                  timezone={tz}
                  timezoneAbbr={tzAbbr}
                  now={now}
                  canManage={canManage}
                  selectionMode={selectionMode}
                  isSelected={selectedEvents.has(event.id)}
                  onToggleSelect={toggleEventSelection}
                  onDuplicate={handleDuplicateEvent}
                  rsvpLoading={!!rsvpLoading[event.id]}
                  isChangingRsvp={!!rsvpChanging[event.id]}
                  onQuickRSVP={handleQuickRSVPAction}
                  onStartChangeRsvp={handleStartChangeRsvp}
                  onCancelChangeRsvp={handleCancelChangeRsvp}
                  categoryLabels={categoryLabels}
                />
              ))}
            </div>

            {(sortedEvents.length > DEFAULT_PAGE_SIZE || currentPage > 1) && (
              <div className="mt-6">
                <Pagination
                  currentPage={currentPage}
                  totalItems={sortedEvents.length}
                  pageSize={DEFAULT_PAGE_SIZE}
                  onPageChange={setCurrentPage}
                />
              </div>
            )}
          </>
        )}

        {/* Under the empty state and the calendar too: a search or a month with
            nothing in it may be answered by events not loaded yet. */}
        {showPastEvents && !nextThirtyDays && hasOlderEvents && (
          <div className="mt-6 flex flex-col items-center gap-2">
            <p className="text-theme-text-muted text-sm">
              Showing your {events.length} most recent past events. Searches and filters cover only these.
            </p>
            <button
              type="button"
              onClick={() => void loadOlderEvents()}
              disabled={loadingOlder}
              className="btn-secondary text-sm font-medium"
            >
              {loadingOlder ? 'Loading…' : 'Load older events'}
            </button>
          </div>
        )}
      </div>

      {/* Floating Bulk Action Bar.
          Shown for the whole of selection mode, not only once something is
          selected: it carries the only way back out, so appearing at the first
          tick and vanishing at the last would strand anyone who entered the mode
          and changed their mind. Raised on phones to clear the bottom navigation,
          which the previous `bottom-6` sat on top of — the nav is 56px tall plus
          the home-indicator inset, and shares this z-index. */}
      {selectionMode && (
        <div
          className="popover-panel fixed left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-3 px-6 py-3 max-md:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-6"
          role="region"
          aria-label="Bulk event actions"
        >
          <span className="text-theme-text-primary text-sm font-medium">{selectedEvents.size} selected</span>
          <div className="bg-theme-surface-border h-5 w-px" />
          <button
            onClick={handleExportSelectedCSV}
            disabled={selectedEvents.size === 0}
            className="bg-theme-surface-hover text-theme-text-primary hover:bg-theme-surface-hover/80 touch:min-h-[44px] inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export CSV
          </button>
          {canManage && !atStation && (
            <button
              onClick={() => setShowCancelConfirm(true)}
              disabled={bulkActionLoading || selectedEvents.size === 0}
              className="touch:min-h-[44px] inline-flex items-center gap-1.5 rounded-md bg-red-100 px-3 py-1.5 text-sm font-medium text-red-700 transition-colors hover:bg-red-200 disabled:opacity-50 dark:bg-red-500/20 dark:text-red-400 dark:hover:bg-red-500/30"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              Cancel Selected
            </button>
          )}
          <button
            onClick={exitSelectionMode}
            className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-[44px] inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            Done
          </button>
        </div>
      )}

      {/* CSV Import Modal */}
      {showImportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Import Events from CSV"
        >
          <div className="modal-overlay" aria-hidden="true" />
          <DialogPanel
            onClose={handleCloseImportModal}
            className="modal-panel-scroll relative mx-4 w-full max-w-lg p-6"
          >
            <h3 className="text-theme-text-primary mb-4 text-lg font-medium">Import Events from CSV</h3>

            {!importResult ? (
              <>
                <p className="text-theme-text-secondary mb-4 text-sm">
                  Upload a CSV file with columns:{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5 text-xs">title</code>,{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5 text-xs">event_type</code>,{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5 text-xs">start_datetime</code>,{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5 text-xs">end_datetime</code>,{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5 text-xs">location</code>,{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5 text-xs">description</code>,{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5 text-xs">is_mandatory</code>.
                </p>
                <p className="text-theme-text-muted mb-4 text-xs">
                  Valid event types: business_meeting, public_education, training, social, fundraiser, ceremony,
                  recruitment, other. Dates can be in formats like{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5">YYYY-MM-DD HH:MM</code> or{' '}
                  <code className="bg-theme-surface-hover rounded px-1 py-0.5">MM/DD/YYYY HH:MM</code>, and are read as
                  the department&apos;s local time ({tz}).
                </p>

                <div className="mb-4">
                  <input
                    aria-label="CSV file of events"
                    ref={importFileRef}
                    type="file"
                    accept=".csv"
                    onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                    className="text-theme-text-primary block w-full text-sm file:mr-4 file:rounded-md file:border-0 file:bg-red-50 file:px-4 file:py-2 file:text-sm file:font-medium file:text-red-700 hover:file:bg-red-100 dark:file:bg-red-500/20 dark:file:text-red-400"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    onClick={handleDownloadTemplate}
                    className="inline-flex items-center gap-1 text-sm text-red-600 hover:underline dark:text-red-400"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download Template
                  </button>
                  <div className="flex gap-3">
                    <button
                      onClick={handleCloseImportModal}
                      className="btn-secondary text-theme-text-secondary text-sm font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        void handleImportCSV();
                      }}
                      disabled={!importFile || importLoading}
                      className="inline-flex items-center gap-2 rounded-md bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 disabled:opacity-50"
                    >
                      {importLoading ? (
                        <>
                          <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <circle
                              className="opacity-25"
                              cx="12"
                              cy="12"
                              r="10"
                              stroke="currentColor"
                              strokeWidth="4"
                            />
                            <path
                              className="opacity-75"
                              fill="currentColor"
                              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                            />
                          </svg>
                          Importing…
                        </>
                      ) : (
                        <>
                          <Upload className="h-4 w-4" aria-hidden="true" />
                          Import
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* Import Results */}
                <div className="space-y-4">
                  <div
                    className={`flex items-center gap-3 rounded-lg p-3 ${
                      importResult.importedCount > 0
                        ? 'border border-green-200 bg-green-50 dark:border-green-500/30 dark:bg-green-500/10'
                        : 'border border-yellow-200 bg-yellow-50 dark:border-yellow-500/30 dark:bg-yellow-500/10'
                    }`}
                  >
                    <Check
                      className={`h-5 w-5 shrink-0 ${importResult.importedCount > 0 ? 'text-green-700 dark:text-green-400' : 'text-yellow-700 dark:text-yellow-400'}`}
                    />
                    <span className="text-theme-text-primary text-sm font-medium">
                      {importResult.importedCount} event{importResult.importedCount !== 1 ? 's' : ''} imported
                      successfully
                    </span>
                  </div>

                  {importResult.errors.length > 0 && (
                    <div>
                      <div className="mb-2 flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 text-red-500" aria-hidden="true" />
                        <span className="text-sm font-medium text-red-700 dark:text-red-400">
                          {importResult.errors.length} error{importResult.errors.length !== 1 ? 's' : ''}
                        </span>
                      </div>
                      <div className="border-theme-surface-border max-h-48 overflow-y-auto rounded-lg border">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-theme-surface-hover">
                              <th scope="col" className="text-theme-text-secondary px-3 py-2 text-left font-medium">
                                {' '}
                                Row
                              </th>
                              <th scope="col" className="text-theme-text-secondary px-3 py-2 text-left font-medium">
                                {' '}
                                Error
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {importResult.errors.map((err, i) => (
                              <tr key={i} className="border-theme-surface-border border-t">
                                <td className="text-theme-text-muted px-3 py-2">{err.row}</td>
                                <td className="px-3 py-2 text-red-600 dark:text-red-400">{err.error}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex justify-end">
                  <button
                    onClick={handleCloseImportModal}
                    className="rounded-md bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900"
                  >
                    Done
                  </button>
                </div>
              </>
            )}
          </DialogPanel>
        </div>
      )}

      {/* Cancel Confirmation Modal */}
      {showCancelConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-events-title"
        >
          <div className="modal-overlay" aria-hidden="true" />
          <DialogPanel
            onClose={() => setShowCancelConfirm(false)}
            className="modal-panel-scroll relative mx-4 w-full max-w-md p-6"
          >
            <h3 id="cancel-events-title" className="text-theme-text-primary mb-2 text-lg font-medium">
              Cancel {cancellableCount} Event{cancellableCount !== 1 ? 's' : ''}?
            </h3>
            <p className="text-theme-text-secondary mb-4 text-sm">
              The selected events will be cancelled without notifying members. You can&apos;t undo this.
              {selectedEvents.size > cancellableCount &&
                ` ${selectedEvents.size - cancellableCount} of the ${selectedEvents.size} selected ${
                  selectedEvents.size - cancellableCount === 1 ? 'is' : 'are'
                } already cancelled.`}
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowCancelConfirm(false)}
                disabled={bulkActionLoading}
                className="btn-secondary text-theme-text-secondary text-sm font-medium"
              >
                Keep Events
              </button>
              <button
                onClick={() => {
                  void handleCancelSelected();
                }}
                disabled={bulkActionLoading}
                className="rounded-md bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 disabled:opacity-50"
              >
                {bulkActionLoading ? 'Cancelling…' : 'Cancel Events'}
              </button>
            </div>
          </DialogPanel>
        </div>
      )}
    </div>
  );
};
