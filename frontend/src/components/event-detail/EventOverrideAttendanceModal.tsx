import React from 'react';
import { Modal } from '../Modal';
import type { RSVP } from '../../types/event';
import { minutesBetween } from './attendanceSpan';
import DateTimeQuarterHour from '../ux/DateTimeQuarterHour';

interface EventOverrideAttendanceModalProps {
  editingRsvp: RSVP;
  /**
   * Who organized the event. Required rather than optional because
   * `exactOptionalPropertyTypes` refuses an explicit `undefined` for an
   * optional prop, and the caller has a nullable value to pass.
   */
  organizerName: string | null;
  overrideCheckIn: string;
  onOverrideCheckInChange: (value: string) => void;
  overrideCheckOut: string;
  onOverrideCheckOutChange: (value: string) => void;
  /** The scheduled end, when the member has no check-out; null otherwise. */
  suggestedCheckOut: string | null;
  submitting: boolean;
  submitError: string | null;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

const EventOverrideAttendanceModal: React.FC<EventOverrideAttendanceModalProps> = ({
  editingRsvp,
  organizerName,
  overrideCheckIn,
  onOverrideCheckInChange,
  overrideCheckOut,
  onOverrideCheckOutChange,
  suggestedCheckOut,
  submitting,
  submitError,
  onSubmit,
  onClose,
}) => {
  const minutes = overrideCheckIn && overrideCheckOut ? minutesBetween(overrideCheckIn, overrideCheckOut) : null;
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Edit Attendance Times"
      titleId="override-modal-title"
      onSubmit={onSubmit}
      footer={
        <>
          <button
            type="submit"
            disabled={submitting}
            className="btn-primary inline-flex w-full justify-center rounded-md text-base font-medium sm:ml-3 sm:w-auto sm:text-sm"
          >
            {submitting ? 'Saving...' : 'Save Times'}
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
      <div className="mb-4">
        <p className="text-theme-text-muted text-sm">{editingRsvp.user_name}</p>
        {/* Correcting a credited time is the organizer's call to make or to be
            told about, and this dialog covers the page that names them. */}
        {organizerName && <p className="text-theme-text-muted text-sm">Event organized by {organizerName}</p>}
      </div>

      {submitError && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3" role="alert" aria-live="assertive">
          <p className="text-sm text-red-700 dark:text-red-300">{submitError}</p>
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label htmlFor="override_check_in" className="text-theme-text-secondary block text-sm font-medium">
            Check-in Time
          </label>
          <DateTimeQuarterHour
            id="override_check_in"
            value={overrideCheckIn}
            onChange={(val) => onOverrideCheckInChange(val)}
            timeLabel="Check-in time"
            className="form-input mt-1 shadow-xs sm:text-sm"
          />
        </div>

        <div>
          <label htmlFor="override_check_out" className="text-theme-text-secondary block text-sm font-medium">
            Check-out Time
          </label>
          <DateTimeQuarterHour
            id="override_check_out"
            value={overrideCheckOut}
            onChange={(val) => onOverrideCheckOutChange(val)}
            timeLabel="Check-out time"
            // A time picked before a date lands on the check-in's day, not the
            // scheduled end's: on an overnight event a pre-midnight departure
            // otherwise read as the next evening. An after-midnight one then
            // lands before the check-in, which the save refuses by name.
            defaultDate={overrideCheckIn.split('T')[0] || undefined}
            className="form-input mt-1 shadow-xs sm:text-sm"
          />
          {!overrideCheckOut && (
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-theme-text-muted text-sm">
                {/* An empty box sends no corrected check-out, and the backend
                    then credits the member's own tap (override_span), so the
                    event's end applies only when they never tapped out. */}
                {editingRsvp.checked_out_at
                  ? 'Left empty, the check-out they tapped is credited.'
                  : 'No check-out recorded. Left empty, they are credited until the event ends.'}
              </p>
              {suggestedCheckOut && (
                <button
                  type="button"
                  onClick={() => onOverrideCheckOutChange(suggestedCheckOut)}
                  className="touch:min-h-11 text-sm font-medium text-blue-700 underline dark:text-blue-300"
                >
                  Use the scheduled end
                </button>
              )}
            </div>
          )}
        </div>

        {overrideCheckIn && overrideCheckOut && minutes === null && (
          <p className="alert-warning rounded-lg p-3 text-sm" role="status">
            The check-out time is not after the check-in time.
          </p>
        )}

        {minutes !== null && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-500/20 dark:bg-blue-500/10">
            <p className="text-sm text-blue-800 dark:text-blue-300">
              <strong>Duration:</strong> {minutes} {minutes === 1 ? 'minute' : 'minutes'}
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default EventOverrideAttendanceModal;
