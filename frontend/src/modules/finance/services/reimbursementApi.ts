/**
 * Reimbursement Requests API Service
 *
 * Request types and the requests filed under them. Lives in its own file, not
 * services/api.ts, because that module is on every visit's first load (the
 * eagerly loaded route modules import it) and these calls are needed only on
 * the lazily loaded reimbursement screens. Its client comes from the shared factory,
 * which carries the standard cookie/CSRF/refresh setup.
 */

import { asArray } from '../../../utils/asArray';
import { createApiClient } from '../../../utils/createApiClient';
import { fetchFile, type DownloadedFile } from '../../../utils/fileDownload';
import type {
  ApprovalRoutePreview,
  ReimbursementPayoutPayment,
  ReimbursementRepaymentPayload,
  ReimbursementRequestCreatePayload,
  ReimbursementRequestRecord,
  ReimbursementRequestTypeRecord,
  ReimbursementRequestUpdatePayload,
  ReimbursementTypePayload,
} from '../types';

const api = createApiClient();

/** Asked at the API's ceiling, as services/api.ts's lists are (app-review FIN6-F4). */
const LIST_LIMIT = 1000;

export const reimbursementTypeService = {
  /** Active types, for the request form; `includeInactive` is honoured for `finance.manage` only. */
  async list(params?: { includeInactive?: boolean }): Promise<ReimbursementRequestTypeRecord[]> {
    const response = await api.get<ReimbursementRequestTypeRecord[]>('/finance/reimbursement-types', {
      params: { includeInactive: params?.includeInactive || undefined },
    });
    return asArray(response.data);
  },

  async create(data: ReimbursementTypePayload): Promise<ReimbursementRequestTypeRecord> {
    const response = await api.post<ReimbursementRequestTypeRecord>('/finance/reimbursement-types', data);
    return response.data;
  },

  async update(id: string, data: ReimbursementTypePayload): Promise<ReimbursementRequestTypeRecord> {
    const response = await api.put<ReimbursementRequestTypeRecord>(`/finance/reimbursement-types/${id}`, data);
    return response.data;
  },

  /** Refused (409) while requests are filed under it: turn it off instead. */
  async delete(id: string): Promise<void> {
    await api.delete(`/finance/reimbursement-types/${id}`);
  },
};

export const reimbursementRequestService = {
  async list(params?: { status?: string; fiscalYearId?: string }): Promise<ReimbursementRequestRecord[]> {
    const response = await api.get<ReimbursementRequestRecord[]>('/finance/reimbursement-requests', {
      params: {
        status: params?.status || undefined,
        fiscalYearId: params?.fiscalYearId || undefined,
        limit: LIST_LIMIT,
      },
    });
    return asArray(response.data);
  },

  async get(id: string): Promise<ReimbursementRequestRecord> {
    const response = await api.get<ReimbursementRequestRecord>(`/finance/reimbursement-requests/${id}`);
    return response.data;
  },

  async create(data: ReimbursementRequestCreatePayload): Promise<ReimbursementRequestRecord> {
    const response = await api.post<ReimbursementRequestRecord>('/finance/reimbursement-requests', data);
    return response.data;
  },

  async update(id: string, data: ReimbursementRequestUpdatePayload): Promise<ReimbursementRequestRecord> {
    const response = await api.put<ReimbursementRequestRecord>(`/finance/reimbursement-requests/${id}`, data);
    return response.data;
  },

  /** Who a draft would wait on: the same chain choice submission makes. */
  async routePreview(id: string): Promise<ApprovalRoutePreview> {
    const response = await api.get<ApprovalRoutePreview>(`/finance/reimbursement-requests/${id}/route-preview`);
    return response.data;
  },

  /** `acceptedCommitment`: the commitment's words as the member read them, when the type asks for one. */
  async submit(id: string, acceptedCommitment?: string): Promise<ReimbursementRequestRecord> {
    const response = await api.post<ReimbursementRequestRecord>(
      `/finance/reimbursement-requests/${id}/submit`,
      acceptedCommitment === undefined ? undefined : { acceptedCommitment }
    );
    return response.data;
  },

  async cancel(id: string): Promise<ReimbursementRequestRecord> {
    const response = await api.post<ReimbursementRequestRecord>(`/finance/reimbursement-requests/${id}/cancel`);
    return response.data;
  },

  /** Claim the course is done, with the type's answers (`yes`/`no`, a number or an ISO date). */
  async claimCompletion(
    id: string,
    answers: { label: string; value: string | null }[]
  ): Promise<ReimbursementRequestRecord> {
    const response = await api.post<ReimbursementRequestRecord>(`/finance/reimbursement-requests/${id}/completion`, {
      answers,
    });
    return response.data;
  },

  async verifyCompletion(id: string, claimNumber: number): Promise<ReimbursementRequestRecord> {
    const response = await api.post<ReimbursementRequestRecord>(
      `/finance/reimbursement-requests/${id}/completion/verify`,
      { claimNumber }
    );
    return response.data;
  },

  async returnCompletion(id: string, reason: string, claimNumber: number): Promise<ReimbursementRequestRecord> {
    const response = await api.post<ReimbursementRequestRecord>(
      `/finance/reimbursement-requests/${id}/completion/return`,
      { reason, claimNumber }
    );
    return response.data;
  },

  /** Move the completion claim's deadline later, with a reason (`finance.manage`). */
  async extendDeadline(id: string, dueOn: string, reason: string): Promise<ReimbursementRequestRecord> {
    const response = await api.post<ReimbursementRequestRecord>(
      `/finance/reimbursement-requests/${id}/completion/deadline`,
      { dueOn, reason }
    );
    return response.data;
  },

  /** Record a repayment from a member who left early, or waive the rest (`finance.manage`). */
  async recordRepayment(id: string, payload: ReimbursementRepaymentPayload): Promise<ReimbursementRequestRecord> {
    const response = await api.post<ReimbursementRequestRecord>(
      `/finance/reimbursement-requests/${id}/repayments`,
      payload
    );
    return response.data;
  },

  /** Raise the member's draft expense report for a payout stage. */
  async payStageToMember(id: string, position: number): Promise<ReimbursementPayoutPayment> {
    const response = await api.post<ReimbursementPayoutPayment>(
      `/finance/reimbursement-requests/${id}/payouts/${String(position)}/expense-report`
    );
    return response.data;
  },

  /** Raise a draft check request to the vendor for a payout stage. */
  async payStageToVendor(id: string, position: number): Promise<ReimbursementPayoutPayment> {
    const response = await api.post<ReimbursementPayoutPayment>(
      `/finance/reimbursement-requests/${id}/payouts/${String(position)}/check-request`
    );
    return response.data;
  },

  /** `label` names which of the type's documents the file is, or after approval which question it proves. */
  async attach(id: string, file: File, label: string | undefined): Promise<ReimbursementRequestRecord> {
    const form = new FormData();
    form.append('file', file);
    if (label) form.append('label', label);
    const response = await api.post<ReimbursementRequestRecord>(
      `/finance/reimbursement-requests/${id}/documents`,
      form,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return response.data;
  },

  async removeAttachment(id: string, attachmentId: string): Promise<void> {
    await api.delete(`/finance/reimbursement-requests/${id}/documents/${attachmentId}`);
  },

  downloadAttachment(id: string, attachmentId: string): Promise<DownloadedFile> {
    return fetchFile(api, `/finance/reimbursement-requests/${id}/documents/${attachmentId}`, 'document');
  },
};
