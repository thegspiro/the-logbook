/** A member's clearance to staff: reading it, and an officer changing it. */

import api from './apiClient';
import { asArray } from '../utils/asArray';
import type { ClearanceChange, ClearanceHoldReason, MemberClearance } from '../types/staffingClearance';
import type { ClearanceSettings } from '../types/user';

const settle = (data: MemberClearance): MemberClearance => ({
  ...data,
  reasons: asArray(data.reasons),
  holds: asArray(data.holds),
});

export const staffingClearanceService = {
  async get(userId: string): Promise<MemberClearance> {
    const response = await api.get<MemberClearance>(`/users/${userId}/clearance`);
    return settle(response.data);
  },

  async markNotCleared(
    userId: string,
    payload: { reason: ClearanceHoldReason; note: string }
  ): Promise<ClearanceChange> {
    const response = await api.post<ClearanceChange>(`/users/${userId}/clearance/holds`, payload);
    return { ...response.data, clearance: settle(response.data.clearance) };
  },

  async endHold(userId: string, holdId: string, payload: { note: string | null }): Promise<ClearanceChange> {
    const response = await api.post<ClearanceChange>(`/users/${userId}/clearance/holds/${holdId}/end`, payload);
    return { ...response.data, clearance: settle(response.data.clearance) };
  },

  /** What being not cleared to staff stops. Every choice is sent on every save. */
  async updateClearanceSettings(settings: ClearanceSettings): Promise<ClearanceSettings> {
    const response = await api.patch<ClearanceSettings>('/organization/settings/clearance', settings);
    return response.data;
  },
};
