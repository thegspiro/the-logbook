/**
 * useOverrideAttendance Hook
 *
 * Manages override attendance modal state and submission for EventDetailPage.
 */

import { useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import { eventService } from '../services/api';
import { formatForDateTimeInput, localToUTC } from '../utils/dateFormatting';
import type { RSVP, RSVPOverride } from '../types/event';
import { useConfirmedCorrection } from './useConfirmedCorrection';
import { getErrorDetail } from '../utils/errorHandling';

interface UseOverrideAttendanceOptions {
  eventId: string | undefined;
  timezone: string;
  officialStartTime?: string | undefined;
  /**
   * The event's scheduled end, offered as a check-out by Use the scheduled
   * end. Never the recorded actual end: a drill that ran late, reopened,
   * would otherwise save its later end for a member who left on time.
   */
  scheduledEndTime?: string | undefined;
  onSuccess: () => Promise<void>;
}

export const useOverrideAttendance = ({
  eventId,
  timezone,
  officialStartTime,
  scheduledEndTime,
  onSuccess,
}: UseOverrideAttendanceOptions) => {
  const { saveCorrection } = useConfirmedCorrection();
  const [showOverrideModal, setShowOverrideModal] = useState(false);
  const [editingRsvp, setEditingRsvp] = useState<RSVP | null>(null);
  const [overrideCheckIn, setOverrideCheckIn] = useState('');
  const [overrideCheckOut, setOverrideCheckOut] = useState('');
  // The scheduled end, offered when the member has no check-out.
  const [suggestedCheckOut, setSuggestedCheckOut] = useState<string | null>(null);
  // What each box opened with, when that is already the credited time (an
  // override or the member's own tap). Left as it opened, the box is not
  // sent, so the save corrects only what the manager changed. A check-in box
  // that opened on the scheduled start is a suggestion for a member with no
  // tap, and is sent as it stands (null when there is nothing credited): it
  // is what checks them in. The check-out box is always its own baseline,
  // because the backend already credits a missing check-out to the event's
  // end (credited_minutes, and finalize); see openModal.
  const [creditedCheckIn, setCreditedCheckIn] = useState<string | null>(null);
  const [creditedCheckOut, setCreditedCheckOut] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const openModal = useCallback(
    (rsvp: RSVP) => {
      setEditingRsvp(rsvp);
      // The credited check-in, not the raw tap: an override is never clamped
      // to the event's start, so pre-filling an early tap made an unchanged
      // save credit the minutes before the event began.
      const creditedIn = rsvp.override_check_in_at || rsvp.credited_check_in_at || rsvp.checked_in_at;
      const checkIn = creditedIn
        ? formatForDateTimeInput(creditedIn, timezone)
        : officialStartTime
          ? formatForDateTimeInput(officialStartTime, timezone)
          : '';
      setOverrideCheckIn(checkIn);
      setCreditedCheckIn(creditedIn ? checkIn : null);
      // Likewise the credited check-out: a tap after the end is credited to
      // the end, and pre-filling the tap would credit the minutes past it.
      // With no check-out the box opens empty, and empty is not sent: the
      // backend credits a missing check-out to the event's effective end.
      // Pre-filling the scheduled end hid that choice. Sent, it froze the
      // minutes of a member still at a running drill and showed them as
      // checked out; withheld, it silently dropped a manager's deliberate
      // check-out at the scheduled end, and a drill that ran late credited
      // the member to its actual end. The end is offered as a choice instead.
      const creditedOut = rsvp.override_check_out_at || rsvp.credited_check_out_at || rsvp.checked_out_at;
      const checkOut = creditedOut ? formatForDateTimeInput(creditedOut, timezone) : '';
      setOverrideCheckOut(checkOut);
      setCreditedCheckOut(checkOut);
      // Offered only when it falls after the check-in: a member who tapped in
      // after the scheduled end of a drill that ran late would otherwise be
      // handed a check-out before their check-in, credited zero minutes.
      const scheduledOut = scheduledEndTime ? formatForDateTimeInput(scheduledEndTime, timezone) : '';
      setSuggestedCheckOut(!creditedOut && scheduledOut && (!checkIn || scheduledOut > checkIn) ? scheduledOut : null);
      setShowOverrideModal(true);
      setSubmitError(null);
    },
    [timezone, officialStartTime, scheduledEndTime]
  );

  const closeModal = useCallback(() => {
    setShowOverrideModal(false);
    setEditingRsvp(null);
    setSubmitError(null);
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!eventId || !editingRsvp) return;

      try {
        setSubmitting(true);
        setSubmitError(null);

        // The API keeps any key it is not sent, so a box left as it opened on
        // the credited time is omitted: re-sending it turned a pre-filled
        // time into an override, and a member who tapped in and out after
        // the end opens with the check-out (the end) before the check-in, so
        // correcting the check-in alone was refused. An emptied box is sent
        // as null, not omitted, so the stored override is actually cleared.
        const data: RSVPOverride = {};
        if (overrideCheckIn !== creditedCheckIn) {
          data.override_check_in_at = overrideCheckIn ? localToUTC(overrideCheckIn, timezone) : null;
        }
        if (overrideCheckOut !== creditedCheckOut) {
          data.override_check_out_at = overrideCheckOut ? localToUTC(overrideCheckOut, timezone) : null;
        }
        // A check-out the manager sets must fall after the check-in. The API
        // checks the order only against a check-in override, so against a
        // tap it stored the pair and credited zero minutes; and a departure
        // after midnight on an overnight event, picked hour-first, lands on
        // the check-in's day, before it. Both boxes hold local
        // "YYYY-MM-DDTHH:MM", so they compare as strings.
        if (data.override_check_out_at && overrideCheckIn && overrideCheckOut <= overrideCheckIn) {
          setSubmitError('Set a check-out after the check-in. Check its date.');
          return;
        }

        if (Object.keys(data).length > 0) {
          const outcome = await saveCorrection((confirmed) =>
            eventService.overrideAttendance(
              eventId,
              editingRsvp.user_id,
              confirmed ? { ...data, confirm_outside_event: true } : data
            )
          );
          // Going back leaves the dialog open on the times as typed.
          if (outcome === null) return;
        }
        setShowOverrideModal(false);
        setEditingRsvp(null);
        if (Object.keys(data).length > 0) {
          await onSuccess();
          toast.success('Attendance times updated');
        }
      } catch (err) {
        setSubmitError(getErrorDetail(err) || 'Failed to update attendance');
      } finally {
        setSubmitting(false);
      }
    },
    [
      eventId,
      editingRsvp,
      overrideCheckIn,
      overrideCheckOut,
      creditedCheckIn,
      creditedCheckOut,
      timezone,
      onSuccess,
      saveCorrection,
    ]
  );

  return {
    showOverrideModal,
    editingRsvp,
    overrideCheckIn,
    setOverrideCheckIn,
    overrideCheckOut,
    setOverrideCheckOut,
    suggestedCheckOut,
    submitting,
    submitError,
    openModal,
    closeModal,
    handleSubmit,
  };
};
