/**
 * A quick "Not going" from a list (the Dashboard timeline, the events grid)
 * on a session that counts against the member.
 *
 * Declining there used to save at once, skipping what the event page does
 * (owner decisions, 2026-11-29 and 2026-11-30). `useDeclineWithWaiver` asks
 * the server first; where the member may ask to be excused, the RSVP form
 * opens on Not going with its "Ask to be excused" section (owner decision
 * 2026-12-05: one form, one Submit), and anywhere else
 * `useDeclineWithWaiver`'s `start` answers false and the caller saves the
 * one-tap decline as before.
 */

import React, { useEffect, useRef } from 'react';
import EventRSVPModal from './EventRSVPModal';
import { useRSVPForm } from '../../hooks/useRSVPForm';
import { EventType, RSVPStatus } from '../../constants/enums';
import { MEETING_WAIVER_WORKFLOW, TRAINING_WAIVER_WORKFLOW } from '../../utils/attendanceWaiverWorkflows';
import { declineNoteDefault } from '../../utils/attendanceWaivers';
import type { AttendanceWaiverEligibility } from '../../types/attendanceWaiver';
import type { Event } from '../../types/event';

export interface DeclineWithWaiverFlowProps {
  event: Event;
  eligibility: AttendanceWaiverEligibility;
  onSaved: () => void | Promise<void>;
  onDone: () => void;
}

export const DeclineWithWaiverFlow: React.FC<DeclineWithWaiverFlowProps> = ({
  event,
  eligibility,
  onSaved,
  onDone,
}) => {
  const workflow = event.event_type === EventType.BUSINESS_MEETING ? MEETING_WAIVER_WORKFLOW : TRAINING_WAIVER_WORKFLOW;
  const rsvp = useRSVPForm({
    eventId: event.id,
    event,
    excuse: { eligibility, workflow },
    declineNoteDefault: declineNoteDefault(event.id, eligibility),
    onSuccess: async () => {
      await onSaved();
    },
  });

  // Open once, on Not going: that is the button the member pressed.
  const opened = useRef(false);
  const { openModal, setRsvpStatus, showRSVPModal } = rsvp;
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    openModal();
    setRsvpStatus(RSVPStatus.NOT_GOING);
  }, [openModal, setRsvpStatus]);

  // The form closed, saved or cancelled: the flow is over. Only once it has
  // been seen open: on the first render it is not open yet.
  const wasShown = useRef(false);
  useEffect(() => {
    if (showRSVPModal) {
      wasShown.current = true;
      return;
    }
    if (wasShown.current) onDone();
  }, [showRSVPModal, onDone]);

  if (!showRSVPModal) return null;
  return (
    <EventRSVPModal
      event={event}
      rsvpStatus={rsvp.rsvpStatus}
      onRsvpStatusChange={rsvp.setRsvpStatus}
      guestCount={rsvp.guestCount}
      onGuestCountChange={rsvp.setGuestCount}
      rsvpNotes={rsvp.rsvpNotes}
      onRsvpNotesChange={rsvp.setRsvpNotes}
      excuse={rsvp.excuse}
      rsvpDietaryRestrictions={rsvp.rsvpDietaryRestrictions}
      onRsvpDietaryRestrictionsChange={rsvp.setRsvpDietaryRestrictions}
      rsvpAccessibilityNeeds={rsvp.rsvpAccessibilityNeeds}
      onRsvpAccessibilityNeedsChange={rsvp.setRsvpAccessibilityNeeds}
      rsvpApplyToSeries={rsvp.rsvpApplyToSeries}
      onRsvpApplyToSeriesChange={rsvp.setRsvpApplyToSeries}
      submitting={rsvp.submitting}
      submitError={rsvp.submitError}
      onSubmit={(e) => void rsvp.handleSubmit(e)}
      onClose={rsvp.closeModal}
    />
  );
};

export default DeclineWithWaiverFlow;
