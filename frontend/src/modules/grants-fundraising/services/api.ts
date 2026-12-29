/**
 * Grants & Fundraising API Service
 *
 * Handles all API calls for the Grants & Fundraising module.
 */

import { createApiClient } from '../../../utils/createApiClient';
import type {
  GrantOpportunity,
  GrantOpportunityCreatePayload,
  GrantOpportunityUpdatePayload,
  GrantApplication,
  GrantApplicationPage,
  GrantApplicationQuery,
  GrantBudgetItem,
  GrantExpenditure,
  GrantComplianceTask,
  GrantNote,
  CampaignPublicName,
  CampaignPublicNamesDecided,
  CampaignPublicNamesWaiting,
  FundraisingCampaign,
  Donor,
  Donation,
  DonationCreatePayload,
  Pledge,
  PledgeCreatePayload,
  PledgeUpdatePayload,
  FundraisingEvent,
  FundraisingEventCreatePayload,
  FundraisingEventUpdatePayload,
  GrantsDashboard,
  GrantReport,
  FundraisingReport,
  ZeffyCampaign,
  ZeffyDuesConfirmPayload,
  ZeffyDuesMatch,
  ZeffyDuesScheduleOption,
  ZeffyLink,
  ZeffyLinkPayload,
  ZeffyMarkHandledPayload,
  ZeffyPayment,
  ZeffyPaymentPage,
  ZeffyPaymentState,
  ZeffyStatus,
  ZeffySyncResult,
} from '../types';
import { asArray } from '../../../utils/asArray';

const api = createApiClient();

/** The API's page ceiling (`PaginationParams`). */
const PAGE_SIZE = 1000;

/**
 * Every record a list endpoint holds, a page at a time.
 *
 * The screens search, total and count what they loaded and the pickers offer
 * it, so stopping at one page left records out without saying so.
 */
async function listEvery<T>(url: string, filters: Record<string, unknown> = {}): Promise<T[]> {
  const rows: T[] = [];
  for (let skip = 0; ; skip += PAGE_SIZE) {
    const response = await api.get<T[]>(url, { params: { ...filters, skip, limit: PAGE_SIZE } });
    const page = asArray(response.data);
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

// =============================================================================
// Grants Service
// =============================================================================

export const grantsService = {
  // --- Opportunities ---

  async listOpportunities(params?: {
    category?: string;
    /** `false` includes retired opportunities. The backend defaults to `true`. */
    activeOnly?: boolean;
    search?: string;
  }): Promise<GrantOpportunity[]> {
    return listEvery<GrantOpportunity>('/grants', {
      category: params?.category,
      active_only: params?.activeOnly,
      search: params?.search,
    });
  },

  async getOpportunity(id: string): Promise<GrantOpportunity> {
    const response = await api.get<GrantOpportunity>(`/grants/${id}`);
    return response.data;
  },

  async createOpportunity(data: GrantOpportunityCreatePayload): Promise<GrantOpportunity> {
    const response = await api.post<GrantOpportunity>('/grants', data);
    return response.data;
  },

  async updateOpportunity(
    id: string,
    data: GrantOpportunityUpdatePayload | { isActive: boolean }
  ): Promise<GrantOpportunity> {
    const response = await api.put<GrantOpportunity>(`/grants/${id}`, data);
    return response.data;
  },

  // --- Applications ---

  async listApplications(params?: {
    status?: string;
    priority?: string;
    assignedTo?: string;
    search?: string;
  }): Promise<GrantApplication[]> {
    return listEvery<GrantApplication>('/grants/applications', {
      status: params?.status,
      priority: params?.priority,
      assigned_to: params?.assignedTo,
      search: params?.search,
    });
  },

  /**
   * One page of applications plus the total matching the filters, read from
   * `X-Total-Count` (GF-33). Filtering, search and sort all happen on the
   * server so the page can step through every application, not the first
   * fetch's worth.
   */
  async listApplicationsPage(query: GrantApplicationQuery): Promise<GrantApplicationPage> {
    const response = await api.get<GrantApplication[]>('/grants/applications', {
      params: {
        status: query.status || undefined,
        status_group: query.statusGroup || undefined,
        priority: query.priority || undefined,
        search: query.search?.trim() || undefined,
        sort: query.sort || undefined,
        order: query.order,
        skip: query.skip ?? 0,
        limit: query.limit ?? 25,
      },
    });
    const items = asArray(response.data);
    const header = Number(response.headers['x-total-count']);
    return { items, total: Number.isFinite(header) ? header : items.length };
  },

  async getApplication(id: string): Promise<GrantApplication> {
    const response = await api.get<GrantApplication>(`/grants/applications/${id}`);
    return response.data;
  },

  async createApplication(data: Partial<GrantApplication>): Promise<GrantApplication> {
    const response = await api.post<GrantApplication>('/grants/applications', data);
    return response.data;
  },

  async updateApplication(id: string, data: Partial<GrantApplication>): Promise<GrantApplication> {
    const response = await api.put<GrantApplication>(`/grants/applications/${id}`, data);
    return response.data;
  },

  // --- Budget Items ---

  async createBudgetItem(applicationId: string, data: Partial<GrantBudgetItem>): Promise<GrantBudgetItem> {
    const response = await api.post<GrantBudgetItem>(`/grants/applications/${applicationId}/budget-items`, data);
    return response.data;
  },

  async updateBudgetItem(
    _applicationId: string,
    itemId: string,
    data: Partial<GrantBudgetItem>
  ): Promise<GrantBudgetItem> {
    const response = await api.put<GrantBudgetItem>(`/grants/budget-items/${itemId}`, data);
    return response.data;
  },

  async deleteBudgetItem(_applicationId: string, itemId: string): Promise<void> {
    await api.delete(`/grants/budget-items/${itemId}`);
  },

  // --- Expenditures ---

  async createExpenditure(applicationId: string, data: Partial<GrantExpenditure>): Promise<GrantExpenditure> {
    const response = await api.post<GrantExpenditure>(`/grants/applications/${applicationId}/expenditures`, data);
    return response.data;
  },

  async updateExpenditure(
    _applicationId: string,
    expenditureId: string,
    data: Partial<GrantExpenditure>
  ): Promise<GrantExpenditure> {
    const response = await api.put<GrantExpenditure>(`/grants/expenditures/${expenditureId}`, data);
    return response.data;
  },

  async deleteExpenditure(_applicationId: string, expenditureId: string): Promise<void> {
    await api.delete(`/grants/expenditures/${expenditureId}`);
  },

  // --- Compliance Tasks ---

  async createComplianceTask(applicationId: string, data: Partial<GrantComplianceTask>): Promise<GrantComplianceTask> {
    const response = await api.post<GrantComplianceTask>(
      `/grants/applications/${applicationId}/compliance-tasks`,
      data
    );
    return response.data;
  },

  async updateComplianceTask(
    _applicationId: string,
    taskId: string,
    data: Partial<GrantComplianceTask>
  ): Promise<GrantComplianceTask> {
    const response = await api.put<GrantComplianceTask>(`/grants/compliance-tasks/${taskId}`, data);
    return response.data;
  },

  async deleteComplianceTask(_applicationId: string, taskId: string): Promise<void> {
    await api.delete(`/grants/compliance-tasks/${taskId}`);
  },

  // --- Notes ---

  async createNote(applicationId: string, data: Partial<GrantNote>): Promise<GrantNote> {
    const response = await api.post<GrantNote>(`/grants/applications/${applicationId}/notes`, data);
    return response.data;
  },

  // --- Dashboard & Reports ---

  async getDashboard(): Promise<GrantsDashboard> {
    const response = await api.get<GrantsDashboard>('/grants/dashboard');
    return response.data;
  },

  async getGrantReport(params?: { startDate?: string; endDate?: string }): Promise<GrantReport> {
    const response = await api.get<GrantReport>('/grants/reports/grants', {
      params: {
        start_date: params?.startDate,
        end_date: params?.endDate,
      },
    });
    return response.data;
  },

  async getFundraisingReport(params?: { startDate?: string; endDate?: string }): Promise<FundraisingReport> {
    const response = await api.get<FundraisingReport>('/grants/reports/fundraising', {
      params: {
        start_date: params?.startDate,
        end_date: params?.endDate,
      },
    });
    return response.data;
  },
};

// =============================================================================
// Fundraising Service
// =============================================================================

export const fundraisingService = {
  // --- Campaigns ---

  async listCampaigns(params?: { status?: string; campaignType?: string }): Promise<FundraisingCampaign[]> {
    return listEvery<FundraisingCampaign>('/grants/campaigns', {
      status: params?.status,
      campaign_type: params?.campaignType,
    });
  },

  async createCampaign(data: Partial<FundraisingCampaign>): Promise<FundraisingCampaign> {
    const response = await api.post<FundraisingCampaign>('/grants/campaigns', data);
    return response.data;
  },

  async updateCampaign(id: string, data: Partial<FundraisingCampaign>): Promise<FundraisingCampaign> {
    const response = await api.put<FundraisingCampaign>(`/grants/campaigns/${id}`, data);
    return response.data;
  },

  /**
   * Takes a campaign entered by mistake out of every list. The server refuses
   * one that anything refers to. Needs `fundraising.manage`.
   */
  async deleteCampaign(id: string): Promise<void> {
    await api.delete(`/grants/campaigns/${id}`);
  },

  /**
   * Campaigns with donor names waiting for review, and how many each has;
   * needs `fundraising.manage`. A campaign with none waiting is left out.
   */
  async listPublicNamesWaiting(): Promise<CampaignPublicNamesWaiting[]> {
    const response = await api.get<CampaignPublicNamesWaiting[]>('/grants/public-names/waiting');
    return response.data;
  },

  /** Donor names a campaign offers for the public website; needs `fundraising.manage`. */
  async listCampaignPublicNames(campaignId: string): Promise<CampaignPublicName[]> {
    const response = await api.get<CampaignPublicName[]>(`/grants/campaigns/${campaignId}/public-names`);
    return response.data;
  },

  /** `name` is the text the reviewer was shown; the server refuses a decision on a name that has changed. */
  async decideCampaignPublicName(
    campaignId: string,
    donationId: string,
    name: string,
    decision: 'approved' | 'declined'
  ): Promise<CampaignPublicName> {
    const response = await api.put<CampaignPublicName>(`/grants/campaigns/${campaignId}/public-names/${donationId}`, {
      name,
      decision,
    });
    return response.data;
  },

  /**
   * Several decisions at once. Each entry carries the text the reviewer was
   * shown; the server decides the ones that still read that way and returns
   * the ids of the rest in `skipped`, unchanged.
   */
  async decideCampaignPublicNames(
    campaignId: string,
    names: { donationId: string; name: string }[],
    decision: 'approved' | 'declined'
  ): Promise<CampaignPublicNamesDecided> {
    const response = await api.post<CampaignPublicNamesDecided>(
      `/grants/campaigns/${campaignId}/public-names/decisions`,
      { decision, names }
    );
    return response.data;
  },

  // --- Donors ---

  async listDonors(params?: { donorType?: string; search?: string }): Promise<Donor[]> {
    return listEvery<Donor>('/grants/donors', {
      donor_type: params?.donorType,
      search: params?.search,
    });
  },

  async createDonor(data: Partial<Donor>): Promise<Donor> {
    const response = await api.post<Donor>('/grants/donors', data);
    return response.data;
  },

  async updateDonor(id: string, data: Partial<Donor>): Promise<Donor> {
    const response = await api.put<Donor>(`/grants/donors/${id}`, data);
    return response.data;
  },

  // --- Donations ---

  async listDonations(params?: {
    campaignId?: string;
    donorId?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<Donation[]> {
    return listEvery<Donation>('/grants/donations', {
      campaign_id: params?.campaignId,
      donor_id: params?.donorId,
      start_date: params?.startDate,
      end_date: params?.endDate,
    });
  },

  async getDonation(id: string): Promise<Donation> {
    const response = await api.get<Donation>(`/grants/donations/${id}`);
    return response.data;
  },

  async createDonation(data: DonationCreatePayload): Promise<Donation> {
    const response = await api.post<Donation>('/grants/donations', data);
    return response.data;
  },

  async updateDonation(id: string, data: Partial<Donation>): Promise<Donation> {
    const response = await api.put<Donation>(`/grants/donations/${id}`, data);
    return response.data;
  },

  // --- Pledges ---

  async listPledges(params?: { campaignId?: string; donorId?: string; status?: string }): Promise<Pledge[]> {
    return listEvery<Pledge>('/grants/pledges', {
      campaign_id: params?.campaignId,
      donor_id: params?.donorId,
      status: params?.status,
    });
  },

  async createPledge(data: PledgeCreatePayload): Promise<Pledge> {
    const response = await api.post<Pledge>('/grants/pledges', data);
    return response.data;
  },

  async updatePledge(id: string, data: PledgeUpdatePayload): Promise<Pledge> {
    const response = await api.put<Pledge>(`/grants/pledges/${id}`, data);
    return response.data;
  },

  // --- Fundraising Events ---

  async listFundraisingEvents(params?: { campaignId?: string; status?: string }): Promise<FundraisingEvent[]> {
    return listEvery<FundraisingEvent>('/grants/fundraising-events', {
      campaign_id: params?.campaignId,
      status: params?.status,
    });
  },

  async createFundraisingEvent(data: FundraisingEventCreatePayload): Promise<FundraisingEvent> {
    const response = await api.post<FundraisingEvent>('/grants/fundraising-events', data);
    return response.data;
  },

  async updateFundraisingEvent(id: string, data: FundraisingEventUpdatePayload): Promise<FundraisingEvent> {
    const response = await api.put<FundraisingEvent>(`/grants/fundraising-events/${id}`, data);
    return response.data;
  },
};

// =============================================================================
// Zeffy Service
// =============================================================================

export const zeffyService = {
  async getStatus(): Promise<ZeffyStatus> {
    const response = await api.get<ZeffyStatus>('/grants/zeffy/status');
    return response.data;
  },

  /** Read live from Zeffy; `fundraising.manage`. */
  async listCampaigns(): Promise<ZeffyCampaign[]> {
    const response = await api.get<ZeffyCampaign[]>('/grants/zeffy/campaigns');
    return asArray(response.data);
  },

  async listLinks(): Promise<ZeffyLink[]> {
    const response = await api.get<ZeffyLink[]>('/grants/zeffy/links');
    return asArray(response.data);
  },

  async saveLink(zeffyCampaignId: string, data: ZeffyLinkPayload): Promise<ZeffyLink> {
    const response = await api.put<ZeffyLink>(`/grants/zeffy/links/${encodeURIComponent(zeffyCampaignId)}`, data);
    return response.data;
  },

  async deleteLink(zeffyCampaignId: string): Promise<void> {
    await api.delete(`/grants/zeffy/links/${encodeURIComponent(zeffyCampaignId)}`);
  },

  async listPayments(params: {
    state?: ZeffyPaymentState | undefined;
    limit: number;
    offset: number;
  }): Promise<ZeffyPaymentPage> {
    const response = await api.get<ZeffyPaymentPage>('/grants/zeffy/payments', {
      params: { state: params.state, limit: params.limit, offset: params.offset },
    });
    return { items: asArray(response.data.items), total: response.data.total };
  },

  /** Who a held membership payment could pay; `finance.manage`. */
  async getDuesMatch(zeffyPaymentId: string): Promise<ZeffyDuesMatch> {
    const response = await api.get<ZeffyDuesMatch>(
      `/grants/zeffy/payments/${encodeURIComponent(zeffyPaymentId)}/dues-match`
    );
    return { ...response.data, candidates: asArray(response.data.candidates) };
  },

  /** Credit a held membership payment to the member a treasurer chose. */
  async confirmDues(zeffyPaymentId: string, data: ZeffyDuesConfirmPayload): Promise<ZeffyPayment> {
    const response = await api.post<ZeffyPayment>(
      `/grants/zeffy/payments/${encodeURIComponent(zeffyPaymentId)}/confirm-dues`,
      data
    );
    return response.data;
  },

  /** Clear a payment that needed review, with a note of what was done. */
  async markHandled(zeffyPaymentId: string, data: ZeffyMarkHandledPayload): Promise<ZeffyPayment> {
    const response = await api.post<ZeffyPayment>(
      `/grants/zeffy/payments/${encodeURIComponent(zeffyPaymentId)}/mark-handled`,
      data
    );
    return response.data;
  },

  async syncNow(): Promise<ZeffySyncResult> {
    const response = await api.post<ZeffySyncResult>('/grants/zeffy/sync');
    return response.data;
  },

  /** Dues schedules to link a membership campaign to; needs finance access. */
  listDuesSchedules(): Promise<ZeffyDuesScheduleOption[]> {
    // An older schedule past the first page may still be active.
    return listEvery<ZeffyDuesScheduleOption>('/finance/dues-schedules');
  },
};
