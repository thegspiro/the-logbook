/** A member's clearance to staff: reading it, and an officer changing it. */

import api from './apiClient';
import { asArray } from '../utils/asArray';
import type {
  ClearanceChange,
  ClearanceHoldReason,
  ClearanceLapseSettings,
  ClearanceWaitingMember,
  MemberClearance,
} from '../types/staffingClearance';
import type { ClearanceSettings } from '../types/user';

const settle = (data: MemberClearance): MemberClearance => ({
  ...data,
  reasons: asArray(data.reasons),
  holds: asArray(data.holds),
  lapses: asArray(data.lapses),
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

  async waiting(): Promise<ClearanceWaitingMember[]> {
    const response = await api.get<{ members: ClearanceWaitingMember[] }>('/users/clearance/waiting');
    return asArray(response.data.members);
  },

  /** Mark the member not cleared for a proposed lapse. */
  async confirmLapse(userId: string, holdId: string, payload: { note: string | null }): Promise<ClearanceChange> {
    const response = await api.post<ClearanceChange>(`/users/${userId}/clearance/holds/${holdId}/confirm`, payload);
    return { ...response.data, clearance: settle(response.data.clearance) };
  },

  /** Leave the member cleared despite the lapse. */
  async dismissLapse(userId: string, holdId: string, payload: { note: string | null }): Promise<void> {
    await api.post(`/users/${userId}/clearance/holds/${holdId}/dismiss`, payload);
  },

  /** Record that an officer told the member themselves, which starts their notice. */
  async toldInPerson(userId: string, holdId: string): Promise<void> {
    await api.post(`/users/${userId}/clearance/holds/${holdId}/told`);
  },

  async getLapseSettings(): Promise<ClearanceLapseSettings> {
    const response = await api.get<ClearanceLapseSettings>('/organization/settings/clearance-lapses');
    return response.data;
  },

  async updateLapseSettings(settings: ClearanceLapseSettings): Promise<ClearanceLapseSettings> {
    const response = await api.patch<ClearanceLapseSettings>('/organization/settings/clearance-lapses', settings);
    return response.data;
  },

  /** What being not cleared to staff stops, and how training ends it. Only what is sent is written. */
  async updateClearanceSettings(settings: Partial<ClearanceSettings>): Promise<ClearanceSettings> {
    const response = await api.patch<ClearanceSettings>('/organization/settings/clearance', settings);
    return response.data;
  },
};
