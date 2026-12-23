/**
 * formsServices — extracted from services/api.ts
 */

import axios from 'axios';
import api, { handleExpiredSession, performSharedRefresh } from './apiClient';
import { CAPTCHA_HEADER } from '../hooks/useCaptcha';
import { shouldEndSessionAfterRefreshFailure } from '../utils/errorHandling';
import type {
  FormsSummary,
  FormsListResponse,
  FormDetailDef,
  FormPublishWarning,
  FormCreate,
  FormUpdate,
  FormFieldCreate,
  FormFieldUpdate,
  FormField,
  FormSubmission,
  SubmissionsListResponse,
  FormIntegrationCreate,
  FormIntegration,
  MemberLookupResponse,
  PublicFormDef,
  PublicFormSubmissionResponse,
} from './formTypes';

export const formsService = {
  async getSummary(): Promise<FormsSummary> {
    const response = await api.get<FormsSummary>('/forms/summary');
    return response.data;
  },

  async getForms(params?: {
    status?: string | undefined;
    category?: string | undefined;
    search?: string | undefined;
    is_template?: boolean | undefined;
    skip?: number | undefined;
    limit?: number | undefined;
  }): Promise<FormsListResponse> {
    const response = await api.get<FormsListResponse>('/forms', { params });
    return response.data;
  },

  async getForm(formId: string): Promise<FormDetailDef> {
    const response = await api.get<FormDetailDef>(`/forms/${formId}`);
    return response.data;
  },

  async createForm(data: FormCreate): Promise<FormDetailDef> {
    const response = await api.post<FormDetailDef>('/forms', data);
    return response.data;
  },

  async updateForm(formId: string, data: FormUpdate): Promise<FormDetailDef> {
    const response = await api.patch<FormDetailDef>(`/forms/${formId}`, data);
    return response.data;
  },

  async deleteForm(formId: string): Promise<void> {
    await api.delete(`/forms/${formId}`);
  },

  async getPublishWarnings(formId: string): Promise<FormPublishWarning[]> {
    const response = await api.get<{ warnings: FormPublishWarning[] }>(`/forms/${formId}/publish-warnings`);
    return response.data.warnings;
  },

  async publishForm(formId: string): Promise<FormDetailDef> {
    const response = await api.post<FormDetailDef>(`/forms/${formId}/publish`);
    return response.data;
  },

  async archiveForm(formId: string): Promise<FormDetailDef> {
    const response = await api.post<FormDetailDef>(`/forms/${formId}/archive`);
    return response.data;
  },

  async addField(formId: string, data: FormFieldCreate): Promise<FormField> {
    const response = await api.post<FormField>(`/forms/${formId}/fields`, data);
    return response.data;
  },

  async updateField(formId: string, fieldId: string, data: FormFieldUpdate): Promise<FormField> {
    const response = await api.patch<FormField>(`/forms/${formId}/fields/${fieldId}`, data);
    return response.data;
  },

  async deleteField(formId: string, fieldId: string): Promise<void> {
    await api.delete(`/forms/${formId}/fields/${fieldId}`);
  },

  async submitForm(formId: string, data: Record<string, unknown>): Promise<FormSubmission> {
    const response = await api.post<FormSubmission>(
      `/forms/${formId}/submit`,
      { data },
      // An answer can be a 10 MB file, scanned before the reply.
      { timeout: 0 }
    );
    return response.data;
  },

  /** The file or signature given as one answer. */
  async getSubmissionFile(formId: string, submissionId: string, fieldId: string): Promise<Blob> {
    const response = await api.get<Blob>(`/forms/${formId}/submissions/${submissionId}/files/${fieldId}`, {
      responseType: 'blob',
      timeout: 0,
    });
    return response.data;
  },

  async getSubmissions(
    formId: string,
    params?: {
      skip?: number;
      limit?: number;
    }
  ): Promise<SubmissionsListResponse> {
    const response = await api.get<SubmissionsListResponse>(`/forms/${formId}/submissions`, { params });
    return response.data;
  },

  async deleteSubmission(formId: string, submissionId: string): Promise<void> {
    await api.delete(`/forms/${formId}/submissions/${submissionId}`);
  },

  async reprocessSubmission(
    formId: string,
    submissionId: string,
    options?: { overridePhaseGate?: boolean }
  ): Promise<FormSubmission> {
    const response = await api.post<FormSubmission>(
      `/forms/${formId}/submissions/${submissionId}/reprocess`,
      undefined,
      { params: options?.overridePhaseGate ? { override_phase_gate: true } : undefined }
    );
    return response.data;
  },

  // Integration methods
  async addIntegration(formId: string, data: FormIntegrationCreate): Promise<FormIntegration> {
    const response = await api.post<FormIntegration>(`/forms/${formId}/integrations`, data);
    return response.data;
  },

  async updateIntegration(
    formId: string,
    integrationId: string,
    data: Partial<FormIntegrationCreate>
  ): Promise<FormIntegration> {
    const response = await api.patch<FormIntegration>(`/forms/${formId}/integrations/${integrationId}`, data);
    return response.data;
  },

  async deleteIntegration(formId: string, integrationId: string): Promise<void> {
    await api.delete(`/forms/${formId}/integrations/${integrationId}`);
  },

  // Member lookup
  async memberLookup(query: string, limit?: number): Promise<MemberLookupResponse> {
    const response = await api.get<MemberLookupResponse>('/forms/member-lookup', {
      params: { q: query, limit: limit || 20 },
    });
    return response.data;
  },

  /**
   * Reorder form fields
   */
  async reorderFields(formId: string, fieldIds: string[]): Promise<void> {
    await api.post(`/forms/${formId}/fields/reorder`, fieldIds);
  },
};

// Public forms service. Views are anonymous; credentials are included because
// individual forms may require an authenticated member to submit.
// The public API lives at /api/public/v1/... (outside the /api/v1 prefix).
// VITE_API_URL is typically "/api/v1", so we strip the version segment to get
// the bare "/api" base, avoiding a doubled path like "/api/v1/public/v1/...".
const PUBLIC_API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/v\d+$/, '');

function publicRequestConfig(method: 'GET' | 'POST', captchaToken?: string) {
  const csrfMatch = document.cookie.match(/(?:^|; )csrf_token=([^;]*)/);
  const csrf = csrfMatch?.[1] ? decodeURIComponent(csrfMatch[1]) : null;
  const headers: Record<string, string> = {};
  if (method === 'POST' && csrf) headers['X-CSRF-Token'] = csrf;
  if (captchaToken) headers[CAPTCHA_HEADER] = captchaToken;
  return {
    withCredentials: true,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  };
}

function isExpiredSessionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const response = (error as { response?: { status?: number } }).response;
  try {
    return response?.status === 401 && localStorage.getItem('has_session') === '1';
  } catch {
    return false;
  }
}

export const publicFormsService = {
  async getForm(slug: string): Promise<PublicFormDef> {
    const response = await axios.get<PublicFormDef>(
      `${PUBLIC_API_BASE}/public/v1/forms/${slug}`,
      publicRequestConfig('GET')
    );
    return response.data;
  },

  async submitForm(
    slug: string,
    data: Record<string, unknown>,
    honeypot?: string,
    captchaToken?: string,
    submissionKey?: string
  ): Promise<PublicFormSubmissionResponse> {
    const payload: Record<string, unknown> = { data };
    // Identifies this response so a repeat of it is answered, not stored again.
    if (submissionKey) {
      payload.submission_key = submissionKey;
    }
    // Honeypot field - only sent if bot filled it in (real users never will)
    if (honeypot) {
      payload.website = honeypot;
    }
    const url = `${PUBLIC_API_BASE}/public/v1/forms/${slug}/submit`;
    // The challenge token rides in a header rather than the body so the
    // backend can check it in a dependency, before any body parsing.
    const config = publicRequestConfig('POST', captchaToken);
    let response;
    try {
      response = await axios.post<PublicFormSubmissionResponse>(url, payload, config);
    } catch (error) {
      // This route deliberately uses the public API base rather than the
      // shared /api/v1 client, but authenticated forms still need the same
      // cookie-refresh behavior. Otherwise a completed form is lost merely
      // because its access cookie expired while the member was filling it in.
      if (!isExpiredSessionError(error)) throw error;
      try {
        await performSharedRefresh();
      } catch (refreshError) {
        if (shouldEndSessionAfterRefreshFailure(refreshError)) await handleExpiredSession();
        throw refreshError;
      }
      response = await axios.post<PublicFormSubmissionResponse>(url, payload, config);
    }
    return response.data;
  },
};

// ============================================
// Documents Service
// ============================================

export interface DocumentFolder {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  color: string;
  icon: string;
  parent_id?: string;
  document_count: number;
  /** Who may open it: every member, leadership only, or its owner (+ full administrators). */
  visibility?: 'organization' | 'leadership' | 'owner';
  owner_user_id?: string | null;
  /** Position ids; when set on an organization folder, only those positions open it. */
  allowed_roles?: string[] | null;
  /**
   * Permission names, any one of which a member must also hold. On a built-in
   * folder these are its module rights, which cannot be changed.
   */
  required_permissions?: string[] | null;
  /** Created by the application for a module; cannot be renamed, moved or deleted. */
  is_system?: boolean;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface DocumentRecord {
  id: string;
  organization_id: string;
  folder_id?: string;
  name: string;
  description?: string;
  /** `DocumentResponse.file_name` is Optional: null when no file name is stored. */
  file_name: string | null;
  file_size: number;
  file_type?: string;
  has_file: boolean;
  status: string;
  version: number;
  tags?: string;
  created_at: string;
  updated_at: string;
  uploaded_by?: string;
  uploader_name?: string;
  folder_name?: string;
  /** Set while the minutes this was published from are reopened for correction (MM-17). */
  under_correction_since?: string | null;
  /** What generated the document; `meeting_minutes` for published minutes. */
  source_type?: string | null;
}

export interface DocumentsSummary {
  total_documents: number;
  total_folders: number;
  total_size_bytes: number;
  documents_this_month: number;
}
