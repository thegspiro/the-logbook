/**
 * Admin Hours API Service
 */

import { createApiClient } from '../../../utils/createApiClient';
import type {
  AdminHoursCategory,
  AdminHoursCategoryCreate,
  AdminHoursCategoryUpdate,
  AdminHoursEntry,
  AdminHoursEntryCreate,
  AdminHoursEntryEdit,
  AdminHoursClockInResponse,
  AdminHoursClockOutResponse,
  AdminHoursActiveSession,
  AdminHoursActiveSessionAdmin,
  AdminHoursSummary,
  AdminHoursQRData,
  AdminHoursPaginatedEntries,
  EventHourMapping,
  EventHourMappingCreate,
  EventHourMappingUpdate,
  AdminHoursComplianceItem,
  AdminHoursReviewSettings,
} from '../types';
import { asArray } from '../../../utils/asArray';

const api = createApiClient();

// Derived from the client so this module never imports axios itself.
type RequestConfig = NonNullable<Parameters<typeof api.get>[1]>;

// =============================================================================
// Categories
// =============================================================================

export const adminHoursCategoryService = {
  async list(
    params?: { includeInactive?: boolean | undefined },
    config?: RequestConfig
  ): Promise<AdminHoursCategory[]> {
    const response = await api.get<AdminHoursCategory[]>('/admin-hours/categories', {
      params: { include_inactive: params?.includeInactive ?? false },
      ...config,
    });
    return asArray(response.data);
  },

  async create(data: AdminHoursCategoryCreate): Promise<AdminHoursCategory> {
    const response = await api.post<AdminHoursCategory>('/admin-hours/categories', data);
    return response.data;
  },

  async update(categoryId: string, data: AdminHoursCategoryUpdate): Promise<AdminHoursCategory> {
    const response = await api.patch<AdminHoursCategory>(`/admin-hours/categories/${categoryId}`, data);
    return response.data;
  },

  async delete(categoryId: string): Promise<void> {
    await api.delete(`/admin-hours/categories/${categoryId}`);
  },

  async getQRData(categoryId: string): Promise<AdminHoursQRData> {
    const response = await api.get<AdminHoursQRData>(`/admin-hours/categories/${categoryId}/qr-data`);
    return response.data;
  },
};

// =============================================================================
// Clock In / Clock Out
// =============================================================================

export const adminHoursClockService = {
  async clockIn(categoryId: string): Promise<AdminHoursClockInResponse> {
    const response = await api.post<AdminHoursClockInResponse>(`/admin-hours/clock-in/${categoryId}`);
    return response.data;
  },

  async clockOut(entryId: string): Promise<AdminHoursClockOutResponse> {
    const response = await api.post<AdminHoursClockOutResponse>(`/admin-hours/clock-out/${entryId}`);
    return response.data;
  },

  async clockOutByCategory(categoryId: string): Promise<AdminHoursClockOutResponse> {
    const response = await api.post<AdminHoursClockOutResponse>(`/admin-hours/clock-out-by-category/${categoryId}`);
    return response.data;
  },

  async getActiveSession(): Promise<AdminHoursActiveSession | null> {
    const response = await api.get<AdminHoursActiveSession | null>('/admin-hours/active');
    return response.data;
  },
};

// =============================================================================
// Entries
// =============================================================================

export const adminHoursEntryService = {
  async createManual(data: AdminHoursEntryCreate): Promise<AdminHoursEntry> {
    const response = await api.post<AdminHoursEntry>('/admin-hours/entries', data);
    return response.data;
  },

  async listMy(params?: {
    status?: string | undefined;
    categoryId?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
    skip?: number | undefined;
    limit?: number | undefined;
  }): Promise<AdminHoursPaginatedEntries> {
    const response = await api.get<AdminHoursPaginatedEntries>('/admin-hours/entries/my', {
      params: {
        status: params?.status,
        category_id: params?.categoryId,
        start_date: params?.startDate,
        end_date: params?.endDate,
        skip: params?.skip ?? 0,
        limit: params?.limit ?? 50,
      },
    });
    return response.data;
  },

  async listAll(params?: {
    status?: string | undefined;
    categoryId?: string | undefined;
    userId?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
    skip?: number | undefined;
    limit?: number | undefined;
  }): Promise<AdminHoursPaginatedEntries> {
    const response = await api.get<AdminHoursPaginatedEntries>('/admin-hours/entries', {
      params: {
        status: params?.status,
        category_id: params?.categoryId,
        user_id: params?.userId,
        start_date: params?.startDate,
        end_date: params?.endDate,
        skip: params?.skip ?? 0,
        limit: params?.limit ?? 50,
      },
    });
    return response.data;
  },

  async editEntry(entryId: string, data: AdminHoursEntryEdit): Promise<AdminHoursEntry> {
    const response = await api.patch<AdminHoursEntry>(`/admin-hours/entries/${entryId}`, data);
    return response.data;
  },

  // The member's own entry: pending, or rejected (saving resubmits it).
  async editMine(entryId: string, data: AdminHoursEntryEdit): Promise<AdminHoursEntry> {
    const response = await api.patch<AdminHoursEntry>(`/admin-hours/entries/my/${entryId}`, data);
    return response.data;
  },

  async withdrawMine(entryId: string): Promise<AdminHoursEntry> {
    const response = await api.post<AdminHoursEntry>(`/admin-hours/entries/my/${entryId}/withdraw`);
    return response.data;
  },

  async review(entryId: string, action: 'approve' | 'reject', rejectionReason?: string): Promise<AdminHoursEntry> {
    const response = await api.post<AdminHoursEntry>(`/admin-hours/entries/${entryId}/review`, {
      action,
      rejection_reason: rejectionReason,
    });
    return response.data;
  },

  async bulkApprove(entryIds: string[]): Promise<{ approvedCount: number; skippedSelf: number }> {
    const response = await api.post<{ approvedCount: number; skippedSelf: number }>(
      '/admin-hours/entries/bulk-approve',
      { entry_ids: entryIds }
    );
    return response.data;
  },

  async getSummary(params?: {
    userId?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
  }): Promise<AdminHoursSummary> {
    const response = await api.get<AdminHoursSummary>('/admin-hours/summary', {
      params: {
        user_id: params?.userId,
        start_date: params?.startDate,
        end_date: params?.endDate,
      },
    });
    // byCategory is mapped straight into the stat tiles without a check, so a
    // summary payload lacking it took the whole page down. Nested arrays like
    // this sit below where the generic asArray boundary guard can reach.
    return { ...response.data, byCategory: asArray(response.data?.byCategory) };
  },

  async getReviewSettings(): Promise<AdminHoursReviewSettings> {
    const response = await api.get<AdminHoursReviewSettings>('/admin-hours/settings');
    return response.data;
  },

  async getPendingCount(): Promise<number> {
    const response = await api.get<{ count: number }>('/admin-hours/pending-count');
    return response.data.count;
  },

  // Routed through the shared axios client (responseType: 'blob') rather
  // than a hand-rolled `fetch()`, so the export gets the same 401 refresh
  // -and-retry and error-reporting handling as every other request in the
  // app instead of failing outright the moment a session needs a refresh.
  // `timeout: 0` (no timeout) rather than the default API_TIMEOUT_MS: an
  // unfiltered export queries and serializes an org's entire admin-hours
  // history in one shot with no row cap on the backend, which can take
  // arbitrarily long for a long-tenured department. The raw `fetch()` this
  // replaced had no timeout either — any finite override still aborts a
  // download that used to finish, just at a higher row count.
  async exportCsv(params?: {
    status?: string | undefined;
    categoryId?: string | undefined;
    userId?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
  }): Promise<Blob> {
    const response = await api.get('/admin-hours/entries/export', {
      params: {
        status: params?.status,
        category_id: params?.categoryId,
        user_id: params?.userId,
        start_date: params?.startDate,
        end_date: params?.endDate,
      },
      responseType: 'blob',
      timeout: 0,
    });
    return response.data as Blob;
  },

  async closeStaleSessions(): Promise<{ closedCount: number }> {
    const response = await api.post<{ closedCount: number }>('/admin-hours/close-stale-sessions');
    return response.data;
  },

  async listActiveSessions(): Promise<AdminHoursActiveSessionAdmin[]> {
    const response = await api.get<AdminHoursActiveSessionAdmin[]>('/admin-hours/active-sessions');
    return asArray(response.data);
  },

  async forceClockOut(entryId: string): Promise<AdminHoursEntry> {
    const response = await api.post<AdminHoursEntry>(`/admin-hours/entries/${entryId}/force-clock-out`);
    return response.data;
  },
};

// =============================================================================
// Event Hour Mappings
// =============================================================================

// =============================================================================
// Admin Hours Compliance
// =============================================================================

export const adminHoursComplianceService = {
  async getUserCompliance(userId: string, year?: number): Promise<AdminHoursComplianceItem[]> {
    const response = await api.get<AdminHoursComplianceItem[]>(`/admin-hours/compliance/${userId}`, {
      params: year ? { year } : undefined,
    });
    return asArray(response.data);
  },
};

export const eventHourMappingService = {
  async list(params?: { includeInactive?: boolean | undefined }): Promise<EventHourMapping[]> {
    const response = await api.get<EventHourMapping[]>('/admin-hours/event-mappings', {
      params: { include_inactive: params?.includeInactive ?? false },
    });
    return asArray(response.data);
  },

  async create(data: EventHourMappingCreate): Promise<EventHourMapping> {
    const response = await api.post<EventHourMapping>('/admin-hours/event-mappings', data);
    return response.data;
  },

  async update(mappingId: string, data: EventHourMappingUpdate): Promise<EventHourMapping> {
    const response = await api.patch<EventHourMapping>(`/admin-hours/event-mappings/${mappingId}`, data);
    return response.data;
  },

  async delete(mappingId: string): Promise<void> {
    await api.delete(`/admin-hours/event-mappings/${mappingId}`);
  },
};

// =============================================================================
// Seed Defaults
// =============================================================================

export const adminHoursSeedService = {
  async seedDefaults(): Promise<{ categories_count: number; category_names: string[]; mappings_created: number }> {
    const response = await api.post<{ categories_count: number; category_names: string[]; mappings_created: number }>(
      '/admin-hours/seed-defaults'
    );
    return response.data;
  },
};
