/**
 * Past meetings whose attendance a secretary confirms before it counts toward
 * voting (`/api/v1/past-meetings`). Kept out of the response cache: a roll
 * carries excusal reasons, which may be medical.
 */

import api from './apiClient';
import type {
  PastMeetingConfirm,
  PastMeetingCreate,
  PastMeetingDetail,
  PastMeetingList,
  PastMeetingName,
  PastMeetingState,
} from '../types/pastMeeting';

const BASE = '/past-meetings';

export const pastMeetingService = {
  async list(state: PastMeetingState, offset = 0, limit = 50): Promise<PastMeetingList> {
    const response = await api.get<PastMeetingList>(BASE, { params: { state, offset, limit } });
    return response.data;
  },

  async pendingCount(): Promise<number> {
    const response = await api.get<{ pending: number }>(`${BASE}/pending-count`);
    return response.data.pending;
  },

  async get(meetingId: string): Promise<PastMeetingDetail> {
    const response = await api.get<PastMeetingDetail>(`${BASE}/${meetingId}`);
    return response.data;
  },

  async create(data: PastMeetingCreate): Promise<PastMeetingDetail> {
    const response = await api.post<PastMeetingDetail>(BASE, data);
    return response.data;
  },

  async matchNames(meetingId: string, text: string): Promise<PastMeetingName[]> {
    const response = await api.post<{ names: PastMeetingName[] }>(`${BASE}/${meetingId}/match-names`, { text });
    return response.data.names;
  },

  async confirm(meetingId: string, data: PastMeetingConfirm): Promise<void> {
    await api.post(`${BASE}/${meetingId}/confirm`, data);
  },

  async reopen(meetingId: string, reason: string): Promise<void> {
    await api.post(`${BASE}/${meetingId}/reopen`, { reason });
  },

  async dismiss(meetingId: string): Promise<void> {
    await api.post(`${BASE}/${meetingId}/dismiss`);
  },

  async restore(meetingId: string): Promise<void> {
    await api.post(`${BASE}/${meetingId}/restore`);
  },
};
