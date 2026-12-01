/**
 * A quick "Not going" from a list (the Dashboard timeline, the events grid)
 * on a session that counts against the member.
 *
 * Declining there used to save at once, skipping what the event page does
 * (owner decisions, 2026-11-29 and 2026-11-30): the required note, the notice
 * that Not going does not excuse anyone, and the request to be excused.
 * `useDeclineWithWaiver` asks the server first; where the member may ask to be excused, the
 * same RSVP form opens on Not going and the request dialog follows it, with
 * the note as its explanation (this component); anywhere else
 * `useDeclineWithWaiver`'s `start` answers false and the caller saves the
 * one-tap decline as before.
 */

import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import EventRSVPModal from './EventRSVPModal';
import AttendanceWaiverRequestDialog from './AttendanceWaiverRequestDialog';
import { useRSVPForm } from '../../hooks/useRSVPForm';
import { EventType, RSVPStatus } from '../../constants/enums';
import { MEETING_WAIVER_WORKFLOW, TRAINING_WAIVER_WORKFLOW } from '../../utils/attendanceWaiverWorkflows';
import { declineNeedsNote, declineNoteDefault } from '../../utils/attendanceWaivers';
import type { AttendanceWaiverEligibility } from '../../types/attendanceWaiver';
import type { Event } from '../../types/event';

export interface DeclineWithWaiverFlowProps {
  event: Event;
  eligibility: AttendanceWaiverEligibility;
  timezone: string;
  onSaved: () => void | Promise<void>;
  onDone: () => void;
}

export const DeclineWithWaiverFlow: React.FC<DeclineWithWaiverFlowProps> = ({
  event,
  eligibility,
  timezone,
  onSaved,
  onDone,
}) => {
  const workflow = event.event_type === EventType.BUSINESS_MEETING ? MEETING_WAIVER_WORKFLOW : TRAINING_WAIVER_WORKFLOW;
  const [declinedNote, setDeclinedNote] = useState<string | null>(null);
  const rsvp = useRSVPForm({
    eventId: event.id,
    event,
    requireNoteOnDecline: declineNeedsNote(event.id, eligibility),
    declineNoteDefault: declineNoteDefault(event.id, eligibility),
    // Already on leave: the decline is saved and no request follows (owner
    // decision, 2026-11-30); the member can still ask from the event page.
    onDeclined: eligibility.on_leave ? undefined : setDeclinedNote,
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

  // The form closed without leading to a request (cancelled, or saved while
  // the RSVP already said Not going): the flow is over. Only once it has been
  // seen open: on the first render it is not open yet.
  const wasShown = useRef(false);
  useEffect(() => {
    if (showRSVPModal) {
      wasShown.current = true;
      return;
    }
    if (wasShown.current && declinedNote === null) onDone();
  }, [showRSVPModal, declinedNote, onDone]);

  return (
    <>
      {showRSVPModal && (
        <EventRSVPModal
          event={event}
          rsvpStatus={rsvp.rsvpStatus}
          onRsvpStatusChange={rsvp.setRsvpStatus}
          guestCount={rsvp.guestCount}
          onGuestCountChange={rsvp.setGuestCount}
          rsvpNotes={rsvp.rsvpNotes}
          onRsvpNotesChange={rsvp.setRsvpNotes}
          notesRequired={rsvp.notesRequired}
          notesError={rsvp.notesError}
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
      )}
      {declinedNote !== null && (
        <AttendanceWaiverRequestDialog
          eventTitle={event.title}
          eligibility={eligibility}
          timezone={timezone}
          workflow={workflow}
          declinedNote={declinedNote}
          onClose={onDone}
          onSubmitted={() => {
            toast.success('Request sent');
            onDone();
          }}
        />
      )}
    </>
  );
};

export default DeclineWithWaiverFlow;
