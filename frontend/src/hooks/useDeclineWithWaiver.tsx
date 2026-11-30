/**
 * Routes a quick "Not going" from a list through `DeclineWithWaiverFlow` when
 * the session counts against the member (owner decision, 2026-11-30).
 *
 * Failing open is deliberate: if the eligibility answer cannot be read, the
 * decline is saved as a one-tap decline rather than refused, because a member
 * who cannot say they are not coming is worse off than one who is not shown
 * the request, which the event page still offers.
 */

import { Suspense, useCallback, useState } from 'react';
import { eventService } from '../services/api';
import {
  attendanceWaiverService,
  meetingWaiverService,
  type AttendanceWaiverService,
} from '../services/attendanceWaiverService';
import { EventType, RSVPStatus } from '../constants/enums';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import type { AttendanceWaiverEligibility } from '../types/attendanceWaiver';
import type { Event } from '../types/event';

// Loaded on the first decline that needs it, not with the page: the Dashboard
// is in the first load, and the RSVP form, the request dialog and what they
// import cost it about 19 KB gzipped (check-initial-bundle.mjs's budget).
const DeclineWithWaiverFlow = lazyWithRetry(() => import('../components/event-detail/DeclineWithWaiverFlow'));

/** The eligibility service a quick decline of this event type asks, if any. */
const serviceFor = (eventType: string): AttendanceWaiverService | null => {
  if (eventType === EventType.TRAINING) return attendanceWaiverService;
  if (eventType === EventType.BUSINESS_MEETING) return meetingWaiverService;
  return null;
};

export interface DeclineTarget {
  id: string;
  event_type: string;
  /** The member's answer before this decline, as the list shows it. */
  user_rsvp_status?: string | undefined;
}

interface Flow {
  event: Event;
  eligibility: AttendanceWaiverEligibility;
}

/**
 * `start(target)` resolves true when it has taken the decline over (the form
 * is open), false when the caller should save its one-tap decline. Render
 * `element` once, anywhere in the page.
 */
export const useDeclineWithWaiver = (timezone: string, onSaved: () => void | Promise<void>) => {
  const [flow, setFlow] = useState<Flow | null>(null);

  const start = useCallback(async (target: DeclineTarget): Promise<boolean> => {
    // Leaving a waitlist stays one tap (owner decision, 2026-11-30): the
    // member never held a seat, so the form and the request are not offered.
    if (target.user_rsvp_status === RSVPStatus.WAITLISTED) return false;
    const service = serviceFor(target.event_type);
    if (!service) return false;
    try {
      const eligibility = await service.getEligibility(target.id);
      if (!eligibility.allowed) return false;
      const event = await eventService.getEvent(target.id);
      setFlow({ event, eligibility });
      return true;
    } catch {
      return false;
    }
  }, []);

  const finish = useCallback(() => setFlow(null), []);

  const element = flow ? (
    <Suspense fallback={null}>
      <DeclineWithWaiverFlow
        key={flow.event.id}
        event={flow.event}
        eligibility={flow.eligibility}
        timezone={timezone}
        onSaved={onSaved}
        onDone={finish}
      />
    </Suspense>
  ) : null;

  return { start, element };
};
