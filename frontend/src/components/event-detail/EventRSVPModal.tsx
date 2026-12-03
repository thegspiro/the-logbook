import React from 'react';
import { Link } from 'react-router';
import { Modal } from '../Modal';
import { FormField } from '../ux';
import type { Event } from '../../types/event';
import type { RSVPStatus } from '../../constants/enums';
import { EventType, RSVPStatus as RSVPStatusEnum } from '../../constants/enums';
import { getRSVPStatusLabel } from '../../utils/eventHelpers';

/** The server refuses a longer RSVP note (schemas/event.py, RSVP notes). */
const RSVP_NOTES_MAX_LENGTH = 500;

interface EventRSVPModalProps {
  event: Event;
  rsvpStatus: RSVPStatus;
  onRsvpStatusChange: (status: RSVPStatus) => void;
  guestCount: number;
  onGuestCountChange: (count: number) => void;
  rsvpNotes: string;
  onRsvpNotesChange: (notes: string) => void;
  /** Not going on a session that counts: the note is required. */
  notesRequired?: boolean | undefined;
  notesError?: string | null | undefined;
  rsvpDietaryRestrictions: string;
  onRsvpDietaryRestrictionsChange: (value: string) => void;
  rsvpAccessibilityNeeds: string;
  onRsvpAccessibilityNeedsChange: (value: string) => void;
  rsvpApplyToSeries: boolean;
  onRsvpApplyToSeriesChange: (value: boolean) => void;
  submitting: boolean;
  submitError: string | null;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

const EventRSVPModal: React.FC<EventRSVPModalProps> = ({
  event,
  rsvpStatus,
  onRsvpStatusChange,
  guestCount,
  onGuestCountChange,
  rsvpNotes,
  onRsvpNotesChange,
  notesRequired = false,
  notesError,
  rsvpDietaryRestrictions,
  onRsvpDietaryRestrictionsChange,
  rsvpAccessibilityNeeds,
  onRsvpAccessibilityNeedsChange,
  rsvpApplyToSeries,
  onRsvpApplyToSeriesChange,
  submitting,
  submitError,
  onSubmit,
  onClose,
}) => {
  const attending = rsvpStatus !== RSVPStatusEnum.NOT_GOING;
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`RSVP for ${event.title}`}
      titleId="rsvp-modal-title"
      onSubmit={onSubmit}
      footer={
        <>
          <button
            type="submit"
            disabled={submitting}
            className="btn-primary inline-flex w-full justify-center rounded-md text-base font-medium sm:ml-3 sm:w-auto sm:text-sm"
          >
            {submitting ? 'Submitting...' : 'Submit RSVP'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary text-theme-text-secondary mt-3 inline-flex w-full justify-center text-base font-medium shadow-xs focus:ring-offset-2 sm:mt-0 sm:ml-3 sm:w-auto sm:text-sm"
          >
            Cancel
          </button>
        </>
      }
    >
      {submitError && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3" role="alert" aria-live="assertive">
          <p className="text-sm text-red-700 dark:text-red-300">{submitError}</p>
        </div>
      )}

      <div className="space-y-4">
        <fieldset>
          <legend className="text-theme-text-secondary mb-2 block text-sm font-medium">Your Response</legend>
          <div className="space-y-2">
            {(event.allowed_rsvp_statuses || [RSVPStatusEnum.GOING, RSVPStatusEnum.NOT_GOING]).map((status) => (
              <label key={status} className="touch-target-phone flex items-center">
                <input
                  type="radio"
                  name="rsvp-response"
                  value={status}
                  checked={rsvpStatus === status}
                  onChange={(e) => onRsvpStatusChange(e.target.value as RSVPStatus)}
                  className="focus:ring-theme-focus-ring border-theme-surface-border h-4 w-4 text-blue-600"
                />
                <span className="text-theme-text-secondary ml-2 text-sm">{getRSVPStatusLabel(status)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {event.allow_guests && rsvpStatus === RSVPStatusEnum.GOING && (
          <div>
            <label htmlFor="guest_count" className="text-theme-text-secondary block text-sm font-medium">
              Number of Guests
            </label>
            <input
              type="number"
              id="guest_count"
              min="0"
              max="10"
              value={guestCount}
              onChange={(e) => {
                // A cleared box is no guests, not NaN: NaN is sent as null,
                // which the server refuses.
                const count = parseInt(e.target.value, 10);
                onGuestCountChange(Number.isNaN(count) ? 0 : count);
              }}
              className="form-input mt-1 shadow-xs sm:text-sm"
            />
          </div>
        )}

        <FormField
          id="notes"
          label={notesRequired ? "Why can't you attend?" : 'Notes'}
          required={notesRequired}
          optional={!notesRequired}
          error={notesError}
          maxLength={RSVP_NOTES_MAX_LENGTH}
          count={rsvpNotes.length}
          hint={
            notesRequired
              ? `This ${event.event_type === EventType.BUSINESS_MEETING ? 'meeting' : 'session'} counts toward your attendance. Your note is seen by the event organizers and starts your request to be excused, where you can edit it before sending.`
              : undefined
          }
          labelClassName="text-theme-text-secondary block text-sm font-medium"
        >
          {(field) => (
            <textarea
              {...field}
              rows={3}
              value={rsvpNotes}
              onChange={(e) => onRsvpNotesChange(e.target.value)}
              className="form-input mt-1 shadow-xs sm:text-sm"
              placeholder={notesRequired ? undefined : 'Any special requests or comments'}
            />
          )}
        </FormField>

        {/* Owner decision 2026-12-02: a member who is not going is not asked
            what they need, dietary restrictions are asked only where the event
            serves food, and both start from what the member saved last time. */}
        {attending && event.ask_dietary_restrictions === true && (
          <div>
            <label htmlFor="dietary_restrictions" className="text-theme-text-secondary block text-sm font-medium">
              Dietary Restrictions (optional)
            </label>
            <input
              type="text"
              id="dietary_restrictions"
              value={rsvpDietaryRestrictions}
              onChange={(e) => onRsvpDietaryRestrictionsChange(e.target.value)}
              className="form-input mt-1 shadow-xs sm:text-sm"
              placeholder="e.g., Vegetarian, Nut allergy"
              aria-describedby="rsvp-needs-saved"
              maxLength={500}
            />
          </div>
        )}

        {attending && (
          <div>
            <label htmlFor="accessibility_needs" className="text-theme-text-secondary block text-sm font-medium">
              Accessibility Needs (optional)
            </label>
            <input
              type="text"
              id="accessibility_needs"
              value={rsvpAccessibilityNeeds}
              onChange={(e) => onRsvpAccessibilityNeedsChange(e.target.value)}
              className="form-input mt-1 shadow-xs sm:text-sm"
              placeholder="e.g., Wheelchair access"
              aria-describedby="rsvp-needs-saved"
              maxLength={500}
            />
            <p id="rsvp-needs-saved" className="text-theme-text-muted mt-1 text-xs">
              The people running this event will see what you enter here, to help them plan. Saved to your profile, so
              your next RSVP starts with it. Change it any time in{' '}
              <Link to="/account?tab=events" className="underline">
                your profile
              </Link>
              .
            </p>
          </div>
        )}

        {event && (event.is_recurring || event.recurrence_parent_id) && (
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={rsvpApplyToSeries}
              onChange={(e) => onRsvpApplyToSeriesChange(e.target.checked)}
              className="focus:ring-theme-focus-ring border-theme-surface-border h-4 w-4 rounded text-blue-600"
            />
            <span className="text-theme-text-secondary text-sm">Apply to all future events in this series</span>
          </label>
        )}
      </div>
    </Modal>
  );
};

export default EventRSVPModal;
