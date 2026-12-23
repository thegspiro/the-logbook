/**
 * meetingsServices — extracted from services/api.ts
 */

import api from './apiClient';
import type { MeetingRecord, MeetingAttendee, MeetingActionItem, MeetingsSummary } from './documentsService';
import { asArray } from '../utils/asArray';

/**
 * One row of `GET /meetings/{id}/attendance-waivers`, as
 * `AttendanceDashboardService.list_waivers` builds it (a plain dict, so
 * snake_case). Typed because the untyped response let the screen read
 * `user_name` / `reason`, which the endpoint never sends (MM6-1).
 */
export interface MeetingAttendanceWaiver {
  attendee_id: string;
  user_id: string;
  member_name: string;
  waiver_reason: string | null;
  /** Why the attendance figures do not count it: the member was there, or on leave. */
  superseded_by?: 'attended' | 'on_leave' | null;
  granted_by: string | null;
  granted_by_name: string | null;
  granted_at: string | null;
}

/**
 * One member's row of `GET /meetings/attendance/dashboard` (snake_case, as
 * the endpoint returns a plain dict). Every figure is the backend's — the
 * same calculation the ballot eligibility check uses — so the screen shows
 * these values and never recomputes them.
 */
export interface AttendanceDashboardMember {
  user_id: string;
  name: string;
  membership_tier: string;
  tier_name: string;
  hire_date: string | null;
  attendance_pct: number;
  meetings_attended: number;
  meetings_waived: number;
  meetings_on_leave: number;
  meetings_absent: number;
  total_meetings: number;
  eligible_meetings: number;
  voting_eligible: boolean;
  voting_blocked_reason: string | null;
}

export interface AttendanceDashboard {
  generated_at: string;
  period_months: number;
  meeting_type_filter: string | null;
  total_meetings_in_period: number;
  members: AttendanceDashboardMember[];
  summary: {
    total_members: number;
    avg_attendance_pct: number;
    voting_eligible_count: number;
    voting_blocked_by_attendance: number;
  };
}

export const meetingsService = {
  async getMeetings(params?: {
    meeting_type?: string;
    status?: string;
    search?: string;
    from_date?: string;
    skip?: number;
    limit?: number;
  }): Promise<{ meetings: MeetingRecord[]; total: number; skip: number; limit: number }> {
    const response = await api.get<{ meetings: MeetingRecord[]; total: number; skip: number; limit: number }>(
      '/meetings',
      { params }
    );
    return { ...response.data, meetings: asArray(response.data?.meetings) };
  },

  /**
   * Every meeting that matches, all pages. The list endpoint returns 100 unless
   * asked for more, so a screen that lists meetings showed only the newest.
   */
  async getAllMeetings(params?: { meeting_type?: string; search?: string }): Promise<MeetingRecord[]> {
    const PAGE = 500;
    const all: MeetingRecord[] = [];
    for (let skip = 0; ; skip += PAGE) {
      const { meetings } = await this.getMeetings({ ...params, skip, limit: PAGE });
      all.push(...meetings);
      if (meetings.length < PAGE) return all;
    }
  },

  async createMeeting(data: Record<string, unknown>): Promise<MeetingRecord> {
    const response = await api.post<MeetingRecord>('/meetings', data);
    return response.data;
  },

  async updateMeeting(meetingId: string, data: Record<string, unknown>): Promise<MeetingRecord> {
    const response = await api.patch<MeetingRecord>(`/meetings/${meetingId}`, data);
    return response.data;
  },

  async deleteMeeting(meetingId: string): Promise<void> {
    await api.delete(`/meetings/${meetingId}`);
  },

  async addAttendee(
    meetingId: string,
    data: { user_id: string; present?: boolean; excused?: boolean }
  ): Promise<MeetingAttendee> {
    const response = await api.post<MeetingAttendee>(`/meetings/${meetingId}/attendees`, data);
    return response.data;
  },

  async removeAttendee(meetingId: string, attendeeId: string): Promise<void> {
    await api.delete(`/meetings/${meetingId}/attendees/${attendeeId}`);
  },

  async updateActionItem(itemId: string, data: Record<string, unknown>): Promise<MeetingActionItem> {
    const response = await api.patch<MeetingActionItem>(`/meetings/action-items/${itemId}`, data);
    return response.data;
  },

  async deleteActionItem(itemId: string): Promise<void> {
    await api.delete(`/meetings/action-items/${itemId}`);
  },

  async getSummary(): Promise<MeetingsSummary> {
    const response = await api.get<MeetingsSummary>('/meetings/stats/summary');
    return response.data;
  },

  async getOpenActionItems(params?: { assigned_to?: string }): Promise<MeetingActionItem[]> {
    const response = await api.get<MeetingActionItem[]>('/meetings/action-items/open', { params });
    return asArray(response.data);
  },

  async getAttendanceDashboard(params?: {
    period_months?: number;
    meeting_type?: string;
  }): Promise<AttendanceDashboard> {
    const response = await api.get<AttendanceDashboard>('/meetings/attendance/dashboard', { params });
    return { ...response.data, members: asArray(response.data.members) };
  },

  async grantAttendanceWaiver(
    meetingId: string,
    data: { user_id: string; reason: string }
  ): Promise<Record<string, unknown>> {
    // The body, never params: the reason may be medical, and a query string
    // is written to access logs and URL history. The endpoint reads only the
    // body.
    const response = await api.post<Record<string, unknown>>(`/meetings/${meetingId}/attendance-waiver`, data);
    return response.data;
  },

  async getAttendanceWaivers(meetingId: string): Promise<MeetingAttendanceWaiver[]> {
    const response = await api.get<MeetingAttendanceWaiver[]>(`/meetings/${meetingId}/attendance-waivers`);
    return response.data;
  },

  async createFromEvent(eventId: string): Promise<MeetingRecord> {
    const response = await api.post<MeetingRecord>(`/meetings/from-event/${eventId}`);
    return response.data;
  },
};

// Minutes service re-exported from the minutes module for backward compatibility.
// New code should import from '@/modules/minutes/services/api'.
export { minutesService } from '../modules/minutes/services/api';

// Scheduling service moved to modules/scheduling/services/api.ts

// ============================================
// Reports Service
// ============================================
