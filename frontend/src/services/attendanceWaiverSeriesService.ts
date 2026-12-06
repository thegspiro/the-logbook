/**
 * Whether a member may ask to be excused from each occurrence of a series
 * (owner decision 2026-12-05), for the RSVP form's "apply to the series".
 *
 * Kept out of `attendanceWaiverService`, which is on the first load (the
 * navigation's waiting count reads it): only the event page asks this, and
 * the first load's budget (scripts/check-initial-bundle.mjs) has no room for
 * code that page alone needs. The route is under the same uncached bases.
 */

import api from './apiClient';
import { asArray } from '../utils/asArray';
import { MEETING_WAIVER_API_BASE, TRAINING_WAIVER_API_BASE, normalizeEligibility } from './attendanceWaiverService';
import type { AttendanceWaiverSeriesOccurrence } from '../types/attendanceWaiver';
import type { AttendanceWaiverWorkflowKey } from '../utils/attendanceWaiverWorkflows';

const BASES: Record<AttendanceWaiverWorkflowKey, string> = {
  training_session: TRAINING_WAIVER_API_BASE,
  business_meeting: MEETING_WAIVER_API_BASE,
};

/**
 * The answer for each future occurrence of the event's series, oldest first,
 * for asking to be excused from all of them: one request each.
 */
export const getSeriesEligibility = async (
  workflow: AttendanceWaiverWorkflowKey,
  eventId: string
): Promise<AttendanceWaiverSeriesOccurrence[]> => {
  const response = await api.get<{ occurrences: AttendanceWaiverSeriesOccurrence[] }>(
    `${BASES[workflow]}/series-eligibility`,
    { params: { event_id: eventId } }
  );
  return asArray(response.data.occurrences).map((occurrence) => ({
    ...normalizeEligibility(occurrence),
    allowed: occurrence.allowed === true,
    beyond_cap: occurrence.beyond_cap === true,
  }));
};
