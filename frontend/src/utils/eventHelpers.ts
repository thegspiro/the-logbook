/**
 * Event Helper Utilities
 *
 * Centralized helper functions for event-related operations
 * including type labels, status colors, and badge styling.
 */

import type { EventListItem, RSVPStatus } from '../types/event';
import {
  EVENT_MANDATORY_RSVP_WINDOW_DAYS,
  EVENT_RELATIVE_LABEL_WINDOW_MS,
  EVENT_RSVP_DEADLINE_SOON_MS,
} from '../constants/config';
import { RSVPStatus as RSVPStatusEnum } from '../constants/enums';
import { formatDateCustom, formatTime, toLocalDateString } from './dateFormatting';
import { refuseFileAtStation } from './stationFiles';

/**
 * Get human-readable label for event type
 */
export const getEventTypeLabel = (type: string): string => {
  const labels: Record<string, string> = {
    business_meeting: 'Business Meeting',
    public_education: 'Public Education',
    training: 'Training',
    social: 'Social',
    fundraiser: 'Fundraiser',
    ceremony: 'Ceremony',
    recruitment: 'Recruitment',
    other: 'Other',
  };
  return labels[type] || type;
};

/**
 * What an event is called: its own category's name where it has one, else its
 * type's. An event in a department category is stored under a base type
 * (usually Other), which is not what anyone picked. A category since removed
 * from settings has no name to show, so the type stands in.
 */
export const getEventKindLabel = (
  event: { event_type: string; custom_category?: string | null | undefined },
  categoryLabels: Record<string, string>
): string => (event.custom_category && categoryLabels[event.custom_category]) || getEventTypeLabel(event.event_type);

/**
 * The answers an event accepts. None stored means the default pair, as the
 * server reads it (`allowed_rsvp_statuses or DEFAULT_ALLOWED_RSVP_STATUSES`),
 * and an empty list is none stored: every option can have been unticked.
 */
export const acceptedRsvpStatuses = (event: {
  allowed_rsvp_statuses?: RSVPStatus[] | null | undefined;
}): RSVPStatus[] => (event.allowed_rsvp_statuses?.length ? event.allowed_rsvp_statuses : ['going', 'not_going']);

/**
 * Get Tailwind CSS classes for event type badge
 */
export const getEventTypeBadgeColor = (type: string): string => {
  const colors: Record<string, string> = {
    business_meeting: 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-400',
    public_education: 'bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-400',
    training: 'bg-purple-100 text-purple-800 dark:bg-purple-500/20 dark:text-purple-400',
    social: 'bg-pink-100 text-pink-800 dark:bg-pink-500/20 dark:text-pink-400',
    fundraiser: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400',
    ceremony: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-400',
    recruitment: 'bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-400',
    other: 'bg-gray-100 text-gray-800 dark:bg-gray-500/20 dark:text-gray-300',
  };
  return colors[type] || 'bg-gray-100 text-gray-800 dark:bg-gray-500/20 dark:text-gray-300';
};

/**
 * Get human-readable label for RSVP status
 */
export const getRSVPStatusLabel = (status: RSVPStatus): string => {
  const labels: Record<RSVPStatus, string> = {
    going: 'Going',
    not_going: 'Not Going',
    maybe: 'Maybe',
    waitlisted: 'Waitlisted',
  };
  return labels[status];
};

/**
 * Get Tailwind CSS classes for RSVP status badge
 */
export const getRSVPStatusColor = (status: RSVPStatus): string => {
  const colors: Record<RSVPStatus, string> = {
    going: 'bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-400',
    not_going: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-400',
    maybe: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400',
    waitlisted: 'bg-purple-100 text-purple-800 dark:bg-purple-500/20 dark:text-purple-300',
  };
  return colors[status];
};

/**
 * Get progress bar color based on completion percentage
 */
export const getProgressBarColor = (percentage: number): string => {
  if (percentage >= 75) return 'bg-green-500';
  if (percentage >= 50) return 'bg-blue-500';
  if (percentage >= 25) return 'bg-yellow-500';
  return 'bg-red-500';
};

/**
 * Generate an ICS (iCalendar) file content string for an event.
 */
export function generateICSContent(event: {
  title: string;
  description?: string | null;
  location?: string | null;
  // A location chosen from the department's list. The free-text `location`
  // is empty for those, and callers pass the event as they hold it.
  location_name?: string | null | undefined;
  start_datetime: string;
  end_datetime: string;
  id: string;
}): string {
  const formatICSDate = (dateStr: string): string => {
    const d = new Date(dateStr);
    return d
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
  };

  const escapeICS = (str: string): string => {
    return str.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  };

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The Logbook//Events//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `DTSTART:${formatICSDate(event.start_datetime)}`,
    `DTEND:${formatICSDate(event.end_datetime)}`,
    `SUMMARY:${escapeICS(event.title)}`,
    `UID:${event.id}@thelogbook`,
    // Required by RFC 5545; some calendars refuse an event without it.
    `DTSTAMP:${formatICSDate(new Date().toISOString())}`,
  ];

  if (event.description) {
    lines.push(`DESCRIPTION:${escapeICS(event.description)}`);
  }
  const location = event.location_name || event.location;
  if (location) {
    lines.push(`LOCATION:${escapeICS(location)}`);
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

/**
 * Trigger a download of an ICS file for the given event.
 */
export function downloadICSFile(event: {
  title: string;
  description?: string | null;
  location?: string | null;
  // A location chosen from the department's list. The free-text `location`
  // is empty for those, and callers pass the event as they hold it.
  location_name?: string | null | undefined;
  start_datetime: string;
  end_datetime: string;
  id: string;
}): void {
  if (refuseFileAtStation()) return;
  const content = generateICSContent(event);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${event.title.replace(/[^a-zA-Z0-9]/g, '_')}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * How much an event is asking of the member right now.
 *
 * One derived value drives the card's left accent, its status strip, its
 * footer actions and whether it appears in the "Needs You" band — so the band
 * and the card it points at can never disagree about an event's state.
 */
export type EventUrgency =
  | 'live' // event underway and check-in is open
  | 'check_in_open' // check-in is open outside the event's scheduled time
  | 'action' // needs an RSVP that has not been given
  | 'confirmed' // going
  | 'waitlisted'
  | 'declined' // not going
  | 'missed' // mandatory, over, and no attendance recorded
  | 'routine';

/** The states the band surfaces; the rest resolve on the card alone. */
export const URGENT_EVENT_STATES: readonly EventUrgency[] = ['live', 'check_in_open', 'action', 'missed'];

export const isUrgentEventState = (urgency: EventUrgency): boolean => URGENT_EVENT_STATES.includes(urgency);

/**
 * Whether an unanswered RSVP is close enough to its deadline to be urgent.
 *
 * A deadline already past is not urgent — nothing the member does now clears
 * it, and a row that cannot be cleared is exactly what the band promises not
 * to show.
 */
const isRsvpDeadlineSoon = (event: EventListItem, nowMs: number): boolean => {
  if (!event.rsvp_deadline) return false;
  const deadline = Date.parse(event.rsvp_deadline);
  if (Number.isNaN(deadline)) return false;
  return deadline > nowMs && deadline - nowMs <= EVENT_RSVP_DEADLINE_SOON_MS;
};

/**
 * Whether a mandatory event starts close enough that an unanswered RSVP is due.
 *
 * Without this, one recurring mandatory series filled the band with every
 * occurrence for the year ahead. An unparseable start is treated as inside the
 * window, so a malformed payload cannot silently drop a required response.
 */
const isWithinMandatoryRsvpWindow = (event: EventListItem, nowMs: number, windowDays: number): boolean => {
  const startsAt = Date.parse(event.start_datetime);
  if (Number.isNaN(startsAt)) return true;
  return startsAt - nowMs <= windowDays * 24 * 60 * 60 * 1000;
};

/**
 * Whether the API will refuse a member's RSVP on time grounds alone.
 *
 * Mirrors the two time checks in `EventService.create_or_update_rsvp`: the
 * event has ended (`end_datetime`), or its `rsvp_deadline` has passed. Screens
 * use it to withhold RSVP controls, because a button that can only produce a
 * 400 is worse than an absent one. An unparseable date is treated as open so
 * the server, not a malformed payload, makes the call.
 */
export function isRsvpClosed(
  event: Pick<EventListItem, 'end_datetime' | 'rsvp_deadline'>,
  now: Date = new Date()
): boolean {
  const nowMs = now.getTime();
  const endsAt = Date.parse(event.end_datetime);
  if (!Number.isNaN(endsAt) && endsAt < nowMs) return true;
  if (!event.rsvp_deadline) return false;
  const deadline = Date.parse(event.rsvp_deadline);
  return !Number.isNaN(deadline) && deadline <= nowMs;
}

/**
 * Classify an event by what it needs from the current member.
 *
 * Precedence is fixed: live/check-in open -> missed -> action -> waitlisted -> confirmed ->
 * declined -> routine. Cancelled and draft events short-circuit to `routine`:
 * a cancelled event has nothing to answer, and a draft is a manager's
 * unpublished working copy that must never nag anyone.
 */
export function getEventUrgency(
  event: EventListItem,
  now: Date = new Date(),
  mandatoryRsvpWindowDays: number = EVENT_MANDATORY_RSVP_WINDOW_DAYS
): EventUrgency {
  const nowMs = now.getTime();

  if (event.is_cancelled || event.is_draft) return 'routine';
  // On leave that day: nothing to answer and nothing missed (owner decision
  // 2026-12-01). The member may still RSVP; nothing nags them to. One who has
  // answered keeps the states any attendee gets, bar `missed`.
  const onLeave = Boolean(event.user_on_leave);
  if (onLeave && !event.user_rsvp_status) return 'routine';

  const opensAt = event.check_in_opens_at ? Date.parse(event.check_in_opens_at) : NaN;
  const closesAt = event.check_in_closes_at ? Date.parse(event.check_in_closes_at) : NaN;
  const endsAt = Date.parse(event.end_datetime);
  if (nowMs >= opensAt && nowMs <= closesAt) {
    const startsAt = Date.parse(event.start_datetime);
    return nowMs >= startsAt && nowMs < endsAt ? 'live' : 'check_in_open';
  }

  // A private meeting seen from outside its audience (an events manager):
  // the API refuses any RSVP from them, so there is nothing to answer, and
  // a meeting they were never asked to is not one they missed.
  if (event.user_outside_audience) return 'routine';

  const hasEnded = !Number.isNaN(endsAt) && endsAt < nowMs;

  // `user_attended` is absent on responses from a backend that predates the
  // projection. Treating that as "no attendance recorded" would accuse every
  // member of missing every mandatory event, so an absent value means "not
  // known" and produces no `missed`.
  if (hasEnded && event.is_mandatory && event.user_attended === false && !onLeave) return 'missed';

  // Past its RSVP deadline the server refuses every answer, so there is
  // nothing left for the member to clear.
  if (!event.user_rsvp_status && !isRsvpClosed(event, now)) {
    // A deadline about to pass outranks the window: a mandatory event whose
    // RSVP closes in two days needs the answer now, however far off it starts.
    if (
      event.is_mandatory &&
      (isWithinMandatoryRsvpWindow(event, nowMs, mandatoryRsvpWindowDays) || isRsvpDeadlineSoon(event, nowMs))
    ) {
      return 'action';
    }
    if (event.requires_rsvp && isRsvpDeadlineSoon(event, nowMs)) return 'action';
  }

  switch (event.user_rsvp_status) {
    case 'waitlisted':
      return 'waitlisted';
    case 'going':
      return 'confirmed';
    case 'not_going':
      return 'declined';
    default:
      return 'routine';
  }
}

/**
 * Whether the roster is full, so a new RSVP would land on the waitlist.
 *
 * `going_count` counts confirmed attendance only, which is what
 * `max_attendees` caps — a waitlisted or declined RSVP does not consume a slot.
 */
/** Whether the event has no seats left.
 *
 * Measured in seats rather than members, because that is what `max_attendees`
 * caps: a member bringing two guests fills three places. Using `going_count`
 * here reported eight of ten on a full ten-seat event and offered a Going
 * button the server would only waitlist. Falls back to `going_count` for
 * payloads predating the aggregate. */
export function isRosterFull(event: EventListItem): boolean {
  if (!event.max_attendees || event.max_attendees <= 0) return false;
  return (event.occupied_seats ?? event.going_count ?? 0) >= event.max_attendees;
}

/** Format a span as "2h", "1h 30m" or "45m". Returns '' for a bad span. */
export function formatEventDuration(startIso: string, endIso: string): string {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return '';

  const totalMinutes = Math.round((end - start) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

/** The hour at which "Today" becomes "Tonight". */
const EVENING_STARTS_AT_HOUR = 17;

/**
 * "Tonight" / "Tomorrow" for an event inside the next 48 hours, else null.
 *
 * Compared by calendar day in the member's timezone rather than by elapsed
 * hours: an event at 9am tomorrow is "Tomorrow" whether it is 20 hours away or
 * 10, and "Tonight" must not attach to something 26 hours out that happens to
 * fall in the same rolling day.
 */
export function getRelativeDayLabel(startIso: string, now: Date = new Date(), timezone?: string): string | null {
  const start = Date.parse(startIso);
  if (Number.isNaN(start)) return null;

  const deltaMs = start - now.getTime();
  if (deltaMs < 0 || deltaMs > EVENT_RELATIVE_LABEL_WINDOW_MS) return null;

  const dayOf = (date: Date): string => toLocalDateString(date, timezone);
  const startDay = dayOf(new Date(start));
  const today = dayOf(now);

  if (startDay === today) {
    // Only the evening reads as "Tonight"; a 9am event today is just its time.
    //
    // `hourCycle: 'h23'` rather than `hour12: false`: the latter leaves the
    // cycle to the locale's default, and an ICU build that resolves it to h24
    // renders midnight as "24" — which clears the 17 threshold and labels a
    // 12am event "Tonight". Pinning the cycle makes the branch depend on the
    // rule rather than on which ICU the browser shipped.
    const hour = Number(formatDateCustom(new Date(start), { hour: 'numeric', hourCycle: 'h23' }, timezone));
    return Number.isNaN(hour) || hour < EVENING_STARTS_AT_HOUR ? 'Today' : 'Tonight';
  }

  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  if (startDay === dayOf(tomorrow)) return 'Tomorrow';

  return null;
}

/**
 * Join two formatted times, dropping the meridiem from the first when both
 * share it: "7:00 – 9:00 PM", not "7:00 PM – 9:00 PM".
 *
 * Not cosmetic. This row also carries the date and the duration, and on a
 * phone-width card the four redundant characters were the difference between
 * the row fitting and the end time being truncated away.
 */
const formatTimeSpan = (startTime: string, endTime: string): string => {
  if (!endTime || endTime === 'N/A') return startTime;

  const meridiem = /\s(AM|PM)$/i;
  const startMeridiem = meridiem.exec(startTime)?.[1];
  const endMeridiem = meridiem.exec(endTime)?.[1];
  const start =
    startMeridiem && endMeridiem && startMeridiem.toUpperCase() === endMeridiem.toUpperCase()
      ? startTime.replace(meridiem, '')
      : startTime;

  return `${start} – ${endTime}`;
};

/**
 * The card's time row: "Tue, Sep 1 · 7:00 – 9:00 PM · 2h", with the date
 * replaced by "Tonight" / "Tomorrow" when the event is imminent.
 */
export function formatEventTimeRange(
  event: Pick<EventListItem, 'start_datetime' | 'end_datetime'>,
  timezone?: string,
  now: Date = new Date()
): string {
  const dayLabel =
    getRelativeDayLabel(event.start_datetime, now, timezone) ??
    formatDateCustom(event.start_datetime, { weekday: 'short', month: 'short', day: 'numeric' }, timezone);

  const startTime = formatTime(event.start_datetime, timezone);
  const endTime = formatTime(event.end_datetime, timezone);
  const duration = formatEventDuration(event.start_datetime, event.end_datetime);

  const parts = [dayLabel, formatTimeSpan(startTime, endTime)];
  if (duration) parts.push(duration);
  return parts.join(' · ');
}

/**
 * Shown wherever a member's request is. A courtesy note and nothing more: it
 * asks, and neither binds the reader to anything nor promises the member
 * anything (owner decision 2026-12-03).
 */
export const SHARED_REQUEST_NOTE =
  'The member shared this to help you plan. Please keep it to the people who need it for this event.';

/**
 * The dietary and accessibility answers an RSVP still asks its hosts to plan
 * for, trimmed; blank where there is none.
 *
 * A member who declined keeps whatever they typed while they were going: the
 * form does not ask a declining member, so it never clears the old answer.
 * Nobody plans a meal for them, so the roster's counts, filter, row badge and
 * menu and the attendance export all leave it out (EV2-60).
 */
export function standingRequests(rsvp: {
  status: RSVPStatus;
  dietary_restrictions?: string | null | undefined;
  accessibility_needs?: string | null | undefined;
}): { dietary: string; accessibility: string } {
  if (rsvp.status === RSVPStatusEnum.NOT_GOING) return { dietary: '', accessibility: '' };
  return {
    dietary: rsvp.dietary_restrictions?.trim() || '',
    accessibility: rsvp.accessibility_needs?.trim() || '',
  };
}
