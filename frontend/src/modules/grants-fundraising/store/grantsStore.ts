/**
 * Grants & Fundraising Store
 *
 * Zustand store for managing grants and fundraising state.
 */

import { create } from 'zustand';
import { grantsService, fundraisingService } from '../services/api';
import type {
  GrantOpportunity,
  GrantApplication,
  GrantBudgetItem,
  GrantExpenditure,
  GrantComplianceTask,
  GrantNote,
  FundraisingCampaign,
  Donor,
  Donation,
  DonationCreatePayload,
  Pledge,
  GrantsDashboard,
} from '../types';
import { handleStoreError } from '../../../utils/storeHelpers';

interface GrantsState {
  // Data
  opportunities: GrantOpportunity[];
  applications: GrantApplication[];
  selectedApplication: GrantApplication | null;
  /** Alias for selectedApplication used by detail pages */
  currentApplication: GrantApplication | null;
  campaigns: FundraisingCampaign[];
  donors: Donor[];
  donations: Donation[];
  pledges: Pledge[];
  dashboard: GrantsDashboard | null;

  // Loading states
  isLoading: boolean;
  error: string | null;

  // Actions
  fetchOpportunities: (params?: { category?: string; activeOnly?: boolean; search?: string }) => Promise<void>;
  fetchApplications: (params?: {
    status?: string;
    priority?: string;
    assignedTo?: string;
    search?: string;
    limit?: number;
  }) => Promise<void>;
  fetchApplication: (id: string) => Promise<void>;
  /**
   * Re-read the open grant after a write made elsewhere (a line's posting
   * accounts, saved through Finance), without the full-page loading state.
   */
  refreshApplication: (id: string) => Promise<void>;
  fetchCampaigns: (params?: { status?: string; campaignType?: string; search?: string }) => Promise<void>;
  fetchDonors: (params?: { donorType?: string; active?: boolean; search?: string }) => Promise<void>;
  fetchDonations: (params?: {
    campaignId?: string;
    donorId?: string;
    startDate?: string;
    endDate?: string;
  }) => Promise<void>;
  fetchPledges: (params?: { campaignId?: string; donorId?: string; status?: string }) => Promise<void>;
  fetchDashboard: () => Promise<void>;
  createApplication: (data: Partial<GrantApplication>) => Promise<GrantApplication>;
  updateApplication: (id: string, data: Partial<GrantApplication>) => Promise<GrantApplication>;
  createDonation: (data: DonationCreatePayload) => Promise<Donation>;
  addBudgetItem: (applicationId: string, data: Partial<GrantBudgetItem>) => Promise<GrantBudgetItem>;
  addExpenditure: (applicationId: string, data: Partial<GrantExpenditure>) => Promise<GrantExpenditure>;
  updateBudgetItem: (applicationId: string, itemId: string, data: Partial<GrantBudgetItem>) => Promise<GrantBudgetItem>;
  deleteBudgetItem: (applicationId: string, itemId: string) => Promise<void>;
  updateExpenditure: (
    applicationId: string,
    expenditureId: string,
    data: Partial<GrantExpenditure>
  ) => Promise<GrantExpenditure>;
  deleteExpenditure: (applicationId: string, expenditureId: string) => Promise<void>;
  addComplianceTask: (applicationId: string, data: Partial<GrantComplianceTask>) => Promise<GrantComplianceTask>;
  updateComplianceTask: (
    applicationId: string,
    taskId: string,
    data: Partial<GrantComplianceTask>
  ) => Promise<GrantComplianceTask>;
  deleteComplianceTask: (applicationId: string, taskId: string) => Promise<void>;
  addGrantNote: (applicationId: string, data: Partial<GrantNote>) => Promise<GrantNote>;
  clearError: () => void;
}

// Guards fetchApplications against out-of-order responses: if the status
// filter changes again before an in-flight request resolves, a slower
// response for the superseded filter must not overwrite state a newer
// request already settled (GF-32).
let latestApplicationsRequestId = 0;
let latestApplicationRequestId = 0;

/**
 * Re-reads the grant after a detail write, for the totals the server
 * recomputes. Kept out of the write's own try: a write that saved and a
 * re-fetch that failed was reported as a failed save, inviting the same line
 * twice. And it applies only while that grant is still the one open and no
 * later load has started, or a late answer replaced the grant opened since.
 */
let latestRefreshRequestId = 0;
const REFRESH_FAILED = 'Saved, but the grant could not be refreshed. Reload the page to see the latest totals.';
const refreshAfterWrite = async (
  applicationId: string,
  set: (partial: Partial<GrantsState>) => void,
  get: () => GrantsState
): Promise<void> => {
  // Its own counter: advancing the page-load one cancelled a load of another
  // grant the officer had opened while the write was saving. It only reads
  // the page-load counter, to stand aside for a load begun since.
  const refreshId = ++latestRefreshRequestId;
  const loadId = latestApplicationRequestId;
  const isCurrent = () =>
    refreshId === latestRefreshRequestId &&
    loadId === latestApplicationRequestId &&
    get().currentApplication?.id === applicationId;
  try {
    const application = await grantsService.getApplication(applicationId);
    if (!isCurrent()) return;
    set({
      selectedApplication: application,
      currentApplication: application,
      // An earlier refresh's warning is answered by this one.
      ...(get().error === REFRESH_FAILED ? { error: null } : {}),
    });
  } catch {
    if (!isCurrent()) return;
    set({ error: REFRESH_FAILED });
  }
};

export const useGrantsStore = create<GrantsState>((set, get) => ({
  // Initial state
  opportunities: [],
  applications: [],
  selectedApplication: null,
  currentApplication: null,
  campaigns: [],
  donors: [],
  donations: [],
  pledges: [],
  dashboard: null,

  isLoading: false,
  error: null,

  // Actions
  fetchOpportunities: async (params) => {
    set({ isLoading: true, error: null });

    try {
      const opportunities = await grantsService.listOpportunities(params);
      set({ opportunities, isLoading: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to load grant opportunities'),
        isLoading: false,
      });
    }
  },

  fetchApplications: async (params) => {
    const requestId = ++latestApplicationsRequestId;
    set({ isLoading: true, error: null });

    try {
      const applications = await grantsService.listApplications(params);
      if (requestId !== latestApplicationsRequestId) return; // superseded by a later call
      set({ applications, isLoading: false });
    } catch (error) {
      if (requestId !== latestApplicationsRequestId) return; // superseded by a later call
      // Clear the list rather than leaving the previous filter's rows on
      // screen: with the status match applied server-side, a stale list
      // here would belong to whatever filter was active before this failed
      // request, disagreeing with what the (now-changed) filter UI shows.
      set({
        applications: [],
        error: handleStoreError(error, 'Failed to load grant applications'),
        isLoading: false,
      });
    }
  },

  refreshApplication: (id: string) => refreshAfterWrite(id, set, get),

  fetchApplication: async (id: string) => {
    // Another grant's record must not stand in for this one while it loads or
    // after its load fails: the detail page writes budget lines, expenditures
    // and notes to the grant in the URL, so showing the last one invited
    // entries against the grant nobody was looking at.
    const requestId = ++latestApplicationRequestId;
    set((state) => ({
      isLoading: true,
      error: null,
      ...(state.currentApplication?.id === id ? {} : { selectedApplication: null, currentApplication: null }),
    }));

    try {
      const application = await grantsService.getApplication(id);
      if (requestId !== latestApplicationRequestId) return; // superseded by a later call
      set({
        selectedApplication: application,
        currentApplication: application,
        isLoading: false,
      });
    } catch (error) {
      if (requestId !== latestApplicationRequestId) return; // superseded by a later call
      set({
        error: handleStoreError(error, 'Failed to load grant application'),
        isLoading: false,
      });
    }
  },

  fetchCampaigns: async (params) => {
    set({ isLoading: true, error: null });

    try {
      const campaigns = await fundraisingService.listCampaigns(params);
      set({ campaigns, isLoading: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to load fundraising campaigns'),
        isLoading: false,
      });
    }
  },

  fetchDonors: async (params) => {
    set({ isLoading: true, error: null });

    try {
      const donors = await fundraisingService.listDonors(params);
      set({ donors, isLoading: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to load donors'),
        isLoading: false,
      });
    }
  },

  fetchDonations: async (params) => {
    set({ isLoading: true, error: null });

    try {
      const donations = await fundraisingService.listDonations(params);
      set({ donations, isLoading: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to load donations'),
        isLoading: false,
      });
    }
  },

  fetchPledges: async (params) => {
    set({ isLoading: true, error: null });

    try {
      const pledges = await fundraisingService.listPledges(params);
      set({ pledges, isLoading: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to load pledges'),
        isLoading: false,
      });
    }
  },

  fetchDashboard: async () => {
    set({ isLoading: true, error: null });

    try {
      const dashboard = await grantsService.getDashboard();
      set({ dashboard, isLoading: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to load grants dashboard'),
        isLoading: false,
      });
    }
  },

  createApplication: async (data) => {
    set({ isLoading: true, error: null });

    try {
      const application = await grantsService.createApplication(data);
      set((state) => ({
        applications: [...state.applications, application],
        isLoading: false,
      }));
      return application;
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to create grant application'),
        isLoading: false,
      });
      throw error;
    }
  },

  updateApplication: async (id, data) => {
    set({ isLoading: true, error: null });

    try {
      const updated = await grantsService.updateApplication(id, data);
      set((state) => ({
        applications: state.applications.map((app) => (app.id === id ? updated : app)),
        selectedApplication: state.selectedApplication?.id === id ? updated : state.selectedApplication,
        currentApplication: state.currentApplication?.id === id ? updated : state.currentApplication,
        isLoading: false,
      }));
      return updated;
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to update grant application'),
        isLoading: false,
      });
      throw error;
    }
  },

  createDonation: async (data) => {
    set({ isLoading: true, error: null });

    try {
      const donation = await fundraisingService.createDonation(data);
      set((state) => ({
        donations: [...state.donations, donation],
        isLoading: false,
      }));
      return donation;
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to record donation'),
        isLoading: false,
      });
      throw error;
    }
  },

  addBudgetItem: async (applicationId, data) => {
    try {
      const item = await grantsService.createBudgetItem(applicationId, data);
      // Re-fetch application to get updated budget items
      await refreshAfterWrite(applicationId, set, get);
      return item;
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to add budget item'),
      });
      throw error;
    }
  },

  addExpenditure: async (applicationId, data) => {
    try {
      const expenditure = await grantsService.createExpenditure(applicationId, data);
      await refreshAfterWrite(applicationId, set, get);
      return expenditure;
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to record expenditure'),
      });
      throw error;
    }
  },

  // The four below re-fetch the application, as the add actions do: a line's
  // amount spent is recomputed on the server from its expenditures, so the
  // page reads the totals back rather than adjusting them itself.
  updateBudgetItem: async (applicationId, itemId, data) => {
    try {
      const item = await grantsService.updateBudgetItem(applicationId, itemId, data);
      await refreshAfterWrite(applicationId, set, get);
      return item;
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to update budget item') });
      throw error;
    }
  },

  deleteBudgetItem: async (applicationId, itemId) => {
    try {
      await grantsService.deleteBudgetItem(applicationId, itemId);
      await refreshAfterWrite(applicationId, set, get);
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to delete budget item') });
      throw error;
    }
  },

  updateExpenditure: async (applicationId, expenditureId, data) => {
    try {
      const expenditure = await grantsService.updateExpenditure(applicationId, expenditureId, data);
      await refreshAfterWrite(applicationId, set, get);
      return expenditure;
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to update expenditure') });
      throw error;
    }
  },

  deleteExpenditure: async (applicationId, expenditureId) => {
    try {
      await grantsService.deleteExpenditure(applicationId, expenditureId);
      await refreshAfterWrite(applicationId, set, get);
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to delete expenditure') });
      throw error;
    }
  },

  addComplianceTask: async (applicationId, data) => {
    try {
      const task = await grantsService.createComplianceTask(applicationId, data);
      await refreshAfterWrite(applicationId, set, get);
      return task;
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to add compliance task'),
      });
      throw error;
    }
  },

  updateComplianceTask: async (applicationId, taskId, data) => {
    try {
      const task = await grantsService.updateComplianceTask(applicationId, taskId, data);
      await refreshAfterWrite(applicationId, set, get);
      return task;
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to update compliance task'),
      });
      throw error;
    }
  },

  deleteComplianceTask: async (applicationId, taskId) => {
    try {
      await grantsService.deleteComplianceTask(applicationId, taskId);
      await refreshAfterWrite(applicationId, set, get);
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to delete compliance task') });
      throw error;
    }
  },

  addGrantNote: async (applicationId, data) => {
    try {
      const note = await grantsService.createNote(applicationId, data);
      await refreshAfterWrite(applicationId, set, get);
      return note;
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to add note'),
      });
      throw error;
    }
  },

  clearError: () => {
    set({ error: null });
  },
}));

export default useGrantsStore;
