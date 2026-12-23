/**
 * The kinds of notice the event Notifications panel sends, and which of them
 * are offered once attendance is closed.
 */

export type NotificationType = 'announcement' | 'reminder' | 'follow_up' | 'missed_event' | 'check_in_confirmation';

const TYPE_OPTIONS: ReadonlyArray<{ value: NotificationType; label: string; afterEvent: boolean }> = [
  { value: 'announcement', label: 'Announcement', afterEvent: false },
  { value: 'reminder', label: 'Pre-Event Reminder', afterEvent: false },
  { value: 'follow_up', label: 'Post-Event Follow-Up', afterEvent: true },
  { value: 'missed_event', label: 'Missed Event Notice', afterEvent: true },
  { value: 'check_in_confirmation', label: 'Check-In Confirmation', afterEvent: true },
];

/** The kind by the name the panel's list gives it. */
export const notificationTypeLabel = (type: string): string =>
  TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type;

export const typesOffered = (attendanceClosed: boolean) =>
  attendanceClosed ? TYPE_OPTIONS.filter((option) => option.afterEvent) : TYPE_OPTIONS;

/**
 * The kind of notice a send goes out as. Once attendance is closed the panel
 * offers the after-the-event kinds only, and a kind picked before that (the
 * default is an announcement) is shown and sent as a follow-up. One rule for
 * the select's value and for the request, so they cannot differ.
 */
export const notificationTypeToSend = (picked: NotificationType, attendanceClosed: boolean): NotificationType =>
  typesOffered(attendanceClosed).some((option) => option.value === picked) ? picked : 'follow_up';
