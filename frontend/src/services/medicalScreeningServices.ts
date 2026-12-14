/**
 * medicalScreeningServices — the member's own screening compliance.
 *
 * Only the self-service read lives here, for the dashboard. The officer
 * screens — requirements, records, the compliance roster and the expiring
 * list, behind `medical_screening.view` / `.manage` — are the
 * `modules/medical-screening` module, with its own client in that module's
 * `services/api.ts`.
 */

import api from './apiClient';

/**
 * The caller's own screening compliance, as counts.
 *
 * Carries no requirement names, screening types, dates or statuses by design —
 * the dashboard renders this on tablets left at stations, where naming a
 * screening discloses it to whoever walks past. See the backend
 * `MyComplianceSummary` schema.
 */
export interface MyComplianceSummary {
  /**
   * What the department shows members about their own screenings (owner,
   * 2026-12-14). Under `determination` every count below is null.
   */
  member_view: 'determination' | 'standing' | 'full';
  /** Every duty requirement that applies is met, one is not, or none applies. */
  duty_clearance: 'cleared' | 'not_cleared' | 'not_applicable';
  total_requirements: number | null;
  compliant_count: number | null;
  non_compliant_count: number | null;
  expiring_soon_count: number | null;
  is_fully_compliant: boolean | null;
  /** Days until the soonest still-valid screening lapses; null when none is due. */
  days_until_next_expiration: number | null;
}

export const medicalScreeningService = {
  /**
   * Compliance counts for the signed-in member.
   *
   * Not de-duplicated and never cached: `/medical-screening/` is in
   * UNCACHEABLE_PREFIXES because the module carries PHI, and this read is
   * cheap enough that it does not need an exception carved for it.
   */
  async getMyCompliance(): Promise<MyComplianceSummary> {
    const response = await api.get<MyComplianceSummary>('/medical-screening/compliance/me');
    return response.data;
  },
};
