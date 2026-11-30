/**
 * Routes a quick "Not going" from a list through `DeclineWithWaiverFlow` when
 * the session counts against the member (owner decision, 2026-11-30).
 *
 * Failing open is deliberate: if the eligibility answer cannot be read, the
 * decline is saved as a one-tap decline rather than refused, because a member
 * who cannot say they are not coming is worse off than one who is not shown
 * the request, which the event page still offers.
 */

import { useCallback, useState } from 'react';
import DeclineWithWaiverFlow from '../components/event-detail/DeclineWithWaiverFlow';
import { eventService } from '../services/api';
import { EventType } from '../constants/enums';
import { TRAINING_WAIVER_WORKFLOW, type AttendanceWaiverWorkflow } from '../utils/attendanceWaiverWorkflows';
import type { AttendanceWaiverEligibility } from '../types/attendanceWaiver';
import type { Event } from '../types/event';

/** The waiver workflow a quick decline of this event type goes through, if any. */
const workflowFor = (eventType: string): AttendanceWaiverWorkflow | null =>
  eventType === EventType.TRAINING ? TRAINING_WAIVER_WORKFLOW : null;

export interface DeclineTarget {
  id: string;
  event_type: string;
}

interface Flow {
  event: Event;
  eligibility: AttendanceWaiverEligibility;
  workflow: AttendanceWaiverWorkflow;
}

/**
 * `start(target)` resolves true when it has taken the decline over (the form
 * is open), false when the caller should save its one-tap decline. Render
 * `element` once, anywhere in the page.
 */
export const useDeclineWithWaiver = (timezone: string, onSaved: () => void | Promise<void>) => {
  const [flow, setFlow] = useState<Flow | null>(null);

  const start = useCallback(async (target: DeclineTarget): Promise<boolean> => {
    const workflow = workflowFor(target.event_type);
    if (!workflow) return false;
    try {
      const eligibility = await workflow.service.getEligibility(target.id);
      if (!eligibility.allowed) return false;
      const event = await eventService.getEvent(target.id);
      setFlow({ event, eligibility, workflow });
      return true;
    } catch {
      return false;
    }
  }, []);

  const finish = useCallback(() => setFlow(null), []);

  const element = flow ? (
    <DeclineWithWaiverFlow
      key={flow.event.id}
      event={flow.event}
      eligibility={flow.eligibility}
      workflow={flow.workflow}
      timezone={timezone}
      onSaved={onSaved}
      onDone={finish}
    />
  ) : null;

  return { start, element };
};
