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
import { AttendanceWaiverCapPeriod, AttendanceWaiverStatus, EventType } from '../constants/enums';
import { formatCalendarDate, formatDateTime } from './dateFormatting';

/**
 * The event types a member can ask to be excused from: training sessions and
 * business meetings, one waiver workflow each. A decline from any other event
 * needs no note and opens no request (owner decisions, 2026-11-29 and
 * 2026-11-30).
 */
export const hasAttendanceWaivers = (eventType: string | undefined): boolean =>
  eventType === EventType.TRAINING || eventType === EventType.BUSINESS_MEETING;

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
  return `You have used ${used} of ${plural(cap, 'waiver')} ${capPeriodWords(period, sessionDate)} (${left} left).`;
};

/** "for 2026", or the rolling span's words: where a session's waiver is counted. */
export const capPeriodWords = (
  period: AttendanceWaiverCapPeriod | null | undefined,
  sessionDate: string | null | undefined
): string =>
  period === AttendanceWaiverCapPeriod.ROLLING_12_MONTHS
    ? 'in any 12 months that include this session'
    : `for ${(sessionDate ?? '').slice(0, 4) || 'this year'}`;

/** The cap fields a decider's one-request response carries; absent elsewhere. */
type DeciderCapFields = Pick<AttendanceWaiverRequest, 'member_name' | 'session_date'> &
  Partial<Pick<AttendanceWaiverRequest, 'cap' | 'cap_used' | 'cap_remaining' | 'cap_period'>>;

/**
 * "Pat Doe has had 1 of 3 waivers approved for 2026 (2 left)." for the
 * decision page, or null when the server sent no usage (no cap, a list, a
 * settled request, or a viewer who may not decide). The count is the one the
 * approval checks, leaving this request out.
 */
export const deciderCapSummary = (request: DeciderCapFields): string | null => {
  const { cap, cap_used: used, cap_remaining: left } = request;
  if (cap == null || used == null || left == null) return null;
  const who = request.member_name ?? 'The member';
  const where = capPeriodWords(request.cap_period, request.session_date);
  return `${who} has had ${used} of ${plural(cap, 'waiver')} approved ${where} (${left} left).`;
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

/** Matches `MAX_TEXT_LENGTH` in backend/app/schemas/attendance_waiver.py. */
export const WAIVER_TEXT_MAX_LENGTH = 2000;

/**
 * What a series' requests are for, in a sentence: the session's title when
 * they share one, as a series usually does, otherwise "3 meetings".
 * `sessionWord` is the workflow's ("session", "meeting").
 */
export const seriesSessionsText = (requests: readonly AttendanceWaiverRequest[], sessionWord: string): string => {
  const titles = new Set(requests.map((r) => r.event_title));
  const [title] = titles;
  return titles.size === 1 && title ? title : `${requests.length} ${sessionWord}s`;
};

/** "Nov 20, 2026, Nov 27, 2026 and Dec 4, 2026", in the order given. */
export const seriesDatesText = (requests: readonly AttendanceWaiverRequest[]): string => {
  const days = requests.map((r) =>
    formatCalendarDate(r.session_date, { month: 'short', day: 'numeric', year: 'numeric' })
  );
  const last = days.pop() ?? '';
  return days.length > 0 ? `${days.join(', ')} and ${last}` : last;
};

/**
 * The toast after "Withdraw all". The server withdraws only what is still
 * pending and returns those, so `asked - withdrawn` were decided meanwhile.
 */
export const seriesWithdrawnText = (withdrawn: number, asked: number): string => {
  const done = `${withdrawn} request${withdrawn === 1 ? '' : 's'} withdrawn`;
  const skipped = asked - withdrawn;
  if (skipped <= 0) return done;
  return `${done}. ${skipped} had already been decided, so ${skipped === 1 ? 'it was' : 'they were'} left as ${skipped === 1 ? 'it is' : 'they are'}.`;
};
