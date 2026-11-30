/**
 * Juvenile firesetter intervention cases (youth_firesetter.manage).
 *
 * Imported directly rather than through the `services/api` barrel: only the
 * lazily loaded case screen uses it, and the barrel is part of every page's
 * first load (scripts/check-initial-bundle.mjs). Its responses carry
 * children's details, so `/youth-firesetter/` is in UNCACHEABLE_PREFIXES.
 */

import api from './apiClient';
import type {
  YouthFiresetterCase,
  YouthFiresetterCaseCreate,
  YouthFiresetterCaseList,
  YouthFiresetterCaseUpdate,
  YouthFiresetterFormOptions,
  YouthFiresetterSessionCreate,
} from '../types/youthFiresetter';

export const youthFiresetterService = {
  async getFormOptions(): Promise<YouthFiresetterFormOptions> {
    const response = await api.get<YouthFiresetterFormOptions>('/youth-firesetter/form-options');
    return response.data;
  },
  async listCases(params: {
    status?: 'open' | 'closed' | undefined;
    limit?: number | undefined;
    offset?: number | undefined;
  }): Promise<YouthFiresetterCaseList> {
    const response = await api.get<YouthFiresetterCaseList>('/youth-firesetter/cases', { params });
    return response.data;
  },
  async createCase(body: YouthFiresetterCaseCreate): Promise<YouthFiresetterCase> {
    const response = await api.post<YouthFiresetterCase>('/youth-firesetter/cases', body);
    return response.data;
  },
  async updateCase(caseId: string, body: YouthFiresetterCaseUpdate): Promise<YouthFiresetterCase> {
    const response = await api.patch<YouthFiresetterCase>(`/youth-firesetter/cases/${caseId}`, body);
    return response.data;
  },
  async deleteCase(caseId: string): Promise<void> {
    await api.delete(`/youth-firesetter/cases/${caseId}`);
  },
  async addSession(caseId: string, body: YouthFiresetterSessionCreate): Promise<YouthFiresetterCase> {
    const response = await api.post<YouthFiresetterCase>(`/youth-firesetter/cases/${caseId}/sessions`, body);
    return response.data;
  },
  async deleteSession(caseId: string, sessionId: string): Promise<YouthFiresetterCase> {
    const response = await api.delete<YouthFiresetterCase>(`/youth-firesetter/cases/${caseId}/sessions/${sessionId}`);
    return response.data;
  },
  async updateRetention(retentionMonths: number): Promise<number> {
    const response = await api.put<{ retention_months: number }>('/youth-firesetter/settings', {
      retention_months: retentionMonths,
    });
    return response.data.retention_months;
  },
};
