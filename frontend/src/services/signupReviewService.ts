/**
 * Imported sign-ups for officers to settle (`/signup-reviews`), shared by
 * Scheduling Administration (shifts) and Events Administration (events).
 */

import type { SignupReviewItem, SignupReviewMember, SignupReviewPage, SignupReviewQuery } from '../types/signupReview';
import { createApiClient } from '../utils/createApiClient';

const api = createApiClient();

const BASE = '/signup-reviews';

type Id = SignupReviewItem['id'];

export const signupReviewService = {
  async list(params: SignupReviewQuery): Promise<SignupReviewPage> {
    const response = await api.get<SignupReviewPage>(BASE, { params });
    return response.data;
  },

  /** Who can be named as having covered a sign-up. */
  async members(): Promise<SignupReviewMember[]> {
    const response = await api.get<SignupReviewMember[]>(`${BASE}/members`);
    return response.data;
  },

  /** Returns how many were settled; one another officer got to first is passed over. */
  async settle(ids: Id[], action: 'absent' | 'dismiss', note?: string): Promise<number> {
    const response = await api.post<{ changed: number }>(`${BASE}/bulk`, { ids, action, note });
    return response.data.changed;
  },

  async recordTime(id: Id, startAt: string, endAt: string, note?: string): Promise<void> {
    await api.post(`${BASE}/${id}/record`, { start_at: startAt, end_at: endAt, note });
  },

  async markCovered(id: Id, coveredByUserId: string, note?: string): Promise<void> {
    await api.post(`${BASE}/${id}/covered`, { covered_by_user_id: coveredByUserId, note });
  },

  async reopen(id: Id): Promise<void> {
    await api.post(`${BASE}/${id}/reopen`);
  },
};
