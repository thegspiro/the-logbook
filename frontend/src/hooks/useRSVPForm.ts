/**
 * useRSVPForm Hook
 *
 * Manages RSVP modal form state and submission logic for EventDetailPage.
 */

import React, { useState, useCallback, useEffect } from 'react';
import toast from 'react-hot-toast';
import { eventService, userService } from '../services/api';
import type { RSVPStatus, Event } from '../types/event';
import { RSVPStatus as RSVPStatusEnum } from '../constants/enums';
import {
  getErrorDetail,
  getPhaseGateWarning,
  getSeriesPhaseGateWarning,
  type PhaseGateOccurrence,
} from '../utils/errorHandling';
import { acceptedRsvpStatuses } from '../utils/eventHelpers';
import { useTimezone } from './useTimezone';
import { useAuthStore } from '../stores/authStore';
import { formatDateTime } from '../utils/dateFormatting';

import { useConfirm } from '../contexts/ConfirmContext';
import { useExcuseRequestForm } from './useExcuseRequestForm';
import { getSeriesEligibility } from '../services/attendanceWaiverSeriesService';
import type { AttendanceWaiverEligibility, AttendanceWaiverSeriesOccurrence } from '../types/attendanceWaiver';
import { TRAINING_WAIVER_WORKFLOW, type AttendanceWaiverWorkflow } from '../utils/attendanceWaiverWorkflows';

/**
 * Where a Not going can also ask to be excused (owner decision 2026-12-05):
 * the server's eligibility answer for this event and the workflow it is for.
 * Omitted, or an answer for another event, and the form asks nothing extra.
 */
export interface RsvpExcuseSource {
  eligibility: AttendanceWaiverEligibility | null;
  workflow: AttendanceWaiverWorkflow;
}

/**
 * Asking to be excused from every future occurrence of a series at once
 * (owner decision 2026-12-05): one request per occurrence, each decided on
 * its own. What the form shows before sending.
 */
export interface RsvpExcuseSeries {
  status: 'loading' | 'ready' | 'error';
  /** The occurrences a request will be sent for, oldest first. */
  allowed: AttendanceWaiverSeriesOccurrence[];
  /** The occurrences the member cannot ask about, each with the reason. */
  refused: AttendanceWaiverSeriesOccurrence[];
  /** How many of `allowed` would be past the member's limit if all were approved. */
  beyondCap: number;
}

interface SeriesAnswer {
  eventId: string;
  status: RsvpExcuseSeries['status'];
  occurrences: AttendanceWaiverSeriesOccurrence[];
}

interface UseRSVPFormOptions {
  eventId: string | undefined;
  event: Event | null;
  onSuccess: () => Promise<void>;
  /**
   * Declining a session that counts asks to be excused in the same form,
   * and saying Going withdraws a pending request (owner decisions
   * 2026-12-05). The reason goes only into the request, which the member and
   * its deciders see; the RSVP note is for the event's organizers.
   */
  excuse?: RsvpExcuseSource | undefined;
  /**
   * The note Not going starts with when the box is empty: "On an approved
   * leave of absence" for a member on leave (owner decision, 2026-11-30).
   * The page reads it off the server's eligibility answer.
   */
  declineNoteDefault?: string | undefined;
}

/**
 * The series phase-gate confirmation: every ahead-of-phase session, by name and
 * date, so the member knows which ones they are confirming (EV-23).
 */
const seriesPhaseGateMessage = (summary: string, occurrences: PhaseGateOccurrence[], tz: string): React.ReactNode =>
  React.createElement(
    'div',
    { className: 'text-left' },
    React.createElement('p', null, summary),
    React.createElement(
      'ul',
      { className: 'mt-2 list-disc space-y-1 pl-5' },
      occurrences.map((occurrence) =>
        React.createElement(
          'li',
          { key: occurrence.event_id },
          React.createElement('span', { className: 'font-medium' }, occurrence.title),
          occurrence.start_datetime ? ` — ${formatDateTime(occurrence.start_datetime, tz)}` : ''
        )
      )
    ),
    React.createElement('p', { className: 'mt-2' }, 'RSVP to the whole series anyway?')
  );

export const useRSVPForm = ({ eventId, event, onSuccess, excuse, declineNoteDefault }: UseRSVPFormOptions) => {
  const { confirm } = useConfirm();
  const tz = useTimezone();
  const [showRSVPModal, setShowRSVPModal] = useState(false);
  const [rsvpStatus, setRsvpStatus] = useState<RSVPStatus>(RSVPStatusEnum.GOING);
  const [guestCount, setGuestCount] = useState(0);
  const [rsvpNotes, setRsvpNotes] = useState('');
  const [rsvpDietaryRestrictions, setRsvpDietaryRestrictionsRaw] = useState('');
  const [rsvpAccessibilityNeeds, setRsvpAccessibilityNeedsRaw] = useState('');
  // Whether the member has actually interacted with each accommodation field
  // this time the modal is open. These fields always start blank regardless
  // of what is stored (see openModal below), so "blank" alone can't tell
  // "never touched, leave it alone" from "touched and deliberately emptied to
  // clear it" — only this flag can. Reset alongside the fields themselves.
  const [dietaryTouched, setDietaryTouched] = useState(false);
  const [accessibilityTouched, setAccessibilityTouched] = useState(false);
  const [rsvpApplyToSeries, setRsvpApplyToSeries] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // The request to be excused that a Not going can carry.
  const excuseEligibility = excuse?.eligibility && excuse.eligibility.event_id === eventId ? excuse.eligibility : null;
  const excuseForm = useExcuseRequestForm(excuseEligibility, excuse?.workflow ?? TRAINING_WAIVER_WORKFLOW);
  const resetExcuse = excuseForm.reset;
  const excuseOffered = excuseEligibility?.allowed === true;
  // Ticked by default, so most members just submit; a member already on
  // leave starts unticked, as they were not asked before.
  const [askToBeExcused, setAskToBeExcused] = useState(true);
  // The RSVP saved but its request did not: submitting again sends only the
  // request, so the decline is not written twice.
  const [rsvpSavedAwaitingRequest, setRsvpSavedAwaitingRequest] = useState(false);
  const [rsvpChangedSinceSave, setRsvpChangedSinceSave] = useState(false);
  // Going withdraws it, and so does the waitlist, which is what the server
  // makes of Going on a full event. A Maybe leaves it waiting.
  const withdrawsPendingRequest =
    (rsvpStatus === RSVPStatusEnum.GOING || rsvpStatus === RSVPStatusEnum.WAITLISTED) &&
    excuseEligibility?.existing_request_status === 'pending';

  // A decline applied to the series asks about each of its occurrences.
  const isSeries = Boolean(event && (event.is_recurring || event.recurrence_parent_id));
  const seriesWorkflow = excuse?.workflow;
  const excuseSeriesApplies =
    showRSVPModal &&
    rsvpApplyToSeries &&
    isSeries &&
    rsvpStatus === RSVPStatusEnum.NOT_GOING &&
    excuseOffered &&
    Boolean(seriesWorkflow);
  const [seriesAnswer, setSeriesAnswer] = useState<SeriesAnswer | null>(null);

  useEffect(() => {
    if (!excuseSeriesApplies || !eventId || !seriesWorkflow) return undefined;
    let cancelled = false;
    setSeriesAnswer({ eventId, status: 'loading', occurrences: [] });
    getSeriesEligibility(seriesWorkflow.key, eventId).then(
      (occurrences) => {
        if (!cancelled) setSeriesAnswer({ eventId, status: 'ready', occurrences });
      },
      () => {
        if (!cancelled) setSeriesAnswer({ eventId, status: 'error', occurrences: [] });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [excuseSeriesApplies, eventId, seriesWorkflow]);

  const excuseSeries: RsvpExcuseSeries | null =
    excuseSeriesApplies && seriesAnswer && seriesAnswer.eventId === eventId
      ? {
          status: seriesAnswer.status,
          allowed: seriesAnswer.occurrences.filter((o) => o.allowed),
          refused: seriesAnswer.occurrences.filter((o) => !o.allowed),
          beyondCap: seriesAnswer.occurrences.filter((o) => o.allowed && o.beyond_cap).length,
        }
      : null;

  const changeRsvpStatus = useCallback(
    (status: RSVPStatus) => {
      setRsvpStatus(status);
      setRsvpChangedSinceSave(true);
      if (status === RSVPStatusEnum.NOT_GOING && declineNoteDefault) {
        // Only into an empty box: a note the member already wrote is theirs.
        setRsvpNotes((current) => (current.trim() ? current : declineNoteDefault));
      }
    },
    [declineNoteDefault]
  );

  const changeRsvpNotes = useCallback((value: string) => {
    setRsvpNotes(value);
    setRsvpChangedSinceSave(true);
  }, []);

  const changeGuestCount = useCallback((value: number) => {
    setGuestCount(value);
    setRsvpChangedSinceSave(true);
  }, []);

  const changeRsvpApplyToSeries = useCallback((value: boolean) => {
    setRsvpApplyToSeries(value);
    setRsvpChangedSinceSave(true);
  }, []);

  const setRsvpDietaryRestrictions = useCallback((value: string) => {
    setRsvpDietaryRestrictionsRaw(value);
    setDietaryTouched(true);
    setRsvpChangedSinceSave(true);
  }, []);

  const setRsvpAccessibilityNeeds = useCallback((value: string) => {
    setRsvpAccessibilityNeedsRaw(value);
    setAccessibilityTouched(true);
    setRsvpChangedSinceSave(true);
  }, []);

  const resetForm = useCallback(() => {
    setRsvpStatus(RSVPStatusEnum.GOING);
    setGuestCount(0);
    setRsvpNotes('');
    setRsvpDietaryRestrictionsRaw('');
    setRsvpAccessibilityNeedsRaw('');
    setDietaryTouched(false);
    setAccessibilityTouched(false);
    setRsvpApplyToSeries(false);
    setSubmitError(null);
    setRsvpSavedAwaitingRequest(false);
    setRsvpChangedSinceSave(false);
    setSeriesAnswer(null);
    resetExcuse();
  }, [resetExcuse]);

  /**
   * Seed the form from the member's existing RSVP, falling back to defaults
   * when they have not responded yet.
   *
   * This is not a convenience. The form previously reset on every open, so
   * "Update RSVP" came up blank and submitting it discarded whatever the
   * member had entered. That was quiet data loss for notes; once guests began
   * consuming event capacity it became a capacity bug, because a member with
   * two guests who opened the modal to fix a typo would submit guest_count: 0
   * and silently release two seats to somebody else.
   */
  /**
   * Fill the needs boxes from the member's profile (owner decision
   * 2026-12-02), so they are typed once. A loaded value counts as touched: it
   * is what the member wants each event to know, so the RSVP carries it. An
   * empty one does not.
   * A box the member already typed in while this loaded keeps their text. On
   * a failed load the boxes stay blank and untouched, so submitting leaves
   * whatever is stored alone, as before.
   * At a shared station they are not read, because an accessibility need can be
   * medical. The server adds the saved ones to a reply that leaves them out.
   */
  const atStation = useAuthStore((state) => Boolean(state.user?.station));
  const loadSavedNeeds = useCallback(async () => {
    if (atStation) return;
    try {
      const needs = await userService.getMyEventNeeds();
      // Only a saved value counts as touched. An empty profile (every member
      // who answered before profiles held these) says nothing about what is
      // stored on this RSVP, which the API never echoes, so sending a null
      // for it would erase that RSVP's accommodation behind a success toast.
      const dietary = needs.dietary_restrictions?.trim();
      const accessibility = needs.accessibility_needs?.trim();
      if (dietary) {
        setRsvpDietaryRestrictionsRaw((typed) => typed || dietary);
        setDietaryTouched(true);
      }
      if (accessibility) {
        setRsvpAccessibilityNeedsRaw((typed) => typed || accessibility);
        setAccessibilityTouched(true);
      }
    } catch {
      // Non-critical: the member can still type them.
    }
  }, [atStation]);

  const openModal = useCallback(() => {
    const existing = event?.user_rsvp;
    if (existing) {
      // `waitlisted` is server-generated and is normally absent from
      // allowed_rsvp_statuses, so seeding it would leave no radio selected and
      // submitting would be rejected as a disallowed status. A waitlisted
      // member is queued *for* going, so that is what their form opens on.
      setRsvpStatus(existing.status === RSVPStatusEnum.WAITLISTED ? RSVPStatusEnum.GOING : existing.status);
      // An event that stopped taking guests refuses Going with any, so the
      // response reopens without them; the form says so.
      setGuestCount(event?.allow_guests ? (existing.guest_count ?? 0) : 0);
      setRsvpNotes(existing.notes ?? '');
      // Accommodation fields are not echoed back by the API — they are PHI and
      // event detail is cacheable — so they start empty, as they always did.
      // Untouched, not just empty: the raw setters (not the touched-tracking
      // wrappers) so submitting without visiting these fields omits them —
      // leaving whatever is actually stored alone — rather than clearing it.
      setRsvpDietaryRestrictionsRaw('');
      setRsvpAccessibilityNeedsRaw('');
      setDietaryTouched(false);
      setAccessibilityTouched(false);
      setRsvpApplyToSeries(false);
      setSubmitError(null);
      setRsvpSavedAwaitingRequest(false);
      setRsvpChangedSinceSave(false);
      setSeriesAnswer(null);
      resetExcuse();
    } else {
      resetForm();
      // The first answer the event accepts: Going is refused where it is not
      // one of them, and no radio would show it was what Submit would send.
      const accepted = event ? acceptedRsvpStatuses(event) : [];
      if (accepted[0] && !accepted.includes(RSVPStatusEnum.GOING)) setRsvpStatus(accepted[0]);
    }
    setAskToBeExcused(!excuseEligibility?.on_leave);
    setShowRSVPModal(true);
    void loadSavedNeeds();
  }, [event, resetForm, resetExcuse, loadSavedNeeds, excuseEligibility?.on_leave]);

  const closeModal = useCallback(() => {
    // The decline was saved even though its request was not: the page still
    // shows the answer it loaded until it reads the saved one (EV2-52).
    const savedAnRsvp = rsvpSavedAwaitingRequest;
    setShowRSVPModal(false);
    resetForm();
    if (savedAnRsvp) void onSuccess();
  }, [resetForm, rsvpSavedAwaitingRequest, onSuccess]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!eventId) return;
      const declining = rsvpStatus === RSVPStatusEnum.NOT_GOING;
      const asking = declining && excuseOffered && askToBeExcused;
      // The request is checked before anything is saved, so a missing
      // category does not leave a decline saved without its request.
      if (asking && !excuseForm.validate()) return;
      const newlyDeclined = declining && event?.user_rsvp?.status !== RSVPStatusEnum.NOT_GOING;

      // A decline for the whole series asks about each occurrence. Which ones
      // is settled before anything is saved, so a failed check leaves no
      // decline saved without its requests.
      let seriesOccurrences: AttendanceWaiverSeriesOccurrence[] | null = null;
      if (rsvpApplyToSeries && isSeries && declining && excuseOffered && excuse) {
        if (seriesAnswer?.eventId === eventId && seriesAnswer.status === 'ready') {
          seriesOccurrences = seriesAnswer.occurrences;
        } else {
          try {
            seriesOccurrences = await getSeriesEligibility(excuse.workflow.key, eventId);
          } catch {
            if (asking) {
              setSubmitError('The sessions in this series could not be checked. Try again.');
              return;
            }
          }
        }
      }

      try {
        setSubmitting(true);
        setSubmitError(null);
        // Only the request is resent, and only while the form still asks for
        // it with the decline that was saved: a member who then says Going,
        // or stops asking, has changed the RSVP, and that is saved (EV2-51).
        if (!(rsvpSavedAwaitingRequest && !rsvpChangedSinceSave && asking)) {
          const attending = rsvpStatus !== RSVPStatusEnum.NOT_GOING;
          const asksDietary = event?.ask_dietary_restrictions === true;
          const rsvpPayload = {
            status: rsvpStatus,
            // Guests are asked for with Going alone, so a count typed before
            // the answer changed goes with neither other answer.
            guest_count: rsvpStatus === RSVPStatusEnum.GOING ? guestCount : 0,
            // Always sent, with an explicit null to clear: the modal prefills
            // notes from the existing RSVP, so a blank box here means the
            // member actually deleted it, not "unknown" (contrast the two
            // fields below).
            notes: rsvpNotes.trim() || null,
            // dietary_restrictions/accessibility_needs are never echoed back by
            // the API (PHI, and this modal's data is cacheable), so this modal
            // always reopens them blank regardless of what is actually stored —
            // "blank" alone can't distinguish "never touched" from "touched and
            // deliberately cleared". The *Touched flags make that distinction:
            // omitted (key absent) when the member never interacted with the
            // field this time, so the backend's exclude_unset leaves whatever
            // is stored alone; sent — including an explicit null — the moment
            // they do, so clearing the box is actually how a member removes an
            // old allergy or accommodation note rather than being unable to.
            //
            // Owner decision 2026-12-02: neither is asked of a member who is not
            // going, and dietary restrictions only on an event that asks, so
            // the boxes the form hides are never sent.
            ...(attending &&
              asksDietary &&
              dietaryTouched && { dietary_restrictions: rsvpDietaryRestrictions.trim() || null }),
            ...(attending &&
              accessibilityTouched && {
                accessibility_needs: rsvpAccessibilityNeeds.trim() || null,
              }),
          };

          if (rsvpApplyToSeries && event && (event.is_recurring || event.recurrence_parent_id)) {
            let result: { rsvp_count: number; skipped_count?: number };
            try {
              result = await eventService.rsvpToSeries(eventId, rsvpPayload);
            } catch (err) {
              // EV-23: the series form of the phase gate lists every session
              // ahead of the member's phase; confirm against that list once,
              // then retry the whole series with override.
              const warning = getSeriesPhaseGateWarning(err);
              if (!warning) throw err;
              if (
                !(await confirm({
                  title: 'Sessions ahead of your phase',
                  message: seriesPhaseGateMessage(warning.message, warning.occurrences, tz),
                  confirmLabel: 'RSVP to series',
                  cancelLabel: 'Not now',
                  variant: 'warning',
                }))
              ) {
                setSubmitting(false);
                return;
              }
              result = await eventService.rsvpToSeries(eventId, rsvpPayload, true);
            }
            const { rsvp_count: applied, skipped_count: skipped = 0 } = result;
            const events = (n: number) => `${n} event${n === 1 ? '' : 's'}`;
            const refused = `${events(skipped)} could not take it (full, closed or past the RSVP deadline, for example).`;
            if (applied === 0) {
              toast.error(skipped > 0 ? `Your RSVP was not saved. ${refused}` : 'This series has no upcoming events.');
            } else {
              toast.success(`RSVP applied to ${events(applied)} in the series${skipped > 0 ? `. ${refused}` : ''}`);
            }
          } else {
            let saved: { status?: RSVPStatus } | undefined;
            try {
              saved = await eventService.createOrUpdateRSVP(eventId, rsvpPayload);
            } catch (err) {
              // Soft pipeline phase gate — confirm, then retry with override.
              const warning = getPhaseGateWarning(err);
              if (!warning) throw err;
              if (
                !(await confirm({
                  title: 'RSVP anyway?',
                  message: warning,
                  confirmLabel: 'RSVP',
                  cancelLabel: 'Not now',
                  variant: 'warning',
                }))
              ) {
                setSubmitting(false);
                return;
              }
              saved = await eventService.createOrUpdateRSVP(eventId, rsvpPayload, true);
            }
            // The server's answer, not the one asked for: Going to a full
            // event is a place in the queue, not a seat.
            if (saved?.status === RSVPStatusEnum.WAITLISTED) {
              toast.success("This event is full. You're on the waitlist.");
            } else {
              toast.success('RSVP submitted successfully');
            }
          }
          setRsvpChangedSinceSave(false);
        }

        if (asking && seriesOccurrences && excuse) {
          const ids = seriesOccurrences.filter((o) => o.allowed).map((o) => o.event_id);
          if (ids.length > 0) {
            let made: number;
            try {
              made = (await excuseForm.sendSeries(ids)).length;
            } catch {
              // The form shows why. Nothing was made, so the RSVP is saved
              // and the next submit sends the whole series again.
              setRsvpSavedAwaitingRequest(true);
              setSubmitError(
                'Your RSVP is saved as Not going, but your requests to be excused were not sent. None of them was made. Correct it below and submit again.'
              );
              return;
            }
            toast.success(made === 1 ? 'Request sent' : `${made} requests sent`);
          }
        } else if (asking) {
          try {
            await excuseForm.send();
          } catch {
            // The form shows why; the RSVP is saved, so the next submit
            // sends only the request.
            setRsvpSavedAwaitingRequest(true);
            setSubmitError(
              'Your RSVP is saved as Not going, but your request to be excused was not sent. Correct it below and submit again.'
            );
            return;
          }
          toast.success('Request sent');
        } else if ((newlyDeclined || seriesOccurrences) && excuseOffered && excuse) {
          // Chose not to ask: no reminder to ask (owner decision 2026-12-05),
          // for each occurrence they could have asked about when declining the
          // series. Best effort; a missed call costs one reminder email. The
          // server records it only where the member's RSVP says Not going.
          const declined = seriesOccurrences
            ? seriesOccurrences.filter((o) => o.allowed).map((o) => o.event_id)
            : [eventId];
          for (const id of declined) {
            void excuse.workflow.service.declinedWithoutAsking(id).catch(() => undefined);
          }
        }

        setShowRSVPModal(false);
        resetForm();
        await onSuccess();
      } catch (err) {
        setSubmitError(getErrorDetail(err) || 'Failed to submit RSVP');
      } finally {
        setSubmitting(false);
      }
    },
    [
      confirm,
      tz,
      eventId,
      event,
      rsvpStatus,
      guestCount,
      rsvpNotes,
      rsvpDietaryRestrictions,
      rsvpAccessibilityNeeds,
      dietaryTouched,
      accessibilityTouched,
      rsvpApplyToSeries,
      onSuccess,
      resetForm,
      excuse,
      excuseForm,
      excuseOffered,
      askToBeExcused,
      rsvpSavedAwaitingRequest,
      rsvpChangedSinceSave,
      isSeries,
      seriesAnswer,
    ]
  );

  return {
    showRSVPModal,
    setShowRSVPModal,
    rsvpStatus,
    setRsvpStatus: changeRsvpStatus,
    guestCount,
    setGuestCount: changeGuestCount,
    rsvpNotes,
    setRsvpNotes: changeRsvpNotes,
    rsvpDietaryRestrictions,
    setRsvpDietaryRestrictions,
    rsvpAccessibilityNeeds,
    setRsvpAccessibilityNeeds,
    rsvpApplyToSeries,
    setRsvpApplyToSeries: changeRsvpApplyToSeries,
    submitting,
    submitError,
    setSubmitError,
    openModal,
    closeModal,
    handleSubmit,
    excuse: {
      form: excuseForm,
      offered: excuseOffered,
      ask: askToBeExcused,
      setAsk: setAskToBeExcused,
      withdrawsPendingRequest,
      series: excuseSeries,
    },
  };
};
