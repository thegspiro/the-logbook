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
import { getErrorDetail } from '../utils/errorHandling';

interface UseOverrideAttendanceOptions {
  eventId: string | undefined;
  timezone: string;
  officialStartTime?: string | undefined;
  officialEndTime?: string | undefined;
  onSuccess: () => Promise<void>;
}

export const useOverrideAttendance = ({
  eventId,
  timezone,
  officialStartTime,
  officialEndTime,
  onSuccess,
}: UseOverrideAttendanceOptions) => {
  const [showOverrideModal, setShowOverrideModal] = useState(false);
  const [editingRsvp, setEditingRsvp] = useState<RSVP | null>(null);
  const [overrideCheckIn, setOverrideCheckIn] = useState('');
  const [overrideCheckOut, setOverrideCheckOut] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const openModal = useCallback(
    (rsvp: RSVP) => {
      setEditingRsvp(rsvp);
      // The credited check-in, not the raw tap: an override is never clamped
      // to the scheduled start, so pre-filling an early tap made an unchanged
      // save credit the minutes before the event began.
      const creditedCheckIn = rsvp.override_check_in_at || rsvp.credited_check_in_at;
      setOverrideCheckIn(
        creditedCheckIn
          ? formatForDateTimeInput(creditedCheckIn, timezone)
          : rsvp.checked_in_at
            ? formatForDateTimeInput(rsvp.checked_in_at, timezone)
            : officialStartTime
              ? formatForDateTimeInput(officialStartTime, timezone)
              : ''
      );
      // Likewise the credited check-out: a tap after the end is credited to
      // the end, and pre-filling the tap would credit the minutes past it.
      const creditedCheckOut = rsvp.override_check_out_at || rsvp.credited_check_out_at;
      setOverrideCheckOut(
        creditedCheckOut
          ? formatForDateTimeInput(creditedCheckOut, timezone)
          : rsvp.checked_out_at
            ? formatForDateTimeInput(rsvp.checked_out_at, timezone)
            : officialEndTime
              ? formatForDateTimeInput(officialEndTime, timezone)
              : ''
      );
      setShowOverrideModal(true);
      setSubmitError(null);
    },
    [timezone, officialStartTime, officialEndTime]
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

        // An emptied box is sent as null, not omitted: the API keeps any key
        // it is not sent, so omitting it left the old override time in place
        // behind a success toast.
        const data: RSVPOverride = {
          override_check_in_at: overrideCheckIn ? localToUTC(overrideCheckIn, timezone) : null,
          override_check_out_at: overrideCheckOut ? localToUTC(overrideCheckOut, timezone) : null,
        };

        await eventService.overrideAttendance(eventId, editingRsvp.user_id, data);
        setShowOverrideModal(false);
        setEditingRsvp(null);
        await onSuccess();
        toast.success('Attendance times updated');
      } catch (err) {
        setSubmitError(getErrorDetail(err) || 'Failed to update attendance');
      } finally {
        setSubmitting(false);
      }
    },
    [eventId, editingRsvp, overrideCheckIn, overrideCheckOut, timezone, onSuccess]
  );

  return {
    showOverrideModal,
    editingRsvp,
    overrideCheckIn,
    setOverrideCheckIn,
    overrideCheckOut,
    setOverrideCheckOut,
    submitting,
    submitError,
    openModal,
    closeModal,
    handleSubmit,
  };
};
