/**
 * The event form's state, derived values, effects, validation and payload
 * builders, apart from its markup. `EventForm` renders the sections under
 * `./sections` against this model; a second form composes the same sections
 * against the same model rather than re-implementing any of it.
 *
 * Hook order here is the order the form has always called them in, so ids
 * from `useId` and the order effects run in are unchanged by the split.
 */

import { useEffect, useId, useState, useMemo, useRef } from 'react';
import type { FormEvent } from 'react';
import type {
  EventCreate,
  RecurringEventCreate,
  RecurrencePattern,
  EventType,
  EventCategoryConfig,
  RSVPStatus,
  EventAttachment,
  OutreachRole,
  StaffingRoleNeed,
} from '../../types/event';
import { eventRequestService, eventService, locationsService } from '../../services/api';
import { configuredRoleNeeds, sheetPayload } from '../../utils/outreachRoles';
import { EventType as EventTypeEnum, isCurrentMember } from '../../constants/enums';
import type { Location } from '../../services/api';
import { getErrorMessage } from '../../utils/errorHandling';
import { useTimezone } from '../../hooks/useTimezone';
import { useAuthStore } from '../../stores/authStore';
import { formatForDateTimeInput, localToUTC } from '../../utils/dateFormatting';
import { useOrganizerOptions } from '../../hooks/useOrganizerOptions';
import { useAudiencePositions } from '../../hooks/useAudiencePositions';
import { mapServerFieldErrors } from '../../utils/serverFieldErrors';
import { asArray } from '../../utils/asArray';
import { buildingNotInName } from '../../utils/locationLabel';
import {
  DEFAULT_FORM_DATA,
  DEFAULT_MEMBERSHIP_TYPES,
  EVENT_FIELDS,
  EVENT_FIELD_IDS,
  EVENT_TYPES,
  type EventField,
} from './eventFormConstants';
import type { EventFormModelOptions, MandatoryScope } from './eventFormTypes';

const CUSTOM_DAYS_REQUIRED = 'Select at least one day for custom recurrence.';

/** A datetime-local value as a count of milliseconds on the wall clock, for arithmetic no clock change bends. */
const wallClockMs = (local: string): number => new Date(localToUTC(local, 'UTC')).getTime();

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;

/**
 * A moved deadline as the datetime-local value the form holds, given where it
 * and the start fall on the wall clock.
 *
 * Wall-clock arithmetic can land in the hour the clocks skip. The pickers
 * would show that time and the save would store another, so it is resolved
 * here the way the server resolves a postponed event's deadline
 * (rsvp_deadline_at in event_service): read on the offset from before the
 * change, and never later than the start it was not later than before.
 */
const deadlineOnTheClock = (deadlineWallMs: number, startWallMs: number, startLocal: string, tz: string): string => {
  const local = formatForDateTimeInput(new Date(deadlineWallMs), 'UTC');
  if (formatForDateTimeInput(localToUTC(local, tz), tz) === local) return local;
  // Three hours earlier is clear of any clock change's gap, so it has the old offset.
  const before = formatForDateTimeInput(new Date(deadlineWallMs - THREE_HOURS_MS), 'UTC');
  const instant = new Date(localToUTC(before, tz)).getTime() + THREE_HOURS_MS;
  const start = new Date(localToUTC(startLocal, tz)).getTime();
  return formatForDateTimeInput(new Date(deadlineWallMs <= startWallMs ? Math.min(instant, start) : instant), tz);
};

const START_DATE_FIRST = 'Set a start date first';

export const useEventFormModel = ({
  initialData,
  onSubmit,
  onSubmitRecurring,
  initialRecurrence,
  userEvents,
  editingEventId,
  showOrganizerPickers,
  attendanceLocked,
  eventTypeLocked,
}: EventFormModelOptions) => {
  const tz = useTimezone();
  const currentUserId = useAuthStore((state) => state.user?.id);
  const organizerOptions = useOrganizerOptions(showOrganizerPickers);
  // Only an event manager changes who a restricted event is for; anyone else
  // saving the form leaves its restriction and audience as stored.
  const canChangeAudience = useAuthStore((state) => state.checkPermission('events.manage'));
  const [organizerId, setOrganizerId] = useState('');
  const [alternateId, setAlternateId] = useState('');

  // Convert any ISO date strings from the API into datetime-local format
  // in the user's timezone so the inputs display correctly.
  const normalizedInitial = initialData
    ? {
        ...initialData,
        start_datetime: initialData.start_datetime
          ? formatForDateTimeInput(initialData.start_datetime, tz)
          : initialData.start_datetime,
        end_datetime: initialData.end_datetime
          ? formatForDateTimeInput(initialData.end_datetime, tz)
          : initialData.end_datetime,
        rsvp_deadline: initialData.rsvp_deadline
          ? formatForDateTimeInput(initialData.rsvp_deadline, tz)
          : initialData.rsvp_deadline,
      }
    : undefined;

  const [formData, setFormData] = useState<EventCreate>({
    ...DEFAULT_FORM_DATA,
    ...normalizedInitial,
  });
  // Announced (role="alert"): a refusal no field owns, read out on arrival
  // because nothing else would say it.
  const [error, setError] = useState<string | null>(null);
  // Shown beside it but not announced: the field refusals, each already read
  // out by its own field once focus reaches it (forms batch 17). Announcing
  // them as well made a screen reader say every one twice.
  const [errorSummary, setErrorSummary] = useState<string | null>(null);
  // Each refusal shown under the field it is about, with aria-invalid and the
  // message tied to the control (forms review F-3/F-4), rather than one banner
  // at the top of a long form.
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<EventField, string>>>({});
  const showFieldErrors = (
    errors: Partial<Record<EventField, string>>,
    unmatched: string[] = []
  ): EventField | undefined => {
    setFieldErrors(errors);
    // A summary at the top for whoever reads the form from there; the message
    // itself stays under its field. Announced only when no field takes focus
    // to read it out.
    const messages = Object.values(errors);
    const summary =
      messages.length === 0
        ? ''
        : messages.length === 1
          ? (messages[0] ?? '')
          : `Fix the ${messages.length} fields marked below.`;
    const first = (Object.keys(EVENT_FIELD_IDS) as EventField[]).find((field) => errors[field]);
    setErrorSummary(first ? summary || null : null);
    setError([first ? '' : summary, ...unmatched].filter(Boolean).join(' ') || null);
    if (first) {
      // The "Other" location box and the fallback box share the field.
      const id = first === 'location' && locations.length === 0 ? 'location-text-fallback' : EVENT_FIELD_IDS[first];
      window.setTimeout(() => document.getElementById(id)?.focus(), 0);
    }
    return first;
  };
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationMode, setLocationMode] = useState<'select' | 'other'>(initialData?.location ? 'other' : 'select');
  const [visibleTypes, setVisibleTypes] = useState<EventType[]>(EVENT_TYPES);
  // Whether the guest switches currently hold values this form chose for a
  // recruitment event rather than values the coordinator set. Only auto-applied
  // values may be withdrawn again when the type changes away — a coordinator
  // who deliberately opened an open house to guests keeps it open.
  const [guestDefaultsAuto, setGuestDefaultsAuto] = useState(false);
  const [guestSwitchesTouched, setGuestSwitchesTouched] = useState(false);
  const [customCategories, setCustomCategories] = useState<EventCategoryConfig[]>([]);
  const [visibleCustomCategories, setVisibleCustomCategories] = useState<string[]>([]);
  const [membershipTypes, setMembershipTypes] = useState(DEFAULT_MEMBERSHIP_TYPES);
  // Whether membershipTypes is the department's own list rather than the
  // built-in fallback, which does not match every department's tiers.
  const [membershipTypesLoaded, setMembershipTypesLoaded] = useState(false);
  const [isRecurring, setIsRecurring] = useState(initialRecurrence?.is_recurring || false);
  const [recurrencePattern, setRecurrencePattern] = useState<RecurrencePattern>(
    initialRecurrence?.recurrence_pattern || 'weekly'
  );
  const [recurrenceEndDate, setRecurrenceEndDate] = useState(initialRecurrence?.recurrence_end_date || '');
  const [isRolling, setIsRolling] = useState(initialRecurrence?.rolling_recurrence || false);
  const [recurrenceCustomDays, setRecurrenceCustomDays] = useState<number[]>(
    initialRecurrence?.recurrence_custom_days || []
  );
  const [recurrenceWeekday, setRecurrenceWeekday] = useState(initialRecurrence?.recurrence_weekday ?? 0);
  const [recurrenceWeekOrdinal, setRecurrenceWeekOrdinal] = useState(initialRecurrence?.recurrence_week_ordinal ?? 1);
  const [recurrenceMonth, setRecurrenceMonth] = useState(initialRecurrence?.recurrence_month ?? 1);
  const [recurrenceExceptions, setRecurrenceExceptions] = useState<string[]>(
    initialRecurrence?.recurrence_exceptions || []
  );
  const [newExceptionDate, setNewExceptionDate] = useState('');
  // "Mandatory for": every member, or only the ticked member types. Kept apart
  // from the ticks so choosing All members and back does not lose them. The
  // backend reads a mandatory event with no member types as every member, and
  // course-cohort classes, among others, are stored that way, so one loaded
  // like that opens on All members rather than on an empty list it refuses.
  const [mandatoryScope, setMandatoryScopeState] = useState<MandatoryScope>(
    initialData?.is_mandatory && !initialData.mandatory_membership_types?.length ? 'all' : 'some'
  );
  const checkInLeadTimeEdited = useRef(initialData?.check_in_minutes_before !== undefined);
  const lockNoticeId = useId();
  const scheduleLockHintId = useId();
  const checkInLockHintId = useId();
  const typeLockHintId = useId();
  const reminderAudienceEdited = useRef(initialData?.reminder_target !== undefined);

  // Existing attachments from initialData (shown when editing)
  const existingAttachments: EventAttachment[] = initialData?.attachments || [];

  // Ref for the description textarea (used by formatting toolbar)
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  /**
   * Insert markdown syntax around the current selection in the description textarea,
   * or insert a template at the cursor position.
   */
  const insertMarkdown = (syntax: 'bold' | 'italic' | 'list' | 'link') => {
    const textarea = descriptionRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const value = textarea.value;
    const selected = value.slice(start, end);

    let insertion: string;
    let cursorOffset: number;

    switch (syntax) {
      case 'bold':
        insertion = `**${selected || 'bold text'}**`;
        cursorOffset = selected ? insertion.length : 2;
        break;
      case 'italic':
        insertion = `*${selected || 'italic text'}*`;
        cursorOffset = selected ? insertion.length : 1;
        break;
      case 'list':
        insertion = `\n- ${selected || 'list item'}`;
        cursorOffset = selected ? insertion.length : 3;
        break;
      case 'link':
        if (selected) {
          insertion = `[${selected}](url)`;
          cursorOffset = insertion.length - 4; // position cursor inside (url)
        } else {
          insertion = '[link text](url)';
          cursorOffset = 1; // position cursor after [
        }
        break;
    }

    const newValue = value.slice(0, start) + insertion + value.slice(end);
    update({ description: newValue });

    // Restore focus and cursor position after React re-renders
    requestAnimationFrame(() => {
      textarea.focus();
      const pos = start + cursorOffset;
      textarea.setSelectionRange(pos, pos);
    });
  };

  // Conflict detection: check if the selected time range overlaps with another upcoming event.
  // Form values are datetime-local strings in the org's timezone; userEvents have UTC ISO strings.
  // Convert form values to UTC before comparing.
  const conflicts = useMemo(() => {
    if (!userEvents || !formData.start_datetime || !formData.end_datetime) return [];
    const startUTC = localToUTC(formData.start_datetime, tz);
    const endUTC = localToUTC(formData.end_datetime, tz);
    const startA = new Date(startUTC).getTime();
    const endA = new Date(endUTC).getTime();
    if (isNaN(startA) || isNaN(endA) || endA <= startA) return [];
    return userEvents.filter((evt) => {
      if (editingEventId && evt.id === editingEventId) return false;
      const startB = new Date(evt.start_datetime).getTime();
      const endB = new Date(evt.end_datetime).getTime();
      return startA < endB && endA > startB;
    });
  }, [userEvents, formData.start_datetime, formData.end_datetime, editingEventId, tz]);

  useEffect(() => {
    void loadLocations();
    eventService
      .getVisibleEventTypesWithCategories()
      .then((data) => {
        // A body that is not this shape (a captive portal's HTML page) gets
        // the same fallback as a failed request — every type shown — rather
        // than replacing the default with undefined and crashing the form.
        if (Array.isArray(data?.visible_event_types)) setVisibleTypes(data.visible_event_types);
        setCustomCategories(asArray(data?.custom_event_categories ?? []));
        setVisibleCustomCategories(asArray(data?.visible_custom_categories ?? []));
        if (Array.isArray(data?.membership_types) && data.membership_types.length) {
          setMembershipTypes(data.membership_types);
          setMembershipTypesLoaded(true);
        }
      })
      .catch(() => {
        /* fall back to showing all types */
      });
  }, []);

  // What a signup sheet can ask for, and on which event types. The roles are
  // used only when creating: an existing event's sheet is opened and changed
  // on its own page. The types also say whether the volunteer setup time is
  // offered, which an edit changes too. Without it the form offers neither
  // and sends neither.
  const [outreachRoles, setOutreachRoles] = useState<OutreachRole[]>([]);
  const [staffableTypes, setStaffableTypes] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    const loadVocabulary = async () => {
      try {
        const vocabulary = await eventRequestService.getStaffingVocabulary();
        if (cancelled) return;
        setOutreachRoles(asArray<OutreachRole>(vocabulary.roles));
        setStaffableTypes(asArray<string>(vocabulary.staffableEventTypes));
      } catch {
        /* the sheet can still be opened from the event's page */
      }
    };
    void loadVocabulary();
    return () => {
      cancelled = true;
    };
  }, []);
  const staffingLoaded = outreachRoles.length > 0;
  // A new event of a type that can open a sheet. A recurring series opens
  // none: each occurrence's sheet is opened from its own page.
  // A restricted event takes no signup sheet: the sheet's shift is on the
  // schedule every member sees, and the server refuses it.
  const canPlanStaffing =
    !editingEventId && staffingLoaded && staffableTypes.includes(formData.event_type) && !formData.is_restricted;
  // Loaded once the event is first restricted, and only for whoever may change it.
  const audienceShown = canChangeAudience && Boolean(formData.is_restricted);
  const audiencePositions = useAudiencePositions(audienceShown);
  const audienceMembers = useOrganizerOptions(audienceShown, isCurrentMember);
  const isVirtual = formData.attendance_mode === 'virtual';
  const offersMeetingLink = formData.attendance_mode === 'virtual' || formData.attendance_mode === 'hybrid';
  const seriesSkipsStaffing = Boolean(isRecurring && onSubmitRecurring);
  // The volunteer setup time (owner decision, 2026-12-17): on a new event or
  // an existing one, of a type that can have a signup sheet. Not on a series
  // being created, which opens no sheets and stores no setup time.
  const canSetVolunteerSetup = staffableTypes.includes(formData.event_type) && !seriesSkipsStaffing;
  const plannedRoles = configuredRoleNeeds(formData.staffing_roles, outreachRoles);
  // Roles a template carried that the department has since removed.
  const droppedPlannedRoles = staffingLoaded ? (formData.staffing_roles?.length ?? 0) - plannedRoles.length : 0;
  const setPlannedRoles = (needs: StaffingRoleNeed[]) => update({ staffing_roles: needs });

  const loadLocations = async () => {
    try {
      const data = await locationsService.getLocations({ is_active: true });
      setLocations(data);
      if (data.length === 0) {
        setLocationMode('other');
      }
    } catch {
      // Non-critical — fall back to free-text
      setLocationMode('other');
    }
  };

  const update = (partial: Partial<EventCreate>) => {
    setFormData((prev) => ({ ...prev, ...partial }));
    if (Object.keys(partial).some((key) => key in fieldErrors)) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(partial)) delete next[key as EventField];
        return next;
      });
    }
  };

  // Keep the standard one-hour window unless another meeting runs directly
  // into it. In that case the lead is capped at the actual gap (up to a
  // 15-minute shortened standard) so check-in can never open while the
  // earlier meeting is still in progress — a back-to-back meeting yields 0.
  useEffect(() => {
    if (checkInLeadTimeEdited.current || !formData.start_datetime) return;
    const start = new Date(localToUTC(formData.start_datetime, tz)).getTime();
    // Smallest gap (ms) to a business meeting ending within the hour before
    // this event starts; null when there is no such meeting.
    let precedingGapMs: number | null = null;
    for (const event of userEvents || []) {
      if (event.id === editingEventId) continue;
      if (event.event_type && event.event_type !== EventTypeEnum.BUSINESS_MEETING) continue;
      const end = new Date(event.end_datetime).getTime();
      if (end <= start && end > start - 60 * 60 * 1000) {
        const gap = start - end;
        if (precedingGapMs === null || gap < precedingGapMs) precedingGapMs = gap;
      }
    }
    const standardLeadTime =
      precedingGapMs === null ? 60 : Math.min(15, Math.max(0, Math.floor(precedingGapMs / 60000)));
    setFormData((prev) =>
      prev.check_in_minutes_before === standardLeadTime ? prev : { ...prev, check_in_minutes_before: standardLeadTime }
    );
  }, [editingEventId, formData.start_datetime, tz, userEvents]);

  /**
   * Recruitment events exist to feed the prospective-members pipeline, and the
   * only route there is guest sign-in, so a new one arrives with both switches
   * on rather than making the coordinator find them in Check-In further down.
   *
   * Three limits keep that from becoming a setting nobody chose. It applies
   * only when creating: flipping kiosk behaviour on an event that already
   * exists would change what a printed QR code does, mid-season, invisibly. It
   * stops as soon as the coordinator touches either switch. And it withdraws
   * only what it applied — retyping a recruitment night as social clears the
   * defaults this function set, never a choice somebody made by hand. The
   * prompt beside the picker states the resulting behaviour either way, so
   * nothing here happens silently.
   */
  const handleEventTypeChange = (nextType: EventType) => {
    const changes: Partial<EventCreate> = { event_type: nextType };
    // Templates prefill initialData too; only an event ID means edit mode.
    const isCreating = !editingEventId;

    if (isCreating && !guestSwitchesTouched) {
      if (nextType === EventTypeEnum.RECRUITMENT) {
        changes.allow_guest_check_in = true;
        changes.guest_check_in_creates_prospect = true;
        setGuestDefaultsAuto(true);
      } else if (guestDefaultsAuto) {
        changes.allow_guest_check_in = false;
        changes.guest_check_in_creates_prospect = false;
        setGuestDefaultsAuto(false);
      }
    }
    update(changes);
  };

  /** Any hand-set guest value is the coordinator's, and outranks the default. */
  const updateGuestSwitches = (partial: Partial<EventCreate>) => {
    setGuestSwitchesTouched(true);
    setGuestDefaultsAuto(false);
    update(partial);
  };

  const handleStartDateChange = (startDate: string) => {
    if (startDate) setError((shown) => (shown === START_DATE_FIRST ? null : shown));
    const changes: Partial<EventCreate> = { start_datetime: startDate };
    if (!formData.end_datetime && startDate) {
      // Auto-set end date to 2 hours later if not already set
      const startUtc = localToUTC(startDate, tz);
      const end = new Date(new Date(startUtc).getTime() + 2 * 60 * 60 * 1000);
      changes.end_datetime = formatForDateTimeInput(end, tz);
    } else if (formData.start_datetime && formData.end_datetime && startDate) {
      // Moving the start carries the end with it, keeping the event's length.
      // Left behind, the end stayed on the old day — before a start moved
      // later, which a template's pre-filled times made the usual case
      // (workflow review W21).
      const shiftMs =
        new Date(localToUTC(startDate, tz)).getTime() - new Date(localToUTC(formData.start_datetime, tz)).getTime();
      const end = new Date(new Date(localToUTC(formData.end_datetime, tz)).getTime() + shiftMs);
      changes.end_datetime = formatForDateTimeInput(end, tz);
    }
    if (formData.start_datetime && formData.rsvp_deadline && startDate) {
      // The deadline keeps its place ahead of the start, as it does when an
      // event is postponed or a series is moved (rsvp_deadline_after_move in
      // event_service). Left behind, RSVPs for an event moved a month out
      // closed a month early, on a field further down the form than the one
      // changed. Measured on the wall clock, which the server's rule uses: "two
      // days before at 5 PM" stays at 5 PM across a clock change.
      const moved = wallClockMs(formData.rsvp_deadline) + wallClockMs(startDate) - wallClockMs(formData.start_datetime);
      if (!Number.isNaN(moved)) {
        changes.rsvp_deadline = deadlineOnTheClock(moved, wallClockMs(startDate), startDate, tz);
      }
    }
    update(changes);
  };

  const setDuration = (hours: number) => {
    if (!formData.start_datetime) {
      setError(START_DATE_FIRST);
      return;
    }
    const startUtc = localToUTC(formData.start_datetime, tz);
    const end = new Date(new Date(startUtc).getTime() + hours * 60 * 60 * 1000);
    update({ end_datetime: formatForDateTimeInput(end, tz) });
  };

  const toggleRecurrenceCustomDay = (day: number) => {
    setRecurrenceCustomDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
    setFieldErrors(({ recurrence_custom_days: _cleared, ...rest }) => rest);
  };

  // Only the custom pattern draws Days of the Week, so its refusal goes with it
  // rather than staying in the banner with nothing on screen to fix.
  const handleRecurrencePatternChange = (pattern: RecurrencePattern) => {
    setRecurrencePattern(pattern);
    setFieldErrors(({ recurrence_custom_days: _cleared, ...rest }) => rest);
  };

  const handleRecurrenceEndDateChange = (value: string) => {
    setRecurrenceEndDate(value);
    setFieldErrors(({ recurrence_end_date: _cleared, ...rest }) => rest);
  };

  const toggleRsvpStatus = (status: RSVPStatus, checked: boolean) => {
    const statuses = formData.allowed_rsvp_statuses || [];
    if (checked) {
      update({ allowed_rsvp_statuses: [...statuses, status] });
    } else {
      const left = statuses.filter((s) => s !== status);
      // An event with no answers is one nobody can answer, and the server
      // reads an empty list as its default pair.
      if (left.length > 0) update({ allowed_rsvp_statuses: left });
    }
  };

  // Unless the reminder audience was chosen by hand, it follows the mandatory
  // switch: everyone is reminded of a mandatory event, sign-ups otherwise.
  // `scopeOnTick` is where "Mandatory for" opens: each form says which.
  const handleMandatoryChange = (isMandatory: boolean, scopeOnTick: MandatoryScope = 'some') => {
    if (isMandatory) setMandatoryScopeState(scopeOnTick);
    update({
      is_mandatory: isMandatory,
      mandatory_membership_types: isMandatory ? formData.mandatory_membership_types : undefined,
      ...(!reminderAudienceEdited.current
        ? { reminder_target: isMandatory ? 'all' : 'going', send_reminders: true }
        : {}),
    });
  };

  const handleCheckInMinutesBeforeChange = (value: string) => {
    checkInLeadTimeEdited.current = true;
    update({ check_in_minutes_before: parseInt(value) || 0 });
  };

  const handleReminderTargetChange = (target: 'going' | 'all' | 'none') => {
    reminderAudienceEdited.current = true;
    update({ send_reminders: target !== 'none', reminder_target: target });
  };

  // Whether the officer has set "Mandatory for" by hand, in either form. Held
  // here, with the model, rather than in the training form's pre-fill, so it
  // survives the hand-off between the two forms and a remount of either: a
  // choice made on the single-page form is still the officer's on Settings.
  const mandatoryForEdited = useRef(false);

  /** Mandatory for, changed by the officer: a pre-fill no longer replaces it. */
  const setMandatoryScope = (scope: MandatoryScope) => {
    mandatoryForEdited.current = true;
    suggestMandatoryScope(scope);
  };
  /** Mandatory for, changed on the officer's behalf (a pre-fill): it stays theirs to change. */
  const suggestMandatoryScope = (scope: MandatoryScope) => {
    setMandatoryScopeState(scope);
    if (fieldErrors.mandatory_membership_types) {
      setFieldErrors(({ mandatory_membership_types: _cleared, ...rest }) => rest);
    }
  };
  /** Mandatory for every member: an explicit choice, saved as no member types. */
  const mandatoryForEveryone = Boolean(formData.is_mandatory) && mandatoryScope === 'all';
  // A saved type the department has since removed or renamed would otherwise
  // be required by the server while no box shows it, with no way to untick it.
  // Drawn from what was saved as well as what is ticked, so unticking one keeps
  // its box (and keyboard focus) and it can be ticked again.
  const unlistedMandatoryTypes = [
    ...new Set([...(initialData?.mandatory_membership_types ?? []), ...(formData.mandatory_membership_types ?? [])]),
  ].filter((saved) => !membershipTypes.some((listed) => listed.value === saved));
  // The same for a category the department no longer lists: it would read as
  // None, or with no categories listed at all, show no control while the save
  // still carries it. Drawn from what was saved too, so choosing None keeps
  // the option there to choose again.
  const unlistedCategories = [...new Set([initialData?.custom_category, formData.custom_category])].filter(
    (saved): saved is string => Boolean(saved) && !customCategories.some((listed) => listed.value === saved)
  );

  const toggleMandatoryMembershipType = (membershipType: string, checked: boolean) => {
    mandatoryForEdited.current = true;
    const selected = formData.mandatory_membership_types || [];
    update({
      mandatory_membership_types: checked
        ? [...selected, membershipType]
        : selected.filter((type) => type !== membershipType),
    });
  };

  const handleLocationSelect = (value: string) => {
    if (value === '__other__') {
      setLocationMode('other');
      update({ location_id: undefined, location: '' });
    } else if (value === '') {
      setLocationMode('select');
      update({ location_id: undefined, location: undefined });
    } else {
      setLocationMode('select');
      update({ location_id: value, location: undefined });
    }
  };

  const selectedLocation = locations.find((l) => l.id === formData.location_id);

  // A facility room's Location name includes its full containment path and
  // facility (for example, "Storage — Office — Station 1"). That context is
  // useful when an organization has multiple facilities, but is redundant and
  // harder to scan when every facility-backed location belongs to one building.
  const hasSingleFacility = useMemo(
    () => new Set(locations.map((location) => location.facility_id).filter(Boolean)).size === 1,
    [locations]
  );

  const formatLocationAddress = (loc: Location) => {
    const parts: string[] = [];
    if (loc.address) parts.push(loc.address);
    if (loc.city) parts.push(loc.city);
    if (loc.state && loc.zip) {
      parts.push(`${loc.state} ${loc.zip}`);
    } else if (loc.state) {
      parts.push(loc.state);
    }
    return parts.join(', ');
  };

  /**
   * A location's name for a list or a summary. `address` says how its street
   * address follows: after a dash (the Events form's picker), after a comma
   * (the training form's Review), or not at all (the training form's picker,
   * whose preview card under the select already shows it).
   */
  const formatLocationLabel = (loc: Location, address: 'dash' | 'comma' | 'none' = 'dash') => {
    const roomName = hasSingleFacility && loc.facility_room_id ? loc.name.split(' — ', 1)[0] : loc.name;
    if (hasSingleFacility && loc.facility_room_id) return roomName;
    const parts = [roomName];
    const building = buildingNotInName(loc.name, loc.building);
    if (building) parts.push(`(${building})`);
    const name = parts.join(' ');
    const addr = [loc.address, loc.city].filter(Boolean).join(', ');
    if (!addr || address === 'none') return name;
    return address === 'comma' ? `${name}, ${addr}` : `${name} — ${addr}`;
  };

  // Mirrors EventCreate.validate_dates on the backend, which is the only place
  // it applies: EventUpdate and RecurringEventCreate accept an RSVP event with
  // no deadline (a single fixed deadline has no meaning across a series).
  const rsvpDeadlineRequired = formData.requires_rsvp && !editingEventId && !(isRecurring && onSubmitRecurring);

  /**
   * Every field check, collected so all of them show at once and focus goes to
   * the first; the form is noValidate, so these replace the browser's bubbles
   * (forms review F-3). Reports rather than shows: the caller decides when.
   */
  const validate = (): Partial<Record<EventField, string>> => {
    const invalid: Partial<Record<EventField, string>> = {};
    if (!formData.title.trim()) invalid.title = 'Enter a title for the event.';
    if (!formData.start_datetime) invalid.start_datetime = 'Choose when the event starts.';
    if (!formData.end_datetime) invalid.end_datetime = 'Choose when the event ends.';
    // Not on a finalized event: its times are locked, left out of the save and
    // validated by the server as stored, and the minute-precision pair the
    // pickers show can read as zero length across the hour clocks fall back —
    // an error the user would have no enabled control left to clear.
    else if (
      !attendanceLocked &&
      formData.start_datetime &&
      new Date(formData.end_datetime) <= new Date(formData.start_datetime)
    ) {
      invalid.end_datetime = 'End must be after the start.';
    }

    if (rsvpDeadlineRequired && !formData.rsvp_deadline) {
      invalid.rsvp_deadline = 'Set an RSVP deadline, or turn off Require RSVP.';
    } else if (formData.requires_rsvp && formData.rsvp_deadline) {
      if (new Date(formData.rsvp_deadline) >= new Date(formData.start_datetime)) {
        invalid.rsvp_deadline = 'The RSVP deadline must be before the event starts.';
      }
    }
    if (isRecurring && onSubmitRecurring && !isRolling && !recurrenceEndDate) {
      invalid.recurrence_end_date = 'Choose the date the series ends.';
    }
    if (isRecurring && onSubmitRecurring && recurrencePattern === 'custom' && recurrenceCustomDays.length === 0) {
      invalid.recurrence_custom_days = CUSTOM_DAYS_REQUIRED;
    }
    // "Only these member types" with none ticked. Saved as is, the server
    // would read the empty list as every member, which is All members' job.
    if (formData.is_mandatory && mandatoryScope === 'some' && !formData.mandatory_membership_types?.length) {
      invalid.mandatory_membership_types = 'Select at least one member type, or choose All members.';
    }
    const link = formData.virtual_meeting_url?.trim() || '';
    if (offersMeetingLink && link && !/^https:\/\/\S+$/i.test(link)) {
      invalid.virtual_meeting_url = 'Enter the meeting link as a full https:// address.';
    }
    return invalid;
  };

  /**
   * The cleaned-up, UTC-converted single-event payload the form would save.
   * Assumes `validate()` has passed. Carries no `training_details`: the
   * training-event form adds its own to the result.
   */
  const buildSinglePayload = (): EventCreate => {
    // Clean up data before submit
    const submitData = { ...formData };

    // Left on "Me (default)", the key is omitted and the API makes the
    // creator the organizer.
    if (showOrganizerPickers) {
      submitData.organizer_id = organizerId || undefined;
      submitData.alternate_organizer_id = alternateId || undefined;
    }

    // Only the training-event form sends training details, from its own state.
    delete submitData.training_details;

    // The signup sheet, only where the form offered one, and only the roles
    // the department still has: the server refuses the rest.
    if (canPlanStaffing && plannedRoles.length > 0) {
      submitData.staffing_roles = sheetPayload(plannedRoles);
    } else {
      delete submitData.staffing_roles;
    }

    // The volunteer setup time, only where the form offered it. Not offered
    // (another type, or the types never loaded), the key is left out, which
    // an edit reads as "leave alone". Offered and set to none, an edit sends
    // null so a stored setup time is cleared (pitfall #1).
    if (!canSetVolunteerSetup) {
      delete submitData.volunteer_setup_minutes;
    } else if (!submitData.volunteer_setup_minutes) {
      submitData.volunteer_setup_minutes = editingEventId ? null : undefined;
    }

    // Attachments are added and removed on the event page, never here: the
    // form only lists them. Sending back the list it loaded overwrote any file
    // another officer attached or removed while the form was open.
    if (editingEventId) delete submitData.attachments;

    // Likewise the custom fields, which no input here changes (EV2-41). The
    // training step removes old copies of its settings from them, and adds
    // them back to its own save when it does.
    if (editingEventId) delete submitData.custom_fields;

    // What a blank or inapplicable field becomes. A create omits it; an edit
    // sends null, because the update path reads an omitted key as "leave
    // alone" and the old value came back behind a success toast (CLAUDE.md
    // pitfall #1). Only an event ID means edit mode: templates prefill too.
    const cleared = editingEventId ? null : undefined;

    // A virtual meeting books no room (owner decision, 2026-12-19): the
    // server refuses one with a location, so the hidden fields go with it.
    if (submitData.attendance_mode === 'virtual') {
      submitData.location_id = cleared;
      submitData.location = cleared;
      submitData.location_details = cleared;
    } else if (locationMode === 'select') {
      submitData.location = cleared;
    } else {
      submitData.location_id = cleared;
    }

    // Only the deadline is cleared when a response is not required. Capacity,
    // guests and the allowed statuses all still apply, because an event that
    // does not *require* an RSVP still accepts voluntary ones — clearing them
    // here would silently uncap the event and revoke guests on every save.
    // A deadline is the one field that genuinely has no meaning without an
    // expectation to be late for.
    if (!submitData.requires_rsvp) {
      submitData.rsvp_deadline = cleared;
    }

    // Clear empty strings
    if (!submitData.description) submitData.description = cleared;
    if (!submitData.location_id) submitData.location_id = cleared;
    if (!submitData.location) submitData.location = cleared;
    if (!submitData.location_details) submitData.location_details = cleared;
    if (!submitData.rsvp_deadline) submitData.rsvp_deadline = cleared;
    if (!submitData.custom_category) submitData.custom_category = cleared;
    // The link only where the mode uses one; an in-person meeting keeps none.
    submitData.virtual_meeting_url =
      (submitData.attendance_mode !== 'in_person' && submitData.virtual_meeting_url?.trim()) || cleared;
    if (!canChangeAudience) {
      // Left out, an edit keeps the stored restriction and audience; the
      // server refuses a change from anyone without events.manage.
      delete submitData.is_restricted;
      delete submitData.minutes_publish_target;
      delete submitData.audience_position_ids;
      delete submitData.audience_added_member_ids;
      delete submitData.audience_removed_member_ids;
    } else if (!submitData.is_restricted) {
      // An open event has no audience. An edit sends empty lists so one
      // stored while it was restricted does not come back with the switch.
      const none = editingEventId ? [] : undefined;
      submitData.audience_position_ids = none;
      submitData.audience_added_member_ids = none;
      submitData.audience_removed_member_ids = none;
    } else {
      submitData.audience_position_ids = submitData.audience_position_ids ?? [];
      submitData.audience_added_member_ids = submitData.audience_added_member_ids ?? [];
      submitData.audience_removed_member_ids = submitData.audience_removed_member_ids ?? [];
    }
    // All members is no member types. An edit sends the empty list, which
    // clears types saved before; a create leaves the key out.
    if (mandatoryForEveryone) submitData.mandatory_membership_types = editingEventId ? [] : undefined;
    // Unticking Mandatory leaves the types undefined in form state, and an
    // omitted key is "leave alone" on an update: the old types survived on an
    // event no longer mandatory (pitfall #1). An edit sends the empty list.
    if (!submitData.is_mandatory) submitData.mandatory_membership_types = editingEventId ? [] : undefined;
    // An emptied capacity box is undefined in form state; it means unlimited.
    if (typeof submitData.max_attendees !== 'number' || Number.isNaN(submitData.max_attendees)) {
      submitData.max_attendees = cleared;
    }

    // Convert local datetime-local values to UTC before sending to backend
    submitData.start_datetime = localToUTC(submitData.start_datetime, tz);
    submitData.end_datetime = localToUTC(submitData.end_datetime, tz);
    if (submitData.rsvp_deadline) {
      submitData.rsvp_deadline = localToUTC(submitData.rsvp_deadline, tz);
    }

    return submitData;
  };

  /** The series payload built on a single-event one, or the refusal that stops it. */
  const buildRecurringPayload = (submitData: EventCreate): { recurring: RecurringEventCreate } | { error: string } => {
    // validate() refuses this under Days of the Week first; kept for a
    // caller that builds the series without validating.
    if (recurrencePattern === 'custom' && recurrenceCustomDays.length === 0) {
      return { error: CUSTOM_DAYS_REQUIRED };
    }
    const needsWeekday = recurrencePattern === 'monthly_weekday' || recurrencePattern === 'annually_weekday';
    // A series opens no signup sheets, so it is sent no roles.
    const { staffing_roles: _sheet, volunteer_setup_minutes: _setup, ...seriesData } = submitData;
    return {
      recurring: {
        ...seriesData,
        recurrence_pattern: recurrencePattern,
        recurrence_end_date: isRolling ? undefined : localToUTC(recurrenceEndDate + 'T23:59', tz),
        rolling_recurrence: isRolling || undefined,
        recurrence_custom_days: recurrencePattern === 'custom' ? recurrenceCustomDays : undefined,
        recurrence_weekday: needsWeekday ? recurrenceWeekday : undefined,
        recurrence_week_ordinal: needsWeekday ? recurrenceWeekOrdinal : undefined,
        recurrence_month: recurrencePattern === 'annually_weekday' ? recurrenceMonth : undefined,
        recurrence_exceptions: recurrenceExceptions.length > 0 ? recurrenceExceptions : undefined,
      },
    };
  };

  /**
   * Both halves together, for a form that submits for itself. `recurring`
   * defaults to what EventForm does: a series only when it was given an
   * onSubmitRecurring callback and recurrence is on.
   */
  const buildPayload = (
    options: { recurring?: boolean } = {}
  ): { single: EventCreate } | { recurring: RecurringEventCreate } | { error: string } => {
    const single = buildSinglePayload();
    const recurring = options.recurring ?? Boolean(isRecurring && onSubmitRecurring);
    return recurring ? buildRecurringPayload(single) : { single };
  };

  /** Show a refused save: a 422 under the fields it names, anything else in the banner. */
  const showSubmitError = (err: unknown): EventField | undefined => {
    const mapped = mapServerFieldErrors(err, EVENT_FIELDS);
    if (mapped && Object.keys(mapped.fieldErrors).length > 0) {
      return showFieldErrors(mapped.fieldErrors, mapped.unmatched);
    }
    setErrorSummary(null);
    setError(mapped?.unmatched.join(' ') || getErrorMessage(err, 'An error occurred'));
    return undefined;
  };

  /** Clear the banner and every field error, as a fresh submit does. */
  const clearErrors = () => {
    setError(null);
    setErrorSummary(null);
    setFieldErrors({});
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearErrors();

    const invalid = validate();
    if (Object.keys(invalid).length > 0) {
      showFieldErrors(invalid);
      return;
    }

    // The single-event half is built before the try and the series half
    // inside it, exactly where the original handleSubmit built them.
    const submitData = buildSinglePayload();
    try {
      if (isRecurring && onSubmitRecurring) {
        const recurring = buildRecurringPayload(submitData);
        if ('error' in recurring) {
          setError(recurring.error);
          return;
        }
        await onSubmitRecurring(recurring.recurring);
      } else {
        await onSubmit(submitData);
      }
    } catch (err: unknown) {
      showSubmitError(err);
    }
  };

  // Not `update`: the checkbox has always written a whole new object from this
  // render's formData rather than a functional update, and is_draft is never a
  // field error, so update's clearing would have nothing to clear. Routing it
  // through update would change the write's form for no gain.
  const setIsDraft = (isDraft: boolean) => {
    setFormData({ ...formData, is_draft: isDraft });
  };

  return {
    // Host options the sections read
    initialRecurrence,
    editingEventId,
    showOrganizerPickers,
    attendanceLocked,
    eventTypeLocked,
    // Environment
    tz,
    currentUserId,
    organizerOptions,
    // Restricted audience and how members attend
    canChangeAudience,
    audienceShown,
    audiencePositions,
    audienceMembers,
    isVirtual,
    offersMeetingLink,
    // Volunteer signup sheet (new outreach events)
    outreachRoles,
    canPlanStaffing,
    canSetVolunteerSetup,
    seriesSkipsStaffing,
    plannedRoles,
    droppedPlannedRoles,
    setPlannedRoles,
    // Form values
    formData,
    setIsDraft,
    update,
    error,
    errorSummary,
    fieldErrors,
    organizerId,
    setOrganizerId,
    alternateId,
    setAlternateId,
    mandatoryScope,
    setMandatoryScope,
    suggestMandatoryScope,
    mandatoryForEdited,
    // Reference data
    locations,
    locationMode,
    visibleTypes,
    customCategories,
    visibleCustomCategories,
    membershipTypes,
    membershipTypesLoaded,
    existingAttachments,
    // Recurrence
    isRecurring,
    setIsRecurring,
    recurrencePattern,
    setRecurrencePattern,
    handleRecurrencePatternChange,
    recurrenceEndDate,
    handleRecurrenceEndDateChange,
    isRolling,
    setIsRolling,
    recurrenceCustomDays,
    setRecurrenceCustomDays,
    toggleRecurrenceCustomDay,
    recurrenceWeekday,
    setRecurrenceWeekday,
    recurrenceWeekOrdinal,
    setRecurrenceWeekOrdinal,
    recurrenceMonth,
    setRecurrenceMonth,
    recurrenceExceptions,
    setRecurrenceExceptions,
    newExceptionDate,
    setNewExceptionDate,
    // Ids tying the lock notices to the controls they explain
    lockNoticeId,
    scheduleLockHintId,
    checkInLockHintId,
    typeLockHintId,
    // Description toolbar
    descriptionRef,
    insertMarkdown,
    // Derived values
    conflicts,
    mandatoryForEveryone,
    unlistedMandatoryTypes,
    unlistedCategories,
    selectedLocation,
    rsvpDeadlineRequired,
    formatLocationAddress,
    formatLocationLabel,
    // Handlers
    handleEventTypeChange,
    updateGuestSwitches,
    handleStartDateChange,
    setDuration,
    toggleRsvpStatus,
    handleMandatoryChange,
    handleCheckInMinutesBeforeChange,
    handleReminderTargetChange,
    toggleMandatoryMembershipType,
    handleLocationSelect,
    // Submission, in the order handleSubmit runs them; a second form can run
    // the same checks, show their results, build the same payload and show a
    // refused save without a FormEvent.
    validate,
    showFieldErrors,
    // For a form that places and focuses errors itself, across steps.
    setFieldErrors,
    showFormError: setError,
    showFormErrorSummary: setErrorSummary,
    clearErrors,
    buildSinglePayload,
    buildRecurringPayload,
    buildPayload,
    showSubmitError,
    handleSubmit,
  };
};

export type EventFormModel = ReturnType<typeof useEventFormModel>;
