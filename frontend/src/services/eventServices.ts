/**
 * eventServices — extracted from services/api.ts
 */

import type { AxiosError, AxiosRequestConfig } from 'axios';
import api from './apiClient';
import type {
  CheckInMonitoringStats,
  CheckInRequest,
  Event,
  EventAttendee,
  EventCancel,
  EventPostpone,
  EventCreate,
  EventListItem,
  EventStats,
  EventUpdate,
  ExternalAttendee,
  ExternalAttendeeCheckInResult,
  ExternalAttendeeCreate,
  RSVP,
  RSVPCreate,
} from '../types/event';
import { enqueueGeneric } from '../utils/genericOfflineQueue';
import { usePendingSyncStore } from '../stores/pendingSyncStore';
import { asArray } from '../utils/asArray';

export interface CSVImportRowError {
  row: number;
  error: string;
}

export interface CSVImportResponse {
  imported_count: number;
  errors: CSVImportRowError[];
}

export interface BulkAddAttendeesResult {
  created_count: number;
  /** Members left alone because they had already answered. */
  skipped_count: number;
  errors: Array<{ user_id: string; error: string }>;
}

export const eventService = {
  /**
   * Get all events with optional filtering
   */
  async getEvents(
    params?: {
      event_type?: string;
      start_after?: string;
      start_before?: string;
      end_after?: string;
      end_before?: string;
      include_cancelled?: boolean;
      include_drafts?: boolean;
      mandatory_only?: boolean;
      /** A series' first event: lists that series alone. */
      recurrence_series_id?: string;
      /** Most recent first, to page back through past events. */
      newest_first?: boolean;
      skip?: number;
      limit?: number;
    },
    config?: AxiosRequestConfig
  ): Promise<EventListItem[]> {
    const response = await api.get<EventListItem[]>('/events', { params, ...config });
    return asArray(response.data);
  },

  /**
   * Recent mandatory events the member was expected at and never checked in to.
   *
   * Deliberately not `getEvents({ mandatory_only, end_before })`: the server
   * additionally drops events held before the member was hired, events during
   * an approved leave, and events mandatory only for a membership type they do
   * not hold. The "Needs You" band says its rows clear as you respond, and none
   * of those three can be.
   */
  async getMissedMandatoryEvents(sinceDays?: number): Promise<EventListItem[]> {
    const response = await api.get<EventListItem[]>('/events/missed-mandatory', {
      params: sinceDays ? { since_days: sinceDays } : undefined,
    });
    return asArray(response.data);
  },

  /**
   * Create a new event
   */
  async createEvent(eventData: EventCreate): Promise<Event> {
    const response = await api.post<Event>('/events', eventData);
    return response.data;
  },

  /**
   * Publish a draft event
   */
  async publishEvent(eventId: string): Promise<Event> {
    const response = await api.post<Event>(`/events/${eventId}/publish`);
    return response.data;
  },

  /**
   * Get a specific event
   */
  async getEvent(eventId: string): Promise<Event> {
    const response = await api.get<Event>(`/events/${eventId}`);
    return response.data;
  },

  /**
   * Update an event
   */
  async updateEvent(eventId: string, eventData: EventUpdate): Promise<Event> {
    const response = await api.patch<Event>(`/events/${eventId}`, eventData);
    return response.data;
  },

  /**
   * Delete an event
   */
  async deleteEvent(eventId: string): Promise<void> {
    await api.delete(`/events/${eventId}`);
  },

  /**
   * Delete all events in a recurring series. With `fromEventId`, deletes that
   * occurrence and every later one and keeps the earlier ones; the backend
   * then ignores `deleteFutureOnly`, which cuts at the current time instead.
   */
  async deleteEventSeries(parentEventId: string, deleteFutureOnly = false, fromEventId?: string): Promise<void> {
    await api.delete(`/events/${parentEventId}/series`, {
      params: {
        delete_future_only: deleteFutureOnly,
        ...(fromEventId ? { from_event_id: fromEventId } : {}),
      },
    });
  },

  /**
   * Duplicate an event (copies all settings, no RSVPs)
   */
  async duplicateEvent(eventId: string): Promise<Event> {
    const response = await api.post<Event>(`/events/${eventId}/duplicate`);
    return response.data;
  },

  /**
   * Update this event and all future events in the recurring series
   */
  async updateFutureEvents(eventId: string, data: EventUpdate): Promise<{ updated_count: number }> {
    const response = await api.patch<{ updated_count: number }>(`/events/${eventId}/update-future`, data);
    return response.data;
  },

  /**
   * Cancel an event
   */
  async cancelEvent(eventId: string, cancelData: EventCancel): Promise<Event> {
    const response = await api.post<Event>(`/events/${eventId}/cancel`, cancelData);
    return response.data;
  },

  /**
   * Postpone an event to a new time: clears its check-ins, keeps its RSVPs
   */
  async postponeEvent(eventId: string, data: EventPostpone): Promise<Event> {
    const response = await api.post<Event>(`/events/${eventId}/postpone`, data);
    return response.data;
  },

  /**
   * Cancel all events in a recurring series
   */
  async cancelEventSeries(
    parentEventId: string,
    cancelData: EventCancel,
    cancelFutureOnly = false
  ): Promise<{ message: string; cancelled_count: number }> {
    const response = await api.post<{ message: string; cancelled_count: number }>(
      `/events/${parentEventId}/cancel-series?cancel_future_only=${cancelFutureOnly}`,
      cancelData
    );
    return response.data;
  },

  /**
   * Create or update an RSVP. When offline the request is enqueued and
   * resolved with an optimistic placeholder; the sync engine flushes
   * it when connectivity returns.
   */
  async createOrUpdateRSVP(eventId: string, rsvpData: RSVPCreate, override = false): Promise<RSVP> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      // The replay posts this URL as stored, so an override the member already
      // agreed to has to travel in it, or the phase gate refuses it again.
      const url = `/events/${eventId}/rsvp${override ? '?override=true' : ''}`;
      await enqueueGeneric('event-rsvp', url, rsvpData, `RSVP: ${rsvpData.status}`);
      void usePendingSyncStore.getState().refresh();
      return {
        id: 'pending-sync',
        event_id: eventId,
        user_id: '',
        status: rsvpData.status,
        guest_count: rsvpData.guest_count ?? 0,
        responded_at: new Date().toISOString(),
        checked_in: false,
        offline_pending: true,
      } as unknown as RSVP;
    }
    const response = await api.post<RSVP>(
      `/events/${eventId}/rsvp`,
      rsvpData,
      override ? { params: { override: true } } : undefined
    );
    return response.data;
  },

  /**
   * Record that the roster is about to be exported. The CSV is built in the
   * browser, so this is the server's only trace of it.
   */
  async recordAttendanceExport(eventId: string): Promise<void> {
    await api.post(`/events/${eventId}/rsvps/export-record`);
  },

  /**
   * Get all RSVPs for an event
   */
  async getEventRSVPs(eventId: string, status_filter?: string): Promise<RSVP[]> {
    // The endpoint serves 100 rows unless asked for more, and the roster, its
    // request counts and the attendance export are all made from this array:
    // a 101st member would be missing from every one of them. Paged to the
    // end, with the same ceiling as getEventAttendees below.
    const PAGE_SIZE = 200;
    const MAX_PAGES = 25;
    const all: RSVP[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = { ...(status_filter ? { status_filter } : {}), skip: page * PAGE_SIZE, limit: PAGE_SIZE };
      const response = await api.get<RSVP[]>(`/events/${eventId}/rsvps`, { params });
      const batch = asArray(response.data);
      all.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    return all;
  },

  /**
   * The going-only attendee list an ordinary member is allowed to see.
   *
   * Distinct from `getEventRSVPs`, which needs `events.manage` and returns
   * contact details and accommodation notes. Whether a member may see this at
   * all is decided per event, falling back to an organization default, so a
   * 403 is an ordinary answer rather than an error: it resolves to an empty
   * list and the caller simply renders nothing.
   */
  async getEventAttendees(eventId: string): Promise<EventAttendee[]> {
    // Paged rather than one shot: the endpoint caps a page at 500 and defaults
    // to 100, so a single request silently truncated a large event's roster —
    // the card would show "150" from going_count and only ever list 100 names.
    const PAGE_SIZE = 200;
    // A ceiling so a server that never returns a short page cannot spin here.
    // 5000 attendees is far past any department event; if one exists, the card
    // showing the first 5000 names is the right failure.
    const MAX_PAGES = 25;
    const all: EventAttendee[] = [];

    try {
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const response = await api.get<EventAttendee[]>(`/events/${eventId}/attendees`, {
          params: { skip: page * PAGE_SIZE, limit: PAGE_SIZE },
        });
        const batch = asArray(response.data);
        all.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }
      return all;
    } catch (err: unknown) {
      const status = (err as AxiosError).response?.status;
      if (status === 403 || status === 404) return [];
      throw err;
    }
  },

  /**
   * Check in an attendee
   */
  async checkInAttendee(eventId: string, checkInData: CheckInRequest): Promise<RSVP> {
    const response = await api.post<RSVP>(`/events/${eventId}/check-in`, checkInData);
    return response.data;
  },

  /**
   * Get event statistics
   */
  async getEventStats(eventId: string): Promise<EventStats> {
    const response = await api.get<EventStats>(`/events/${eventId}/stats`);
    return response.data;
  },

  /**
   * Get eligible members for check-in
   */
  async getEligibleMembers(eventId: string): Promise<Array<EligibleCheckInMember>> {
    const response = await api.get<EligibleCheckInMember[]>(`/events/${eventId}/eligible-members`);
    return response.data;
  },

  /**
   * Record actual start and end times for an event
   */
  async recordActualTimes(
    eventId: string,
    times: import('../types/event').RecordActualTimes
  ): Promise<import('../types/event').Event> {
    const response = await api.post<import('../types/event').Event>(`/events/${eventId}/record-times`, times);
    return response.data;
  },

  /**
   * Record, or clear with null, how many guests were counted at an outreach
   * event — the Outreach Impact report's actual figure for it.
   */
  /**
   * Outreach events overlapping [start, end), with their signup-sheet and crew
   * fill, for the Outreach Overview (events.manage). At most 93 days.
   */
  async getOutreachCalendar(start: string, end: string): Promise<import('../types/event').OutreachCalendarItem[]> {
    const response = await api.get<import('../types/event').OutreachCalendarItem[]>('/events/outreach-calendar', {
      params: { start, end },
    });
    return asArray(response.data);
  },

  /**
   * The rooms restricted meetings hold in [start, end) that the caller is not
   * invited to: time and room only. Empty for an events manager, who sees the
   * meetings themselves. At most 93 days.
   */
  async getBusyBlocks(start: string, end: string): Promise<import('../types/event').EventBusyBlock[]> {
    const response = await api.get<import('../types/event').EventBusyBlock[]>('/events/busy-blocks', {
      params: { start, end },
    });
    return asArray(response.data);
  },

  /** The volunteer signup sheet staffing an outreach event (events.manage). */
  async getStaffing(eventId: string): Promise<import('../types/event').EventStaffing> {
    const response = await api.get<import('../types/event').EventStaffing>(`/events/${eventId}/staffing`);
    return response.data;
  },

  /** The event's signup sheet seat by seat, for any member who may view it; 404 when there is none. */
  async getVolunteerSeats(eventId: string): Promise<import('../types/event').EventVolunteerSeatBoard> {
    const response = await api.get<import('../types/event').EventVolunteerSeatBoard>(
      `/events/${eventId}/staffing/seats`
    );
    return response.data;
  },

  /** Open a signup sheet on an outreach event created directly (events.manage). */
  async openStaffing(
    eventId: string,
    data: { roles: import('../types/event').StaffingRoleNeed[]; notes?: string | undefined }
  ): Promise<import('../types/event').EventStaffing> {
    const response = await api.post<import('../types/event').EventStaffing>(`/events/${eventId}/staffing`, data);
    return response.data;
  },

  /** Change how many people an open signup sheet requires in each role; 0 makes one optional (events.manage). */
  async setRequiredSeats(
    eventId: string,
    roles: import('../types/event').StaffingRoleRequired[]
  ): Promise<import('../types/event').EventStaffing> {
    const response = await api.patch<import('../types/event').EventStaffing>(`/events/${eventId}/staffing`, { roles });
    return response.data;
  },

  /** Email the chosen members asking for help with an event's own signup sheet (events.manage). */
  async sendVolunteerCall(
    eventId: string,
    data: {
      message?: string | undefined;
      member_classes?: string[] | undefined;
      member_statuses?: string[] | undefined;
      position_ids?: string[] | undefined;
    }
  ): Promise<import('../types/event').EventRequestVolunteerCallResult> {
    const response = await api.post<import('../types/event').EventRequestVolunteerCallResult>(
      `/events/${eventId}/volunteer-call`,
      data
    );
    return response.data;
  },

  /** Record what happened at an outreach event (events.manage); replaces what was recorded. */
  async setOutreachCloseout(
    eventId: string,
    data: import('../types/event').OutreachCloseoutUpdate
  ): Promise<import('../types/event').Event> {
    const response = await api.put<import('../types/event').Event>(`/events/${eventId}/outreach-closeout`, data);
    return response.data;
  },

  async setGuestHeadcount(eventId: string, guestHeadcount: number | null): Promise<import('../types/event').Event> {
    const response = await api.put<import('../types/event').Event>(`/events/${eventId}/guest-headcount`, {
      guest_headcount: guestHeadcount,
    });
    return response.data;
  },

  /**
   * Finalize attendance duration for all checked-in members who didn't check out.
   * Uses actual_end_time (if recorded) or end_datetime minus check-in time.
   * On a Training event the result also reports the training credit written.
   */
  async finalizeAttendance(eventId: string): Promise<import('../types/event').FinalizeAttendanceResult> {
    const response = await api.post<import('../types/event').FinalizeAttendanceResult>(
      `/events/${eventId}/finalize-attendance`
    );
    return response.data;
  },

  /**
   * Reopen a finalized event so attendance can be corrected, then re-finalized.
   * Requires the `events.reopen_attendance` permission — deliberately not part
   * of `events.manage`, which is what finalized it.
   */
  async reopenAttendance(eventId: string, reason?: string): Promise<import('../types/event').Event> {
    const response = await api.post<import('../types/event').Event>(`/events/${eventId}/reopen-attendance`, {
      reason: reason?.trim() || undefined,
    });
    return response.data;
  },

  async endEvent(eventId: string): Promise<import('../types/event').EndEventResult> {
    const response = await api.post<import('../types/event').EndEventResult>(`/events/${eventId}/end-event`);
    return response.data;
  },

  /**
   * Get QR code check-in data for an event
   */
  async getQRCheckInData(
    eventId: string,
    options: { scan?: boolean; code?: string | null } = {}
  ): Promise<import('../types/event').QRCheckInData> {
    // `_skipCache`: this payload reports whether the check-in window is open
    // *right now*, and both callers poll it to react to that flipping. The
    // shared client would serve it from cache for 30s and serve it stale for a
    // further 60s while revalidating in the background, so a window that opened
    // could go unnoticed for up to 90 seconds — the QR page would keep showing
    // its placeholder and the self-check-in page would keep withholding its
    // button while the backend was already accepting scans.
    // `scan`: the self-check-in page's first load, which the server records
    // once per member for the QR check-in analytics (RPT2-3).
    // `code`: from the scanned QR code or tag; a good one is answered with the
    // `check_in_pass` that selfCheckIn needs.
    const params = { ...(options.scan ? { scan: true } : {}), ...(options.code ? { code: options.code } : {}) };
    const response = await api.get<import('../types/event').QRCheckInData>(`/events/${eventId}/qr-check-in-data`, {
      _skipCache: true,
      ...(Object.keys(params).length > 0 ? { params } : {}),
    });
    return response.data;
  },

  /**
   * The event's own guest QR code token, or null when none is issued yet
   * (events.manage). `_skipCache` because the token is a credential: a stale
   * copy would keep showing a code for up to 90s after a manager reset it.
   */
  async getGuestCheckInLink(eventId: string): Promise<import('../types/event').GuestCheckInLink> {
    const response = await api.get<import('../types/event').GuestCheckInLink>(
      `/events/${eventId}/guest-check-in-link`,
      { _skipCache: true }
    );
    return response.data;
  },

  /** Issue the event's guest QR code, or return the one it has (idempotent). */
  async issueGuestCheckInLink(eventId: string): Promise<import('../types/event').GuestCheckInLink> {
    const response = await api.post<import('../types/event').GuestCheckInLink>(
      `/events/${eventId}/guest-check-in-link`
    );
    return response.data;
  },

  /** Replace the event's guest QR code; the previous one stops working at once. */
  async rotateGuestCheckInLink(eventId: string): Promise<import('../types/event').GuestCheckInLink> {
    const response = await api.post<import('../types/event').GuestCheckInLink>(
      `/events/${eventId}/guest-check-in-link/rotate`
    );
    return response.data;
  },

  /**
   * Check in to or out of an event (self-check-in/out via QR code)
   */
  async selfCheckIn(
    eventId: string,
    options: { isCheckout?: boolean; override?: boolean; checkInPass?: string | null | undefined } = {}
  ): Promise<import('../types/event').RSVP> {
    const response = await api.post<import('../types/event').RSVP>(
      `/events/${eventId}/self-check-in`,
      {
        is_checkout: options.isCheckout ?? false,
        ...(options.checkInPass ? { check_in_pass: options.checkInPass } : {}),
      },
      options.override ? { params: { override: true } } : undefined
    );
    return response.data;
  },

  /**
   * Get real-time check-in monitoring statistics
   */
  async getCheckInMonitoring(eventId: string): Promise<CheckInMonitoringStats> {
    const response = await api.get<CheckInMonitoringStats>(`/events/${eventId}/check-in-monitoring`);
    return response.data;
  },

  /**
   * Add an attendee to an event (manager action)
   */
  async addAttendee(
    eventId: string,
    data: import('../types/event').ManagerAddAttendee
  ): Promise<import('../types/event').RSVP> {
    const response = await api.post<import('../types/event').RSVP>(`/events/${eventId}/add-attendee`, data);
    return response.data;
  },

  /**
   * Bulk-add multiple attendees to an event (manager action)
   */
  async bulkAddAttendees(eventId: string, userIds: string[], status?: string): Promise<BulkAddAttendeesResult> {
    const response = await api.post<BulkAddAttendeesResult>(`/events/${eventId}/bulk-add-attendees`, {
      user_ids: userIds,
      status: status || 'going',
    });
    return response.data;
  },

  /**
   * Override attendance details for an RSVP (manager action)
   */
  async overrideAttendance(
    eventId: string,
    userId: string,
    data: import('../types/event').RSVPOverride
  ): Promise<import('../types/event').RSVP> {
    const response = await api.patch<import('../types/event').RSVP>(
      `/events/${eventId}/rsvps/${userId}/override`,
      data
    );
    return response.data;
  },

  /**
   * The caller's own attendance request for an event, and whether they may
   * make one now.
   */
  async getMyAttendancePetition(eventId: string): Promise<import('../types/event').MyAttendancePetition> {
    const response = await api.get<import('../types/event').MyAttendancePetition>(
      `/events/${eventId}/attendance-petitions/mine`
    );
    return response.data;
  },

  /**
   * Ask to be marked present at an event the caller has no check-in for.
   */
  async submitAttendancePetition(
    eventId: string,
    data: import('../types/event').AttendancePetitionCreate
  ): Promise<import('../types/event').AttendancePetition> {
    const response = await api.post<import('../types/event').AttendancePetition>(
      `/events/${eventId}/attendance-petitions`,
      data
    );
    return response.data;
  },

  /**
   * Every attendance request for an event (organizer or events.manage).
   */
  async getAttendancePetitions(eventId: string): Promise<import('../types/event').AttendancePetition[]> {
    const response = await api.get<import('../types/event').AttendancePetition[]>(
      `/events/${eventId}/attendance-petitions`
    );
    return asArray(response.data);
  },

  /**
   * Pending attendance requests across events, oldest first: on events the
   * caller organizes or is alternate for, or — `all`, events.manage only —
   * every event in the department.
   */
  async getPendingAttendancePetitions(
    scope: 'mine' | 'all' = 'mine'
  ): Promise<import('../types/event').PendingAttendancePetition[]> {
    const response = await api.get<import('../types/event').PendingAttendancePetition[]>(
      '/events/attendance-petitions/pending',
      { params: { scope } }
    );
    return asArray(response.data);
  },

  async approveAttendancePetition(
    eventId: string,
    petitionId: string,
    data: import('../types/event').AttendancePetitionApprove
  ): Promise<import('../types/event').AttendancePetition> {
    const response = await api.post<import('../types/event').AttendancePetition>(
      `/events/${eventId}/attendance-petitions/${petitionId}/approve`,
      data
    );
    return response.data;
  },

  /**
   * Withdraw the caller's own attendance request while it is still pending.
   */
  async withdrawAttendancePetition(eventId: string): Promise<void> {
    await api.delete(`/events/${eventId}/attendance-petitions/mine`);
  },

  async rejectAttendancePetition(
    eventId: string,
    petitionId: string,
    reviewNote: string
  ): Promise<import('../types/event').AttendancePetition> {
    const response = await api.post<import('../types/event').AttendancePetition>(
      `/events/${eventId}/attendance-petitions/${petitionId}/reject`,
      { review_note: reviewNote }
    );
    return response.data;
  },

  /**
   * Remove an attendee's RSVP from an event (manager action)
   */
  async removeAttendee(eventId: string, userId: string): Promise<void> {
    await api.delete(`/events/${eventId}/rsvps/${userId}`);
  },

  // Event Attachments
  async getAttachments(eventId: string): Promise<import('../types/event').EventAttachment[]> {
    const response = await api.get<import('../types/event').EventAttachment[]>(`/events/${eventId}/attachments`);
    return response.data;
  },

  async uploadAttachment(
    eventId: string,
    file: File,
    description?: string
  ): Promise<import('../types/event').EventAttachmentUploadResponse> {
    const formData = new FormData();
    formData.append('file', file);
    if (description) formData.append('description', description);
    const response = await api.post<import('../types/event').EventAttachmentUploadResponse>(
      `/events/${eventId}/attachments`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return response.data;
  },

  async deleteAttachment(eventId: string, attachmentId: string): Promise<void> {
    await api.delete(`/events/${eventId}/attachments/${attachmentId}`);
  },

  getAttachmentDownloadUrl(eventId: string, attachmentId: string): string {
    return `/api/v1/events/${eventId}/attachments/${attachmentId}/download`;
  },

  // Event Templates
  async getTemplates(includeInactive?: boolean): Promise<import('../types/event').EventTemplate[]> {
    // The endpoint answers with 100 unless asked for more, and never over 200.
    const limit = 200;
    const all: import('../types/event').EventTemplate[] = [];
    for (;;) {
      const response = await api.get<import('../types/event').EventTemplate[]>('/events/templates', {
        params: { ...(includeInactive && { include_inactive: true }), skip: all.length, limit },
      });
      all.push(...response.data);
      if (response.data.length < limit) return all;
    }
  },

  /** The ready-made outreach templates this department can add (events.manage). */
  async getTemplateStarters(): Promise<import('../types/event').EventTemplateStarter[]> {
    const response = await api.get<import('../types/event').EventTemplateStarter[]>('/events/templates/starters');
    return response.data;
  },

  /** Copy a starter into the department's own templates (events.manage). */
  async addTemplateStarter(key: string): Promise<import('../types/event').EventTemplate> {
    const response = await api.post<import('../types/event').EventTemplate>(
      `/events/templates/starters/${encodeURIComponent(key)}`
    );
    return response.data;
  },

  async createTemplate(
    data: import('../types/event').EventTemplateCreate
  ): Promise<import('../types/event').EventTemplate> {
    const response = await api.post<import('../types/event').EventTemplate>('/events/templates', data);
    return response.data;
  },

  async getTemplate(templateId: string): Promise<import('../types/event').EventTemplate> {
    const response = await api.get<import('../types/event').EventTemplate>(`/events/templates/${templateId}`);
    return response.data;
  },

  async updateTemplate(
    templateId: string,
    data: Partial<import('../types/event').EventTemplateCreate>
  ): Promise<import('../types/event').EventTemplate> {
    const response = await api.patch<import('../types/event').EventTemplate>(`/events/templates/${templateId}`, data);
    return response.data;
  },

  async deleteTemplate(templateId: string): Promise<void> {
    await api.delete(`/events/templates/${templateId}`);
  },

  /**
   * RSVP to all future events in a recurring series
   */
  /**
   * RSVP to every future occurrence of a series. A "going" response to a
   * series with training sessions ahead of the member's phase is a 409 listing
   * them (see getSeriesPhaseGateWarning); repeat with `override` once the
   * member has confirmed.
   */
  async rsvpToSeries(
    parentEventId: string,
    rsvpData: RSVPCreate,
    override = false
  ): Promise<{ message: string; rsvp_count: number; skipped_count?: number }> {
    const response = await api.post<{ message: string; rsvp_count: number; skipped_count?: number }>(
      `/events/${parentEventId}/rsvp-series`,
      rsvpData,
      override ? { params: { override: true } } : undefined
    );
    return response.data;
  },

  // Recurring Events
  async createRecurringEvent(
    data: import('../types/event').RecurringEventCreate
  ): Promise<import('../types/event').Event[]> {
    const response = await api.post<import('../types/event').Event[]>('/events/recurring', data);
    return response.data;
  },

  // Module Settings
  async getModuleSettings(): Promise<import('../types/event').EventModuleSettings> {
    const response = await api.get<import('../types/event').EventModuleSettings>('/events/settings');
    return response.data;
  },
  async updateModuleSettings(
    data: Partial<import('../types/event').EventModuleSettings>
  ): Promise<import('../types/event').EventModuleSettings> {
    const response = await api.patch<import('../types/event').EventModuleSettings>('/events/settings', data);
    return response.data;
  },
  /** Positions by name, for the attendance-request fallback (events.manage). */
  async getFallbackPositionOptions(): Promise<import('../types/event').EventPositionOption[]> {
    const response = await api.get<import('../types/event').EventPositionOption[]>('/events/settings/position-options');
    return asArray(response.data);
  },

  /**
   * Hand an event to a new organizer and alternate. With scope 'future' on a
   * recurring event, every upcoming occurrence moves too.
   */
  async transferEvent(
    eventId: string,
    data: import('../types/event').EventTransferRequest
  ): Promise<import('../types/event').EventTransferResponse> {
    const response = await api.post<import('../types/event').EventTransferResponse>(
      `/events/${eventId}/transfer`,
      data
    );
    return response.data;
  },

  async getVisibleEventTypes(): Promise<import('../types/event').EventType[]> {
    const response = await api.get<{ visible_event_types: import('../types/event').EventType[] }>(
      '/events/visible-event-types'
    );
    return response.data.visible_event_types;
  },
  async getVisibleEventTypesWithCategories(): Promise<{
    visible_event_types: import('../types/event').EventType[];
    custom_event_categories: import('../types/event').EventCategoryConfig[];
    visible_custom_categories: string[];
    membership_types: { value: string; label: string }[];
    /** Absent from a backend that predates the setting. */
    mandatory_rsvp_window_days?: number | undefined;
  }> {
    const response = await api.get<{
      visible_event_types: import('../types/event').EventType[];
      custom_event_categories: import('../types/event').EventCategoryConfig[];
      visible_custom_categories: string[];
      membership_types: { value: string; label: string }[];
      mandatory_rsvp_window_days?: number | undefined;
    }>('/events/visible-event-types');
    return response.data;
  },

  // External Attendees
  async getExternalAttendees(eventId: string): Promise<ExternalAttendee[]> {
    const response = await api.get<ExternalAttendee[]>(`/events/${eventId}/external-attendees`);
    return response.data;
  },
  async addExternalAttendee(eventId: string, data: ExternalAttendeeCreate): Promise<ExternalAttendee> {
    const response = await api.post<ExternalAttendee>(`/events/${eventId}/external-attendees`, data);
    return response.data;
  },
  async checkInExternalAttendee(eventId: string, attendeeId: string): Promise<ExternalAttendeeCheckInResult> {
    const response = await api.patch<ExternalAttendeeCheckInResult>(
      `/events/${eventId}/external-attendees/${attendeeId}/check-in`
    );
    return response.data;
  },
  async removeExternalAttendee(eventId: string, attendeeId: string): Promise<void> {
    await api.delete(`/events/${eventId}/external-attendees/${attendeeId}`);
  },

  /**
   * Send reminders for an event (non-respondents or all members)
   */
  async sendReminders(
    eventId: string,
    reminderType: 'non_respondents' | 'all'
  ): Promise<{ message: string; sent_count: number }> {
    const response = await api.post<{ message: string; sent_count: number }>(`/events/${eventId}/send-reminders`, {
      reminder_type: reminderType,
    });
    return response.data;
  },

  /**
   * Send a notification about an event (announcement, reminder, follow-up, etc.)
   */
  async sendEventNotification(
    eventId: string,
    data: {
      notification_type: 'announcement' | 'reminder' | 'follow_up' | 'missed_event' | 'check_in_confirmation';
      message?: string | undefined;
      target?: 'all' | 'going' | 'not_responded' | 'checked_in' | 'not_checked_in' | undefined;
    }
  ): Promise<{ message: string; recipients_count: number }> {
    const response = await api.post<{ message: string; recipients_count: number }>(`/events/${eventId}/notify`, data);
    return response.data;
  },

  /**
   * Get RSVP change history for an event (admin only)
   */
  async getRSVPHistory(eventId: string, limit?: number): Promise<import('../types/event').RSVPHistory[]> {
    const params = limit ? { limit } : undefined;
    const response = await api.get<import('../types/event').RSVPHistory[]>(`/events/${eventId}/rsvp-history`, {
      params,
    });
    return response.data;
  },

  /**
   * Import events from a CSV file
   */
  async importEventsCSV(file: File): Promise<CSVImportResponse> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<CSVImportResponse>('/events/import-csv', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  /**
   * Get analytics summary for attendance trends dashboard (#44, #46, #47)
   */
  async getAnalyticsSummary(params?: Record<string, string>): Promise<Record<string, unknown>> {
    const response = await api.get<Record<string, unknown>>('/events/analytics/summary', { params });
    return response.data;
  },
};

// ============================================
// Event Request Pipeline Service
// ============================================

export const eventRequestService = {
  async getForms(params?: { skip?: number; limit?: number }): Promise<import('./formTypes').FormsListResponse> {
    const response = await api.get<import('./formTypes').FormsListResponse>('/event-requests/forms', { params });
    return response.data;
  },
  async listRequests(params?: {
    status?: string;
    outreach_type?: string;
  }): Promise<import('../types/event').EventRequestListItem[]> {
    const response = await api.get<import('../types/event').EventRequestListItem[]>('/event-requests', { params });
    return response.data;
  },
  /** Enter a request taken by phone, email or in person (events.manage). */
  async createRequest(
    data: import('../types/event').EventRequestStaffCreate
  ): Promise<import('../types/event').EventRequest> {
    const response = await api.post<import('../types/event').EventRequest>('/event-requests', data);
    return response.data;
  },
  async getRequest(requestId: string): Promise<import('../types/event').EventRequest> {
    const response = await api.get<import('../types/event').EventRequest>(`/event-requests/${requestId}`);
    return response.data;
  },
  async updateRequestStatus(
    requestId: string,
    data: {
      status: string;
      notes?: string | undefined;
      decline_reason?: string | undefined;
      assigned_to?: string | undefined;
      event_id?: string | undefined;
    }
  ): Promise<{ message: string; status: string }> {
    const response = await api.patch<{ message: string; status: string }>(`/event-requests/${requestId}/status`, data);
    return response.data;
  },
  async checkPublicStatus(token: string): Promise<import('../types/event').EventRequestPublicStatus> {
    const response = await api.get<import('../types/event').EventRequestPublicStatus>(
      `/event-requests/status/${token}`
    );
    return response.data;
  },
  async updateTaskCompletion(
    requestId: string,
    data: { task_id: string; completed: boolean; notes?: string }
  ): Promise<{ message: string; task_completions: Record<string, unknown>; status: string }> {
    const response = await api.patch<{ message: string; task_completions: Record<string, unknown>; status: string }>(
      `/event-requests/${requestId}/tasks`,
      data
    );
    return response.data;
  },
  async assignRequest(
    requestId: string,
    data: { assigned_to: string; notes?: string }
  ): Promise<{ message: string; assigned_to: string; assignee_name: string }> {
    const response = await api.patch<{ message: string; assigned_to: string; assignee_name: string }>(
      `/event-requests/${requestId}/assign`,
      data
    );
    return response.data;
  },
  async addComment(
    requestId: string,
    data: { message: string }
  ): Promise<import('../types/event').EventRequestActivity> {
    const response = await api.post<import('../types/event').EventRequestActivity>(
      `/event-requests/${requestId}/comments`,
      data
    );
    return response.data;
  },
  async scheduleRequest(
    requestId: string,
    data: {
      event_date: string;
      event_end_date?: string | undefined;
      /** Omitted keeps the request's room; null clears it. */
      location_id?: string | null | undefined;
      /** Omitted keeps the request's setup time; null clears it. */
      volunteer_setup_minutes?: number | null | undefined;
      notes?: string | undefined;
      create_calendar_event?: boolean | undefined;
      acknowledge_conflicts?: boolean | undefined;
    }
  ): Promise<{ message: string; status: string; event_date: string; event_id?: string }> {
    const response = await api.patch<{ message: string; status: string; event_date: string; event_id?: string }>(
      `/event-requests/${requestId}/schedule`,
      data
    );
    return response.data;
  },
  async postponeRequest(
    requestId: string,
    data: {
      reason?: string | undefined;
      new_event_date?: string | undefined;
      new_event_end_date?: string | undefined;
      acknowledge_conflicts?: boolean | undefined;
    }
  ): Promise<{ message: string; status: string }> {
    const response = await api.patch<{ message: string; status: string }>(
      `/event-requests/${requestId}/postpone`,
      data
    );
    return response.data;
  },
  async publicCancelRequest(
    token: string,
    data: { reason?: string | undefined }
  ): Promise<{ message: string; status: string }> {
    const response = await api.post<{ message: string; status: string }>(
      `/event-requests/status/${token}/cancel`,
      data
    );
    return response.data;
  },
  async sendTemplateEmail(
    requestId: string,
    data: { template_id: string; additional_context?: Record<string, string> }
  ): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>(`/event-requests/${requestId}/send-email`, data);
    return response.data;
  },
  async listEmailTemplates(): Promise<import('../types/event').EmailTemplate[]> {
    const response = await api.get<import('../types/event').EmailTemplate[]>('/event-requests/email-templates');
    return asArray(response.data);
  },
  async createEmailTemplate(data: {
    name: string;
    subject: string;
    body_html: string;
    body_text?: string | undefined;
    trigger?: string | undefined;
    trigger_days_before?: number | undefined;
  }): Promise<import('../types/event').EmailTemplate> {
    const response = await api.post<import('../types/event').EmailTemplate>('/event-requests/email-templates', data);
    return response.data;
  },
  async deleteEmailTemplate(templateId: string): Promise<{ message: string }> {
    const response = await api.delete<{ message: string }>(`/event-requests/email-templates/${templateId}`);
    return response.data;
  },
  async getStaffing(requestId: string): Promise<import('../types/event').EventRequestStaffing> {
    const response = await api.get<import('../types/event').EventRequestStaffing>(
      `/event-requests/${requestId}/staffing`
    );
    return response.data;
  },
  /**
   * The outreach roles, and the event types that can open a signup sheet:
   * what the event and template forms need to offer one.
   */
  async getStaffingVocabulary(): Promise<{
    roles: import('../types/event').OutreachRole[];
    staffableEventTypes: string[];
  }> {
    const response = await api.get<{
      roles: import('../types/event').OutreachRole[];
      staffable_event_types?: string[];
    }>('/event-requests/outreach-roles');
    return {
      roles: response.data.roles ?? [],
      staffableEventTypes: response.data.staffable_event_types ?? [],
    };
  },
  async getOutreachRoles(): Promise<import('../types/event').OutreachRole[]> {
    const response = await api.get<{ roles: import('../types/event').OutreachRole[] }>(
      '/event-requests/outreach-roles'
    );
    return response.data.roles;
  },
  async openStaffing(
    requestId: string,
    data: { roles: import('../types/event').StaffingRoleNeed[]; notes?: string | undefined }
  ): Promise<import('../types/event').EventRequestStaffing> {
    const response = await api.post<import('../types/event').EventRequestStaffing>(
      `/event-requests/${requestId}/staffing`,
      data
    );
    return response.data;
  },
  /** Change how many people an open signup sheet requires in each role; 0 makes one optional (events.manage). */
  async setRequiredSeats(
    requestId: string,
    roles: import('../types/event').StaffingRoleRequired[]
  ): Promise<import('../types/event').EventRequestStaffing> {
    const response = await api.patch<import('../types/event').EventRequestStaffing>(
      `/event-requests/${requestId}/staffing`,
      { roles }
    );
    return response.data;
  },

  /** Email the requester their status link, because the organizer chose to (events.manage). */
  async emailStatusLink(
    requestId: string,
    data: { message?: string | undefined }
  ): Promise<{ message: string; status_link_sent_at: string }> {
    const response = await api.post<{ message: string; status_link_sent_at: string }>(
      `/event-requests/${requestId}/status-link`,
      data
    );
    return response.data;
  },
  async sendVolunteerCall(
    requestId: string,
    data: {
      message?: string | undefined;
      /** Legacy filter on the combined field; prefer the three below. */
      membership_types?: string[] | undefined;
      member_classes?: string[] | undefined;
      member_statuses?: string[] | undefined;
      position_ids?: string[] | undefined;
    }
  ): Promise<import('../types/event').EventRequestVolunteerCallResult> {
    const response = await api.post<import('../types/event').EventRequestVolunteerCallResult>(
      `/event-requests/${requestId}/volunteer-call`,
      data
    );
    return response.data;
  },
  async generateForm(): Promise<{ message: string; form_id: string; public_slug: string; public_url: string }> {
    const response = await api.post<{ message: string; form_id: string; public_slug: string; public_url: string }>(
      '/event-requests/generate-form'
    );
    return response.data;
  },
};

export interface UserInventoryItem {
  assignment_id: string;
  item_id: string;
  item_name: string;
  serial_number?: string;
  asset_tag?: string;
  condition: string;
  assigned_date: string;
  category_name?: string;
  quantity?: number;
}

export interface UserCheckoutItem {
  checkout_id: string;
  item_id: string;
  item_name: string;
  user_id?: string;
  user_name?: string;
  checked_out_at: string;
  expected_return_at?: string;
  is_overdue: boolean;
  checkout_reason?: string;
}

export interface UserIssuedItem {
  issuance_id: string;
  item_id: string;
  item_name: string;
  quantity_issued: number;
  issued_at: string;
  size?: string;
  category_name?: string;
}

export interface UserInventoryResponse {
  permanent_assignments: UserInventoryItem[];
  active_checkouts: UserCheckoutItem[];
  issued_items: UserIssuedItem[];
}

export interface InventoryCategory {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  item_type: string;
  parent_category_id?: string;
  requires_assignment: boolean;
  requires_serial_number: boolean;
  requires_maintenance: boolean;
  low_stock_threshold?: number;
  nfpa_tracking_enabled: boolean;
  /** Members may check items in this category out at the self-service kiosk. */
  allow_self_checkout: boolean;
  /** Days a kiosk loan runs before it is due back; null = no due date. */
  self_checkout_loan_days: number | null;
  active: boolean;
  created_at: string;
  updated_at: string;
  /** Active items filed here. Sent by the medical category list only. */
  item_count?: number | null;
  /**
   * Another active category under the same parent (and on the same page) has
   * this name. Only duplicates stored before names were checked can be in this
   * state; the category lists set it so an officer can rename one.
   */
  duplicate_name?: boolean;
}

/** A truck position whose stock is assumed at its target, because no crew has counted it. */
export interface UncountedPosition {
  template_item_id: string;
  /** The vehicle to open to count it; null for a checklist written for an apparatus type. */
  apparatus_id: string | null;
  /** As the checklist names it: "Medic 3 › Main Compartment › Jump Bag". */
  where: string;
}

export interface InventoryItem {
  id: string;
  organization_id: string;
  // Nullable, not merely absent: the API serializes `Optional[UUID] = None`
  // as an explicit null for an uncategorised item, so code that only allowed
  // `string | undefined` was describing a response shape the backend does not
  // send -- and a test had to cast a real null away to say so.
  category_id?: string | null;
  category_name?: string;
  name: string;
  description?: string;
  manufacturer?: string;
  model_number?: string;
  /** Other names the item goes by ("BVM" for "Bag Valve Mask"); the checklist matcher looks through them. */
  also_called?: string[] | null;
  serial_number?: string;
  asset_tag?: string;
  barcode?: string;
  purchase_date?: string;
  purchase_price?: number;
  current_value?: number;
  replacement_cost?: number;
  vendor?: string;
  /** Linked vendor record; takes priority over the free-text `vendor` for display. */
  vendor_id?: string;
  /** Resolved name of the linked vendor, sent by the item list and detail endpoints. */
  vendor_name?: string;
  warranty_expiration?: string;
  location_id?: string;
  storage_location?: string;
  storage_area_id?: string;
  size?: string;
  color?: string;
  station?: string;
  condition: string;
  status: string;
  status_notes?: string;
  tracking_type: string; // "individual" or "pool"
  quantity: number;
  quantity_issued: number;
  unit_of_measure?: string;
  reorder_point?: number;
  /**
   * Carried on the apparatus only, with no stock-room supply behind it (a
   * LUCAS device, a cardiac monitor). Its shelf counts as 0 and it is judged
   * on the trucks alone.
   */
  apparatus_only?: boolean;
  /**
   * Ready units across the item's in-date stock lots.
   *
   * Lots and `quantity` are separate ledgers — receiving a lot does not touch
   * `quantity`, and an equipment-check swap decrements only the lot — so for a
   * consumable kept as dated stock this is the real count and `quantity` is
   * whatever it was last set to. Null when the item has no lots.
   */
  lot_stock?: number | null;
  /** True when the item is stocked as lots, so `lot_stock` is the count to show. */
  is_lot_stocked?: boolean;
  /**
   * Soonest expiry among lots still holding stock, expired ones included, and
   * its distance in days from the department's today. Sent by the medical
   * supply list only.
   */
  next_expiration_date?: string | null;
  days_until_next_expiration?: number | null;
  /** Whether the soonest-expiring units are on the shelf or aboard an apparatus. */
  next_expiration_location?: 'shelf' | 'apparatus' | null;
  /** Where those units are: the storage path, or "Medic 1 › Jump Bag". */
  next_expiration_where?: string | null;
  /** "Station 1 › Supply Room › Shelf 2". Sent by the medical supply list only. */
  storage_path?: string | null;
  /** How many apparatus checklists carry it. Sent by the medical supply list only. */
  apparatus_count?: number | null;
  /** Each position carrying it, as the checklist names it: "Medic 1 › Main Compartment › Jump Bag". Medical list only. */
  apparatus_places?: string[] | null;
  /** In-date units on the trucks, and how many positions entered it uncounted (at their target). Medical list only. */
  apparatus_stock?: number | null;
  apparatus_uncounted?: number | null;
  /** The positions behind `apparatus_uncounted`, and the apparatus to open to count each. Medical list only. */
  apparatus_uncounted_places?: UncountedPosition[] | null;
  /** At or below the reorder point on shelf plus trucks — the server's call. Medical list only. */
  is_low_stock?: boolean | null;
  last_inspection_date?: string;
  next_inspection_due?: string;
  inspection_interval_days?: number;
  assigned_to_user_id?: string;
  /** Only the item detail endpoint sends this; list endpoints leave it unset. */
  assigned_to_name?: string;
  assigned_date?: string;
  min_rank_order?: number | null;
  restricted_to_positions?: string[] | null;
  notes?: string;
  standard_size?: string;
  /** The primary garment attribute, derived from `style_attributes`. */
  style?: string;
  /** The garment's full style: sleeve / fit / neckline / closure. */
  style_attributes?: string[] | null;
  variant_group_id?: string;
  /** When a label was last confirmed printed. Null means the item needs one,
   *  including after the value its label encodes changed. */
  label_printed_at?: string | null;
  label_printed_by?: string | null;
  /** Who confirmed the label, by name; the detail endpoint sends it to managers only. */
  label_printed_by_name?: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
  /**
   * The requesting member's own pin position, 0-based, or null/absent when
   * they have not pinned this item. Personal to the caller — two admins
   * reading the same item see different values here, by design.
   */
  pin_position?: number | null;
  /**
   * The group this row was filed under, when the request asked for a grouping.
   * Reported by the server — never re-derived here, because colour keys
   * lower-cased, location follows a COALESCE over the full locations table,
   * item_type lives on the category and an enum keys to its value.
   */
  group_key?: string | null;
}

/**
 * One bucket of a grouped items list.
 *
 * Counts cover every matching item, not the loaded page, and are split by
 * availability because groups render inside the Available and Unavailable
 * sections — so one dimension value can head two sections with different
 * tallies.
 */
export interface ItemGroupCount {
  /** null when the item has no value on this dimension — shown as "Unspecified". */
  key: string | null;
  label: string | null;
  available_count: number;
  unavailable_count: number;
}

/** One entry in a member's pinned inventory shortlist. */
export interface ItemPin {
  id: string;
  item_id: string;
  /** 0-based; 0 is the front of the list. Kept contiguous by the backend. */
  position: number;
  created_at: string;
}

export interface LowStockAlert {
  category_id: string;
  category_name: string;
  item_type: string;
  current_stock: number;
  threshold: number;
  /** `id` lets a reorder raised from the alert link the item (W41-5). */
  items?: Array<{ id?: string | null; name: string; quantity: number }>;
}

export interface MaintenanceRecord {
  id: string;
  organization_id: string;
  item_id: string;
  maintenance_type: string;
  scheduled_date?: string;
  completed_date?: string;
  next_due_date?: string;
  performed_by?: string;
  performed_by_name?: string;
  vendor_name?: string;
  cost?: number;
  condition_before?: string;
  condition_after?: string;
  description?: string;
  parts_replaced?: string[];
  parts_cost?: number;
  labor_hours?: number;
  passed?: boolean;
  notes?: string;
  issues_found?: string[];
  is_completed: boolean;
  created_at: string;
  updated_at: string;
}

export interface MaintenanceRecordCreate {
  item_id: string;
  maintenance_type: string;
  scheduled_date?: string;
  completed_date?: string;
  next_due_date?: string;
  performed_by?: string;
  vendor_name?: string;
  cost?: number;
  condition_before?: string;
  condition_after?: string;
  description?: string;
  parts_replaced?: string[];
  parts_cost?: number;
  labor_hours?: number;
  passed?: boolean;
  notes?: string;
  issues_found?: string[];
  is_completed?: boolean;
}

export interface StorageAreaResponse {
  id: string;
  organization_id: string;
  name: string;
  label?: string;
  description?: string;
  storage_type: string;
  parent_id?: string;
  location_id?: string;
  barcode?: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  children: StorageAreaResponse[];
  item_count: number;
  location_name?: string;
  parent_name?: string;
}

export interface StorageAreaCreate {
  name: string;
  label?: string | null | undefined;
  description?: string | null | undefined;
  storage_type: string;
  parent_id?: string | null | undefined;
  location_id?: string | null | undefined;
  barcode?: string | null | undefined;
  sort_order?: number | null | undefined;
}

/** Values accepted by the backend's inventory EquipmentRequestCreate schema. */
export type RequestTypeLiteral = 'checkout' | 'issuance' | 'purchase' | 'return';
export type RequestPriorityLiteral = 'low' | 'normal' | 'high';

export interface EquipmentRequestItem {
  id: string;
  requester_id: string;
  requester_name?: string;
  item_name: string;
  item_id?: string;
  category_id?: string;
  category_name?: string;
  requested_item?: {
    tracking_type: string;
    status: string;
    available_quantity: number;
    /** The referenced item's own size, so the reviewer can compare it with `requested_size`. */
    size?: string | null;
    min_rank_order?: number | null;
    restricted_to_positions?: string[] | null;
    /** The two restrictions above in words: the lowest rank allowed, and position names. */
    min_rank_name?: string | null;
    restricted_position_names?: string[];
  };
  quantity: number;
  request_type: RequestTypeLiteral;
  requested_duration: 'temporary' | 'ongoing';
  /** Size the member asked for. Present even when no catalog item matched it. */
  requested_size?: string | null;
  priority: RequestPriorityLiteral;
  reason?: string;
  status: string;
  reviewed_by?: string;
  reviewer_name?: string;
  reviewed_at?: string;
  review_notes?: string;
  observed_condition?: string;
  verified_identifier?: string;
  received_quantity?: number;
  follow_up_type?: string;
  follow_up_id?: string;
  fulfilled_by?: string;
  fulfilled_at?: string;
  fulfillment_type?: string;
  fulfillment_reference_id?: string;
  created_at: string;
  updated_at: string;
}

/** One size/colour/style of a requestable product. */
export interface RequestableVariant {
  /** Null when the member's own size is offered but the department stocks none. */
  item_id?: string | null;
  size?: string | null;
  size_label?: string | null;
  color?: string | null;
  style?: string | null;
  style_attributes?: string[] | null;
  /** Server-rendered composite label, e.g. "Men's Long Sleeve Polo". */
  style_label?: string | null;
  available: number;
}

/**
 * A product a member may request, with its size variants collapsed into it.
 *
 * The quartermaster's flat catalog (`InventoryItem[]`) is a different shape on
 * purpose: a shirt stocked in seven sizes is seven rows there and one row here.
 */
export interface RequestableProduct {
  key: string;
  name: string;
  description?: string | null;
  category_id?: string | null;
  category_name?: string | null;
  tracking_type: string;
  has_sizes: boolean;
  /** Which stored member size this product defaults from, e.g. `shirt`. */
  size_field?: string | null;
  /** The member's own size on file, shown even when nothing in stock matches. */
  member_size?: string | null;
  /** The stocked variant size matching `member_size`, when there is one. */
  suggested_size?: string | null;
  /** The variant to preselect, as a whole identity — a size alone cannot
   *  choose between a men's and a women's cut of the same size. */
  suggested_variant?: RequestableVariant | null;
  total_available: number;
  variants: RequestableVariant[];
}

export interface RequestableCategory {
  id: string;
  name: string;
}

export interface RequestableCatalogResponse {
  products: RequestableProduct[];
  categories: RequestableCategory[];
}

/**
 * One catalog row the fulfil picker may offer, already judged by the backend.
 *
 * `available`, `size` and `matches_requested_size` are decided by
 * `InventoryService` rather than re-derived here: the browser previously kept
 * its own copy of the size-alias table and the unissuable status/condition
 * sets, and both drifted from the service that accepts or rejects the
 * fulfilment.
 */
export interface FulfillmentOption {
  item_id: string;
  name: string;
  /** Serial number, asset tag or barcode — whichever the row carries. */
  identifier?: string | null;
  size?: string | null;
  size_label?: string | null;
  status?: string | null;
  tracking_type?: string | null;
  /** Units `issue_from_pool` would actually accept, not the shelf count. */
  available: number;
  /** False only under the substitution override, which browses wider. */
  compatible: boolean;
  matches_requested_size: boolean;
}

export interface FulfillmentOptionsResponse {
  request_id: string;
  requested_size?: string | null;
  quantity: number;
  /** The row to preselect, or null when the choice is genuinely ambiguous. */
  suggested_item_id?: string | null;
  /** Whether the requested size is on hand in the requested product. */
  requested_size_available: boolean;
  can_fulfill_now: boolean;
  /** More rows matched than `limit`; the least useful were dropped. */
  truncated: boolean;
  options: FulfillmentOption[];
}

export interface WriteOffRequestItem {
  id: string;
  item_id?: string;
  item_name: string;
  item_serial_number?: string;
  item_asset_tag?: string;
  item_value?: number;
  reason: string;
  description: string;
  status: string;
  requested_by?: string;
  requester_name?: string;
  reviewed_by?: string;
  reviewer_name?: string;
  reviewed_at?: string;
  review_notes?: string;
  clearance_id?: string;
  clearance_record?: string;
  current_holder?: string;
  current_status?: string;
  replacement_value?: number;
  linked_charge_record?: string;
  open_maintenance_record?: string;
  active_assignment_count: number;
  active_checkout_count: number;
  active_issuance_count: number;
  acknowledgement_required: boolean;
  acknowledgement_threshold?: number;
  holder_signature?: string;
  created_at?: string;
}

export interface InventoryItemCreate {
  category_id?: string | null | undefined;
  name: string;
  description?: string | null | undefined;
  manufacturer?: string | null | undefined;
  model_number?: string | null | undefined;
  /** `[]` clears on update; omit on create when empty. */
  also_called?: string[] | null | undefined;
  serial_number?: string | null | undefined;
  asset_tag?: string | null | undefined;
  barcode?: string | null | undefined;
  purchase_date?: string | null | undefined;
  purchase_price?: number | null | undefined;
  purchase_order?: string | null | undefined;
  vendor?: string | null | undefined;
  vendor_id?: string | null | undefined;
  warranty_expiration?: string | null | undefined;
  expected_lifetime_years?: number | null | undefined;
  current_value?: number | null | undefined;
  replacement_cost?: number | null | undefined;
  size?: string | null | undefined;
  color?: string | null | undefined;
  weight?: number | null | undefined;
  location_id?: string | null | undefined;
  storage_location?: string | null | undefined;
  storage_area_id?: string | null | undefined;
  station?: string | null | undefined;
  condition?: string | undefined;
  status?: string | undefined;
  tracking_type?: string | undefined;
  quantity?: number | undefined;
  unit_of_measure?: string | null | undefined;
  reorder_point?: number | null | undefined;
  apparatus_only?: boolean | undefined;
  inspection_interval_days?: number | null | undefined;
  min_rank_order?: number | null | undefined;
  restricted_to_positions?: string[] | null | undefined;
  notes?: string | null | undefined;
  /** Nullable so clearing the size picker on an edit sends an explicit clear
   *  rather than omitting the key, which `exclude_unset` reads as "leave alone". */
  standard_size?: string | null | undefined;
  style?: string | undefined;
  /** Nullable for the same reason as `standard_size`: clearing the style on an
   *  edit has to send an explicit null, not omit the key. */
  style_attributes?: string[] | null | undefined;
  /** Nullable so an edit can take the item out of its group (W40-7). */
  variant_group_id?: string | null | undefined;
}

export interface ItemVariantGroup {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  category_id?: string;
  base_price?: number;
  base_replacement_cost?: number;
  unit_of_measure?: string;
  active: boolean;
  created_at: string;
  updated_at: string;
  /** Active items in the group. On the list response only. */
  item_count?: number | null;
  /** How many of those have nothing on the shelf. On the list response only. */
  out_of_stock_count?: number | null;
  /** On the detail response only. */
  items?: InventoryItem[];
}

export interface ItemVariantGroupCreate {
  name: string;
  description?: string | null | undefined;
  category_id?: string | null | undefined;
  base_price?: number | null | undefined;
  base_replacement_cost?: number | null | undefined;
  unit_of_measure?: string | null | undefined;
}

export interface EquipmentKit {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  restricted_to_roles?: string[];
  min_rank_order?: number;
  active: boolean;
  created_at: string;
  updated_at: string;
  created_by?: string;
  /** Only on the detail response; the list omits them and sends item_count. */
  line_items?: EquipmentKitItem[];
  item_count?: number;
}

export interface EquipmentKitItem {
  id: string;
  kit_id: string;
  item_id?: string;
  category_id?: string;
  item_name: string;
  quantity: number;
  size_selectable: boolean;
  optional: boolean;
  sort_order: number;
}

export interface EquipmentKitCreate {
  name: string;
  description?: string | null | undefined;
  restricted_to_roles?: string[] | undefined;
  min_rank_order?: number | undefined;
  line_items: Array<{
    item_id?: string | undefined;
    category_id?: string | undefined;
    item_name: string;
    quantity?: number | undefined;
    size_selectable?: boolean | undefined;
    optional?: boolean | undefined;
  }>;
}

/** One size/colour/style of a catalog product a kit line can hand out. */
export interface KitProductVariant {
  item_id: string;
  /** Every row of this variant, so a line stored against any one is recognised. */
  item_ids: string[];
  label: string;
  size_label?: string | null;
  available: number;
}

/** A catalog product with its sizes collapsed, as the kit editor offers it. */
export interface KitProductOption {
  key: string;
  name: string;
  category_id?: string | null;
  category_name?: string | null;
  has_sizes: boolean;
  variants: KitProductVariant[];
}

export interface KitIssuePlanLine {
  line_id: string;
  item_name: string;
  quantity: number;
  optional: boolean;
  size_selectable: boolean;
  /** False when the line names no catalog item, or its item is gone. */
  issuable: boolean;
  /** What a pick for an unlinked line is limited to, when it names a category. */
  category_id?: string | null;
  /** The member's recorded size for this kind of garment, if any. */
  member_size?: string | null;
  /** The row that would be issued; null means a size must be chosen. */
  selected_item_id?: string | null;
  variants: KitProductVariant[];
}

export interface KitIssuePlan {
  kit_id: string;
  user_id: string;
  lines: KitIssuePlanLine[];
}

export interface MemberSizePreferences {
  id: string;
  organization_id: string;
  user_id: string;
  shirt_size?: string;
  /** @deprecated Conflated four style axes into one value; use `garment_fit`. */
  shirt_style?: string;
  /** The cut the member wears: mens | womens | unisex. */
  garment_fit?: string;
  pant_waist?: string;
  pant_inseam?: string;
  jacket_size?: string;
  boot_size?: string;
  boot_width?: string;
  glove_size?: string;
  hat_size?: string;
  custom_sizes?: Record<string, string>;
  created_at: string;
  updated_at: string;
}

export interface MemberSizePreferencesCreate {
  // `| null` on every field: this is an update payload (PUT .../size-preferences
  // upserts), and the backend's `exclude_unset=True` dump means an omitted key
  // is left untouched while an explicit `null` clears it (CLAUDE.md pitfall #1's
  // update-path shape) -- `undefined` would drop the key from the JSON body
  // entirely and silently leave a stale value in place.
  shirt_size?: string | null | undefined;
  /** @deprecated Still accepted so an older client does not start failing. */
  shirt_style?: string | null | undefined;
  garment_fit?: string | null | undefined;
  pant_waist?: string | null | undefined;
  pant_inseam?: string | null | undefined;
  jacket_size?: string | null | undefined;
  boot_size?: string | null | undefined;
  boot_width?: string | null | undefined;
  glove_size?: string | null | undefined;
  hat_size?: string | null | undefined;
  custom_sizes?: Record<string, string> | null | undefined;
}

export interface ItemIssuance {
  id: string;
  organization_id: string;
  item_id: string;
  user_id: string;
  quantity_issued: number;
  issued_at: string;
  returned_at?: string;
  issued_by?: string;
  returned_by?: string;
  issue_reason?: string;
  return_condition?: string;
  return_notes?: string;
  is_returned: boolean;
  unit_cost_at_issuance?: number;
  charge_status?: string; // "none", "pending", "charged", "waived"
  charge_amount?: number;
  created_at: string;
  updated_at: string;
}

export interface SizeVariantCreate {
  base_name: string;
  sizes: string[];
  colors?: string[] | undefined;
  styles?: string[] | undefined;
  category_id?: string | undefined;
  quantity_per_variant?: number | undefined;
  replacement_cost?: number | undefined;
  purchase_price?: number | undefined;
  tracking_type?: string | undefined;
  unit_of_measure?: string | undefined;
  location_id?: string | undefined;
  storage_area_id?: string | undefined;
  station?: string | undefined;
  notes?: string | undefined;
  create_variant_group?: boolean | undefined;
}

export interface BulkIssuanceTarget {
  user_id: string;
  quantity?: number;
  issue_reason?: string;
}

export interface BulkIssuanceResponse {
  item_id: string;
  total: number;
  successful: number;
  failed: number;
  results: Array<{
    user_id: string;
    success: boolean;
    issuance_id?: string;
    error?: string;
  }>;
}

export interface IssuanceAllowance {
  id: string;
  organization_id: string;
  category_id: string;
  role_id?: string;
  max_quantity: number;
  period_type: string;
  is_active: boolean;
  category_name?: string;
  role_name?: string;
}

export interface AllowanceCheck {
  category_id: string;
  category_name?: string;
  max_quantity: number;
  issued_this_period: number;
  remaining: number;
  period_type: string;
}

export interface InventoryItemsListResponse {
  items: InventoryItem[];
  total: number;
  skip: number;
  limit: number;
  /** Populated only when the request asked for a grouping. */
  groups?: ItemGroupCount[];
}

/**
 * One line of a pasted list of catalog items.
 *
 * Deliberately a small subset of InventoryItemCreate. This path exists to get
 * names on file fast; the detail that matters per item is edited afterwards,
 * on the item, where there is room for it.
 */
export interface InventoryItemBulkEntry {
  name: string;
  description?: string | undefined;
  category_id?: string | undefined;
  unit_of_measure?: string | undefined;
  quantity?: number | undefined;
  reorder_point?: number | undefined;
  tracking_type?: 'individual' | 'pool' | undefined;
}

export interface InventoryItemBulkResult {
  created: number;
  /** Names already in the catalog — reported rather than treated as failures. */
  skipped: string[];
  item_ids: string[];
}

export interface InventoryImportResult {
  /** On a dry run, the rows that would import. */
  imported: number;
  failed: number;
  total_rows: number;
  errors: Array<{ row: number; error: string }>;
  warnings: string[];
  /** True when nothing was written (the preview's check). */
  dry_run?: boolean;
}

export interface ItemHistoryEvent {
  type: 'assignment' | 'return' | 'checkout' | 'checkin' | 'issuance' | 'issuance_return' | 'maintenance';
  id: string;
  date: string;
  summary: string;
  details: Record<string, unknown>;
}

export interface InventorySummary {
  total_items: number;
  items_by_status: Record<string, number>;
  items_by_condition: Record<string, number>;
  /**
   * Active item counts per item type, medical excluded, keyed by the enum
   * value — the supply-line cards on the inventory hub.
   *
   * A row count, unlike `total_items` above, which sums quantities: these
   * numbers sit on cards that link straight to the items list filtered by the
   * same type, and that list reports rows.
   *
   * Empty for a caller the API serves the member-scoped summary to, which has
   * no breakdown. Empty means "no breakdown", never "no items".
   */
  items_by_type: Record<string, number>;
  /**
   * Active non-medical items, counted as rows so the figure matches the
   * listing at `/inventory/admin/items` — which carves medical stock out with
   * the same predicate, and which `total_items` does not agree with because it
   * sums quantities across every type, medical included.
   *
   * 0 for a caller the API serves the member-scoped summary to.
   */
  non_medical_items: number;
  total_value: number;
  active_checkouts: number;
  overdue_checkouts: number;
  maintenance_due_count: number;
}

/** What a put-away changed; ids outside the organization are only counted. */
export interface PutAwayResult {
  storage_area_id: string;
  moved: string[];
  already_here: string[];
  skipped: { item_id: string; name: string; reason: string }[];
  not_found: number;
}

export interface LocationInventorySummary {
  location_id: string | null;
  location_name: string;
  item_count: number;
  total_quantity: number;
  total_value: number;
}

export interface InventoryCategoryCreate {
  name: string;
  description?: string | null | undefined;
  item_type: string;
  requires_assignment?: boolean | undefined;
  requires_serial_number?: boolean | undefined;
  requires_maintenance?: boolean | undefined;
  low_stock_threshold?: number | null | undefined;
  nfpa_tracking_enabled?: boolean | undefined;
  allow_self_checkout?: boolean | undefined;
  self_checkout_loan_days?: number | null | undefined;
}

// Guided Setup Types
export interface InventorySetupStatus {
  rooms: number;
  storage_areas: number;
  categories: number;
  items: number;
  is_complete: boolean;
}

export interface CategoryPreset {
  key: string;
  name: string;
  description: string;
  item_type: string;
  requires_assignment: boolean;
  requires_serial_number: boolean;
  requires_maintenance: boolean;
  nfpa_tracking_enabled: boolean;
  low_stock_threshold?: number | null;
  /** True when the org already has a category by this name. */
  exists: boolean;
}

export interface CategoryPresetApplyResponse {
  created: InventoryCategory[];
  /** Names that already existed and were left untouched. */
  skipped: string[];
}

// Vendor Types
export interface InventoryVendorContact {
  id: string;
  organization_id: string;
  vendor_id: string;
  name: string;
  title?: string;
  email?: string;
  phone?: string;
  phone_extension?: string;
  notes?: string;
  is_primary: boolean;
  created_at: string;
  updated_at: string;
}

export interface InventoryVendorContactCreate {
  name: string;
  title?: string | undefined;
  email?: string | undefined;
  phone?: string | undefined;
  phone_extension?: string | undefined;
  notes?: string | undefined;
  is_primary?: boolean | undefined;
}

/** Partial update of a contact. Nulls clear the field; omitted keys are left alone. */
export interface InventoryVendorContactUpdate {
  name?: string | undefined;
  title?: string | null | undefined;
  email?: string | null | undefined;
  phone?: string | null | undefined;
  phone_extension?: string | null | undefined;
  notes?: string | null | undefined;
  is_primary?: boolean | undefined;
}

export interface InventoryVendor {
  id: string;
  organization_id: string;
  name: string;
  account_number?: string;
  website?: string;
  phone?: string;
  email?: string;
  fax?: string;
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country?: string;
  payment_terms?: string;
  notes?: string;
  is_preferred: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  created_by?: string;
  contacts: InventoryVendorContact[];
  /** Active catalog items purchased from this vendor. */
  item_count: number;
  /** Reorder requests with this vendor that are not received or cancelled. */
  open_reorder_count: number;
  /** Sum of purchase prices across this vendor's active items. */
  total_purchase_value?: number | null;
}

export interface InventoryVendorCreate {
  name: string;
  account_number?: string | undefined;
  website?: string | undefined;
  phone?: string | undefined;
  email?: string | undefined;
  fax?: string | undefined;
  address_line1?: string | undefined;
  address_line2?: string | undefined;
  city?: string | undefined;
  state?: string | undefined;
  postal_code?: string | undefined;
  country?: string | undefined;
  payment_terms?: string | undefined;
  notes?: string | undefined;
  is_preferred?: boolean | undefined;
  contacts?: InventoryVendorContactCreate[] | undefined;
}

/** Partial update of a vendor. Nulls clear the field; omitted keys are left alone. */
export interface InventoryVendorUpdate {
  name?: string | undefined;
  account_number?: string | null | undefined;
  website?: string | null | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
  fax?: string | null | undefined;
  address_line1?: string | null | undefined;
  address_line2?: string | null | undefined;
  city?: string | null | undefined;
  state?: string | null | undefined;
  postal_code?: string | null | undefined;
  country?: string | null | undefined;
  payment_terms?: string | null | undefined;
  notes?: string | null | undefined;
  is_preferred?: boolean | undefined;
  is_active?: boolean | undefined;
}

/** A supplier name typed onto rows that were never attached to a vendor. */
export interface UnlinkedVendorName {
  name: string;
  item_count: number;
  reorder_count: number;
}

export interface VendorAttachNameResult {
  items_linked: number;
  reorders_linked: number;
}

export interface VendorMergeResult {
  items_moved: number;
  reorders_moved: number;
  contacts_moved: number;
  /** The duplicate that was folded in and removed. */
  merged_name: string;
  /** The vendor everything moved to. */
  vendor_name: string;
}

// Reorder Request Types
export interface ReorderRequest {
  id: string;
  organization_id: string;
  item_id?: string;
  category_id?: string;
  item_name: string;
  quantity_requested: number;
  quantity_received?: number;
  quantity_outstanding: number;
  version: number;
  vendor?: string;
  vendor_contact?: string;
  vendor_id?: string;
  /** Resolved name of the linked vendor, sent by the reorder endpoints. */
  vendor_name?: string;
  estimated_unit_cost?: number;
  actual_unit_cost?: number;
  purchase_order_number?: string;
  expected_delivery_date?: string;
  status: string;
  urgency: string;
  notes?: string;
  requested_by?: string;
  requester_name?: string;
  approved_by?: string;
  approver_name?: string;
  approved_at?: string;
  ordered_at?: string;
  received_at?: string;
  created_at: string;
  updated_at: string;
}

export interface ReorderRequestCreate {
  item_id?: string | undefined;
  category_id?: string | undefined;
  item_name: string;
  quantity_requested: number;
  vendor?: string | undefined;
  vendor_contact?: string | undefined;
  vendor_id?: string | undefined;
  estimated_unit_cost?: number | undefined;
  expected_delivery_date?: string | undefined;
  urgency?: string | undefined;
  notes?: string | undefined;
}

export interface ReorderRequestUpdate {
  /** Refused by the server once stock has been received against the link. */
  item_id?: string | null | undefined;
  /** Null clears the category; the server refuses one from another org. */
  category_id?: string | null | undefined;
  item_name?: string | undefined;
  quantity_requested?: number | undefined;
  quantity_received?: number | undefined;
  vendor?: string | null | undefined;
  vendor_contact?: string | null | undefined;
  vendor_id?: string | null | undefined;
  estimated_unit_cost?: number | null | undefined;
  actual_unit_cost?: number | undefined;
  purchase_order_number?: string | undefined;
  expected_delivery_date?: string | null | undefined;
  status?: string | undefined;
  urgency?: string | undefined;
  notes?: string | null | undefined;
}

export interface ReorderTransition {
  action: 'approve' | 'mark_ordered' | 'cancel' | 'close_short';
  expected_version: number;
  /** Null clears it, as for the purchase order; omitted leaves it alone. */
  vendor_id?: string | null;
  vendor?: string;
  purchase_order_number?: string | null;
}

export interface ReorderReceiptCreate {
  quantity: number;
  expected_version: number;
  idempotency_key: string;
  storage_location: string;
  unit_cost: number;
  lot_number?: string;
  confirm_over_receipt?: boolean;
}

// Scan / Quick-Action Types
export interface ScanLookupResult {
  item: InventoryItem;
  matched_field: string;
  matched_value: string;
}

/** A storage area whose label barcode is exactly the scanned code (INV-8). */
export interface StorageAreaScanHit {
  id: string;
  name: string;
  barcode: string;
  storage_type: string;
  location_id?: string | null;
}

export interface ScanLookupResponse {
  results: ScanLookupResult[];
  /** Item results only; a shelf label comes back in `storage_areas`. */
  total: number;
  storage_areas?: StorageAreaScanHit[];
}

export interface BatchScanItem {
  code: string;
  item_id?: string;
  quantity?: number;
  operation: 'permanent_assignment' | 'temporary_assignment' | 'temporary_loan';
  expected_return_at?: string;
}

export interface DistributeItemsRequest {
  user_id: string;
  items: BatchScanItem[];
  reason?: string;
}

export interface DistributeItemsResultItem {
  code: string;
  item_name: string;
  item_id: string;
  action: string;
  success: boolean;
  error?: string;
  conflict?: InventoryHoldingConflict;
}

export interface InventoryHoldingConflict {
  holder_id: string;
  holder_name: string;
  holding_type: 'assignment' | 'checkout';
  record_id: string;
  held_since: string;
  expected_return_date?: string;
}

export interface InventoryTransferRequest {
  item_id: string;
  new_holder_id: string;
  current_holder_id: string;
  current_record_id: string;
  holding_type: 'assignment' | 'checkout';
  return_condition: string;
  transfer_reason: string;
  immediate: boolean;
}

export interface InventoryTransferResponse {
  item_id: string;
  old_record_id: string;
  /** Null when the item was quarantined instead of handed on. */
  new_record_id: string | null;
  old_holder_id: string;
  new_holder_id: string;
  holding_type: 'assignment' | 'checkout';
  /** Returned poor or damaged, so it went to maintenance and not to the new holder. */
  quarantined: boolean;
}

export interface DistributeItemsResponse {
  user_id: string;
  total_scanned: number;
  successful: number;
  failed: number;
  results: DistributeItemsResultItem[];
}

export interface BatchReturnItem {
  code: string;
  item_id?: string;
  return_condition?: string;
  damage_notes?: string;
  quantity?: number;
}

export interface BatchReturnRequest {
  user_id: string;
  items: BatchReturnItem[];
  notes?: string;
}

export interface BatchReturnResultItem {
  code: string;
  item_name: string;
  item_id: string;
  action: string;
  success: boolean;
  error?: string;
}

export interface BatchReturnResponse {
  user_id: string;
  total_scanned: number;
  successful: number;
  failed: number;
  results: BatchReturnResultItem[];
}

export interface EligibleCheckInMember {
  id: string;
  first_name: string;
  last_name: string;
  preferred_name?: string | null;
  membership_number?: string | null;
  email: string | null;
}

export interface MemberInventorySummary {
  user_id: string;
  username: string;
  first_name?: string;
  last_name?: string;
  preferred_name?: string | null;
  /** Legal name (first + last). */
  full_name?: string;
  /** Preferred (else first) + last name. */
  display_name?: string;
  membership_number?: string;
  /** The rank's code; `useRanks().formatRank` names it. */
  rank?: string | null;
  station?: string | null;
  permanent_count: number;
  checkout_count: number;
  issued_count: number;
  overdue_count: number;
  total_items: number;
}

export interface MembersInventoryListResponse {
  members: MemberInventorySummary[];
  total: number;
}

// Inventory Impact Planner

export interface ImpactPlannerOption {
  value: string;
  label: string;
}

export interface ImpactPlannerCategoryOption {
  id: string;
  name: string;
  item_type?: string;
}

export interface ImpactPlannerPositionOption {
  id: string;
  name: string;
}

export interface ImpactPlannerOptions {
  statuses: ImpactPlannerOption[];
  membership_types: ImpactPlannerOption[];
  ranks: ImpactPlannerOption[];
  stations: string[];
  positions: ImpactPlannerPositionOption[];
  categories: ImpactPlannerCategoryOption[];
  size_fields: ImpactPlannerOption[];
}

export interface ImpactPlannerRequest {
  statuses?: string[] | undefined;
  membership_types?: string[] | undefined;
  ranks?: string[] | undefined;
  stations?: string[] | undefined;
  position_ids?: string[] | undefined;
  related_category_id?: string | undefined;
  size_field?: string | undefined;
  stock_category_id?: string | undefined;
  replacement_aware?: boolean | undefined;
  allowance_aware?: boolean | undefined;
}

export interface ImpactPlannerMember {
  user_id: string;
  full_name?: string;
  membership_number?: string;
  rank?: string;
  station?: string;
  status?: string;
  membership_type?: string;
  email?: string;
  phone?: string;
  needed_size?: string;
  has_size_on_file: boolean;
  has_related_item: boolean;
  needs_replacement: boolean;
  over_allowance: boolean;
  related_item_names: string[];
}

export interface ImpactPlannerSizeBreakdown {
  size: string;
  total: number;
  needing: number;
  on_hand?: number;
  /** Still to arrive on open reorders; the shortfall is net of it. */
  on_order?: number;
  shortfall?: number;
  unit_cost?: number;
  estimated_cost?: number;
}

export interface ImpactPlannerResult {
  total_members: number;
  members_with_related_item: number;
  members_needing_item: number;
  members_needing_replacement: number;
  members_missing_sizes: number;
  members_over_allowance: number;
  replacement_aware: boolean;
  allowance_aware: boolean;
  size_field?: string;
  size_breakdown: ImpactPlannerSizeBreakdown[];
  stock_checked: boolean;
  total_to_purchase?: number;
  cost_estimated: boolean;
  estimated_total_cost?: number;
  members: ImpactPlannerMember[];
}

export interface ImpactPlannerReorderRequest extends ImpactPlannerRequest {
  vendor?: string | undefined;
  urgency?: string | undefined;
  notes?: string | undefined;
}

export interface ImpactPlannerReorderResultItem {
  id: string;
  item_name: string;
  size: string;
  quantity_requested: number;
}

export interface ImpactPlannerIssueRequest extends ImpactPlannerRequest {
  reason?: string | undefined;
}

export interface ImpactPlan {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  filters: ImpactPlannerRequest;
  created_by?: string;
  created_at: string;
  updated_at: string;
}

export interface ImpactPlanCreate {
  name: string;
  description?: string | undefined;
  filters: ImpactPlannerRequest;
}

export interface ImpactPlannerNotifiedMember {
  user_id: string;
  name?: string;
}

export interface ImpactPlannerRequestSizesResponse {
  notified_count: number;
  /** Asked in the last week, so not asked again. */
  already_asked_count?: number;
  members: ImpactPlannerNotifiedMember[];
}

export interface ImpactPlannerIssuedItem {
  user_id: string;
  name?: string;
  item_name: string;
  size: string;
}

export interface ImpactPlannerSkippedItem {
  user_id: string;
  name?: string;
  reason: string;
}

export interface ImpactPlannerIssueResponse {
  issued_count: number;
  skipped_count: number;
  issued: ImpactPlannerIssuedItem[];
  skipped: ImpactPlannerSkippedItem[];
}

export interface ImpactPlannerReorderResponse {
  created_count: number;
  total_quantity: number;
  skipped_unknown_size: number;
  reorder_requests: ImpactPlannerReorderResultItem[];
}

export interface LabelFormat {
  id: string;
  description: string;
  type: 'sheet' | 'thermal';
  width?: number;
  height?: number;
  auto_rotate?: boolean;
}

// NFPA 1851/1852 Compliance Types

export interface NFPACompliance {
  id: string;
  item_id: string;
  organization_id: string;
  manufacture_date?: string | undefined;
  first_in_service_date?: string | undefined;
  expected_retirement_date?: string | undefined;
  retirement_reason?: string | undefined;
  is_retired_by_age: boolean;
  ensemble_id?: string | undefined;
  ensemble_role?: string | undefined;
  cylinder_manufacture_date?: string | undefined;
  cylinder_expiration_date?: string | undefined;
  hydrostatic_test_date?: string | undefined;
  hydrostatic_test_due?: string | undefined;
  flow_test_date?: string | undefined;
  flow_test_due?: string | undefined;
  contamination_level?: string | undefined;
  created_at: string;
  updated_at: string;
}

/**
 * The write side of an NFPA compliance record.
 *
 * Separate from `NFPACompliance` rather than `Partial<>` of it, because a
 * request body and a response body want different things from a missing value:
 * the PATCH dumps with `exclude_unset`, so an omitted key means "leave this
 * alone" and an explicit `null` is the only way to clear a date. Reusing the
 * response type made `null` untypeable and the clear silently lossy.
 */
export interface NFPACompliancePayload {
  manufacture_date?: string | null | undefined;
  first_in_service_date?: string | null | undefined;
  expected_retirement_date?: string | null | undefined;
  retirement_reason?: string | null | undefined;
  is_retired_by_age?: boolean | undefined;
  ensemble_id?: string | null | undefined;
  ensemble_role?: string | null | undefined;
  cylinder_manufacture_date?: string | null | undefined;
  cylinder_expiration_date?: string | null | undefined;
  hydrostatic_test_date?: string | null | undefined;
  hydrostatic_test_due?: string | null | undefined;
  flow_test_date?: string | null | undefined;
  flow_test_due?: string | null | undefined;
  contamination_level?: string | null | undefined;
}

export interface NFPAExposureRecord {
  id: string;
  item_id: string;
  organization_id: string;
  exposure_type: string;
  exposure_date: string;
  incident_number?: string | undefined;
  description?: string | undefined;
  decon_required: boolean;
  decon_completed: boolean;
  decon_completed_date?: string | undefined;
  decon_method?: string | undefined;
  user_id?: string | undefined;
  created_at: string;
  updated_at: string;
}

export interface NFPASummary {
  total_nfpa_items: number;
  nearing_retirement: number;
  overdue_inspection: number;
  pending_decon: number;
  ensembles_count: number;
}

export interface NFPARetirementDueItem {
  item_id: string;
  item_name: string;
  serial_number?: string;
  manufacture_date?: string;
  expected_retirement_date?: string;
  days_remaining?: number;
  ensemble_id?: string;
}

// ============================================
// Inventory Stock Lot Types (ready replacement stock)
// ============================================

export interface InventoryLot {
  id: string;
  organization_id: string;
  inventory_item_id: string;
  lot_number?: string;
  expiration_date?: string;
  quantity: number;
  received_date?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
  created_by?: string;
  /** An active recall names this lot, so its units are not stock. Set on an item's lot list. */
  recalled?: boolean;
}

/** Why an on-hand count changed (backend StockMovementReason). */
export type StockMovementReason =
  | 'item_added'
  | 'lot_added'
  | 'received'
  | 'corrected'
  | 'lot_deleted'
  | 'moved_to_lots'
  | 'issued'
  | 'returned'
  | 'deployed'
  | 'other';

/** One change to an on-hand count. No `lot_id` means the item's own count. */
export interface StockMovement {
  id: string;
  lot_id?: string | null;
  lot_number?: string | null;
  reason: StockMovementReason;
  quantity_before: number;
  quantity_after: number;
  member_name?: string | null;
  actor_name?: string | null;
  detail?: string | null;
  moved_at: string;
}

export interface StockMovementPage {
  items: StockMovement[];
  total: number;
  skip: number;
  limit: number;
}

export interface InventoryLotCreate {
  lot_number?: string | undefined;
  expiration_date?: string | undefined;
  quantity: number;
  received_date?: string | undefined;
  notes?: string | undefined;
}

/** One line of a received delivery: which item, and the lot it arrived as. */
export interface InventoryLotBulkEntry extends InventoryLotCreate {
  inventory_item_id: string;
}

export interface InventoryLotUpdate {
  /** null clears it; the backend dumps updates with exclude_unset, so omitting keeps the old value. */
  lot_number?: string | null | undefined;
  expiration_date?: string | null | undefined;
  quantity?: number | undefined;
  /** The count the editor loaded; required with `quantity`. The server answers 409 when the lot has changed since. */
  expected_quantity?: number | undefined;
  received_date?: string | undefined;
  notes?: string | undefined;
}

export interface ExpiringLot extends InventoryLot {
  item_name?: string;
  /** Set on medical lots only, so the adult and pediatric versions of a supply can be told apart. */
  item_size?: string | null;
  days_until_expiration?: number | null;
  /** Under an active recall: listed whatever its date. */
  recalled?: boolean;
}

// ============================================
// Charge Management Types
// ============================================

export interface IssuanceChargeListItem {
  issuance_id: string;
  item_id: string;
  item_name: string;
  user_id: string;
  user_name: string;
  quantity_issued: number;
  issued_at: string;
  returned_at?: string;
  is_returned: boolean;
  return_condition?: string;
  unit_cost_at_issuance?: number;
  /** Today's value for units still out, the cost when issued for units returned. */
  suggested_charge?: number | null;
  charge_status: string;
  charge_amount?: number;
}

export interface ChargeManagementResponse {
  items: IssuanceChargeListItem[];
  total: number;
  total_pending: number;
  total_charged: number;
  total_waived: number;
}

// ============================================
// Return Request Types
// ============================================

export interface ReturnRequestItem {
  id: string;
  organization_id: string;
  requester_id: string;
  requester_name?: string;
  return_type: 'assignment' | 'issuance' | 'checkout';
  item_id: string;
  item_name: string;
  assignment_id?: string;
  issuance_id?: string;
  checkout_id?: string;
  quantity_returning: number;
  reported_condition: string;
  member_notes?: string;
  status: 'requested' | 'received' | 'inspected' | 'denied' | 'completed';
  reviewed_by?: string;
  reviewer_name?: string;
  reviewed_at?: string;
  review_notes?: string;
  created_at: string;
  updated_at: string;
}
