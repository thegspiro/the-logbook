import React from 'react';
import { Link } from 'react-router';
import { Modal } from '../Modal';
import { FormField } from '../ux';
import type { Event } from '../../types/event';
import type { RSVPStatus } from '../../constants/enums';
import { EventType, RSVPStatus as RSVPStatusEnum } from '../../constants/enums';
import { acceptedRsvpStatuses, getRSVPStatusLabel } from '../../utils/eventHelpers';
import { ExcuseRequestFields } from './ExcuseRequestFields';
import type { ExcuseRequestForm } from '../../hooks/useExcuseRequestForm';
import type { RsvpExcuseSeries } from '../../hooks/useRSVPForm';
import { useTimezone } from '../../hooks/useTimezone';
import { useAuthStore } from '../../stores/authStore';
import { formatDate } from '../../utils/dateFormatting';

/** What the form needs to offer a request to be excused. */
export interface RsvpExcuseView {
  form: ExcuseRequestForm;
  /** The server says the member may ask about this session. */
  offered: boolean;
  ask: boolean;
  setAsk: (ask: boolean) => void;
  /** Saying anything but Not going takes back their pending request. */
  withdrawsPendingRequest: boolean;
  /** Set while the decline applies to the series: a request for each occurrence. */
  series?: RsvpExcuseSeries | null | undefined;
}

/** The server refuses a longer RSVP note (schemas/event.py, RSVP notes). */
const RSVP_NOTES_MAX_LENGTH = 500;

interface EventRSVPModalProps {
  event: Event;
  /**
   * The member's crew seat, which answers whether they are coming: only what
   * goes with this one Going is asked.
   */
  crewSeat?: string | null | undefined;
  rsvpStatus: RSVPStatus;
  onRsvpStatusChange: (status: RSVPStatus) => void;
  guestCount: number;
  onGuestCountChange: (count: number) => void;
  rsvpNotes: string;
  onRsvpNotesChange: (notes: string) => void;
  /**
   * Asking to be excused from a session that counts, in this same form
   * (owner decision 2026-12-05); from `useRSVPForm().excuse`.
   */
  excuse?: RsvpExcuseView | undefined;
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

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What asking about the whole series will send (owner decision 2026-12-05). */
const SeriesSummary: React.FC<{ series: RsvpExcuseSeries; sessionWord: string; timezone: string }> = ({
  series,
  sessionWord,
  timezone,
}) => {
  if (series.status === 'loading') {
    return (
      <p className="text-theme-text-secondary text-sm" role="status">
        Checking the {sessionWord}s in this series…
      </p>
    );
  }
  if (series.status === 'error') {
    return (
      <p className="alert-warning rounded-md p-3 text-sm" role="status">
        The {sessionWord}s in this series could not be checked. Submitting will try again.
      </p>
    );
  }
  const count = series.allowed.length;
  return (
    <div className="space-y-2" role="status">
      <p className="text-theme-text-secondary text-sm">
        {count === 0
          ? `There is no ${sessionWord} in this series you can ask about.`
          : `This sends ${plural(count, 'request')}, one for each ${sessionWord}. Each is decided on its own.`}
      </p>
      {series.beyondCap > 0 && (
        <p className="alert-warning rounded-md p-3 text-sm">
          You do not have enough waivers left for all of them: if every request were approved,{' '}
          {series.beyondCap === 1 ? '1 would be' : `${series.beyondCap} would be`} past your limit.
        </p>
      )}
      {series.refused.length > 0 && (
        <div className="text-theme-text-secondary text-sm">
          <p>Not included:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {series.refused.map((o) => (
              <li key={o.event_id}>
                {formatDate(o.session_date, timezone)}: {o.refusal ?? `You cannot ask about this ${sessionWord}.`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

const EventRSVPModal: React.FC<EventRSVPModalProps> = ({
  event,
  crewSeat,
  rsvpStatus,
  onRsvpStatusChange,
  guestCount,
  onGuestCountChange,
  rsvpNotes,
  onRsvpNotesChange,
  excuse,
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
  const declining = !attending;
  const sessionWord = event.event_type === EventType.BUSINESS_MEETING ? 'meeting' : 'session';
  const tz = useTimezone();
  const atStation = useAuthStore((state) => Boolean(state.user?.station));
  const storedGuests = event.user_rsvp?.guest_count ?? 0;
  const series = excuse?.series ?? null;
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
        {crewSeat ? (
          <p className="text-theme-text-secondary text-sm">You&apos;re going, on the crew: {crewSeat}.</p>
        ) : (
          <fieldset>
            <legend className="text-theme-text-secondary mb-2 block text-sm font-medium">Your Response</legend>
            <div className="space-y-2">
              {acceptedRsvpStatuses(event).map((status) => (
                <label key={status} className="touch-target-phone flex items-center justify-start">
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
        )}

        {event.allow_guests && rsvpStatus === RSVPStatusEnum.GOING && (
          <div>
            <label htmlFor="guest_count" className="text-theme-text-secondary block text-sm font-medium">
              Number of Guests
            </label>
            <input
              inputMode="decimal"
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

        {!event.allow_guests && storedGuests > 0 && rsvpStatus === RSVPStatusEnum.GOING && (
          <p className="alert-warning rounded-md p-3 text-sm" role="status">
            This event no longer takes guests. Saving this response removes your {plural(storedGuests, 'guest')}.
          </p>
        )}

        <FormField
          id="notes"
          label="Notes"
          optional
          maxLength={RSVP_NOTES_MAX_LENGTH}
          count={rsvpNotes.length}
          hint={
            declining && excuse?.offered
              ? 'Seen by the event organizers. Your reason for not attending goes in the request below, which only you and the officers who decide it see.'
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
              placeholder="Any special requests or comments"
            />
          )}
        </FormField>

        {/* Owner decisions 2026-12-05: declining a session that counts asks
            to be excused here, ticked by default; saying you are coming takes
            a pending request back. */}
        {declining && excuse?.offered && (
          <section
            aria-labelledby="rsvp-excuse-heading"
            className="border-theme-surface-border space-y-3 border-t pt-4"
          >
            <h3 id="rsvp-excuse-heading" className="text-theme-text-primary text-sm font-semibold">
              Ask to be excused
            </h3>
            <p className="text-theme-text-secondary text-sm">
              Not going does not excuse you: this {sessionWord} counts toward your attendance unless an officer approves
              a request.
            </p>
            {excuse.form.eligibility?.leave_notice && (
              <p className="alert-warning rounded-md p-3 text-sm">{excuse.form.eligibility.leave_notice}</p>
            )}
            <label className="touch-target-phone flex items-start justify-start gap-2">
              <input
                type="checkbox"
                checked={excuse.ask}
                onChange={(e) => excuse.setAsk(e.target.checked)}
                className="focus:ring-theme-focus-ring border-theme-surface-border mt-0.5 h-4 w-4 rounded text-blue-600"
                aria-describedby={excuse.form.cap ? 'rsvp-excuse-cap' : undefined}
              />
              <span className="text-theme-text-primary text-sm">
                {series
                  ? `Ask to be excused from each ${sessionWord} in this series`
                  : `Ask to be excused from this ${sessionWord}`}
              </span>
            </label>
            {excuse.ask && series && <SeriesSummary series={series} sessionWord={sessionWord} timezone={tz} />}
            {excuse.form.cap && (
              <p id="rsvp-excuse-cap" className="text-theme-text-secondary text-sm">
                {excuse.form.cap} Only approved requests count.
              </p>
            )}
            {excuse.ask && <ExcuseRequestFields form={excuse.form} disabled={submitting} />}
          </section>
        )}

        {!declining && excuse?.withdrawsPendingRequest && (
          <p className="alert-info rounded-md p-3 text-sm" role="note">
            Your request to be excused from this {sessionWord} will be withdrawn when you save.
          </p>
        )}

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
              {atStation ? (
                'Anything saved to your profile is not shown at a station, but goes with this RSVP. What you type here is sent and saved instead.'
              ) : (
                <>
                  The people running this event will see what you enter here, to help them plan. Saved to your profile,
                  so your next RSVP starts with it. Change it any time in{' '}
                  <Link to="/account?tab=events" className="underline">
                    your profile
                  </Link>
                  .
                </>
              )}
            </p>
          </div>
        )}

        {!crewSeat && (event.is_recurring || event.recurrence_parent_id) && (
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
