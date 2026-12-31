import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useDialog } from '../../../hooks/useDialog';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { FormField } from '../../../components/ux/FormField';
import { mapServerFieldErrors, type ServerFieldSpec } from '../../../utils/serverFieldErrors';
import toast from 'react-hot-toast';
import {
  BookOpen,
  ClipboardList,
  FileSearch,
  Plus,
  Search,
  X,
  AlertCircle,
  Trash2,
  Calendar,
  MapPin,
  User,
  Loader2,
  CheckSquare,
  Archive,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Users,
  ListOrdered,
  Settings,
} from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { Link, useNavigate } from 'react-router';
import { meetingsService } from '../../../services/api';
import type { MeetingRecord, MeetingsSummary } from '../../../services/api';
import type { MeetingAttendanceWaiver } from '../../../services/meetingsServices';
import { minutesService } from '../services/api';
import { AgendaEditorDialog } from '../components/AgendaEditorDialog';
import { ArchiveSearchResults } from '../components/ArchiveSearchResults';
import { MyActionItemsPanel } from '../components/MyActionItemsPanel';
import { OutlinePickerDialog } from '../components/OutlinePickerDialog';
import { getActionFailureMessage, getErrorMessage, getLoadFailureMessage } from '../../../utils/errorHandling';
import type { MeetingType, MinutesListItem, MinutesStats } from '../types/minutes';
import { formatCalendarDate, formatDate, formatTimeOfDay } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { Pagination } from '../../../components/ux/Pagination';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '../../../constants/config';
import TimeQuarterHour from '../../../components/ux/TimeQuarterHour';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { GovernancePageHeader } from '../../../components/governance/GovernancePageHeader';
import { StatGrid } from '@/components/ux/StatGrid';

const MEETING_TYPES: { value: MeetingType; label: string; color: string }[] = [
  {
    value: 'business',
    label: 'Business Meeting',
    color: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/20 dark:text-cyan-400',
  },
  {
    value: 'special',
    label: 'Special Meeting',
    color: 'bg-purple-100 text-purple-800 dark:bg-purple-500/20 dark:text-purple-400',
  },
  {
    value: 'committee',
    label: 'Committee Meeting',
    color: 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-400',
  },
  {
    value: 'board',
    label: 'Board Meeting',
    color: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-400',
  },
  {
    value: 'trustee',
    label: 'Trustee Meeting',
    color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  {
    value: 'executive',
    label: 'Executive Meeting',
    color: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-400',
  },
  {
    value: 'annual',
    label: 'Annual Meeting',
    color: 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-400',
  },
  { value: 'other', label: 'Other', color: 'bg-theme-surface-secondary text-theme-text-primary' },
];

const MINUTES_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Circulated for review',
  approved: 'Adopted',
  rejected: 'Returned for changes',
};

type MeetingField = 'title' | 'meetingType' | 'calledBy' | 'meetingDate' | 'meetingTime' | 'location' | 'notes';

/** MeetingCreate in schemas/meetings.py: snake_case, and its limits. */
const MEETING_FIELDS: Record<MeetingField, ServerFieldSpec> = {
  title: { label: 'Meeting title', maxLength: 255, api: 'title' },
  meetingType: { label: 'Meeting type', api: 'meeting_type' },
  calledBy: { label: 'Called by', maxLength: 255, api: 'called_by' },
  meetingDate: { label: 'Meeting date', api: 'meeting_date' },
  meetingTime: { label: 'Meeting time', api: 'start_time' },
  location: { label: 'Location', maxLength: 255, api: 'location' },
  notes: { label: 'Initial notes', api: 'notes' },
};

/** In the order they appear, so the first failing one takes focus. */
const MEETING_FIELD_IDS: Record<MeetingField, string> = {
  title: 'meeting-title',
  meetingType: 'meeting-type',
  calledBy: 'called-by',
  meetingDate: 'meeting-date',
  meetingTime: 'meeting-time',
  location: 'meeting-location',
  notes: 'meeting-notes',
};

const EMPTY_MEETING_FORM = {
  title: '',
  meetingType: 'business' as MeetingType,
  meetingDate: '',
  meetingTime: '',
  location: '',
  calledBy: '',
  notes: '',
};

/** Whether the meetings list is narrowed, so an empty one does not mean an empty department. */
const isFiltering = (typeFilter: string, search: string): boolean => typeFilter !== 'all' || search !== '';

/** Matches ArchiveSearchResults, so the list and the archive search settle together. */
const SEARCH_DEBOUNCE_MS = 350;

interface LooseMinutesProps {
  id: string;
  title: string;
  minutes: MinutesListItem[];
  timezone: string;
}

/** Minutes linked on their own, for want of a meeting card to sit under. */
const LooseMinutes: React.FC<LooseMinutesProps> = ({ id, title, minutes, timezone }) =>
  minutes.length === 0 ? null : (
    <section className="card mb-4 p-4" aria-labelledby={id}>
      <h2 id={id} className="text-theme-text-primary text-sm font-semibold">
        {title}
      </h2>
      {minutes.map((m) => (
        <Link
          key={m.id}
          to={`/minutes/${m.id}`}
          className="mt-2 flex items-center gap-1.5 text-sm font-medium text-cyan-800 hover:underline dark:text-cyan-400"
        >
          <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{m.title}</span>
          <span className="text-theme-text-muted font-normal">
            · {formatDate(m.meeting_date, timezone)} · {MINUTES_STATUS_LABELS[m.status] ?? m.status}
          </span>
        </Link>
      ))}
    </section>
  );

const MinutesPage: React.FC = () => {
  const tz = useTimezone();
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const { checkPermission } = useAuthStore();
  // MM-3: minutes writes and restricted reads are gated on minutes.manage on
  // the backend, not meetings.manage — check the same permission the API does.
  const canManage = checkPermission('minutes.manage');
  // Creating, editing the agenda of, deleting and listing the waivers of a
  // meeting are /meetings endpoints, gated on meetings.manage (MM6-2).
  const canManageMeetings = checkPermission('meetings.manage');
  // The attendance dashboard's endpoint is gated on meetings.manage.
  const canViewAttendance = checkPermission('meetings.manage');

  // Data state
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [summary, setSummary] = useState<MeetingsSummary | null>(null);
  // Minutes by the meeting they were written from, newest first. Without
  // these the page could create minutes but never lead back to them (W51-2).
  const [minutesByMeeting, setMinutesByMeeting] = useState<Map<string, MinutesListItem[]>>(new Map());
  // Minutes the caller may read whose meeting the list does not show: it was
  // deleted (its minutes are kept), they never had one, or it is still a draft,
  // which a member does not see. Without this list nothing would link to them.
  const [minutesWithoutMeeting, setMinutesWithoutMeeting] = useState<MinutesListItem[]>([]);
  const [minutesStats, setMinutesStats] = useState<MinutesStats | null>(null);
  const [openingMeetingId, setOpeningMeetingId] = useState<string | null>(null);
  const [pickingFor, setPickingFor] = useState<{ id: string; type: string } | null>(null);
  const [agendaFor, setAgendaFor] = useState<MeetingRecord | null>(null);

  // Loading / error state
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // UI state
  const [searchQuery, setSearchQuery] = useState('');
  // What the list is fetched for: the search once typing pauses, rather than
  // every keystroke, as ArchiveSearchResults below already does (MM6-7).
  const [appliedSearch, setAppliedSearch] = useState('');
  // Only the newest list request may write the page; an earlier, slower one
  // would show results for a filter the controls no longer name.
  const latestRequest = useRef(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const filtering = isFiltering(typeFilter, appliedSearch);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Create form state
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Waivers state
  const [expandedWaivers, setExpandedWaivers] = useState<string | null>(null);
  const [waivers, setWaivers] = useState<Record<string, MeetingAttendanceWaiver[]>>({});
  const [loadingWaivers, setLoadingWaivers] = useState<string | null>(null);

  const [minutesForm, setMinutesForm] = useState(EMPTY_MEETING_FORM);
  const [meetingErrors, setMeetingErrors] = useState<Partial<Record<MeetingField, string>>>({});
  const setMeetingField = <K extends MeetingField>(field: K, value: (typeof EMPTY_MEETING_FORM)[K]) => {
    setMinutesForm((prev) => ({ ...prev, [field]: value }));
    setMeetingErrors((prev) => ({ ...prev, [field]: undefined }));
  };
  const showMeetingErrors = (next: Partial<Record<MeetingField, string>>) => {
    setMeetingErrors(next);
    const first = (Object.keys(MEETING_FIELD_IDS) as MeetingField[]).find((field) => next[field]);
    if (first) window.setTimeout(() => document.getElementById(MEETING_FIELD_IDS[first])?.focus(), 0);
  };

  // -------------------------------------------------------
  // Data fetching
  // -------------------------------------------------------

  const fetchData = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const params: { meeting_type?: string; search?: string } = {};
      if (typeFilter !== 'all') {
        params.meeting_type = typeFilter;
      }
      if (appliedSearch) {
        params.search = appliedSearch;
      }
      const [meetingsList, summaryRes, minutesList, stats] = await Promise.all([
        meetingsService.getAllMeetings(params),
        meetingsService.getSummary(),
        minutesService.listAllMinutes(),
        minutesService.getStats(),
      ]);
      if (request !== latestRequest.current) return;
      setMeetings(meetingsList);
      setSummary(summaryRes);
      const byMeeting = new Map<string, MinutesListItem[]>();
      for (const item of [...minutesList].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
        if (!item.meeting_id) continue;
        byMeeting.set(item.meeting_id, [...(byMeeting.get(item.meeting_id) ?? []), item]);
      }
      setMinutesByMeeting(byMeeting);
      const shownMeetings = new Set(meetingsList.map((m) => m.id));
      // Only with no filter applied: a meeting a filter hid is not missing.
      const unfiltered = !isFiltering(typeFilter, appliedSearch);
      setMinutesWithoutMeeting(
        unfiltered
          ? minutesList
              .filter((item) => !item.meeting_id || !shownMeetings.has(item.meeting_id))
              .sort((a, b) => b.meeting_date.localeCompare(a.meeting_date))
          : []
      );
      setMinutesStats(stats);
    } catch (err: unknown) {
      if (request === latestRequest.current) setError(getLoadFailureMessage(err, 'meetings'));
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [typeFilter, appliedSearch]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // A narrower list may not reach the page being read.
  useEffect(() => {
    setPage(1);
  }, [typeFilter, appliedSearch]);

  useEffect(() => {
    const timer = setTimeout(() => setAppliedSearch(searchQuery.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // -------------------------------------------------------
  // Handlers
  // -------------------------------------------------------

  const handleCreateMeeting = async () => {
    // Said on the field rather than by a button that stayed disabled with no
    // reason given (forms review F-3). A meeting is created whole or not at all.
    const missing: Partial<Record<MeetingField, string>> = {};
    if (!minutesForm.title.trim()) missing.title = 'Give the meeting a title.';
    if (!minutesForm.meetingDate) missing.meetingDate = 'Choose the date the meeting was held.';
    if (Object.keys(missing).length > 0) {
      showMeetingErrors(missing);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const data: Record<string, unknown> = {
        title: minutesForm.title,
        meeting_type: minutesForm.meetingType,
        meeting_date: minutesForm.meetingDate || null,
        start_time: minutesForm.meetingTime ? `${minutesForm.meetingTime}:00` : null,
        location: minutesForm.location || null,
        called_by: minutesForm.calledBy || null,
        notes: minutesForm.notes || null,
      };
      await meetingsService.createMeeting(data);
      setShowCreateModal(false);
      setMinutesForm(EMPTY_MEETING_FORM);
      setMeetingErrors({});
      await fetchData();
    } catch (err: unknown) {
      // A refused field is shown on that field, in its own words (forms review F-2).
      const mapped = mapServerFieldErrors(err, MEETING_FIELDS);
      if (mapped && Object.keys(mapped.fieldErrors).length > 0) {
        showMeetingErrors(mapped.fieldErrors);
        setCreateError(mapped.unmatched.length ? mapped.unmatched.join(' ') : null);
        return;
      }
      setCreateError(
        getErrorMessage(err, 'Unable to create the meeting. Make sure it has a title and a date, then try again.')
      );
    } finally {
      setCreating(false);
    }
  };

  // Opens the meeting's existing minutes rather than writing a second set;
  // only a meeting with none gets new minutes (W51-3).
  const createMinutesFor = async (meetingId: string, outlineId?: string) => {
    setOpeningMeetingId(meetingId);
    try {
      const minutes = outlineId
        ? await minutesService.createFromMeeting(meetingId, outlineId)
        : await minutesService.createFromMeeting(meetingId);
      toast.success('Minutes created from meeting');
      setPickingFor(null);
      void navigate(`/minutes/${minutes.id}`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to create minutes from this meeting'));
    } finally {
      setOpeningMeetingId(null);
    }
  };

  const handleOpenMinutes = async (meetingId: string, meetingType: string) => {
    const existing = minutesByMeeting.get(meetingId)?.[0];
    if (existing) {
      void navigate(`/minutes/${existing.id}`);
      return;
    }
    if (openingMeetingId) return;
    // A meeting with agenda items is minuted against them, so there is no
    // outline to choose between.
    const hasAgenda = (meetings.find((m) => m.id === meetingId)?.agenda_items ?? []).length > 0;
    if (hasAgenda) {
      await createMinutesFor(meetingId);
      return;
    }
    // A department with one outline for this kind of meeting has nothing to
    // choose; the server starts from its default. With several, ask.
    let choices: number;
    try {
      const outlines = await minutesService.getOutlines();
      choices = outlines.filter((o) => o.meeting_type === meetingType).length;
    } catch (err: unknown) {
      // Going on would lay down the default outline without having asked.
      toast.error(getErrorMessage(err, 'The outlines could not be loaded, so no minutes were created. Try again.'));
      return;
    }
    if (choices > 1) {
      setPickingFor({ id: meetingId, type: meetingType });
      return;
    }
    await createMinutesFor(meetingId);
  };

  const handleDeleteMeeting = async (meeting: MeetingRecord) => {
    const meetingId = meeting.id;
    if (
      !(await confirm({
        title: 'Delete meeting',
        message: `Delete “${meeting.title}”? Its attendance record is removed with it, so that attendance no longer counts toward anyone's membership tier, and its action items are deleted. Minutes already created from it are kept. This cannot be undone.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    setDeletingId(meetingId);
    try {
      await meetingsService.deleteMeeting(meetingId);
      await fetchData();
    } catch (err: unknown) {
      // The server's reason when it gave one — a refusal is not a network
      // problem, and saying "check your connection" sent the clerk the wrong way.
      toast.error(getActionFailureMessage(err, 'delete the meeting'));
    } finally {
      setDeletingId(null);
    }
  };

  const getMeetingTypeInfo = (type: string) => {
    return (
      MEETING_TYPES.find((t) => t.value === type) ??
      MEETING_TYPES[MEETING_TYPES.length - 1] ?? {
        value: 'other' as MeetingType,
        label: 'Other',
        color: 'bg-theme-surface-secondary text-theme-text-primary',
      }
    );
  };

  const handleToggleWaivers = async (meetingId: string) => {
    if (expandedWaivers === meetingId) {
      setExpandedWaivers(null);
      return;
    }
    setExpandedWaivers(meetingId);
    if (waivers[meetingId]) return; // Already loaded
    setLoadingWaivers(meetingId);
    try {
      const data = await meetingsService.getAttendanceWaivers(meetingId);
      setWaivers((prev) => ({ ...prev, [meetingId]: data }));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to load attendance waivers'));
      setExpandedWaivers(null);
    } finally {
      setLoadingWaivers(null);
    }
  };

  // -------------------------------------------------------
  // Render
  // -------------------------------------------------------

  // Closing discards what was entered, so the dialog's "Discard changes"
  // means what it says; Escape, the X and Cancel ask first once anything is
  // entered (forms review F-6).
  const closeCreateModal = () => {
    setShowCreateModal(false);
    setMinutesForm(EMPTY_MEETING_FORM);
    setMeetingErrors({});
    setCreateError(null);
  };
  const requestCloseCreateModal = useDiscardGuard({
    isDirty: JSON.stringify(minutesForm) !== JSON.stringify(EMPTY_MEETING_FORM),
    onClose: closeCreateModal,
  });
  // Deleting the last meeting of the last page leaves that page empty.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(meetings.length / pageSize)));
  const shownPage = meetings.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const dialogRef = useDialog<HTMLDivElement>({ isOpen: showCreateModal, onClose: requestCloseCreateModal });

  return (
    <div className="min-h-screen">
      <div className="mx-auto max-w-7xl">
        <GovernancePageHeader
          icon={ClipboardList}
          title="Meeting Minutes"
          subtitle="Record meetings, write up their minutes, and track action items"
          actions={
            <>
              {canManage && (
                <Link to="/minutes/outlines" className="btn-secondary touch:min-h-11 inline-flex items-center gap-2">
                  <ListOrdered className="h-4 w-4" aria-hidden="true" />
                  <span>Outlines</span>
                </Link>
              )}
              {canManage && (
                <Link to="/minutes/settings" className="btn-secondary touch:min-h-11 inline-flex items-center gap-2">
                  <Settings className="h-4 w-4" aria-hidden="true" />
                  <span>Settings</span>
                </Link>
              )}
              {canViewAttendance && (
                <Link to="/minutes/attendance" className="btn-secondary touch:min-h-11 inline-flex items-center gap-2">
                  <Users className="h-4 w-4" aria-hidden="true" />
                  <span>Attendance</span>
                </Link>
              )}
              {canManageMeetings && (
                <button onClick={() => setShowCreateModal(true)} className="btn-primary inline-flex items-center gap-2">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Record Minutes</span>
                </button>
              )}
            </>
          }
        />

        {/* Quick Stats */}
        <StatGrid columns={4} gap={4} className="mb-8">
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Total Meetings</p>
            <p className="text-theme-text-primary mt-1 text-2xl font-bold">{summary?.total_meetings ?? 0}</p>
          </div>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">This Month</p>
            <p className="mt-1 text-2xl font-bold text-cyan-700">{summary?.meetings_this_month ?? 0}</p>
          </div>
          {/* A link to the Action Items screen, where these are worked and
              meeting items are managed (owner decision 2026-11-01). */}
          <Link to="/action-items?status=open" className="card hover:bg-theme-surface-hover block p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Open Action Items</p>
            {/* Action items live on meetings and on minutes; each service
                counts its own open ones, and both lists feed Action Items. The
                meeting figure alone read 0 beside open minutes items (W52-5). */}
            <p className="mt-1 text-2xl font-bold text-yellow-700">
              {(summary?.open_action_items ?? 0) + (minutesStats?.open_action_items ?? 0)}
            </p>
          </Link>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Pending Approval</p>
            {/* Minutes awaiting approval, as the minutes service counts them —
                the meeting summary's own figure never moved (W51-2). */}
            <p className="mt-1 text-2xl font-bold text-orange-700">{minutesStats?.pending_approval ?? 0}</p>
          </div>
        </StatGrid>

        <MyActionItemsPanel />

        {/* Search & Filter */}
        <div className="card mb-6 p-4">
          <div className="flex flex-col items-center gap-4 md:flex-row">
            <div className="relative w-full flex-1 md:max-w-md">
              <Search
                className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 transform"
                aria-hidden="true"
              />
              <label htmlFor="minutes-search" className="sr-only">
                Search meetings
              </label>
              <input
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                id="minutes-search"
                type="text"
                placeholder="Search meetings, or any words in the minutes…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="form-input placeholder-theme-text-muted pr-4 pl-10"
              />
            </div>
            <div>
              <label htmlFor="type-filter" className="sr-only">
                Filter by meeting type
              </label>
              <select
                id="type-filter"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="form-input"
              >
                <option value="all">All Types</option>
                {MEETING_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <ArchiveSearchResults query={searchQuery} meetingType={typeFilter} />

        {/* Error State */}
        {error && (
          <div className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
            <div className="flex items-center space-x-2">
              <AlertCircle className="h-5 w-5 shrink-0 text-red-700" />
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                {error}
              </p>
              <button
                onClick={() => setError(null)}
                className="ml-auto text-red-700 hover:text-red-600"
                aria-label="Dismiss error"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="card p-12 text-center" role="status" aria-live="polite">
            <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-cyan-700" />
            <p className="text-theme-text-secondary">Loading meetings…</p>
          </div>
        )}

        {!loading && (
          <>
            <LooseMinutes
              id="circulated-minutes-heading"
              title="Minutes circulated for review"
              minutes={minutesWithoutMeeting.filter((m) => m.status === 'submitted')}
              timezone={tz}
            />
            <LooseMinutes
              id="other-minutes-heading"
              title="Minutes with no meeting in the list below"
              minutes={minutesWithoutMeeting.filter((m) => m.status !== 'submitted')}
              timezone={tz}
            />
          </>
        )}

        {/* Content Area */}
        {!loading && meetings.length > 0 && (
          <div className="space-y-4">
            {shownPage.map((meeting) => {
              const typeInfo = getMeetingTypeInfo(meeting.meeting_type);
              return (
                <div key={meeting.id} className="stat-card hover:border-theme-text-muted/40 transition-colors">
                  <div className="flex items-start justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex items-center gap-3">
                        <h3 className="text-theme-text-primary line-clamp-2 text-lg font-semibold">{meeting.title}</h3>
                        <span className={`rounded-sm border px-2 py-0.5 text-xs ${typeInfo?.color}`}>
                          {typeInfo?.label}
                        </span>
                        {meeting.status && (
                          <span
                            className={`rounded px-2 py-0.5 text-xs ${
                              meeting.status === 'approved'
                                ? 'border border-green-500/30 bg-green-500/10 text-green-800'
                                : meeting.status === 'draft'
                                  ? 'bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border border'
                                  : 'border border-yellow-500/30 bg-yellow-500/10 text-yellow-800'
                            }`}
                          >
                            {meeting.status.charAt(0).toUpperCase() + meeting.status.slice(1)}
                          </span>
                        )}
                      </div>
                      <div className="text-theme-text-muted flex flex-wrap items-center gap-4 text-sm">
                        {meeting.meeting_date && (
                          <div className="flex items-center space-x-1">
                            <Calendar className="h-4 w-4" />
                            <span>
                              {formatCalendarDate(meeting.meeting_date, {
                                weekday: 'short',
                                year: 'numeric',
                                month: 'short',
                                day: 'numeric',
                              })}
                            </span>
                            {meeting.start_time && <span>at {formatTimeOfDay(meeting.start_time)}</span>}
                          </div>
                        )}
                        {meeting.location && (
                          <div className="flex items-center space-x-1">
                            <MapPin className="h-4 w-4" />
                            <span>{meeting.location}</span>
                          </div>
                        )}
                        {meeting.called_by && (
                          <div className="flex items-center space-x-1">
                            <User className="h-4 w-4" />
                            <span>Called by {meeting.called_by}</span>
                          </div>
                        )}
                      </div>
                      {meeting.notes && (
                        <p className="text-theme-text-secondary mt-2 line-clamp-2 text-sm">{meeting.notes}</p>
                      )}
                      {(minutesByMeeting.get(meeting.id) ?? []).map((m) => (
                        <Link
                          key={m.id}
                          to={`/minutes/${m.id}`}
                          className="mt-2 flex items-center gap-1.5 text-sm font-medium text-cyan-800 hover:underline dark:text-cyan-400"
                        >
                          <BookOpen className="h-4 w-4" aria-hidden="true" />
                          <span>{m.title}</span>
                          <span className="text-theme-text-muted font-normal">
                            · {MINUTES_STATUS_LABELS[m.status] ?? m.status}
                          </span>
                        </Link>
                      ))}
                      <div className="text-theme-text-muted mt-3 flex items-center gap-4 text-xs">
                        <span>
                          {meeting.attendee_count} attendee{meeting.attendee_count !== 1 ? 's' : ''}
                        </span>
                        {meeting.action_item_count > 0 ? (
                          <Link
                            to={`/action-items?meeting=${meeting.id}`}
                            className="touch-target-phone text-cyan-800 hover:underline dark:text-cyan-400"
                          >
                            {meeting.action_item_count} action item{meeting.action_item_count !== 1 ? 's' : ''}
                          </Link>
                        ) : (
                          <span>0 action items</span>
                        )}
                        {meeting.creator_name && <span>Created by {meeting.creator_name}</span>}
                      </div>
                      {/* Waivers Toggle */}
                      {canManageMeetings && (
                        <button
                          onClick={() => {
                            void handleToggleWaivers(meeting.id);
                          }}
                          className="text-theme-text-muted hover:text-theme-text-primary mt-3 flex items-center gap-1.5 text-xs transition-colors"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Attendance Waivers</span>
                          {expandedWaivers === meeting.id ? (
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>
                    {(canManage || canManageMeetings) && (
                      <div className="ml-4 flex items-center gap-1">
                        {canManageMeetings && (
                          <button
                            onClick={() => setAgendaFor(meeting)}
                            className="text-theme-text-muted touch-target-phone rounded-lg p-2 transition-colors hover:bg-cyan-500/10 hover:text-cyan-800 dark:hover:text-cyan-400"
                            title="Edit the agenda"
                            aria-label={`Edit the agenda of ${meeting.title}`}
                          >
                            <ClipboardList className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                        {canManage && (
                          <button
                            onClick={() => {
                              void handleOpenMinutes(meeting.id, String(meeting.meeting_type));
                            }}
                            disabled={openingMeetingId === meeting.id}
                            className="text-theme-text-muted touch-target-phone rounded-lg p-2 transition-colors hover:bg-cyan-500/10 hover:text-cyan-800 disabled:opacity-50 dark:hover:text-cyan-400"
                            title={
                              minutesByMeeting.has(meeting.id)
                                ? 'Open the minutes of this meeting'
                                : 'Create minutes from this meeting'
                            }
                            aria-label={
                              minutesByMeeting.has(meeting.id)
                                ? `Open the minutes of ${meeting.title}`
                                : `Create minutes from ${meeting.title}`
                            }
                          >
                            <BookOpen className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                        {/* An approved meeting's attendance is the settled record and the
                            server refuses to delete it, so the control is not offered. */}
                        {canManageMeetings && meeting.status !== 'approved' && (
                          <button
                            onClick={() => {
                              void handleDeleteMeeting(meeting);
                            }}
                            disabled={deletingId === meeting.id}
                            className="text-theme-text-muted touch-target-phone rounded-lg p-2 transition-colors hover:bg-red-500/10 hover:text-red-700 disabled:opacity-50"
                            title="Delete meeting"
                            aria-label={`Delete ${meeting.title}`}
                          >
                            {deletingId === meeting.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Waivers Section */}
                  {expandedWaivers === meeting.id && (
                    <div className="border-theme-surface-border mt-4 border-t pt-4">
                      <h4 className="text-theme-text-primary mb-3 flex items-center gap-2 text-sm font-medium">
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        Attendance Waivers
                      </h4>
                      {loadingWaivers === meeting.id ? (
                        <div
                          className="text-theme-text-muted flex items-center gap-2 py-3 text-sm"
                          role="status"
                          aria-live="polite"
                        >
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          Loading waivers…
                        </div>
                      ) : waivers[meeting.id]?.length === 0 ? (
                        <p className="text-theme-text-muted py-2 text-sm">No attendance waivers for this meeting.</p>
                      ) : (
                        <div className="space-y-2">
                          {waivers[meeting.id]?.map((waiver) => (
                            <div key={waiver.attendee_id} className="card p-3 text-sm">
                              <div className="flex items-center justify-between">
                                <span className="text-theme-text-primary font-medium">{waiver.member_name}</span>
                                {waiver.superseded_by ? (
                                  <span className="bg-theme-surface-secondary text-theme-text-secondary rounded-full px-2 py-0.5 text-xs">
                                    Not used: {waiver.superseded_by === 'attended' ? 'attended' : 'on leave'}
                                  </span>
                                ) : (
                                  <span className="rounded-full bg-green-500/10 px-2 py-0.5 text-xs text-green-800 dark:bg-green-500/20 dark:text-green-400">
                                    Waived
                                  </span>
                                )}
                              </div>
                              {waiver.waiver_reason ? (
                                <p className="text-theme-text-muted mt-1 text-xs">Reason: {waiver.waiver_reason}</p>
                              ) : null}
                              {waiver.granted_by_name ? (
                                <p className="text-theme-text-muted mt-0.5 text-xs">
                                  Granted by: {waiver.granted_by_name}
                                </p>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {meetings.length > PAGE_SIZE_OPTIONS[0] && (
              <Pagination
                currentPage={currentPage}
                totalItems={meetings.length}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
                pageSizeOptions={[...PAGE_SIZE_OPTIONS]}
              />
            )}
          </div>
        )}

        {/* Empty State - Feature Cards (shown when no meetings exist and not loading).
            The three cards pitch what recording minutes gets you, so they are
            shown only to someone who can record them. The card beneath still
            reports the emptiness to everyone — a member opened this page and
            deserves the answer — but drops the instruction to start. */}
        {/* A search or type filter that matched no meeting is not an empty
            department: say so plainly, under whatever the archive search
            found inside the minutes, instead of the first-run card below. */}
        {!loading && meetings.length === 0 && !error && filtering && (
          <div className="card p-8 text-center">
            <FileSearch className="text-theme-text-muted mx-auto mb-3 h-10 w-10" />
            <p className="text-theme-text-secondary">No meetings match this search or filter.</p>
          </div>
        )}

        {!loading && meetings.length === 0 && !error && !filtering && (
          <>
            {canManageMeetings && (
              <div className="mb-8 grid grid-cols-1 gap-6 md:grid-cols-3">
                <div className="card p-6">
                  <ClipboardList className="mb-4 h-8 w-8 text-cyan-700" />
                  <h3 className="text-theme-text-primary mb-2 text-lg font-semibold">Record Minutes</h3>
                  <p className="text-theme-text-secondary mb-3 text-sm">
                    Structured templates for recording meeting minutes with attendees, motions, and votes.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="rounded-sm bg-cyan-500/10 px-2 py-0.5 text-xs text-cyan-900 dark:text-cyan-300">
                      Roll Call
                    </span>
                    <span className="rounded-sm bg-cyan-500/10 px-2 py-0.5 text-xs text-cyan-900 dark:text-cyan-300">
                      Motions
                    </span>
                    <span className="rounded-sm bg-cyan-500/10 px-2 py-0.5 text-xs text-cyan-900 dark:text-cyan-300">
                      Votes
                    </span>
                  </div>
                </div>
                <div className="card p-6">
                  <CheckSquare className="mb-4 h-8 w-8 text-green-700" />
                  <h3 className="text-theme-text-primary mb-2 text-lg font-semibold">Action Items</h3>
                  <p className="text-theme-text-secondary mb-3 text-sm">
                    Track action items from meetings with assignees, due dates, and completion status.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="rounded-sm bg-green-500/10 px-2 py-0.5 text-xs text-green-900 dark:text-green-300">
                      Assignees
                    </span>
                    <span className="rounded-sm bg-green-500/10 px-2 py-0.5 text-xs text-green-900 dark:text-green-300">
                      Due Dates
                    </span>
                    <span className="rounded-sm bg-green-500/10 px-2 py-0.5 text-xs text-green-900 dark:text-green-300">
                      Follow-up
                    </span>
                  </div>
                </div>
                <div className="card p-6">
                  <Archive className="mb-4 h-8 w-8 text-amber-700" />
                  <h3 className="text-theme-text-primary mb-2 text-lg font-semibold">Archives & Search</h3>
                  <p className="text-theme-text-secondary mb-3 text-sm">
                    Search past meetings by title, or by any words in their minutes.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="rounded-sm bg-amber-500/10 px-2 py-0.5 text-xs text-amber-900 dark:text-amber-300">
                      Search
                    </span>
                    <span className="rounded-sm bg-amber-500/10 px-2 py-0.5 text-xs text-amber-900 dark:text-amber-300">
                      Publish to Documents
                    </span>
                  </div>
                </div>
              </div>
            )}

            <div className="card p-12 text-center">
              <FileSearch className="text-theme-text-muted mx-auto mb-4 h-16 w-16" />
              <h3 className="text-theme-text-primary mb-2 text-xl font-bold">No Meetings Recorded</h3>
              {canManageMeetings && (
                <p className="text-theme-text-secondary mb-6">Record your first meeting to start keeping minutes.</p>
              )}
              {canManageMeetings && (
                <button
                  onClick={() => setShowCreateModal(true)}
                  className="btn-primary inline-flex items-center space-x-2 px-6 py-3"
                >
                  <Plus className="h-5 w-5" />
                  <span>Record First Minutes</span>
                </button>
              )}
            </div>
          </>
        )}

        <OutlinePickerDialog
          isOpen={pickingFor !== null}
          meetingType={pickingFor?.type ?? ''}
          busy={openingMeetingId !== null}
          onClose={() => setPickingFor(null)}
          onChoose={(outlineId) => {
            if (pickingFor) void createMinutesFor(pickingFor.id, outlineId);
          }}
        />

        <AgendaEditorDialog
          meeting={agendaFor}
          hasMinutes={agendaFor !== null && minutesByMeeting.has(agendaFor.id)}
          onClose={() => setAgendaFor(null)}
          onSaved={fetchData}
        />

        {/* Create Minutes Modal */}
        {canManageMeetings && showCreateModal && (
          <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain">
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="create-minutes-title"
                className="modal-panel relative w-full max-w-2xl"
              >
                <form
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleCreateMeeting();
                  }}
                >
                  <div className="px-6 pt-5 pb-4">
                    <div className="mb-4 flex items-center justify-between">
                      <h3 id="create-minutes-title" className="text-theme-text-primary text-lg font-medium">
                        Record Meeting Minutes
                      </h3>
                      <button
                        type="button"
                        onClick={requestCloseCreateModal}
                        className="text-theme-text-muted hover:text-theme-text-primary"
                        aria-label="Close dialog"
                      >
                        <X className="h-5 w-5" />
                      </button>
                    </div>

                    {createError && (
                      <div role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3">
                        <div className="flex items-center space-x-2">
                          <AlertCircle className="h-4 w-4 shrink-0 text-red-800 dark:text-red-300" aria-hidden="true" />
                          <p className="text-sm text-red-800 dark:text-red-300">{createError}</p>
                        </div>
                      </div>
                    )}

                    <div className="space-y-4">
                      <FormField
                        label="Meeting Title"
                        required
                        error={meetingErrors.title}
                        id="meeting-title"
                        maxLength={MEETING_FIELDS.title.maxLength}
                        count={minutesForm.title.length}
                      >
                        {(field) => (
                          <input
                            {...field}
                            type="text"
                            autoComplete="off"
                            value={minutesForm.title}
                            onChange={(e) => setMeetingField('title', e.target.value)}
                            className="form-input"
                            placeholder="e.g., Regular Business Meeting - February 2026"
                          />
                        )}
                      </FormField>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <FormField label="Meeting Type" error={meetingErrors.meetingType} id="meeting-type">
                          {(field) => (
                            <select
                              {...field}
                              value={minutesForm.meetingType}
                              onChange={(e) => setMeetingField('meetingType', e.target.value as MeetingType)}
                              className="form-input"
                            >
                              {MEETING_TYPES.map((t) => (
                                <option key={t.value} value={t.value}>
                                  {t.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </FormField>
                        <FormField
                          label="Called By"
                          error={meetingErrors.calledBy}
                          id="called-by"
                          maxLength={MEETING_FIELDS.calledBy.maxLength}
                          count={minutesForm.calledBy.length}
                        >
                          {(field) => (
                            <input
                              {...field}
                              type="text"
                              autoComplete="off"
                              value={minutesForm.calledBy}
                              onChange={(e) => setMeetingField('calledBy', e.target.value)}
                              className="form-input"
                              placeholder="e.g., Chief Johnson"
                            />
                          )}
                        </FormField>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <FormField label="Meeting Date" required error={meetingErrors.meetingDate} id="meeting-date">
                          {(field) => (
                            <input
                              {...field}
                              type="date"
                              value={minutesForm.meetingDate}
                              onChange={(e) => setMeetingField('meetingDate', e.target.value)}
                              className="form-input"
                            />
                          )}
                        </FormField>
                        <FormField label="Meeting Time" error={meetingErrors.meetingTime} id="meeting-time">
                          {(field) => (
                            <TimeQuarterHour
                              id={field.id}
                              aria-invalid={field['aria-invalid']}
                              aria-describedby={field['aria-describedby']}
                              aria-required={field['aria-required']}
                              value={minutesForm.meetingTime}
                              onChange={(e) => setMeetingField('meetingTime', e.target.value)}
                              className="form-input"
                            />
                          )}
                        </FormField>
                      </div>

                      <FormField
                        label="Location"
                        error={meetingErrors.location}
                        id="meeting-location"
                        maxLength={MEETING_FIELDS.location.maxLength}
                        count={minutesForm.location.length}
                      >
                        {(field) => (
                          <input
                            {...field}
                            type="text"
                            autoComplete="off"
                            value={minutesForm.location}
                            onChange={(e) => setMeetingField('location', e.target.value)}
                            className="form-input"
                            placeholder="e.g., Station 1 Meeting Room"
                          />
                        )}
                      </FormField>

                      <FormField label="Initial Notes" error={meetingErrors.notes} id="meeting-notes">
                        {(field) => (
                          <textarea
                            {...field}
                            rows={4}
                            value={minutesForm.notes}
                            onChange={(e) => setMeetingField('notes', e.target.value)}
                            className="form-input"
                            placeholder="Meeting opened at… Roll call taken… Old business…"
                          />
                        )}
                      </FormField>
                    </div>
                  </div>
                  <div className="bg-theme-input-bg flex justify-end space-x-3 rounded-b-lg px-6 py-3">
                    <button
                      type="button"
                      onClick={requestCloseCreateModal}
                      className="border-theme-input-border text-theme-text-secondary hover:bg-theme-input-bg rounded-lg border px-4 py-2 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={creating}
                      className="flex items-center space-x-2 rounded-lg bg-cyan-700 px-4 py-2 text-white transition-colors hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>{creating ? 'Creating…' : 'Start Recording'}</span>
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

export default MinutesPage;
