/**
 * Sentences the session-waiver screens share. Each one only words a figure
 * the backend computed (eligibility's cap counts, the request's decision log);
 * none of them decides anything (CLAUDE.md pitfall #29).
 */

import type {
  AttendanceWaiverActionEntry,
  AttendanceWaiverEligibility,
  AttendanceWaiverRequest,
} from '../types/attendanceWaiver';
import {
  AttendanceWaiverCapPeriod,
  AttendanceWaiverReasonText,
  AttendanceWaiverStatus,
  EventType,
} from '../constants/enums';
import { formatDateTime } from './dateFormatting';

/**
 * The event types a member can ask to be excused from: training sessions and
 * business meetings, one waiver workflow each. A decline from any other event
 * needs no note and opens no request (owner decisions, 2026-11-29 and
 * 2026-11-30).
 */
export const hasAttendanceWaivers = (eventType: string | undefined): boolean =>
  eventType === EventType.TRAINING || eventType === EventType.BUSINESS_MEETING;

/**
 * Whether answering Not going to this event needs a note (owner decision,
 * 2026-11-29). Read off the server's eligibility answer, never worked out
 * here: only a session the member may ask to be excused from, and only where
 * the department asks for an explanation, since the note becomes the
 * request's explanation and would otherwise reach only the organizers. An
 * answer for another event, or none yet, needs nothing.
 */
export const declineNeedsNote = (
  eventId: string | undefined,
  eligibility: Pick<AttendanceWaiverEligibility, 'event_id' | 'allowed' | 'reason_text' | 'on_leave'> | null
): boolean =>
  eventId !== undefined &&
  eligibility?.event_id === eventId &&
  eligibility.allowed &&
  // Already on leave: the note is not asked for and no request follows
  // (owner decision, 2026-11-30).
  !eligibility.on_leave &&
  eligibility.reason_text !== AttendanceWaiverReasonText.OFF;

/** The RSVP note a decline starts with when the member is on leave. */
export const ON_LEAVE_DECLINE_NOTE = 'On an approved leave of absence';

/**
 * The note Not going starts with, or undefined (owner decision, 2026-11-30):
 * a member the server says is on leave for this event, a training session
 * they may still ask about (`on_leave`) or a meeting refused because the leave
 * already excuses it (`on_leave` refusal), starts from a note saying so. The
 * member may change it.
 */
export const declineNoteDefault = (
  eventId: string | undefined,
  eligibility: Pick<AttendanceWaiverEligibility, 'event_id' | 'on_leave' | 'refusal_code'> | null
): string | undefined =>
  eventId !== undefined &&
  eligibility?.event_id === eventId &&
  (eligibility.on_leave || eligibility.refusal_code === 'on_leave')
    ? ON_LEAVE_DECLINE_NOTE
    : undefined;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * "You have used 1 of 3 waivers for 2026 (2 left)." — or null with no cap.
 *
 * The year is the session's, not today's: the backend counts a calendar-year
 * cap by the session's date, so a December request asked in January is
 * measured against December's year.
 */
export const capSummary = (
  eligibility: Pick<AttendanceWaiverEligibility, 'cap' | 'cap_used' | 'cap_remaining' | 'cap_period' | 'session_date'>
): string | null => {
  const { cap, cap_used: used, cap_remaining: left, cap_period: period, session_date: sessionDate } = eligibility;
  if (cap === null || used === null || left === null) return null;
  const where =
    period === AttendanceWaiverCapPeriod.ROLLING_12_MONTHS
      ? 'in any 12 months that include this session'
      : `for ${(sessionDate ?? '').slice(0, 4) || 'this year'}`;
  return `You have used ${used} of ${plural(cap, 'waiver')} ${where} (${left} left).`;
};

/** The note the latest decision was recorded with, for the member's card. */
export const latestDecisionNote = (actions: readonly AttendanceWaiverActionEntry[]): string | null => {
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const entry = actions[i];
    if (entry && ['approved', 'denied', 'chief_override'].includes(entry.action)) return entry.note || null;
  }
  return null;
};

/**
 * "Closes undecided on Saturday, November 28, 2026, 12:00 AM" for a pending
 * request, or null. The instant is the backend's `expires_at` (seven days
 * after the session, never before the latest deadline); this only words it.
 */
export const closesUndecidedText = (
  request: Pick<AttendanceWaiverRequest, 'status' | 'expires_at'>,
  timezone: string
): string | null => {
  if (request.status !== AttendanceWaiverStatus.PENDING || !request.expires_at) return null;
  return `Closes undecided on ${formatDateTime(request.expires_at, timezone)}`;
};

/** The log entries that make up the question-and-answer exchange, oldest first. */
const CONVERSATION_ACTIONS: ReadonlySet<string> = new Set(['info_requested', 'member_responded']);

/**
 * A decider's questions and the member's answers, in the order the backend
 * logged them. Every round stays, so an earlier answer can still be read.
 */
export const waiverConversation = (actions: readonly AttendanceWaiverActionEntry[]): AttendanceWaiverActionEntry[] =>
  actions.filter((entry) => CONVERSATION_ACTIONS.has(entry.action));

/**
 * The question waiting on the member, or null. Whether one is open is the
 * server's `info_requested_at`; the text is the latest question in the log.
 */
export const openQuestion = (
  request: Pick<AttendanceWaiverRequest, 'info_requested_at' | 'actions'>
): AttendanceWaiverActionEntry | null => {
  if (!request.info_requested_at) return null;
  for (let i = request.actions.length - 1; i >= 0; i -= 1) {
    const entry = request.actions[i];
    if (entry?.action === 'info_requested') return entry;
  }
  return null;
};

export const ATTENDANCE_WAIVER_ACTION_LABELS: Record<string, string> = {
  submitted: 'Asked to be excused',
  withdrawn: 'Withdrew the request',
  approved: 'Approved',
  denied: 'Denied',
  chief_override: 'Approved by Chief override',
  voided: 'Voided',
  info_requested: 'Asked for more information',
  member_responded: 'Answered the question',
  expired: 'Expired undecided',
  rescheduled: 'Session rescheduled',
  member_confirmed: 'Confirmed the new date',
};

/**
 * Whether the session moved and the request waits on its member to confirm
 * the new date. The server's own field, read rather than inferred: until the
 * member confirms, nobody can decide it.
 */
export const awaitsReconfirmation = (request: Pick<AttendanceWaiverRequest, 'status' | 'reconfirm_requested_at'>) =>
  request.status === AttendanceWaiverStatus.PENDING && Boolean(request.reconfirm_requested_at);

/** The decision page every queue row and email button opens. */
export const attendanceWaiverPath = (requestId: string) => `/attendance-waivers/${encodeURIComponent(requestId)}`;

export const ATTENDANCE_WAIVER_QUEUE_PATH = '/attendance-waivers';

/** Matches `MAX_TEXT_LENGTH` in backend/app/schemas/attendance_waiver.py. */
export const WAIVER_TEXT_MAX_LENGTH = 2000;
