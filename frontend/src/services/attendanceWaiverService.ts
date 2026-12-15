/**
 * Attendance waiver requests, for both workflows the backend runs on one
 * engine: training sessions (`/api/v1/training/waivers/requests`) and business
 * meetings (`/api/v1/meetings/waiver-requests`). The two APIs have the same
 * shape and differ only in their base path, so one factory builds both.
 *
 * Both bases sit under a prefix `UNCACHEABLE_PREFIXES` already excludes from
 * the response cache (`/training/waivers`, `/meetings`): a request carries a
 * reason that may be medical, and its status changes under the viewer.
 */

import api from './apiClient';
import { asArray } from '../utils/asArray';
import { WaiverAttachmentMode } from '../constants/enums';
import type { AttendanceWaiverStatus } from '../constants/enums';
import type {
  AttendanceWaiverAlternateOptions,
  AttendanceWaiverAttention,
  AttendanceWaiverEligibility,
  AttendanceWaiverPolicy,
  AttendanceWaiverPositionOption,
  AttendanceWaiverReportFilters,
  AttendanceWaiverReportPage,
  AttendanceWaiverRequest,
  AttendanceWaiverRequestPage,
  AttendanceWaiverSeriesApproval,
  AttendanceWaiverSeriesSubmit,
  AttendanceWaiverSubmit,
} from '../types/attendanceWaiver';

// This service is on the first load (the navigation's waiting count reads
// it), so the upload code is fetched only when a member files a document:
// a static import put the whole attachment service in every visit's
// download, against the first-load budget (scripts/check-initial-bundle.mjs).
const loadAttachmentService = () => import('./waiverAttachmentService');

export const TRAINING_WAIVER_API_BASE = '/training/waivers/requests';
export const MEETING_WAIVER_API_BASE = '/meetings/waiver-requests';

// A body that is not the declared shape (a captive portal's HTML, an empty
// object) must not take a page down on `.map` or `.length`: the lists inside
// a request and a page are made arrays here, once, for every caller.
const normalizeRequest = (request: AttendanceWaiverRequest): AttendanceWaiverRequest => ({
  ...request,
  actions: asArray(request.actions),
  attachments: asArray(request.attachments ?? []),
  can_attach: request.can_attach === true,
  can_remove_attachment: request.can_remove_attachment === true,
});

const normalizePolicy = (policy: AttendanceWaiverPolicy): AttendanceWaiverPolicy => ({
  ...policy,
  categories: asArray(policy.categories),
  approver_position_ids: asArray(policy.approver_position_ids),
  cc_position_ids: asArray(policy.cc_position_ids ?? []),
  chief_alternate_user_id: policy.chief_alternate_user_id ?? null,
  attachment: policy.attachment ?? WaiverAttachmentMode.OFF,
  attachment_retention_days:
    typeof policy.attachment_retention_days === 'number' ? policy.attachment_retention_days : 365,
});

export const normalizeEligibility = (answer: AttendanceWaiverEligibility): AttendanceWaiverEligibility => ({
  ...answer,
  categories: asArray(answer.categories),
  attachment: answer.attachment ?? WaiverAttachmentMode.OFF,
});

const normalizePage = (page: AttendanceWaiverRequestPage): AttendanceWaiverRequestPage => ({
  ...page,
  items: asArray(page.items).map(normalizeRequest),
  total: typeof page.total === 'number' ? page.total : 0,
});

/**
 * The waiver API under `BASE`. `takesDocuments` is false for business
 * meetings: the backend files documents only with training requests, so the
 * document methods refuse rather than post a meeting request's files to the
 * training routes.
 */
export const createAttendanceWaiverService = (BASE: string, { takesDocuments }: { takesDocuments: boolean }) => ({
  async getPolicy(): Promise<AttendanceWaiverPolicy> {
    const response = await api.get<AttendanceWaiverPolicy>(`${BASE}/policy`);
    return normalizePolicy(response.data);
  },

  async savePolicy(policy: AttendanceWaiverPolicy): Promise<AttendanceWaiverPolicy> {
    const response = await api.put<AttendanceWaiverPolicy>(`${BASE}/policy`, policy);
    return normalizePolicy(response.data);
  },

  /** The department's positions, for the settings pickers (the workflow's manage permission). */
  async getPositions(): Promise<AttendanceWaiverPositionOption[]> {
    const response = await api.get<{ positions: AttendanceWaiverPositionOption[] }>(`${BASE}/policy/positions`);
    return asArray(response.data.positions);
  },

  /** Who may be named to decide the Chief's or President's own request (the workflow's manage permission). */
  async getAlternateOptions(): Promise<AttendanceWaiverAlternateOptions> {
    const response = await api.get<AttendanceWaiverAlternateOptions>(`${BASE}/policy/alternate`);
    return {
      members: asArray(response.data.members),
      alternate: response.data.alternate ?? null,
    };
  },

  async getEligibility(eventId: string): Promise<AttendanceWaiverEligibility> {
    const response = await api.get<AttendanceWaiverEligibility>(`${BASE}/eligibility`, {
      params: { event_id: eventId },
    });
    return normalizeEligibility(response.data);
  },

  async submit(data: AttendanceWaiverSubmit): Promise<AttendanceWaiverRequest> {
    const response = await api.post<AttendanceWaiverRequest>(BASE, data);
    return normalizeRequest(response.data);
  },

  /** Ask to be excused with documents: the request and its files are saved together or not at all. */
  async submitWithAttachments(data: AttendanceWaiverSubmit, files: readonly File[]): Promise<AttendanceWaiverRequest> {
    if (!takesDocuments) throw new Error('Documents cannot be filed with this request.');
    const { waiverAttachmentService } = await loadAttachmentService();
    return normalizeRequest(await waiverAttachmentService.submitWithAttachments<AttendanceWaiverRequest>(data, files));
  },

  /**
   * Ask to be excused from several occurrences of one series in one call:
   * one request each, all made or none, and the deciders told once. A
   * refusal names the occurrence. Requests come back in session order.
   */
  async submitSeries(data: AttendanceWaiverSeriesSubmit): Promise<AttendanceWaiverRequest[]> {
    const response = await api.post<AttendanceWaiverRequest[]>(`${BASE}/series`, data);
    return asArray(response.data).map(normalizeRequest);
  },

  /** `submitSeries` with the same documents filed with each request. */
  async submitSeriesWithAttachments(
    data: AttendanceWaiverSeriesSubmit,
    files: readonly File[]
  ): Promise<AttendanceWaiverRequest[]> {
    if (!takesDocuments) throw new Error('Documents cannot be filed with this request.');
    const { waiverAttachmentService } = await loadAttachmentService();
    return asArray(await waiverAttachmentService.submitSeriesWithAttachments<AttendanceWaiverRequest>(data, files)).map(
      normalizeRequest
    );
  },

  /** File more documents with the caller's own pending request. */
  async addAttachments(requestId: string, files: readonly File[]): Promise<AttendanceWaiverRequest> {
    if (!takesDocuments) throw new Error('Documents cannot be filed with this request.');
    const { waiverAttachmentService } = await loadAttachmentService();
    return normalizeRequest(await waiverAttachmentService.addAttachments<AttendanceWaiverRequest>(requestId, files));
  },

  /** Whether the caller decides requests in this workflow, and how many wait on them: for the navigation. */
  async getAttention(): Promise<AttendanceWaiverAttention> {
    const response = await api.get<AttendanceWaiverAttention>(`${BASE}/attention`);
    return {
      decides: response.data.decides === true,
      pending: typeof response.data.pending === 'number' ? response.data.pending : 0,
    };
  },

  async listMine(): Promise<AttendanceWaiverRequest[]> {
    const response = await api.get<AttendanceWaiverRequest[]>(`${BASE}/mine`);
    return asArray(response.data).map(normalizeRequest);
  },

  /** The requests the caller may decide or has decided. `state` splits them on
   *  the server: `pending`, or `decided` (every other status), so `total` and
   *  the pages count only that list. `series` narrows it to one series
   *  submission's requests. */
  async list(
    params: {
      status?: AttendanceWaiverStatus | undefined;
      state?: 'pending' | 'decided' | undefined;
      series?: string | undefined;
      skip?: number;
      limit?: number;
    } = {}
  ): Promise<AttendanceWaiverRequestPage> {
    const response = await api.get<AttendanceWaiverRequestPage>(BASE, { params });
    return normalizePage(response.data);
  },

  /** Every request in the department, for the workflow's managers (its manage
   *  permission), latest session first. No reason or category. */
  async report(
    filters: AttendanceWaiverReportFilters & { skip?: number; limit?: number } = {}
  ): Promise<AttendanceWaiverReportPage> {
    const response = await api.get<AttendanceWaiverReportPage>(`${BASE}/report`, { params: filters });
    return {
      ...response.data,
      items: asArray(response.data.items),
      total: typeof response.data.total === 'number' ? response.data.total : 0,
    };
  },

  /** The report, with the same filters, as a CSV file; the server audits it. */
  async exportReport(filters: AttendanceWaiverReportFilters = {}): Promise<Blob> {
    const response = await api.get<Blob>(`${BASE}/report/export`, {
      params: filters,
      responseType: 'blob',
      timeout: 0,
    });
    return response.data;
  },

  async get(requestId: string): Promise<AttendanceWaiverRequest> {
    const response = await api.get<AttendanceWaiverRequest>(`${BASE}/${encodeURIComponent(requestId)}`);
    return normalizeRequest(response.data);
  },

  /**
   * The member declined this session and chose not to ask to be excused, so
   * the reminder to ask is not sent (owner decision 2026-12-05).
   */
  async declinedWithoutAsking(eventId: string): Promise<void> {
    await api.post(`${BASE}/declined-without-asking`, { event_id: eventId });
  },

  async withdraw(requestId: string): Promise<AttendanceWaiverRequest> {
    const response = await api.post<AttendanceWaiverRequest>(`${BASE}/${encodeURIComponent(requestId)}/withdraw`);
    return normalizeRequest(response.data);
  },

  /** The member says their moved session still needs a waiver; it goes back to the deciders. */
  async confirm(requestId: string): Promise<AttendanceWaiverRequest> {
    const response = await api.post<AttendanceWaiverRequest>(`${BASE}/${encodeURIComponent(requestId)}/confirm`);
    return normalizeRequest(response.data);
  },

  async approve(requestId: string, note?: string): Promise<AttendanceWaiverRequest> {
    const response = await api.post<AttendanceWaiverRequest>(`${BASE}/${encodeURIComponent(requestId)}/approve`, {
      note,
    });
    return normalizeRequest(response.data);
  },

  /**
   * Withdraw the listed requests of the member's own series submission (those
   * shown when they confirmed) that are still waiting. The officers get one
   * email naming every session withdrawn.
   */
  async withdrawSeries(batchId: string, requestIds: string[]): Promise<AttendanceWaiverRequest[]> {
    const response = await api.post<AttendanceWaiverRequest[]>(
      `${BASE}/series/${encodeURIComponent(batchId)}/withdraw`,
      { request_ids: requestIds }
    );
    return asArray(response.data).map(normalizeRequest);
  },

  /**
   * Approve `requestIds` of one series submission, earliest first: the ones
   * the decider was shown, and only those. Any the server cannot approve
   * (past the member's limit, closed, waiting on the member) stay pending and
   * come back with the reason.
   */
  async approveSeries(batchId: string, requestIds: string[], note?: string): Promise<AttendanceWaiverSeriesApproval> {
    const response = await api.post<AttendanceWaiverSeriesApproval>(
      `${BASE}/series/${encodeURIComponent(batchId)}/approve`,
      { request_ids: requestIds, note }
    );
    return {
      approved: asArray(response.data.approved).map(normalizeRequest),
      left_pending: asArray(response.data.left_pending).map((left) => ({
        request: normalizeRequest(left.request),
        reason: left.reason,
      })),
    };
  },

  async deny(requestId: string, note: string): Promise<AttendanceWaiverRequest> {
    const response = await api.post<AttendanceWaiverRequest>(`${BASE}/${encodeURIComponent(requestId)}/deny`, {
      note,
    });
    return normalizeRequest(response.data);
  },

  /** A decider asks the member a question; the request stays pending. */
  async requestInfo(requestId: string, note: string): Promise<AttendanceWaiverRequest> {
    const response = await api.post<AttendanceWaiverRequest>(`${BASE}/${encodeURIComponent(requestId)}/request-info`, {
      note,
    });
    return normalizeRequest(response.data);
  },

  /** The member answers the open question on their own request. */
  async respond(requestId: string, note: string): Promise<AttendanceWaiverRequest> {
    const response = await api.post<AttendanceWaiverRequest>(`${BASE}/${encodeURIComponent(requestId)}/respond`, {
      note,
    });
    return normalizeRequest(response.data);
  },

  async override(requestId: string, note: string): Promise<AttendanceWaiverRequest> {
    const response = await api.post<AttendanceWaiverRequest>(`${BASE}/${encodeURIComponent(requestId)}/override`, {
      note,
    });
    return normalizeRequest(response.data);
  },
});

export type AttendanceWaiverService = ReturnType<typeof createAttendanceWaiverService>;

/** Training sessions. */
export const attendanceWaiverService: AttendanceWaiverService = createAttendanceWaiverService(
  TRAINING_WAIVER_API_BASE,
  {
    takesDocuments: true,
  }
);

/** Business meetings. */
export const meetingWaiverService: AttendanceWaiverService = createAttendanceWaiverService(MEETING_WAIVER_API_BASE, {
  takesDocuments: false,
});
