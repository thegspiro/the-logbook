/**
 * Event Detail Page
 *
 * Shows detailed information about an event including RSVPs and attendee management.
 */

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router';
import toast from 'react-hot-toast';
import { eventRequestService, eventService, meetingsService, trainingSessionService } from '../services/api';
import { eventDurationMinutes, templateStaffingRoles } from '../utils/outreachRoles';
import { setupMinutes, volunteerArrivalLabel } from '../utils/volunteerSetup';
import type { TrainingSessionResponse } from '../services/api';
import type { EligibleCheckInMember } from '../services/eventServices';
import { electionService } from '../services/electionService';
import type { ElectionListItem } from '../types/election';
import { electionTypeLabel, getStatusBadgeClass, getStatusLabel } from '../utils/electionHelpers';
import type {
  Event,
  EventAttachment,
  EventAttendee,
  EventListItem,
  RSVP,
  EventStats,
  RSVPHistory,
  TrainingCreditReport,
} from '../types/event';
import { useAuthStore } from '../stores/authStore';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { EventTypeBadge } from '../components/EventTypeBadge';
import { RSVPStatusBadge } from '../components/RSVPStatusBadge';
import {
  downloadICSFile,
  getEventKindLabel,
  getRSVPStatusLabel,
  SHARED_REQUEST_NOTE,
  standingRequests,
} from '../utils/eventHelpers';
import { useEventCategoryLabels } from '../hooks/useEventCategoryLabels';
import {
  formatDate,
  formatDateTime,
  formatShortDateTime,
  formatTime,
  formatForDateTimeInput,
  localToUTC,
} from '../utils/dateFormatting';
import { useEnabledModules } from '../hooks/useEnabledModules';
import { useTimezone } from '../hooks/useTimezone';
import { useRSVPForm } from '../hooks/useRSVPForm';
import { useEventNotifications } from '../hooks/useEventNotifications';
import { useOverrideAttendance } from '../hooks/useOverrideAttendance';
import { EventType as EventTypeEnum, RSVPStatus as RSVPStatusEnum, TRAINING_TYPE_LABELS } from '../constants/enums';
import { declineNoteDefault, hasAttendanceWaivers } from '../utils/attendanceWaivers';
import {
  BookOpen,
  Calendar,
  CalendarPlus,
  CheckCircle,
  ClipboardCheck,
  Clock,
  EllipsisVertical,
  Lock,
  MapPin,
  Video,
  Pencil,
  QrCode,
  Repeat,
  StopCircle,
  Truck,
  Unlock,
  UserRound,
  Zap,
} from 'lucide-react';
import { useConfirm } from '../contexts/ConfirmContext';
import { OnLeaveBadge } from '../components/events/OnLeaveBadge';
import { fromSession, toTemplateTrainingDetails } from '../components/training-event/trainingDetailsModel';
import { PromptDialog } from '../components/ux';
import { EventsPageHeader } from '../components/events/EventsPageHeader';
import { SimpleMarkdown } from '../utils/simpleMarkdown';
import { EventAttachmentsList } from '../components/event-detail/EventAttachmentsList';
import { EventRecurrenceInfo } from '../components/event-detail/EventRecurrenceInfo';
import { EventNotificationPanel } from '../components/event-detail/EventNotificationPanel';
import { errorTracker } from '../services/errorTracking';
import { getErrorDetail, getErrorMessage } from '../utils/errorHandling';
import { EventRSVPSection, RSVP_HISTORY_LIMIT } from '../components/event-detail/EventRSVPSection';
import { EventAttendeesCard } from '../components/event-detail/EventAttendeesCard';
import { EventDetailTabs } from '../components/event-detail/EventDetailTabs';
import { EventSummaryStrip } from '../components/event-detail/EventSummaryStrip';
import { FoldedCard } from '../components/event-detail/FoldedCard';
import EventRSVPModal from '../components/event-detail/EventRSVPModal';
import EventCancelModal from '../components/event-detail/EventCancelModal';
import EventPostponeModal, { type PostponeEventPayload } from '../components/event-detail/EventPostponeModal';
import EventLateAttendeeForm from '../components/event-detail/EventLateAttendeeForm';
import EventCancelSeriesModal from '../components/event-detail/EventCancelSeriesModal';
import EventCheckInModal from '../components/event-detail/EventCheckInModal';
import EventRecordTimesModal from '../components/event-detail/EventRecordTimesModal';
import EventOverrideAttendanceModal from '../components/event-detail/EventOverrideAttendanceModal';
import EventEndConfirmModal from '../components/event-detail/EventEndConfirmModal';
import EventDeleteConfirmModal, { type EventDeleteScope } from '../components/event-detail/EventDeleteConfirmModal';
import EventSaveTemplateModal from '../components/event-detail/EventSaveTemplateModal';
import TrainingSessionLinkageCard from '../components/event-detail/TrainingSessionLinkageCard';
import EventProspectsCard from '../components/event-detail/EventProspectsCard';
import EventGuestsCard from '../components/event-detail/EventGuestsCard';
import EventApparatusCrewCard from '../components/event-detail/EventApparatusCrewCard';
import EventGuestHeadcountCard from '../components/event-detail/EventGuestHeadcountCard';
import EventStaffingCard from '../components/event-detail/EventStaffingCard';
import EventVolunteerSignupCard from '../components/event-detail/EventVolunteerSignupCard';
import EventOutreachCloseoutCard from '../components/event-detail/EventOutreachCloseoutCard';
import NoPhotoConsentBadge from '../components/event-detail/NoPhotoConsentBadge';
import EventCrrActivitiesCard from '../components/event-detail/EventCrrActivitiesCard';
import { GuestCheckInQRCard } from '../components/events/GuestCheckInQRCard';
import EventAttendancePetitionPrompt from '../components/event-detail/EventAttendancePetitionPrompt';
import EventAttendancePetitionsCard from '../components/event-detail/EventAttendancePetitionsCard';
import type { AttendanceWaiverEligibility } from '../types/attendanceWaiver';
import AttendanceWaiverCard from '../components/event-detail/AttendanceWaiverCard';
import { MEETING_WAIVER_WORKFLOW, TRAINING_WAIVER_WORKFLOW } from '../utils/attendanceWaiverWorkflows';
import EventTransferModal from '../components/event-detail/EventTransferModal';
import { buildCsv, downloadCsv } from '../utils/csv';
import { formatHoursExact } from '../utils/hoursFormatting';
import { CREDITED_HOURS_BASIS } from '../components/events/creditedHours';
import { EventCardTapsCard } from '../components/event-detail/EventCardTapsCard';
import { useConnectedIntegrations } from '../hooks/useConnectedIntegrations';
import { NFC_ID_CARDS_INTEGRATION } from '../modules/membership/constants/idCards';

/**
 * `custom_fields` keys that are not custom fields.
 *
 * Two kinds of bookkeeping share the column with what a coordinator typed:
 * the training block above renders its own keys, and the scheduled tasks use
 * it to remember what they have already sent. Neither belongs in the "Event
 * Details" list, which is otherwise a faithful dump of the column — a member
 * opening an event saw "Validation Notification Sent: true" beside the
 * description.
 */
const HIDDEN_CUSTOM_FIELD_KEYS = new Set([
  // Rendered by the training-specific block above.
  'course_name',
  'course_code',
  'credit_hours',
  'training_type',
  'instructor',
  'issuing_agency',
  'certification_name',
  'certification_expiry_months',
  'issues_certification',
  'auto_create_records',
  'expiration_months',
  // Written by the scheduler to avoid re-sending; internal bookkeeping.
  'reminders_sent',
  'validation_notification_sent',
  'series_end_reminder_sent',
  'guest_headcount_reminder_sent',
  'outreach_unfilled_roles_reminder_sent',
  // Legacy twin of attendance_finalized_at, kept for the reminder task. The
  // lock is shown as a banner, not as a details row reading "true".
  'attendance_finalized',
]);

const DISPLAYED_TRAINING_FIELD_KEYS = [
  'course_name',
  'course_code',
  'credit_hours',
  'training_type',
  'instructor',
  'issuing_agency',
  'expiration_months',
  'issues_certification',
  'auto_create_records',
] as const;

/**
 * Training keys the Training details card reports live from the event's
 * training session. The copies here were written when the event was created
 * and go stale the moment the training form edits the session, so once a
 * session is reported they are not drawn here at all rather than contradicting
 * it; the card lists one that disagrees with the session as not applied.
 * An event with no session still shows them: they are all it has.
 */
const SESSION_REPORTED_TRAINING_KEYS: ReadonlySet<string> = new Set([
  'course_name',
  'course_code',
  'training_type',
  'credit_hours',
  'instructor',
  'issuing_agency',
  'expiration_months',
  'issues_certification',
  'auto_create_records',
]);

/** True when the column holds anything the details card would draw. */
const hasVisibleCustomFields = (event: Event, sessionReported: boolean): boolean => {
  const fields = event.custom_fields;
  if (!fields) return false;

  return (
    Object.keys(fields).some((key) => !HIDDEN_CUSTOM_FIELD_KEYS.has(key)) ||
    (event.event_type === EventTypeEnum.TRAINING &&
      DISPLAYED_TRAINING_FIELD_KEYS.some(
        (key) => !(sessionReported && SESSION_REPORTED_TRAINING_KEYS.has(key)) && Boolean(fields[key])
      ))
  );
};

/** Past this many, the uncredited toast counts the rest instead of naming them. */
const MAX_NAMED_UNCREDITED = 5;

/** The backend's BULK_ADD_MAX_SIZE: `BulkAddAttendees.user_ids` is capped at 200. */
const BULK_ADD_BATCH_SIZE = 200;

/** Past this many, the bulk-add failure toast counts the rest instead of naming them. */
const BULK_ADD_ERRORS_SHOWN = 5;

const pluralize = (count: number, singular: string, plural = `${singular}s`): string =>
  `${count} ${count === 1 ? singular : plural}`;

/**
 * Toasts for what a finalize (or End Event) credited on a Training event.
 *
 * Built from the response rather than re-derived here (pitfall #29): the
 * backend decided who was credited, whose credit waits for a training
 * officer, and who had no time to credit. Returns false for an event that
 * credits no training, so the caller keeps its own wording.
 */
const toastTrainingCredit = (result: TrainingCreditReport, lead: string): boolean => {
  if (!result.training_credit) return false;

  const parts = [lead];
  const completed = result.training_records_completed ?? 0;
  if (completed > 0) parts.push(`${pluralize(completed, 'training record')} completed`);
  if (result.training_approval_pending) {
    const pending = result.training_attendees_pending ?? 0;
    parts.push(`Waiting for training officer approval (${pluralize(pending, 'member')})`);
  }
  const removed = result.admin_hours_entries_removed ?? 0;
  if (removed > 0) parts.push(`${pluralize(removed, 'admin-hours entry', 'admin-hours entries')} removed`);
  toast.success(parts.join('. '));

  // A member with no creditable time gets no record at all, which nothing
  // else on the page would reveal — so it is an error toast, and it names them.
  const names = result.training_uncredited_names ?? [];
  const uncredited = Math.max(result.training_attendees_uncredited ?? 0, names.length);
  if (uncredited > 0) {
    const named = names.slice(0, MAX_NAMED_UNCREDITED);
    const unnamed = uncredited - named.length;
    const who =
      named.length > 0
        ? `${named.join(', ')}${unnamed > 0 ? ` and ${unnamed} more` : ''}`
        : pluralize(uncredited, 'member');
    toast.error(
      `No time to credit for: ${who} — reopen attendance, set their times with Edit Times, then finalize again`
    );
  }
  return true;
};

export const EventDetailPage: React.FC = () => {
  const { id: eventId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [event, setEvent] = useState<Event | null>(null);
  const [rsvps, setRsvps] = useState<RSVP[]>([]);
  const [attendees, setAttendees] = useState<EventAttendee[]>([]);
  const [attendeesLoading, setAttendeesLoading] = useState(false);
  // Distinguishes "the roster failed to load" from "nobody is going". Without
  // it an outage renders an empty list that reads as fact.
  const [attendeesFailed, setAttendeesFailed] = useState(false);
  const [stats, setStats] = useState<EventStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showPostponeModal, setShowPostponeModal] = useState(false);
  const [showCheckInModal, setShowCheckInModal] = useState(false);
  const [showRecordTimesModal, setShowRecordTimesModal] = useState(false);
  const [showCancelSeriesModal, setShowCancelSeriesModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showEndEventConfirm, setShowEndEventConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [finalizingAttendance, setFinalizingAttendance] = useState(false);
  const [showReopenPrompt, setShowReopenPrompt] = useState(false);
  const [reopeningAttendance, setReopeningAttendance] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [eligibleMembers, setEligibleMembers] = useState<EligibleCheckInMember[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [actualStartTime, setActualStartTime] = useState('');
  const [actualEndTime, setActualEndTime] = useState('');
  const [removeConfirmUserId, setRemoveConfirmUserId] = useState<string | null>(null);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const [seriesEvents, setSeriesEvents] = useState<EventListItem[]>([]);
  const [showAllOccurrences, setShowAllOccurrences] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateDescription, setTemplateDescription] = useState('');
  const [bulkAddLoading, setBulkAddLoading] = useState(false);
  const [rsvpHistory, setRsvpHistory] = useState<RSVPHistory[]>([]);
  const [linkedElections, setLinkedElections] = useState<ElectionListItem[]>([]);
  // The training session the Training details card found, if any. The
  // card owns the fetch; the page only needs it to describe the event the way
  // the card does.
  const [trainingSession, setTrainingSession] = useState<TrainingSessionResponse | null>(null);
  // Bumped after anything that can change the session or its approval, so the
  // card refetches what the backend now holds.
  const [trainingRefreshKey, setTrainingRefreshKey] = useState(0);
  const actionsMenuRef = useRef<HTMLDivElement>(null);

  const { checkPermission, user: currentUser } = useAuthStore();
  const tz = useTimezone();
  const categoryLabels = useEventCategoryLabels(Boolean(event?.custom_category));
  const canManage = checkPermission('events.manage');
  // The attendance tools (roster, add, check in, remove) also reach
  // training.manage on a Training event and the event's own organizer pair.
  // The server decides who (CLAUDE.md #29); events.manage is read locally too
  // so a manager's roster still loads without waiting for the event.
  const canManageAttendance = canManage || Boolean(event?.attendance_access);
  // An organizer admitted on the event alone may not write their own row.
  const readOnlyAttendeeId = event?.attendance_access === 'organizer' ? currentUser?.id : undefined;
  // Card taps are shown to event managers; the integration only decides
  // whether an event with none yet still gets an (empty) section.
  const { isConnected: isIntegrationConnected } = useConnectedIntegrations({ enabled: canManage });
  // Deliberately a separate grant from events.manage: whoever closed the event
  // should not also be able to quietly reopen it and move the numbers.
  // A training manager also reopens a Training event (the server decides,
  // CLAUDE.md #29); the grant is read locally too, as it always was.
  const atStation = Boolean(currentUser?.station);
  // Closing out a training event writes training records, so a shared station
  // leaves its times and close-out to the officer's own device (the server
  // refuses them there).
  const creditWaits = atStation && event?.event_type === EventTypeEnum.TRAINING;
  const canCorrectAttendanceTimes = !creditWaits && (canManage || Boolean(event?.can_correct_attendance_times));
  const canReopenAttendance =
    !creditWaits && (checkPermission('events.reopen_attendance') || Boolean(event?.can_reopen_attendance));
  // Edit the event and close its attendance (End Event, Finalize, Record
  // Times): events.manage, or training.manage on a Training event.
  const canEditEvent = canManage || Boolean(event?.can_edit_event);
  // Who may act on a training event's approval; the card links them to it.
  const canApproveTraining = checkPermission('training.manage');
  const { confirm } = useConfirm();

  // What the waiver card last heard from the server. Declining a session the
  // member may ask to be excused from asks in the RSVP form itself (owner
  // decision 2026-12-05), and saying Going takes a pending request back.
  const [waiverEligibility, setWaiverEligibility] = useState<AttendanceWaiverEligibility | null>(null);
  // Bumped after an RSVP, which can send or withdraw a request: the card
  // reads the server's answer again.
  const [waiverReloadKey, setWaiverReloadKey] = useState(0);

  // Extracted hooks for RSVP form, notifications, and override attendance
  // Refreshes the shared roster alongside the event after the member responds.
  // fetchAttendees otherwise runs only on mount, so a member who joined stayed
  // absent from the list they were looking at until a reload.
  const rsvpForm = useRSVPForm({
    eventId,
    event,
    excuse: hasAttendanceWaivers(event?.event_type)
      ? {
          eligibility: waiverEligibility,
          workflow:
            event?.event_type === EventTypeEnum.BUSINESS_MEETING ? MEETING_WAIVER_WORKFLOW : TRAINING_WAIVER_WORKFLOW,
        }
      : undefined,
    declineNoteDefault: hasAttendanceWaivers(event?.event_type)
      ? declineNoteDefault(event?.id, waiverEligibility)
      : undefined,
    onSuccess: async () => {
      setWaiverReloadKey((n) => n + 1);
      await fetchEvent();
      if (canManageAttendance) {
        await fetchRSVPs();
        await fetchStats();
      } else if (event?.can_view_attendees) {
        await fetchAttendees();
      }
    },
  });
  const notifications = useEventNotifications(eventId);
  const override = useOverrideAttendance({
    eventId,
    timezone: tz,
    officialStartTime: event?.actual_start_time ?? event?.start_datetime,
    scheduledEndTime: event?.end_datetime,
    onSuccess: async () => {
      await fetchRSVPs();
      await fetchStats();
    },
  });

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(e.target as Node)) {
        setShowActionsMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (eventId) {
      void fetchEvent();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  // The elections list answers 403 to anyone without elections.view, and to
  // everyone while the Elections module is off. Asked unconditionally it
  // failed on every load of every event for most departments, so it waits for
  // both answers.
  const { isModuleOn, isLoading: modulesLoading } = useEnabledModules();
  const trainingOn = !modulesLoading && isModuleOn('training');
  const canListElections = !modulesLoading && isModuleOn('elections') && checkPermission('elections.view');
  useEffect(() => {
    if (!eventId || !canListElections) return;
    let cancelled = false;
    electionService
      .getElectionsByEvent(eventId)
      .then((elections) => {
        if (!cancelled) setLinkedElections(elections);
      })
      .catch(() => {
        if (!cancelled) setLinkedElections([]);
      });
    return () => {
      cancelled = true;
    };
  }, [eventId, canListElections]);

  // Separate from the event fetch: an organizer's access is only known once
  // the event arrives, and refetching the event when it does would loop.
  useEffect(() => {
    if (eventId && canManageAttendance) {
      void fetchRSVPs();
      void fetchStats();
      void fetchRSVPHistory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, canManageAttendance]);

  // The one roster an ordinary member can see, asked for only once the event
  // says it will answer: requesting it regardless took a 403, logged twice,
  // on every visit to an event whose roster is not shared with members.
  const canViewAttendees = Boolean(event?.can_view_attendees);
  useEffect(() => {
    if (eventId && !canManageAttendance && canViewAttendees) {
      void fetchAttendees();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, canManageAttendance, canViewAttendees]);

  // Quietly: fetchEvent shows the page's loading state, which would close the
  // crew card the member just acted on. A failed read leaves the page as it was.
  const refreshAfterSeatChange = async () => {
    if (!eventId) return;
    try {
      setEvent(await eventService.getEvent(eventId));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your seat was saved, but this page could not be refreshed.'));
    }
  };

  const fetchEvent = async () => {
    if (!eventId) return;

    try {
      setLoading(true);
      setError(null);
      const data = await eventService.getEvent(eventId);
      setEvent(data);
      void fetchSeriesEvents(data);
    } catch (err) {
      setError(getErrorDetail(err) || 'Failed to load event');
    } finally {
      setLoading(false);
    }
  };

  // Files are kept on the event row itself, so the list is re-read from the
  // server after each change rather than patched locally.
  // A failed reload is said on its own: the change it follows has already
  // been made, and reporting it as failed invited a second upload.
  const reloadAttachments = async () => {
    if (!eventId) return;
    try {
      const attachments = await eventService.getAttachments(eventId);
      setEvent((prev) => (prev ? { ...prev, attachments } : prev));
    } catch {
      toast.error('The file list could not be refreshed. Reload the page to see it.');
    }
  };

  const handleAttachmentUpload = async (file: File) => {
    if (!eventId) return;
    try {
      await eventService.uploadAttachment(eventId, file);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The file could not be attached'));
      return;
    }
    toast.success(`${file.name} attached`);
    await reloadAttachments();
  };

  const handleAttachmentDelete = async (attachment: EventAttachment) => {
    if (!eventId) return;
    if (
      !(await confirm({
        title: 'Remove attachment',
        message: `Remove ${attachment.file_name} from this event? Members will no longer be able to download it.`,
        confirmLabel: 'Remove',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    try {
      await eventService.deleteAttachment(eventId, attachment.id);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The attachment could not be removed'));
      return;
    }
    toast.success('Attachment removed');
    await reloadAttachments();
  };

  const fetchRSVPs = async () => {
    if (!eventId) return;

    try {
      const data = await eventService.getEventRSVPs(eventId);
      setRsvps(data);
    } catch {
      toast.error('Failed to load RSVPs');
    }
  };

  const fetchAttendees = async () => {
    if (!eventId) return;

    try {
      setAttendeesLoading(true);
      setAttendeesFailed(false);
      const data = await eventService.getEventAttendees(eventId);
      // Coerced rather than trusted: this card is supplementary, and a
      // malformed roster payload must not be able to take down the whole
      // event page for a member who was only reading it.
      setAttendees(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      // getEventAttendees already turns 403/404 — "you may not see this" — into
      // an empty list, so anything reaching here is a genuine network or server
      // failure. Rendering an empty roster for one would tell the member
      // nobody is coming, which is a wrong answer rather than a safe one, so
      // the card is suppressed and the failure is recorded.
      errorTracker.logError(err instanceof Error ? err : new Error(getErrorMessage(err, 'Failed to load attendees')), {
        eventId,
        additionalContext: { operation: 'fetchAttendees' },
      });
      setAttendees([]);
      setAttendeesFailed(true);
    } finally {
      setAttendeesLoading(false);
    }
  };

  const fetchStats = async () => {
    if (!eventId) return;

    try {
      const data = await eventService.getEventStats(eventId);
      setStats(data);
    } catch {
      toast.error('Failed to load event statistics');
    }
  };

  const fetchRSVPHistory = async () => {
    if (!eventId) return;

    try {
      const data = await eventService.getRSVPHistory(eventId, RSVP_HISTORY_LIMIT);
      setRsvpHistory(data);
    } catch {
      // Silently fail — history is supplementary info
    }
  };

  const fetchSeriesEvents = useCallback(async (ev: Event) => {
    const parentId = ev.recurrence_parent_id || (ev.is_recurring ? ev.id : null);
    if (!parentId) {
      setSeriesEvents([]);
      return;
    }
    try {
      // The series alone, not the department's first 200 events: the list is
      // oldest first, so a recent series was cut off entirely once a
      // department had held 200 events.
      const siblings = (await eventService.getEvents({ recurrence_series_id: parentId, limit: 500 }))
        .filter((e) => e.recurrence_parent_id === parentId || e.id === parentId)
        .sort((a, b) => new Date(a.start_datetime).getTime() - new Date(b.start_datetime).getTime());
      setSeriesEvents(siblings);
    } catch {
      // Silently fail — series navigation is non-critical
      setSeriesEvents([]);
    }
  }, []);

  const printRoster = () => {
    if (!rsvps || !event) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      toast.error('Your browser blocked the roster window. Allow pop-ups for this site and try again.');
      return;
    }

    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const rows = rsvps
      .map(
        (r) => `
      <tr>
        <td style="padding:8px;border:1px solid #ddd">${esc(r.user_name ?? '')}</td>
        <td style="padding:8px;border:1px solid #ddd">${esc(getRSVPStatusLabel(r.status))}</td>
        <td style="padding:8px;border:1px solid #ddd">${r.checked_in ? 'Yes' : 'No'}</td>
        <td style="padding:8px;border:1px solid #ddd">${r.guest_count ?? 0}</td>
        <td style="padding:8px;border:1px solid #ddd"></td>
      </tr>
    `
      )
      .join('');

    const safeTitle = esc(event.title);
    printWindow.document.write(`
      <html><head><title>Attendance Roster - ${safeTitle}</title></head>
      <body style="font-family:Arial,sans-serif;padding:20px">
        <h1 style="font-size:24px;margin-bottom:4px">${safeTitle}</h1>
        <p style="color:#666;margin-bottom:16px">${esc(formatDateTime(event.start_datetime, tz))}</p>
        <table style="width:100%;border-collapse:collapse">
          <thead><tr style="background:#f3f4f6">
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Name</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">RSVP Status</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Checked In</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Guests</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Signature</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <p style="margin-top:16px;color:#999;font-size:12px">Total RSVPs: ${rsvps.length}</p>
      </body></html>
    `);
    printWindow.document.close();
    printWindow.print();
  };

  const fetchEligibleMembers = async () => {
    if (!eventId) return;

    try {
      const data = await eventService.getEligibleMembers(eventId);
      // An organizer cannot check themselves in from here (the API refuses),
      // so they are not offered to themselves, nor swept up by "add all".
      setEligibleMembers(readOnlyAttendeeId ? data.filter((m) => m.id !== readOnlyAttendeeId) : data);
    } catch {
      toast.error('Failed to load eligible members');
    }
  };

  const handleBulkAddAllEligible = async () => {
    if (!eventId) return;

    // Get eligible members who don't already have an RSVP
    const notRsvpd = eligibleMembers.filter((m) => !rsvps.find((r) => r.user_id === m.id));

    if (notRsvpd.length === 0) {
      toast.error('All eligible members already have an RSVP');
      return;
    }

    const ids = notRsvpd.map((m) => m.id);
    const nameById = new Map(notRsvpd.map((m) => [m.id, `${m.first_name} ${m.last_name}`.trim()]));
    let createdCount = 0;
    // Answered since the page loaded: left as they are.
    let skippedCount = 0;
    const rowErrors: Array<{ user_id: string; error: string }> = [];
    let batchFailure: { message: string; notAttempted: number } | null = null;

    setBulkAddLoading(true);
    try {
      // The endpoint refuses more than BULK_ADD_MAX_SIZE ids per request.
      // Batches run one at a time so a lock or permission refusal stops the
      // run instead of being repeated by every remaining batch at once.
      for (let start = 0; start < ids.length; start += BULK_ADD_BATCH_SIZE) {
        const batch = ids.slice(start, start + BULK_ADD_BATCH_SIZE);
        try {
          const result = await eventService.bulkAddAttendees(eventId, batch, 'going');
          createdCount += result.created_count;
          skippedCount += result.skipped_count;
          rowErrors.push(...result.errors);
        } catch (err) {
          batchFailure = {
            message: (getErrorDetail(err) || 'Failed to bulk add attendees').replace(/\.$/, ''),
            notAttempted: ids.length - start,
          };
          break;
        }
      }

      if (createdCount > 0 || (rowErrors.length === 0 && !batchFailure)) {
        toast.success(
          `Added ${pluralize(createdCount, 'member', 'members')} to the event` +
            (skippedCount > 0
              ? `. ${pluralize(skippedCount, 'member had', 'members had')} already responded and ${skippedCount === 1 ? 'was' : 'were'} left as they are.`
              : '')
        );
      }
      if (rowErrors.length > 0) {
        const shown = rowErrors
          .slice(0, BULK_ADD_ERRORS_SHOWN)
          .map((e) => `${nameById.get(e.user_id) || e.user_id}: ${e.error}`);
        const more = rowErrors.length - shown.length;
        toast.error(
          `${pluralize(rowErrors.length, 'member was', 'members were')} not added. ${shown.join('; ')}${
            more > 0 ? `; and ${more} more` : ''
          }`
        );
      }
      if (batchFailure) {
        toast.error(
          `${batchFailure.message}. ${pluralize(batchFailure.notAttempted, 'member was', 'members were')} not added.`
        );
      }

      if (createdCount > 0 || skippedCount > 0) {
        await fetchRSVPs();
        await fetchStats();
        await fetchEligibleMembers();
      }
    } finally {
      setBulkAddLoading(false);
    }
  };

  const openCheckInModal = () => {
    void fetchEligibleMembers();
    setShowCheckInModal(true);
    setMemberSearch('');
  };

  // handleRSVP is now in rsvpForm.handleSubmit

  const handleCancelEvent = async (payload: { cancellationReason: string; sendNotifications: boolean }) => {
    if (!eventId) return;

    try {
      setSubmitting(true);
      setSubmitError(null);

      await eventService.cancelEvent(eventId, {
        cancellation_reason: payload.cancellationReason,
        send_notifications: payload.sendNotifications,
      });

      setShowCancelModal(false);
      toast.success('Event cancelled');
      await fetchEvent();
    } catch (err) {
      setSubmitError(getErrorDetail(err) || 'Failed to cancel event');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostponeEvent = async (payload: PostponeEventPayload) => {
    if (!eventId) return;

    try {
      setSubmitting(true);
      setSubmitError(null);

      await eventService.postponeEvent(eventId, {
        new_start_datetime: payload.newStart,
        new_end_datetime: payload.newEnd,
        reason: payload.reason,
        send_notifications: payload.sendNotifications,
      });

      setShowPostponeModal(false);
      toast.success('Event postponed');
      // A postponement clears every check-in on the server, so the roster and
      // the summary are stale as well as the event's times.
      await fetchEvent();
      await fetchRSVPs();
      await fetchStats();
    } catch (err) {
      setSubmitError(getErrorDetail(err) || 'Failed to postpone event');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelSeries = async (payload: {
    cancellationReason: string;
    sendNotifications: boolean;
    futureOnly: boolean;
  }) => {
    if (!event) return;

    const parentId = event.recurrence_parent_id || event.id;
    try {
      setSubmitting(true);
      setSubmitError(null);

      const result = await eventService.cancelEventSeries(
        parentId,
        {
          cancellation_reason: payload.cancellationReason,
          send_notifications: payload.sendNotifications,
        },
        payload.futureOnly
      );

      setShowCancelSeriesModal(false);
      toast.success(
        `Cancelled ${result.cancelled_count} event${result.cancelled_count !== 1 ? 's' : ''} in the series`
      );
      await fetchEvent();
    } catch (err) {
      setSubmitError(getErrorDetail(err) || 'Failed to cancel series');
    } finally {
      setSubmitting(false);
    }
  };

  // One check-in per member at a time: a second tap while the first is on its
  // way sent it again, and the server's "already checked in" refusal followed
  // the success toast (EV2-58). The ref answers at once; the state disables
  // the member's button.
  const checkingInRef = useRef(new Set<string>());
  const [checkingInUserIds, setCheckingInUserIds] = useState<ReadonlySet<string>>(new Set());
  const handleCheckIn = async (userId: string) => {
    if (!eventId || checkingInRef.current.has(userId)) return;
    checkingInRef.current.add(userId);
    setCheckingInUserIds(new Set(checkingInRef.current));

    try {
      await eventService.checkInAttendee(eventId, { user_id: userId });
      await fetchRSVPs();
      await fetchStats();
      toast.success('Member checked in');
    } catch (err) {
      toast.error(getErrorDetail(err) || 'Failed to check in attendee');
    } finally {
      checkingInRef.current.delete(userId);
      setCheckingInUserIds(new Set(checkingInRef.current));
    }
  };

  const handleDuplicateEvent = async () => {
    if (!eventId) return;

    try {
      setSubmitting(true);
      const newEvent = await eventService.duplicateEvent(eventId);
      toast.success('Event duplicated as a draft');
      void navigate(`/events/${newEvent.id}/edit`);
    } catch (err) {
      toast.error(getErrorDetail(err) || 'Failed to duplicate event');
    } finally {
      setSubmitting(false);
    }
  };

  // handleSendReminders is now in notifications.handleSendReminders

  // handleSendNotification is now in notifications.handleSendNotification

  const handleDeleteEvent = async (scope: EventDeleteScope) => {
    if (!eventId || !event) return;

    try {
      setSubmitting(true);
      const inSeries = !!(event.is_recurring || event.recurrence_parent_id);
      const parentId = event.recurrence_parent_id || eventId;
      if (scope === 'series' && inSeries) {
        await eventService.deleteEventSeries(parentId);
        toast.success('All events in the series deleted');
      } else if (scope === 'future' && inSeries) {
        await eventService.deleteEventSeries(parentId, false, eventId);
        toast.success('This and future events in the series deleted');
      } else {
        await eventService.deleteEvent(eventId);
        toast.success('Event deleted');
      }
      void navigate('/events');
    } catch (err) {
      toast.error(getErrorDetail(err) || 'Failed to delete event');
    } finally {
      setSubmitting(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleFinalizeAttendance = async () => {
    if (!eventId) return;

    // Finalizing closes the event: check-in, attendee edits and time
    // corrections all stop working afterwards, and only a department leader
    // can undo it. That is worth a sentence before the click, not a toast
    // after it.
    const creditsTraining = event?.event_type === EventTypeEnum.TRAINING;
    const confirmed = await confirm({
      title: 'Finalize attendance?',
      message: creditsTraining ? (
        <div className="space-y-2">
          <p>This closes the event and writes a training record for each checked-in member with time to credit.</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Each member&apos;s time comes from Edit Times first, then a real check-out or End Event, otherwise
              check-in to the event&apos;s end time.
            </li>
            <li>Members with no credited time get no training record, so set their times first.</li>
            {trainingSession?.require_completion_confirmation && (
              <li>Credit waits for a training officer&apos;s approval; the records show In Progress until then.</li>
            )}
            <li>Earlier admin-hours entries for this event are removed.</li>
          </ul>
          <p>
            Check-in, adding or removing attendees, and correcting times then stop being available. Only someone who can
            reopen attendance will be able to make further changes.
          </p>
        </div>
      ) : (
        'This closes the event. Credited hours are written to the members\u2019 ' +
        'records, and check-in, adding or removing attendees, and correcting ' +
        'times all stop being available. Only someone who can reopen ' +
        'attendance will be able to make further changes.'
      ),
      confirmLabel: 'Finalize and close',
      cancelLabel: 'Keep it open',
      variant: 'warning',
    });
    if (!confirmed) return;

    try {
      setFinalizingAttendance(true);
      const result = await eventService.finalizeAttendance(eventId);
      if (!toastTrainingCredit(result, 'Attendance finalized')) {
        if (result.updated_count > 0) {
          toast.success(
            `Attendance finalized for ${result.updated_count} member${result.updated_count !== 1 ? 's' : ''}`
          );
        } else {
          toast.success('Attendance finalized');
        }
      }
      // Refetch the event too: the lock it just acquired is what decides which
      // actions this page still offers.
      await fetchEvent();
      setTrainingRefreshKey((key) => key + 1);
      await fetchRSVPs();
      await fetchStats();
    } catch (err) {
      toast.error(getErrorDetail(err) || 'Failed to finalize attendance');
    } finally {
      setFinalizingAttendance(false);
    }
  };

  const handleReopenAttendance = async (reason: string) => {
    if (!eventId) return;

    try {
      setReopeningAttendance(true);
      await eventService.reopenAttendance(eventId, reason);
      toast.success('Attendance reopened for corrections');
      setShowReopenPrompt(false);
      await fetchEvent();
      setTrainingRefreshKey((key) => key + 1);
      await fetchRSVPs();
      await fetchStats();
    } catch (err) {
      toast.error(getErrorDetail(err) || 'Failed to reopen attendance');
    } finally {
      setReopeningAttendance(false);
    }
  };

  const handleEndEvent = async () => {
    if (!eventId) return;

    try {
      setSubmitting(true);
      const result = await eventService.endEvent(eventId);
      const count = result.checked_out_count;
      const ended = count > 0 ? `Event ended — ${count} member${count !== 1 ? 's' : ''} checked out` : 'Event ended';
      if (!toastTrainingCredit(result, ended)) toast.success(ended);
      setShowEndEventConfirm(false);
      await fetchEvent();
      setTrainingRefreshKey((key) => key + 1);
      if (canManageAttendance) {
        await fetchRSVPs();
        await fetchStats();
      }
    } catch (err) {
      toast.error(getErrorDetail(err) || 'Failed to end event');
    } finally {
      setSubmitting(false);
    }
  };

  const openRecordTimesModal = () => {
    if (event) {
      // Prefer recorded official times, using the schedule until they are recorded.
      setActualStartTime(formatForDateTimeInput(event.actual_start_time ?? event.start_datetime, tz));
      // Saving an end closes attendance, so an event still running opens with
      // the end blank: an officer correcting a late start closed check-in on
      // everybody (EV2-13).
      const isOver = new Date(event.end_datetime) < new Date();
      const end = event.actual_end_time ?? (isOver ? event.end_datetime : null);
      setActualEndTime(end ? formatForDateTimeInput(end, tz) : '');
    }
    setShowRecordTimesModal(true);
    setSubmitError(null);
  };

  const handleRecordTimes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventId) return;

    try {
      setSubmitting(true);
      setSubmitError(null);

      const updated = await eventService.recordActualTimes(eventId, {
        actual_start_time: actualStartTime ? localToUTC(actualStartTime, tz) : undefined,
        actual_end_time: actualEndTime ? localToUTC(actualEndTime, tz) : undefined,
      });

      setShowRecordTimesModal(false);
      // An end time finalizes attendance, but the backend can decline to (a
      // Training event cannot be finalized before it ends) and still save the
      // times. Without this the officer believes the event is closed.
      if (actualEndTime && !updated.attendance_finalized_at) {
        toast.error('Times recorded, but attendance could not be finalized. Try Finalize Attendance.');
      }
      await fetchEvent();
      setTrainingRefreshKey((key) => key + 1);
      if (canManageAttendance) {
        await fetchRSVPs();
      }
    } catch (err) {
      setSubmitError(getErrorDetail(err) || 'Failed to record times');
    } finally {
      setSubmitting(false);
    }
  };

  // openOverrideModal/handleOverrideAttendance now in override hook

  const handleRemoveAttendee = async (userId: string) => {
    if (!eventId) return;

    try {
      await eventService.removeAttendee(eventId, userId);
      setRemoveConfirmUserId(null);
      await fetchRSVPs();
      await fetchStats();
      toast.success('Attendee removed');
    } catch (err) {
      toast.error(getErrorDetail(err) || 'Failed to remove attendee');
    }
  };

  // Loading and not-found draw the same header as the record, titled "Event"
  // until there is one, so the strip and the trail back to Events stay put.
  const placeholderHeader = <EventsPageHeader icon={Calendar} title="Event" />;

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {placeholderHeader}
        <LoadingSpinner message="Loading event details…" />
      </div>
    );
  }

  if (error || !event) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {placeholderHeader}
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4" role="alert" aria-live="assertive">
          <p className="text-red-700 dark:text-red-300">{error || 'Event not found'}</p>
          <Link
            to="/events"
            className="touch:min-h-11 mt-2 inline-flex items-center text-sm text-red-700 underline hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
          >
            Back to Events
          </Link>
        </div>
      </div>
    );
  }

  const isPastEvent = new Date(event.end_datetime) < new Date();
  const isEventOver = isPastEvent || Boolean(event.actual_end_time);
  const hasStarted = new Date(event.start_datetime) <= new Date();
  const volunteerArrivesAt = volunteerArrivalLabel(event.start_datetime, event.volunteer_setup_minutes, tz);
  const isOngoing = hasStarted && !isPastEvent && !event.is_cancelled && !event.actual_end_time;
  // The API refuses every attendance write past this point, so the actions
  // that would hit those endpoints are not rendered at all — an enabled button
  // that always 409s is worse than an absent one.
  const isAttendanceFinalized = Boolean(event.attendance_finalized_at);
  const isTrainingEvent = event.event_type === EventTypeEnum.TRAINING;
  // The card has found a session, so it — not custom_fields — describes it.
  const trainingSessionReported = isTrainingEvent && trainingSession !== null;
  // The session the card loaded is current after an officer changes its links
  // there; the event's own flag answers until the card has loaded. Both are
  // the server's answer: a link to a deactivated requirement is in the ids but
  // counts for no one, so their length is not the answer.
  const countsTowardAttendance = trainingSession
    ? Boolean(trainingSession.counts_toward_attendance)
    : Boolean(event.counts_toward_attendance);
  // Seats taken, which is what max_attendees caps. Falls back to the member
  // count for payloads predating the aggregate.
  const occupiedSeats = event.occupied_seats ?? event.going_count ?? 0;
  const attendanceTabLabel = canManageAttendance && rsvps.length > 0 ? `Attendance (${rsvps.length})` : 'Attendance';
  // Folded to one line until somebody has written something in it.
  const hasOutreachCloseout =
    Boolean(event.outreach_outcome_note) ||
    (event.outreach_apparatus_ids?.length ?? 0) > 0 ||
    (event.outreach_materials?.length ?? 0) > 0 ||
    Boolean(event.outreach_photos);
  // No requires_rsvp here, deliberately. That flag means "a response is
  // expected" — it drives the Required row in the sidebar, the deadline
  // countdown and the non-respondent reminder audience — not "responses are
  // permitted". A member may always tell the department they are coming.
  // is_draft is included because the API refuses drafts outright, and an
  // enabled button that always 400s is worse than an absent one.
  // A crew seat answers the RSVP (AP2-24): the page shows the seat in place of
  // asking, and giving it up is done on the crew card.
  const crewSeat = event.user_crew_seat ?? null;
  const rsvpOpen =
    !event.is_cancelled &&
    !event.is_draft &&
    !isPastEvent &&
    !isAttendanceFinalized &&
    (!event.rsvp_deadline || new Date(event.rsvp_deadline) > new Date());
  // Only a private meeting's audience answers its RSVP; an events manager
  // who sees it from outside is refused every answer, Not Going included.
  const outsideAudience = event.user_outside_audience === true;
  const canRSVP = !crewSeat && rsvpOpen && !outsideAudience;
  // The seat settles that they are coming, not who comes with them.
  const canChangeGuests =
    Boolean(crewSeat) && rsvpOpen && event.allow_guests === true && event.user_rsvp_status === RSVPStatusEnum.GOING;
  const onLeaveUnanswered = Boolean(event.user_on_leave) && !event.user_rsvp_status;
  // The QR code exists to check in, so it goes when checking in stops being
  // possible. The close comes from the backend's window rather than the
  // scheduled end: a "window" event accepts check-ins for a while after it.
  // Payloads predating the field fall back to the event being over.
  const checkInClosed = event.check_in_closes_at ? new Date(event.check_in_closes_at) <= new Date() : isEventOver;
  // The organizer and alternate need not hold events.manage to decide their own
  // event's requests or hand it over. The server decides who that is
  // (CLAUDE.md #29), so the page reads its answer rather than comparing ids.
  const canManageOrganizers = Boolean(event.can_manage_organizers);
  // The QR page is the code put on display at the event, for members to scan.
  // A member shown it on their own phone has nothing to scan it with, so it
  // goes to whoever runs the event; members get Check In below instead.
  // Nor on a draft: the API serves no QR payload for one, so the page the
  // button opens could only show an error.
  const showCheckInQrCode =
    (canManage || canManageOrganizers) &&
    !event.is_cancelled &&
    !event.is_draft &&
    !isAttendanceFinalized &&
    !checkInClosed;
  // The same window the list card reads, so the page offers Check In exactly
  // when the list card does. A payload without the field never
  // offers it rather than guessing at the window.
  const checkInOpen =
    Boolean(event.check_in_opens_at && new Date(event.check_in_opens_at) <= new Date()) &&
    !checkInClosed &&
    !event.is_cancelled &&
    !event.is_draft &&
    !isAttendanceFinalized;
  const showSelfCheckIn = checkInOpen && !event.user_attended;
  // Asking to be marked present opens where checking in closes. The member's
  // own eligibility (the 30-day window, already present) is the server's call;
  // the page only decides whether to ask.
  const attendancePetitionsOpen = checkInClosed && !event.is_cancelled && !event.is_draft;
  // Adds a fallback position holder a request was sent to, who need not run
  // the event; the server decides who that is, as for the pair above.
  // Deciding them waits for the reviewer's own device (station_areas.py).
  const canReviewAttendancePetitions =
    !atStation && (canManageOrganizers || Boolean(event.can_review_attendance_requests));
  const checkInMembersButton =
    canManageAttendance && !isAttendanceFinalized ? (
      <button
        onClick={openCheckInModal}
        className="btn-secondary text-theme-text-secondary inline-flex items-center text-sm font-medium shadow-xs"
      >
        <ClipboardCheck className="mr-2 h-5 w-5" aria-hidden="true" />
        Check In
      </button>
    ) : null;
  // Kept when finalized: the API still accepts descriptive edits (title,
  // description, location) and refuses only the fields the credited durations
  // came from. Hiding this made a leader reopen attendance just to fix a typo,
  // which unlocks far more than the typo needed.
  // A shared station sets no event up: an edit would tell everybody who answered,
  // in this member's name (station_areas.py).
  const editEventButton = atStation ? null : (
    <Link
      to={`/events/${eventId}/edit`}
      className="btn-secondary text-theme-text-secondary inline-flex items-center text-sm font-medium shadow-xs"
    >
      <Pencil className="mr-2 h-5 w-5" aria-hidden="true" />
      Edit
    </Link>
  );
  // An events manager's header carries what the event's phase calls for and
  // the More menu holds the rest: seven buttons wrapped onto three rows and
  // left nothing reading as the next step. Check In joins the header once
  // check-in has opened (and stays after it closes, for adding a member who
  // was missed), and Edit gives its place to End Event while the event runs.
  const checkInMembersInHeader = checkInOpen || checkInClosed || hasStarted;
  const editInHeader = !(isOngoing && !isAttendanceFinalized) || creditWaits;
  // Not on a draft: the API refuses reminders for an unpublished event,
  // which members cannot see yet.
  // Gone with the event itself: a reminder that it is coming up is refused then.
  // Nor at a shared station: every press writes to the members again in the officer's name.
  const canSendReminders =
    !atStation && !event.is_cancelled && !isAttendanceFinalized && !event.is_draft && !isEventOver;
  const menuItemClass =
    'text-theme-text-secondary hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm disabled:opacity-50';
  const menuGroupClass = 'text-theme-text-muted px-4 pt-2 pb-1 text-xs font-semibold';
  const closeOutButtons = (
    <>
      {creditWaits && hasStarted && !event.is_cancelled && !isAttendanceFinalized && (
        <p className="text-theme-text-muted w-full text-sm">
          Close out this training event from your own phone or computer. It writes training records, so a station does
          not do it.
        </p>
      )}
      {/* End Event button — visible when event is in progress */}
      {isOngoing && !isAttendanceFinalized && !creditWaits && (
        <button
          onClick={() => setShowEndEventConfirm(true)}
          disabled={submitting}
          className="inline-flex items-center rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm font-medium text-red-700 shadow-xs hover:bg-red-100 disabled:opacity-50 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300 dark:hover:bg-red-900/40"
        >
          <StopCircle className="mr-2 h-4 w-4" />
          End Event
        </button>
      )}
      {isEventOver && !isAttendanceFinalized && !creditWaits && (
        <button
          onClick={() => void handleFinalizeAttendance()}
          disabled={finalizingAttendance}
          className="inline-flex items-center rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-emerald-500 dark:text-emerald-950 dark:hover:bg-emerald-400"
        >
          <CheckCircle className="mr-2 h-4 w-4" />
          {finalizingAttendance ? 'Finalizing…' : 'Finalize Attendance'}
        </button>
      )}
    </>
  );

  // RSVP deadline countdown
  const rsvpCountdown = (() => {
    if (!event.requires_rsvp || !event.rsvp_deadline) return null;
    const remaining = new Date(event.rsvp_deadline).getTime() - Date.now();
    const ONE_MINUTE = 60 * 1000;
    const ONE_HOUR = 60 * ONE_MINUTE;
    const ONE_DAY = 24 * ONE_HOUR;
    const SEVEN_DAYS = 7 * ONE_DAY;

    if (remaining <= 0) {
      return { text: 'RSVP Closed', color: 'text-red-500' };
    } else if (remaining < ONE_HOUR) {
      const minutes = Math.max(1, Math.ceil(remaining / ONE_MINUTE));
      return { text: `RSVP closes in ${minutes} minute${minutes !== 1 ? 's' : ''}`, color: 'text-red-500' };
    } else if (remaining < ONE_DAY) {
      const hours = Math.ceil(remaining / ONE_HOUR);
      return { text: `RSVP closes in ${hours} hour${hours !== 1 ? 's' : ''}`, color: 'text-amber-500' };
    } else if (remaining < SEVEN_DAYS) {
      const days = Math.ceil(remaining / ONE_DAY);
      return { text: `RSVP closes in ${days} day${days !== 1 ? 's' : ''}`, color: 'text-amber-500' };
    } else {
      return {
        text: `RSVP deadline: ${formatShortDateTime(event.rsvp_deadline, tz)}`,
        color: 'text-theme-text-secondary',
      };
    }
  })();

  const exportAttendanceCSV = async () => {
    if (!rsvps || !event) return;
    // The file leaves the app, and the page, with what members asked the
    // event to know; say so before it is made rather than after it is sent on.
    // A declined member's old answer is not a request (EV2-60), so it is
    // neither warned about nor written.
    const requests = rsvps.map(standingRequests);
    const carriesRequests = requests.some((r) => r.dietary || r.accessibility);
    if (carriesRequests) {
      const confirmed = await confirm({
        title: 'This file includes members\u2019 requests',
        message: `The export lists the dietary restrictions and accessibility needs attendees shared. ${SHARED_REQUEST_NOTE}`,
        confirmLabel: 'Export',
        cancelLabel: 'Don\u2019t export',
        variant: 'warning',
      });
      if (!confirmed) return;
    }
    // The file is made here, in the browser, so the server's record of the
    // export is asked for first and no file is made without it (owner
    // decision 2026-12-05).
    try {
      await eventService.recordAttendanceExport(event.id);
    } catch {
      toast.error('The export could not be recorded, so no file was made. Try again.');
      return;
    }
    const headers = [
      'Name',
      'Email',
      'RSVP Status',
      'Guest Count',
      'Checked In',
      'Check-In Time',
      'Notes',
      'Dietary Restrictions',
      'Accessibility Needs',
      'Source',
    ];
    const rows = rsvps.map((r, index) => [
      r.user_name || '',
      r.user_email || '',
      r.status,
      String(r.guest_count ?? 0),
      r.checked_in ? 'Yes' : 'No',
      r.checked_in_at ? formatDateTime(r.checked_in_at, tz) : '',
      r.notes || '',
      requests[index]?.dietary ?? '',
      requests[index]?.accessibility ?? '',
      r.source_label || '',
    ]);
    downloadCsv(buildCsv([headers, ...rows]), `${event.title.replace(/[^a-zA-Z0-9]/g, '_')}_attendance.csv`);
  };

  // Compute series navigation (prev/next occurrence)
  const currentSeriesIndex = seriesEvents.findIndex((e) => e.id === eventId);
  const prevOccurrence = currentSeriesIndex > 0 ? (seriesEvents[currentSeriesIndex - 1] ?? null) : null;
  const nextOccurrence =
    currentSeriesIndex >= 0 && currentSeriesIndex < seriesEvents.length - 1
      ? (seriesEvents[currentSeriesIndex + 1] ?? null)
      : null;
  const seriesPosition = currentSeriesIndex >= 0 ? currentSeriesIndex + 1 : null;
  const seriesTotal = seriesEvents.length > 0 ? seriesEvents.length : null;

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <EventsPageHeader
          icon={Calendar}
          title={event.title}
          subtitle={
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <EventTypeBadge type={event.event_type} label={getEventKindLabel(event, categoryLabels)} size="sm" />
                {event.is_draft && (
                  <span className="inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-500/20 dark:text-gray-300">
                    Draft
                  </span>
                )}
                {event.is_cancelled && (
                  <span className="inline-flex items-center rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700 dark:bg-red-500/20 dark:text-red-300">
                    Cancelled
                  </span>
                )}
                {event.postponed_at && !event.is_cancelled && (
                  <span className="bg-theme-alert-warning-bg inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                    Postponed
                  </span>
                )}
                {event.outreach_photos === 'not_consented' && <NoPhotoConsentBadge />}
                {event.is_mandatory && (
                  <span className="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-medium text-orange-800 dark:bg-orange-500/20 dark:text-orange-400">
                    Mandatory
                  </span>
                )}
                {countsTowardAttendance && (
                  <span className="bg-theme-alert-info-bg text-theme-alert-info-title inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium">
                    <ClipboardCheck className="h-3 w-3" aria-hidden="true" />
                    Counts toward attendance
                  </span>
                )}
                {(event.is_recurring || event.recurrence_parent_id) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                    <Repeat className="h-3 w-3" />
                    Recurring
                  </span>
                )}
              </div>
              {/* Series navigation for recurring events */}
              {(event.is_recurring || event.recurrence_parent_id) && seriesEvents.length > 1 && (
                <EventRecurrenceInfo
                  eventId={eventId || ''}
                  seriesEvents={seriesEvents}
                  seriesPosition={seriesPosition}
                  seriesTotal={seriesTotal}
                  prevOccurrence={prevOccurrence}
                  nextOccurrence={nextOccurrence}
                  showAllOccurrences={showAllOccurrences}
                  onToggleAllOccurrences={() => setShowAllOccurrences((prev) => !prev)}
                  timezone={tz}
                />
              )}
            </>
          }
          actions={
            event.is_cancelled ? (
              // Nothing about it can change, but it can be scheduled afresh or
              // cleared away (EV2-14). The API refuses to delete one whose
              // attendance is finalized.
              canManage &&
              !atStation && (
                <div className="flex flex-wrap gap-2 sm:justify-end sm:gap-3">
                  <button
                    type="button"
                    onClick={() => void handleDuplicateEvent()}
                    disabled={submitting}
                    className="btn-secondary text-sm font-medium"
                  >
                    Duplicate Event
                  </button>
                  {!isAttendanceFinalized && (
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(true)}
                      disabled={submitting}
                      className="btn-secondary text-sm font-medium text-red-700 dark:text-red-300"
                    >
                      Delete Event
                    </button>
                  )}
                </div>
              )
            ) : (
              // Capped so the actions wrap onto a second row rather than
              // squeezing the event's name into a narrow column beside them.
              <div className="relative flex flex-wrap gap-2 sm:max-w-xl sm:justify-end sm:gap-3">
                {/* Primary actions — always visible */}
                {event.is_draft && canManage && !atStation && (
                  <button
                    onClick={() => {
                      if (!eventId) return;
                      void (async () => {
                        try {
                          setSubmitting(true);
                          await eventService.publishEvent(eventId);
                          toast.success('Event published');
                          await fetchEvent();
                        } catch (err) {
                          toast.error(getErrorDetail(err) || 'Failed to publish event');
                        } finally {
                          setSubmitting(false);
                        }
                      })();
                    }}
                    disabled={submitting}
                    className="btn-primary inline-flex items-center rounded-md text-sm font-medium"
                  >
                    Publish
                  </button>
                )}
                {showSelfCheckIn && (
                  <Link
                    to={`/events/${eventId}/check-in`}
                    className="btn-success inline-flex items-center rounded-md text-sm font-medium"
                  >
                    <QrCode className="mr-2 h-5 w-5" aria-hidden="true" />
                    Check In
                  </Link>
                )}
                {event.user_attended && (
                  <span className="badge inline-flex items-center gap-1.5 bg-green-500/10 text-sm text-green-800 dark:text-green-300">
                    <CheckCircle className="h-4 w-4" aria-hidden="true" />
                    {event.user_checked_out ? "You're checked out" : "You're checked in"}
                  </span>
                )}
                {/* On leave that day: shown, not asked whether they are going;
                    they may still answer (owner decision 2026-12-01). */}
                {onLeaveUnanswered && <OnLeaveBadge />}
                {crewSeat && !event.is_cancelled && !isPastEvent && (
                  <span className="badge inline-flex items-center gap-1.5 bg-green-500/10 text-sm text-green-800 dark:text-green-300">
                    <Truck className="h-4 w-4" aria-hidden="true" />
                    You&apos;re on the crew: {crewSeat}
                  </span>
                )}
                {canRSVP && (
                  <button
                    onClick={rsvpForm.openModal}
                    className={`${onLeaveUnanswered ? 'btn-secondary' : 'btn-primary'} inline-flex items-center rounded-md text-sm font-medium`}
                  >
                    {/* "Going", the word the list card's button uses for the
                        same action. */}
                    {event.user_rsvp_status
                      ? 'Update RSVP'
                      : onLeaveUnanswered
                        ? 'Respond'
                        : event.requires_rsvp
                          ? 'RSVP Now'
                          : 'Going'}
                  </button>
                )}
                {outsideAudience && rsvpOpen && !crewSeat && (
                  <span className="text-theme-text-secondary text-sm">
                    Only the members this meeting is for answer its RSVP.
                  </span>
                )}
                {rsvpCountdown && !event.user_rsvp_status && !onLeaveUnanswered && !outsideAudience && (
                  <span className={`inline-flex items-center gap-1.5 text-sm ${rsvpCountdown.color}`}>
                    <Clock className="h-4 w-4" />
                    {rsvpCountdown.text}
                  </span>
                )}
                {/* Those without the More menu keep these two in the header:
                    a member has nowhere else to find the calendar file, nor
                    an organizer without events.manage the display code. */}
                {!canManage && showCheckInQrCode && (
                  <Link
                    to={`/events/${eventId}/qr-code`}
                    className="btn-secondary inline-flex items-center border-blue-300 text-sm font-medium text-blue-700 shadow-xs hover:bg-blue-500/20 dark:text-blue-400"
                  >
                    <QrCode className="mr-2 h-5 w-5" aria-hidden="true" />
                    View QR Code
                  </Link>
                )}
                {!canManage && !isEventOver && (
                  <button
                    onClick={() => downloadICSFile(event)}
                    className="btn-secondary inline-flex items-center gap-1.5 text-sm"
                  >
                    <CalendarPlus className="h-4 w-4" />
                    Add to Calendar
                  </button>
                )}
                {/* Outside the canManage group on purpose: events.reopen_attendance
                    is deliberately independent of events.manage, so a role that
                    holds only the recovery grant still gets the control the
                    backend already authorizes it for. */}
                {isAttendanceFinalized && canReopenAttendance && (
                  <button
                    onClick={() => setShowReopenPrompt(true)}
                    disabled={reopeningAttendance}
                    className="btn-secondary text-theme-text-secondary inline-flex items-center text-sm font-medium shadow-xs disabled:opacity-50"
                  >
                    <Unlock className="mr-2 h-4 w-4" />
                    {reopeningAttendance ? 'Reopening…' : 'Reopen Attendance'}
                  </button>
                )}

                {/* An organizer or training manager without events.manage gets
                    the attendance tools but none of the event's other
                    controls, so the button stands on its own for them. */}
                {!canManage && checkInMembersButton}

                {/* A training manager on a Training event: edit and close it
                    out, but none of the More menu (duplicate, cancel, delete,
                    templates, meetings), which stays with events.manage. */}
                {!canManage && canEditEvent && (
                  <>
                    {editEventButton}
                    {closeOutButtons}
                    {!isAttendanceFinalized && !creditWaits && (
                      <button
                        onClick={openRecordTimesModal}
                        className="btn-secondary text-theme-text-secondary inline-flex items-center text-sm font-medium shadow-xs"
                      >
                        <Clock className="mr-2 h-4 w-4" aria-hidden="true" />
                        Record Times
                      </button>
                    )}
                  </>
                )}

                {canManage && (
                  <>
                    {editInHeader && editEventButton}
                    {checkInMembersInHeader && checkInMembersButton}

                    {closeOutButtons}

                    {/* "More" dropdown for secondary actions */}
                    {/* Anchored to the button from sm up. On a phone the button
                        can sit anywhere along a wrapped row, where a menu hung
                        from its right edge ran off the left of the screen, so
                        there it spans the row of actions instead. */}
                    <div className="sm:relative" ref={actionsMenuRef}>
                      <button
                        onClick={() => setShowActionsMenu(!showActionsMenu)}
                        className="btn-secondary text-theme-text-secondary inline-flex items-center text-sm font-medium shadow-xs"
                      >
                        <EllipsisVertical className="h-5 w-5" aria-hidden="true" />
                        <span className="ml-1">More</span>
                      </button>
                      {showActionsMenu && (
                        <div className="popover-panel absolute top-full right-0 left-0 z-20 mt-2 sm:left-auto sm:w-64">
                          <div className="py-1">
                            {(showCheckInQrCode || !isEventOver || canSendReminders) && (
                              <>
                                <p className={menuGroupClass}>Share</p>
                                {showCheckInQrCode && (
                                  <button
                                    onClick={() => {
                                      setShowActionsMenu(false);
                                      void navigate(`/events/${eventId}/qr-code`);
                                    }}
                                    className={menuItemClass}
                                  >
                                    View QR Code
                                  </button>
                                )}
                                {!isEventOver && (
                                  <button
                                    onClick={() => {
                                      setShowActionsMenu(false);
                                      downloadICSFile(event);
                                    }}
                                    className={menuItemClass}
                                  >
                                    Add to Calendar
                                  </button>
                                )}
                                {canSendReminders && (
                                  <>
                                    <button
                                      onClick={() => {
                                        setShowActionsMenu(false);
                                        void notifications.handleSendReminders('non_respondents');
                                      }}
                                      disabled={notifications.sendingReminders}
                                      className={menuItemClass}
                                    >
                                      Remind Non-respondents
                                    </button>
                                    <button
                                      onClick={() => {
                                        setShowActionsMenu(false);
                                        void notifications.handleSendReminders('all');
                                      }}
                                      disabled={notifications.sendingReminders}
                                      className={menuItemClass}
                                    >
                                      Remind All Members
                                    </button>
                                  </>
                                )}
                                <div className="border-theme-surface-border my-1 border-t" />
                              </>
                            )}
                            <p className={menuGroupClass}>Manage</p>
                            {!editInHeader && !atStation && (
                              <button
                                onClick={() => {
                                  setShowActionsMenu(false);
                                  void navigate(`/events/${eventId}/edit`);
                                }}
                                className={menuItemClass}
                              >
                                Edit Event
                              </button>
                            )}
                            {!checkInMembersInHeader && canManageAttendance && !isAttendanceFinalized && (
                              <button
                                onClick={() => {
                                  setShowActionsMenu(false);
                                  openCheckInModal();
                                }}
                                className={menuItemClass}
                              >
                                Check In Members
                              </button>
                            )}
                            {!atStation && (
                              <button
                                onClick={() => {
                                  setShowActionsMenu(false);
                                  void handleDuplicateEvent();
                                }}
                                disabled={submitting}
                                className="text-theme-text-secondary hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm disabled:opacity-50"
                              >
                                Duplicate Event
                              </button>
                            )}
                            {!isAttendanceFinalized && !creditWaits && (
                              <button
                                onClick={() => {
                                  setShowActionsMenu(false);
                                  openRecordTimesModal();
                                }}
                                className="text-theme-text-secondary hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm"
                              >
                                Record Times
                              </button>
                            )}
                            <button
                              onClick={() => {
                                setShowActionsMenu(false);
                                void navigate(`/events/${eventId}/monitoring`);
                              }}
                              className="text-theme-text-secondary hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm"
                            >
                              Monitoring Dashboard
                            </button>
                            {!atStation && (
                              <>
                                <button
                                  onClick={() => {
                                    setShowActionsMenu(false);
                                    void (async () => {
                                      if (!eventId) return;
                                      try {
                                        await meetingsService.createFromEvent(eventId);
                                        toast.success('Meeting created from event');
                                        void navigate(`/minutes`);
                                      } catch (err) {
                                        toast.error(getErrorDetail(err) || 'Failed to create meeting');
                                      }
                                    })();
                                  }}
                                  disabled={submitting}
                                  className="text-theme-text-secondary hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm disabled:opacity-50"
                                >
                                  Create Meeting
                                </button>
                                <button
                                  onClick={() => {
                                    setShowActionsMenu(false);
                                    setTemplateName(event.title);
                                    setTemplateDescription('');
                                    setShowTemplateModal(true);
                                  }}
                                  className="text-theme-text-secondary hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm"
                                >
                                  Save as Template
                                </button>
                              </>
                            )}
                            {/* Cancelling or deleting a closed event would
                                contradict the attendance it already credited,
                                and the API refuses both. A shared station calls
                                nothing off: the reason would reach everybody who
                                was coming, in this member's name. */}
                            {!isAttendanceFinalized && !atStation && (
                              <>
                                <div className="border-theme-surface-border my-1 border-t" />
                                <p className={menuGroupClass}>Change status</p>
                                {!event.is_cancelled && (
                                  <button
                                    onClick={() => {
                                      setShowActionsMenu(false);
                                      setSubmitError(null);
                                      setShowPostponeModal(true);
                                    }}
                                    className="text-theme-text-secondary hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm"
                                  >
                                    Postpone Event
                                  </button>
                                )}
                                <button
                                  onClick={() => {
                                    setShowActionsMenu(false);
                                    setShowCancelModal(true);
                                  }}
                                  className="hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm text-red-600 dark:text-red-400"
                                >
                                  Cancel Event
                                </button>
                                {(event.is_recurring || event.recurrence_parent_id) && (
                                  <button
                                    onClick={() => {
                                      setShowActionsMenu(false);
                                      setShowCancelSeriesModal(true);
                                    }}
                                    className="hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm text-red-600 dark:text-red-400"
                                  >
                                    Cancel Entire Series
                                  </button>
                                )}
                                <button
                                  onClick={() => {
                                    setShowActionsMenu(false);
                                    setShowDeleteConfirm(true);
                                  }}
                                  className="hover:bg-theme-surface-hover w-full px-4 py-2.5 text-left text-sm text-red-600 dark:text-red-400"
                                >
                                  Delete Event
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )
          }
        />

        <EventSummaryStrip
          stats={stats}
          requiresRsvp={event.requires_rsvp}
          rsvpDeadline={event.rsvp_deadline}
          maxAttendees={event.max_attendees}
          occupiedSeats={occupiedSeats}
          allowGuests={event.allow_guests}
          hasStarted={hasStarted}
          timezone={tz}
        />

        <EventDetailTabs
          tabs={[
            {
              id: 'overview',
              label: 'Overview',
              content: (
                <>
                  {/* Event Details */}
                  <div className="card p-6">
                    <h2 className="text-theme-text-primary mb-4 text-lg font-medium">Event Details</h2>

                    {event.is_cancelled && (
                      <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
                        <p className="text-sm font-medium text-red-700 dark:text-red-300">
                          This event has been cancelled
                        </p>
                        {event.cancellation_reason && (
                          <p className="mt-1 text-sm text-red-600 dark:text-red-400">
                            Reason: {event.cancellation_reason}
                          </p>
                        )}
                      </div>
                    )}

                    {isAttendanceFinalized && (
                      <div className="border-theme-surface-border bg-theme-surface-hover mb-4 rounded-lg border p-4">
                        <div className="flex items-start gap-3">
                          <Lock className="text-theme-text-muted mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                          <div>
                            <p className="text-theme-text-primary text-sm font-medium">Attendance finalized</p>
                            <p className="text-theme-text-secondary mt-1 text-sm">
                              {event.attendance_finalized_by_name
                                ? `Closed by ${event.attendance_finalized_by_name}`
                                : 'Closed'}
                              {event.attendance_finalized_at
                                ? ` on ${formatDateTime(event.attendance_finalized_at, tz)}`
                                : ''}
                              {isTrainingEvent
                                ? '. Members\u2019 training records are written from this attendance, and attendance can no longer be changed.'
                                : '. Credited hours are recorded, and attendance can no longer be changed.'}
                            </p>
                            {canReopenAttendance && (
                              <p className="text-theme-text-muted mt-1 text-sm">
                                {isTrainingEvent
                                  ? 'Use Reopen Attendance to correct times or training details, then finalize again \u2014 members\u2019 training records are updated rather than added to.'
                                  : 'Use Reopen Attendance to make a correction, then finalize again.'}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {event.description && (
                      <div className="mb-4">
                        <h3 className="text-theme-text-secondary mb-1 text-sm font-medium">Description</h3>
                        <SimpleMarkdown text={event.description} className="text-theme-text-secondary prose-sm" />
                      </div>
                    )}

                    <div className="space-y-3">
                      <div className="flex items-start">
                        <Calendar className="text-theme-text-muted mr-3 h-5 w-5 shrink-0" aria-hidden="true" />
                        <div>
                          <p className="text-theme-text-secondary text-sm font-medium">Date & Time</p>
                          <p className="text-theme-text-secondary text-sm">
                            {formatDateTime(event.start_datetime, tz)}
                          </p>
                          <p className="text-theme-text-secondary text-sm">
                            to{' '}
                            {formatDate(event.start_datetime, tz) === formatDate(event.end_datetime, tz)
                              ? formatTime(event.end_datetime, tz)
                              : formatDateTime(event.end_datetime, tz)}
                          </p>
                          {/* The second time an outreach event has (owner
                              decision, 2026-12-17): the start above is the
                              public's; this is when its volunteers are due. */}
                          {volunteerArrivesAt && (
                            <p className="text-theme-text-secondary mt-1 text-sm">
                              Volunteers arrive at {volunteerArrivesAt} to set up
                            </p>
                          )}
                          {event.postponed_from_start && (
                            <p className="text-theme-text-muted mt-1 text-xs">
                              Postponed from {formatDateTime(event.postponed_from_start, tz)}
                              {event.postponement_reason ? ` — ${event.postponement_reason}` : ''}
                            </p>
                          )}
                        </div>
                      </div>

                      {event.credited_hours != null && (
                        <div className="flex items-start">
                          <ClipboardCheck className="text-theme-text-muted mr-3 h-5 w-5 shrink-0" aria-hidden="true" />
                          <div>
                            <p className="text-theme-text-secondary text-sm font-medium">Credit</p>
                            <p className="text-theme-text-secondary text-sm">
                              Up to <span className="font-mono">{formatHoursExact(event.credited_hours)}</span>{' '}
                              {event.hour_category_label ? `${event.hour_category_label} hours` : 'hours'}
                            </p>
                            <p className="text-theme-text-muted mt-1 text-xs">{CREDITED_HOURS_BASIS}</p>
                          </div>
                        </div>
                      )}

                      {(event.location_name || event.location) && (
                        <div className="flex items-start">
                          <MapPin className="text-theme-text-muted mr-3 h-5 w-5 shrink-0" aria-hidden="true" />
                          <div>
                            <p className="text-theme-text-secondary text-sm font-medium">Location</p>
                            <p className="text-theme-text-secondary text-sm">{event.location_name || event.location}</p>
                            {event.location_details && (
                              <p className="text-theme-text-muted mt-1 text-sm">{event.location_details}</p>
                            )}
                            <a
                              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location_address || event.location_name || event.location || '')}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="touch:min-h-11 mt-1 inline-flex items-center gap-1 text-sm text-red-600 hover:text-red-700 dark:text-red-400"
                            >
                              <MapPin className="h-3.5 w-3.5" />
                              Get Directions
                            </a>
                          </div>
                        </div>
                      )}

                      {/* The link reaches only a viewer who sees the whole event; the
                          API leaves it off for everyone else. An https address only,
                          so a stored value can never become a javascript: link. */}
                      {event.attendance_mode !== 'in_person' &&
                        event.virtual_meeting_url &&
                        /^https:\/\//i.test(event.virtual_meeting_url) && (
                          <div className="flex items-start">
                            <Video className="text-theme-text-muted mr-3 h-5 w-5 shrink-0" aria-hidden="true" />
                            <div className="min-w-0">
                              <p className="text-theme-text-secondary text-sm font-medium">
                                {event.attendance_mode === 'hybrid' ? 'Join online or in person' : 'Virtual meeting'}
                              </p>
                              <a
                                href={event.virtual_meeting_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="touch:min-h-11 inline-flex items-center text-sm break-all text-red-700 hover:text-red-800 dark:text-red-400"
                              >
                                Join the meeting
                              </a>
                            </div>
                          </div>
                        )}

                      {/* Who to hand a discrepancy back to, and the way to hand the
                          event itself to someone else. Any officer holding
                          events.manage can close an event, but its organizer is the
                          one who reconciles its attendance, and nothing else on this
                          page says who that is.

                          The server names the pair only to a caller who may transfer
                          the event — its organizer, its alternate or an events
                          manager — so this row is gated on its answer, not on a
                          permission re-derived here. */}
                      {canManageOrganizers && (
                        <div className="flex items-start">
                          <UserRound className="text-theme-text-muted mr-3 h-5 w-5 shrink-0" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <p className="text-theme-text-secondary text-sm font-medium">Organized by</p>
                            <p className="text-theme-text-secondary text-sm">
                              {event.organizer_name ?? 'No organizer set'}
                            </p>
                            {event.alternate_organizer_name && (
                              <p className="text-theme-text-muted text-sm">
                                Alternate: {event.alternate_organizer_name}
                              </p>
                            )}
                            {!atStation && (
                              <button
                                type="button"
                                onClick={() => setShowTransferModal(true)}
                                className="mt-1 text-sm font-medium text-blue-700 underline hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
                              >
                                Transfer event
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Custom Fields / Training Session Details.
                      Gated on there being something *visible* to show. Keying it on
                      the column being non-empty drew an empty purple card for any
                      event the scheduler had touched, since its bookkeeping keys
                      count towards the length but never render. */}
                  {event.custom_fields && hasVisibleCustomFields(event, trainingSessionReported) && (
                    <div className="card p-6">
                      <div className="mb-4 flex items-center">
                        <BookOpen className="mr-2 h-5 w-5" aria-hidden="true" />
                        <h2 className="text-theme-text-primary text-lg font-medium">
                          {event.event_type === EventTypeEnum.TRAINING
                            ? 'Training Session Details'
                            : 'Additional Details'}
                        </h2>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {event.event_type === EventTypeEnum.TRAINING && (
                          <>
                            {!trainingSessionReported && event.custom_fields.course_name && (
                              <div>
                                <p className="text-theme-text-secondary text-sm font-medium">Course Name</p>
                                <p className="text-theme-text-primary text-sm">{event.custom_fields.course_name}</p>
                              </div>
                            )}

                            {!trainingSessionReported && event.custom_fields.course_code && (
                              <div>
                                <p className="text-theme-text-secondary text-sm font-medium">Course Code</p>
                                <p className="text-theme-text-primary text-sm">{event.custom_fields.course_code}</p>
                              </div>
                            )}

                            {!trainingSessionReported && event.custom_fields.credit_hours && (
                              <div>
                                <p className="text-theme-text-secondary text-sm font-medium">Credit Hours</p>
                                <p className="text-theme-text-primary text-sm">
                                  {event.custom_fields.credit_hours} hours
                                </p>
                              </div>
                            )}

                            {!trainingSessionReported && event.custom_fields.training_type && (
                              <div>
                                <p className="text-theme-text-secondary text-sm font-medium">Training Type</p>
                                <p className="text-theme-text-primary text-sm">
                                  {TRAINING_TYPE_LABELS[String(event.custom_fields.training_type)] ??
                                    event.custom_fields.training_type}
                                </p>
                              </div>
                            )}

                            {!trainingSessionReported && event.custom_fields.instructor && (
                              <div>
                                <p className="text-theme-text-secondary text-sm font-medium">Instructor</p>
                                <p className="text-theme-text-primary text-sm">{event.custom_fields.instructor}</p>
                              </div>
                            )}

                            {!trainingSessionReported && event.custom_fields.issuing_agency && (
                              <div>
                                <p className="text-theme-text-secondary text-sm font-medium">Issuing Agency</p>
                                <p className="text-theme-text-primary text-sm">{event.custom_fields.issuing_agency}</p>
                              </div>
                            )}

                            {!trainingSessionReported && event.custom_fields.expiration_months && (
                              <div>
                                <p className="text-theme-text-secondary text-sm font-medium">Certification Valid For</p>
                                <p className="text-theme-text-primary text-sm">
                                  {event.custom_fields.expiration_months} months
                                </p>
                              </div>
                            )}

                            {!trainingSessionReported && event.custom_fields.issues_certification && (
                              <div className="sm:col-span-2">
                                <div className="flex items-center rounded-lg border border-green-200 bg-green-50 p-3 dark:border-green-500/30 dark:bg-green-500/10">
                                  <CheckCircle
                                    className="mr-2 h-5 w-5 text-green-700 dark:text-green-600"
                                    aria-hidden="true"
                                  />
                                  <span className="text-sm font-medium text-green-800 dark:text-green-400">
                                    This training issues a certification upon completion
                                  </span>
                                </div>
                              </div>
                            )}

                            {!trainingSessionReported && event.custom_fields.auto_create_records && (
                              <div className="sm:col-span-2">
                                <div className="flex items-center rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-500/30 dark:bg-blue-500/10">
                                  <Zap className="mr-2 h-5 w-5 text-blue-600" aria-hidden="true" />
                                  <span className="text-sm font-medium text-blue-800 dark:text-blue-400">
                                    Credited to members&apos; training records when attendance is finalized
                                  </span>
                                </div>
                              </div>
                            )}
                          </>
                        )}

                        {/* Generic custom fields (excludes training-specific keys) */}
                        {Object.entries(event.custom_fields)
                          .filter(([key]) => !HIDDEN_CUSTOM_FIELD_KEYS.has(key))
                          .map(([key, value]) => (
                            <div key={key}>
                              <p className="text-theme-text-secondary text-sm font-medium">
                                {key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                              </p>
                              <p className="text-theme-text-primary text-sm">{String(value)}</p>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* Whether the session counts against this member is the server's
                      answer; the card renders nothing when it does not. */}
                  {isTrainingEvent && (
                    <AttendanceWaiverCard
                      eventId={event.id}
                      eventTitle={event.title}
                      timezone={tz}
                      reloadKey={waiverReloadKey}
                      onEligibility={setWaiverEligibility}
                    />
                  )}
                  {event.event_type === EventTypeEnum.BUSINESS_MEETING && (
                    <AttendanceWaiverCard
                      eventId={event.id}
                      eventTitle={event.title}
                      timezone={tz}
                      workflow={MEETING_WAIVER_WORKFLOW}
                      reloadKey={waiverReloadKey}
                      onEligibility={setWaiverEligibility}
                    />
                  )}

                  {attendancePetitionsOpen && <EventAttendancePetitionPrompt eventId={event.id} timezone={tz} />}

                  {attendancePetitionsOpen && canReviewAttendancePetitions && (
                    <EventAttendancePetitionsCard
                      eventId={event.id}
                      defaultCheckIn={event.actual_start_time ?? event.start_datetime}
                      defaultCheckOut={event.actual_end_time ?? event.end_datetime}
                      attendanceFinalized={isAttendanceFinalized}
                      timezone={tz}
                      onApproved={() => {
                        void fetchAttendees();
                        if (canManageAttendance) {
                          void fetchRSVPs();
                          void fetchStats();
                        }
                      }}
                    />
                  )}

                  {/* The training details the credit is filed under, and the approval
                      it waits on. With no session it says what the credit falls back
                      to, to those who can change that or approve it. */}
                  {isTrainingEvent && trainingOn && (
                    <TrainingSessionLinkageCard
                      eventId={event.id}
                      eventTitle={event.title}
                      canManage={canManage}
                      canApprove={canApproveTraining}
                      attendanceFinalized={isAttendanceFinalized}
                      refreshKey={trainingRefreshKey}
                      onSessionChange={setTrainingSession}
                      customFields={event.custom_fields}
                    />
                  )}

                  {/* Attachments. Shown empty to someone who manages events, who
                      can attach the first file from here. */}
                  {((event.attachments?.length ?? 0) > 0 || (canManage && !atStation)) && (
                    <FoldedCard
                      title="Attachments"
                      summary="None yet"
                      actionLabel="Attach file"
                      startFolded={(event.attachments?.length ?? 0) === 0}
                    >
                      <EventAttachmentsList
                        attachments={event.attachments ?? []}
                        eventId={event.id}
                        getAttachmentDownloadUrl={(eid, aid) => eventService.getAttachmentDownloadUrl(eid, aid)}
                        onUpload={canManage && !atStation ? handleAttachmentUpload : undefined}
                        onDelete={canManage && !atStation ? handleAttachmentDelete : undefined}
                      />
                    </FoldedCard>
                  )}

                  {/* Linked Elections */}
                  {linkedElections.length > 0 && (
                    <div className="card p-6">
                      <h2 className="text-theme-text-primary mb-4 text-lg font-medium">Linked Elections</h2>
                      <div className="space-y-3">
                        {linkedElections.map((election) => (
                          <Link
                            key={election.id}
                            to={`/elections/${election.id}`}
                            className="border-theme-surface-border hover:bg-theme-surface-hover flex items-center justify-between rounded-lg border p-3 transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-theme-text-primary truncate text-sm font-medium">{election.title}</p>
                              <p className="text-theme-text-muted mt-0.5 text-xs">
                                {electionTypeLabel(election.election_type)}
                                {election.positions && election.positions.length > 0
                                  ? ` · ${election.positions.join(', ')}`
                                  : ''}
                              </p>
                            </div>
                            <span
                              className={`ml-3 inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ${getStatusBadgeClass(election.status)}`}
                            >
                              {getStatusLabel(election.status)}
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* User's RSVP Status */}
                  {event.user_rsvp_status && (
                    <div className="card p-6">
                      <h2 className="text-theme-text-primary mb-4 text-lg font-medium">Your RSVP</h2>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <RSVPStatusBadge status={event.user_rsvp_status} />
                        {crewSeat && (
                          <span className="text-theme-text-secondary text-sm">
                            On the crew: {crewSeat}. To change your answer, give up the seat under Apparatus &amp; Crew.
                          </span>
                        )}
                        {canRSVP && (
                          <button
                            onClick={rsvpForm.openModal}
                            className="touch:min-h-11 text-sm text-red-700 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
                          >
                            Change RSVP
                          </button>
                        )}
                        {canChangeGuests && (
                          <button
                            onClick={rsvpForm.openModal}
                            className="touch:min-h-11 text-sm text-red-700 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
                          >
                            Change guests
                          </button>
                        )}
                      </div>
                      {event.user_rsvp_status === RSVPStatusEnum.WAITLISTED &&
                        (event.user_waitlist_held_for_guests ? (
                          <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
                            This event no longer takes guests, so your party keeps its place on the waitlist but
                            won&apos;t be moved up. Remove your guests from your response to be next in turn.
                          </p>
                        ) : event.user_waitlist_exceeds_capacity ? (
                          /* Promotion passes this party over, so promising them a
                             spot would be a promise the server will never keep.
                             Arises when an organizer lowers the cap below a party
                             that had already queued. */
                          <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
                            Your party is larger than this event can hold, so it can&apos;t move off the waitlist.
                            Reduce your guest count or contact the event organizer.
                          </p>
                        ) : (
                          <p className="mt-3 text-sm text-purple-600 dark:text-purple-400">
                            {/* The position is what the member actually wants to know.
                                It is 1-based over responded_at, the same order the
                                server promotes in, so "you're next" means it. */}
                            {event.user_waitlist_position != null
                              ? `You're #${event.user_waitlist_position} of ${event.waitlist_count ?? event.user_waitlist_position} on the waitlist. `
                              : "You're on the waitlist. "}
                            You&apos;ll be automatically moved to &ldquo;Going&rdquo; if a spot opens up.
                          </p>
                        ))}
                      {rsvpCountdown && (
                        <div className={`mt-3 flex items-center gap-1.5 text-sm ${rsvpCountdown.color}`}>
                          <Clock className="h-4 w-4" />
                          <span>{rsvpCountdown.text}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* The member-facing counterpart. Managers are excluded rather
                      than shown both: EventRSVPSection above is strictly richer, and
                      two rosters on one page reads as a bug. The card is hidden
                      entirely when the API returned nothing, which is also what a
                      403 looks like — a member who may not see the list is not told
                      there is a list. */}
                  {!canManageAttendance && !attendeesFailed && attendees.length > 0 && (
                    <EventAttendeesCard
                      attendees={attendees}
                      loading={attendeesLoading}
                      goingCount={event.going_count ?? undefined}
                    />
                  )}
                </>
              ),
            },
            {
              id: 'attendance',
              label: attendanceTabLabel,
              content: (
                <>
                  {/* RSVPs List & RSVP Activity (for whoever runs attendance) */}
                  {canManageAttendance && (
                    <EventRSVPSection
                      rsvps={rsvps}
                      rsvpHistory={rsvpHistory}
                      timezone={tz}
                      removeConfirmUserId={removeConfirmUserId}
                      onSetRemoveConfirmUserId={setRemoveConfirmUserId}
                      onCheckIn={(userId) => {
                        void handleCheckIn(userId);
                      }}
                      onOpenOverrideModal={override.openModal}
                      onRemoveAttendee={(userId) => {
                        void handleRemoveAttendee(userId);
                      }}
                      onPrintRoster={printRoster}
                      onExportCSV={() => void exportAttendanceCSV()}
                      attendanceFinalized={isAttendanceFinalized}
                      canCorrectTimes={canCorrectAttendanceTimes}
                      readOnlyUserId={readOnlyAttendeeId}
                      checkingInUserIds={checkingInUserIds}
                      asksDietary={event.ask_dietary_restrictions}
                    />
                  )}
                  {canManage && eventId && (
                    <EventCardTapsCard
                      eventId={eventId}
                      tz={tz}
                      cardsEnabled={isIntegrationConnected(NFC_ID_CARDS_INTEGRATION)}
                    />
                  )}
                </>
              ),
            },
            {
              id: 'staffing',
              label: 'Staffing & outreach',
              content: (
                <>
                  {/* Pipeline meeting stages can also link prospects to ordinary
                      business events, so this is intentionally not type-gated. */}
                  <EventProspectsCard
                    eventId={event.id}
                    createsProspects={event.guest_check_in_creates_prospect ?? false}
                  />

                  {/* The seats on an apparatus night (Santamobile, a parade). Renders
                      nothing on an ordinary event; asked only of someone who could
                      take or assign a seat. */}
                  {(checkPermission('apparatus_events.signup') || checkPermission('apparatus_events.manage')) && (
                    <EventApparatusCrewCard
                      eventId={event.id}
                      timezone={tz}
                      onMySeatChange={() => void refreshAfterSeatChange()}
                    />
                  )}
                  {/* Volunteers for an outreach event: its own signup sheet, or the
                      request's when it was scheduled from one. */}
                  {event.can_staff_event ? (
                    <EventStaffingCard eventId={event.id} isPast={isPastEvent} isDraft={Boolean(event.is_draft)} />
                  ) : (
                    event.volunteer_signup && <EventVolunteerSignupCard eventId={event.id} isPast={isPastEvent} />
                  )}

                  {/* Community risk reduction done at this outreach event. */}
                  {event.can_record_crr && (
                    <EventCrrActivitiesCard
                      eventId={event.id}
                      eventTitle={event.title}
                      eventStartsAt={event.start_datetime}
                      timezone={tz}
                    />
                  )}

                  {/* The headcount for an outreach event nobody signed in at.
                      Merged rather than replaced: the save answers with a plain
                      event, which lacks the detail-only fields this page shows. */}
                  {event.can_record_guest_headcount && (
                    <FoldedCard
                      title="Guest headcount"
                      summary="Not recorded"
                      actionLabel="Record headcount"
                      startFolded={event.guest_headcount == null}
                    >
                      <EventGuestHeadcountCard
                        event={event}
                        onSaved={(updated) =>
                          setEvent((prev) =>
                            prev ? { ...prev, guest_headcount: updated.guest_headcount ?? null } : prev
                          )
                        }
                      />
                    </FoldedCard>
                  )}

                  {/* What happened, on the same rule as the headcount: an outreach
                      event that has started, for someone with events.manage. */}
                  {event.can_record_guest_headcount && (
                    <FoldedCard
                      title="How it went"
                      summary="Not written up"
                      actionLabel="Write it up"
                      startFolded={!hasOutreachCloseout}
                    >
                      <EventOutreachCloseoutCard
                        event={event}
                        onSaved={(updated) =>
                          setEvent((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  outreach_outcome_note: updated.outreach_outcome_note ?? null,
                                  outreach_apparatus_ids: updated.outreach_apparatus_ids ?? null,
                                  outreach_materials: updated.outreach_materials ?? null,
                                  outreach_photos: updated.outreach_photos ?? null,
                                }
                              : prev
                          )
                        }
                      />
                    </FoldedCard>
                  )}
                  {/* Guests are listed apart from member attendance and never
                      counted in it (W23-2). */}
                  <EventGuestsCard
                    eventId={event.id}
                    canManage={canManage}
                    allowsGuestCheckIn={event.allow_guest_check_in ?? false}
                    addsGuestsToPipeline={event.guest_check_in_creates_prospect ?? false}
                  />

                  {/* The code visitors scan to sign themselves in, for an event held
                      where there is no room kiosk. Renders only for events.manage,
                      and only while guest check-in is on. A cancelled event refuses
                      every guest sign-in, so it offers no code to put up. */}
                  {!event.is_cancelled && (
                    <GuestCheckInQRCard
                      eventId={event.id}
                      eventName={event.title}
                      allowGuestCheckIn={event.allow_guest_check_in ?? false}
                      isDraft={event.is_draft ?? false}
                      showFullPageLink
                    />
                  )}
                </>
              ),
            },
            {
              id: 'messages',
              label: 'Messages',
              content: (
                <>
                  {/* Notifications Panel (for managers) */}
                  {/* Still offered once attendance is closed, for the notices
                      that follow an event: End Event closes attendance in the
                      same step, and a missed-event notice is refused before
                      the event has ended. Not at a shared station, where the
                      next person could write to everybody in this member's name. */}
                  {canManage && !atStation && !event.is_cancelled && (
                    <EventNotificationPanel
                      attendanceClosed={isAttendanceFinalized}
                      notificationType={notifications.notificationType}
                      onNotificationTypeChange={notifications.setNotificationType}
                      notificationTarget={notifications.notificationTarget}
                      onNotificationTargetChange={notifications.setNotificationTarget}
                      notificationMessage={notifications.notificationMessage}
                      onNotificationMessageChange={notifications.setNotificationMessage}
                      sendingNotification={notifications.sendingNotification}
                      showNotifyConfirm={notifications.showNotifyConfirm}
                      onShowNotifyConfirm={notifications.setShowNotifyConfirm}
                      onSendNotification={() => void notifications.handleSendNotification(isAttendanceFinalized)}
                      lastNotification={notifications.lastNotification}
                      timezone={tz}
                    />
                  )}
                </>
              ),
            },
          ]}
        />

        {rsvpForm.showRSVPModal && (
          <EventRSVPModal
            event={event}
            crewSeat={crewSeat}
            rsvpStatus={rsvpForm.rsvpStatus}
            onRsvpStatusChange={rsvpForm.setRsvpStatus}
            guestCount={rsvpForm.guestCount}
            onGuestCountChange={rsvpForm.setGuestCount}
            rsvpNotes={rsvpForm.rsvpNotes}
            onRsvpNotesChange={rsvpForm.setRsvpNotes}
            excuse={rsvpForm.excuse}
            rsvpDietaryRestrictions={rsvpForm.rsvpDietaryRestrictions}
            onRsvpDietaryRestrictionsChange={rsvpForm.setRsvpDietaryRestrictions}
            rsvpAccessibilityNeeds={rsvpForm.rsvpAccessibilityNeeds}
            onRsvpAccessibilityNeedsChange={rsvpForm.setRsvpAccessibilityNeeds}
            rsvpApplyToSeries={rsvpForm.rsvpApplyToSeries}
            onRsvpApplyToSeriesChange={rsvpForm.setRsvpApplyToSeries}
            submitting={rsvpForm.submitting}
            submitError={rsvpForm.submitError}
            onSubmit={(e) => {
              void rsvpForm.handleSubmit(e);
            }}
            onClose={rsvpForm.closeModal}
          />
        )}

        {showCancelModal && (
          <EventCancelModal
            submitting={submitting}
            submitError={submitError}
            onSubmit={(payload) => {
              void handleCancelEvent(payload);
            }}
            onClose={() => {
              setShowCancelModal(false);
              setSubmitError(null);
            }}
          />
        )}

        {showPostponeModal && (
          <EventPostponeModal
            currentStart={event.start_datetime}
            currentEnd={event.end_datetime}
            timezone={tz}
            checkedInCount={rsvps.filter((r) => r.checked_in).length}
            submitting={submitting}
            submitError={submitError}
            onSubmit={(payload) => {
              void handlePostponeEvent(payload);
            }}
            onClose={() => {
              setShowPostponeModal(false);
              setSubmitError(null);
            }}
          />
        )}

        {showCancelSeriesModal && (
          <EventCancelSeriesModal
            submitting={submitting}
            submitError={submitError}
            onSubmit={(payload) => {
              void handleCancelSeries(payload);
            }}
            onClose={() => {
              setShowCancelSeriesModal(false);
              setSubmitError(null);
            }}
          />
        )}

        {showTransferModal && (
          <EventTransferModal
            eventId={event.id}
            isRecurring={Boolean(event.is_recurring)}
            currentOrganizerId={event.organizer_id ?? null}
            currentAlternateId={event.alternate_organizer_id ?? null}
            onClose={() => setShowTransferModal(false)}
            onTransferred={() => {
              setShowTransferModal(false);
              void fetchEvent();
            }}
          />
        )}

        {showCheckInModal && (
          <EventCheckInModal
            eligibleMembers={eligibleMembers}
            organizerName={event.organizer_name ?? event.created_by_name ?? null}
            rsvps={rsvps}
            memberSearch={memberSearch}
            onMemberSearchChange={setMemberSearch}
            bulkAddLoading={bulkAddLoading}
            onBulkAddAllEligible={() => {
              void handleBulkAddAllEligible();
            }}
            onCheckIn={(userId) => {
              void handleCheckIn(userId);
              void fetchEligibleMembers();
            }}
            checkingInUserIds={checkingInUserIds}
            onClose={() => setShowCheckInModal(false)}
            timezone={tz}
            {...(checkInClosed && !creditWaits && !isAttendanceFinalized && !event.is_cancelled && eventId
              ? {
                  lateEntry: (
                    <EventLateAttendeeForm
                      eventId={eventId}
                      members={eligibleMembers}
                      eventStart={event.actual_start_time ?? event.start_datetime}
                      eventEnd={event.actual_end_time ?? event.end_datetime}
                      timezone={tz}
                      onRecorded={() => {
                        void fetchRSVPs();
                        void fetchStats();
                        void fetchEligibleMembers();
                      }}
                    />
                  ),
                }
              : {})}
          />
        )}

        {showRecordTimesModal && (
          <EventRecordTimesModal
            actualStartTime={actualStartTime}
            onActualStartTimeChange={setActualStartTime}
            actualEndTime={actualEndTime}
            onActualEndTimeChange={setActualEndTime}
            currentActualStartTime={event?.actual_start_time}
            currentActualEndTime={event?.actual_end_time}
            submitting={submitting}
            submitError={submitError}
            onSubmit={(e) => {
              void handleRecordTimes(e);
            }}
            onClose={() => {
              setShowRecordTimesModal(false);
              setSubmitError(null);
            }}
            timezone={tz}
          />
        )}

        {override.showOverrideModal && override.editingRsvp && (
          <EventOverrideAttendanceModal
            editingRsvp={override.editingRsvp}
            organizerName={event.organizer_name ?? event.created_by_name ?? null}
            overrideCheckIn={override.overrideCheckIn}
            onOverrideCheckInChange={override.setOverrideCheckIn}
            overrideCheckOut={override.overrideCheckOut}
            onOverrideCheckOutChange={override.setOverrideCheckOut}
            suggestedCheckOut={override.suggestedCheckOut}
            submitting={override.submitting}
            submitError={override.submitError}
            onSubmit={(e) => {
              void override.handleSubmit(e);
            }}
            onClose={override.closeModal}
          />
        )}

        {showEndEventConfirm && (
          <EventEndConfirmModal
            eventTitle={event.title}
            submitting={submitting}
            onConfirm={() => {
              void handleEndEvent();
            }}
            onClose={() => setShowEndEventConfirm(false)}
          />
        )}

        {showDeleteConfirm && (
          <EventDeleteConfirmModal
            eventTitle={event.title}
            isRecurring={!!(event.is_recurring || event.recurrence_parent_id)}
            submitting={submitting}
            onConfirm={(scope) => {
              void handleDeleteEvent(scope);
            }}
            onClose={() => setShowDeleteConfirm(false)}
          />
        )}

        {showTemplateModal && (
          <EventSaveTemplateModal
            templateName={templateName}
            onTemplateNameChange={setTemplateName}
            templateDescription={templateDescription}
            onTemplateDescriptionChange={setTemplateDescription}
            submitting={submitting}
            onSubmit={(e) => {
              e.preventDefault();
              const name = templateName.trim();
              if (!name || !event) return;
              void (async () => {
                try {
                  setSubmitting(true);
                  setSubmitError(null);
                  const templateData: import('../types/event').EventTemplateCreate = {
                    name,
                    event_type: event.event_type,
                    requires_rsvp: event.requires_rsvp,
                    is_mandatory: event.is_mandatory,
                    allow_guests: event.allow_guests,
                    ask_dietary_restrictions: event.ask_dietary_restrictions,
                    require_checkout: event.require_checkout || false,
                    allow_guest_check_in: event.allow_guest_check_in ?? false,
                    guest_check_in_creates_prospect: event.guest_check_in_creates_prospect ?? false,
                    send_reminders: event.send_reminders,
                    reminder_target: event.reminder_target,
                    reminder_schedule: event.reminder_schedule,
                  };
                  const descTrimmed = templateDescription.trim();
                  if (descTrimmed) templateData.description = descTrimmed;
                  if (event.title) templateData.default_title = event.title;
                  if (event.description) templateData.default_description = event.description;
                  if (event.location_id) templateData.default_location_id = event.location_id;
                  if (event.location) templateData.default_location = event.location;
                  if (event.location_details) templateData.default_location_details = event.location_details;
                  if (event.custom_category) templateData.custom_category = event.custom_category;
                  if (event.is_mandatory && event.mandatory_membership_types?.length)
                    templateData.mandatory_membership_types = event.mandatory_membership_types;
                  if (event.allowed_rsvp_statuses?.length)
                    templateData.allowed_rsvp_statuses = event.allowed_rsvp_statuses;
                  if (event.max_attendees) templateData.max_attendees = event.max_attendees;
                  // Carried so a template made from a roster-published event
                  // does not quietly revert to the org default. Assigned
                  // unconditionally: null is the inherit state, not an absence.
                  templateData.attendee_visibility = event.attendee_visibility ?? null;
                  // A restricted meeting's template keeps who it is for and
                  // how members attend. Positions only: members added to or
                  // left out of this date belong to it, not to the template.
                  if (event.is_restricted) {
                    templateData.is_restricted = true;
                    templateData.audience_position_ids = [...(event.audience_position_ids ?? [])];
                  }
                  if (event.attendance_mode) templateData.attendance_mode = event.attendance_mode;
                  if (event.attendance_mode !== 'in_person' && event.virtual_meeting_url)
                    templateData.virtual_meeting_url = event.virtual_meeting_url;
                  if (event.check_in_window_type) templateData.check_in_window_type = event.check_in_window_type;
                  if (event.check_in_minutes_before != null)
                    templateData.check_in_minutes_before = event.check_in_minutes_before;
                  if (event.check_in_minutes_after != null)
                    templateData.check_in_minutes_after = event.check_in_minutes_after;
                  // The event's own length, so an event made from the
                  // template does not fall back to an hour.
                  const durationMinutes = eventDurationMinutes(event.start_datetime, event.end_datetime);
                  if (durationMinutes) templateData.default_duration_minutes = durationMinutes;
                  // An outreach template carries the event's signup sheet
                  // (owner request 2026-12-11). Read here rather than from
                  // the staffing card, which may not have been opened; a
                  // failed read refuses the save rather than dropping the
                  // roles behind "Template saved".
                  if (event.can_staff_event) {
                    // With the roles goes how early their volunteers arrive,
                    // so an event made from the template asks for the same
                    // setup time and not none.
                    if (setupMinutes(event.volunteer_setup_minutes) > 0) {
                      templateData.default_volunteer_setup_minutes = setupMinutes(event.volunteer_setup_minutes);
                    }
                    try {
                      const [staffing, vocabulary] = await Promise.all([
                        eventService.getStaffing(event.id),
                        eventRequestService.getStaffingVocabulary(),
                      ]);
                      const roles = templateStaffingRoles(staffing, vocabulary.roles);
                      if (roles.length > 0) templateData.staffing_roles = roles;
                    } catch {
                      toast.error(
                        "Could not read this event's volunteer signup sheet, so the template was not saved. Try again."
                      );
                      return;
                    }
                  }
                  // A Training template carries the session's training
                  // details (owner decision 2026-11-20). The linkage card
                  // reports no session while it loads or after a failed
                  // load, so the session is fetched here rather than the
                  // template saved without them; a failed fetch refuses the
                  // save rather than dropping them behind "Template saved".
                  // fromSession reads a library session's hours as typed, so
                  // the template keeps the exact figure.
                  // Only a switch known to be off skips the details: while module
                  // settings load, the read is still attempted and a failure
                  // refuses the save.
                  if ((modulesLoading || isModuleOn('training')) && event.event_type === EventTypeEnum.TRAINING) {
                    let session = trainingSession;
                    if (!session) {
                      try {
                        session = await trainingSessionService.getSessionByEvent(event.id);
                      } catch {
                        toast.error(
                          "Could not read this event's training details, so the template was not saved. Try again."
                        );
                        return;
                      }
                    }
                    if (session) templateData.training_details = toTemplateTrainingDetails(fromSession(session, event));
                  }
                  await eventService.createTemplate(templateData);
                  setShowTemplateModal(false);
                  toast.success('Template saved');
                } catch (err) {
                  toast.error(getErrorDetail(err) || 'Failed to save template');
                } finally {
                  setSubmitting(false);
                }
              })();
            }}
            onClose={() => setShowTemplateModal(false)}
          />
        )}

        <PromptDialog
          isOpen={showReopenPrompt}
          onClose={() => setShowReopenPrompt(false)}
          onSubmit={(reason) => void handleReopenAttendance(reason)}
          title="Reopen attendance?"
          message={
            isTrainingEvent
              ? 'Attendance and the training details become editable again, then the event can be finalized a second time. Re-finalizing updates the training records already written rather than adding to them. An approval still waiting on a training officer has its link expired; finalizing again issues a new one.'
              : 'Attendance becomes editable again and the event can be corrected, then finalized a second time. Re-finalizing updates the hours already credited rather than adding to them.'
          }
          label="Reason"
          placeholder="e.g. Two members were left off the roster"
          multiline
          minLength={4}
          hint="Recorded on the audit trail alongside your name."
          confirmLabel="Reopen for corrections"
          cancelLabel="Leave it closed"
          confirmVariant="warning"
          loading={reopeningAttendance}
        />
      </div>
    </div>
  );
};

/**
 * The page as the router renders it: a fresh instance for each event. Moving
 * from one event to another (a series' next occurrence, the back button)
 * otherwise reuses the page, which kept the previous event's roster, stats
 * and forms and showed whichever event's response arrived last under the new
 * address, where every action targets the new event (EV2-53).
 */
export const EventDetailRoute: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  return <EventDetailPage key={id} />;
};
