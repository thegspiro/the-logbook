/**
 * Apparatus Store
 *
 * Zustand store for managing apparatus state.
 */

import { create } from 'zustand';
import type {
  Apparatus,
  ApparatusListItem,
  ApparatusType,
  ApparatusStatus,
  ApparatusFleetSummary,
  ApparatusListFilters,
  ApparatusMaintenanceDue,
} from '../types';
import {
  apparatusService,
  apparatusTypeService,
  apparatusStatusService,
  apparatusMaintenanceService,
} from '../services/api';
import { handleStoreError } from '../../../utils/storeHelpers';
import { asArray } from '../../../utils/asArray';

interface ApparatusState {
  // Data
  apparatusList: ApparatusListItem[];
  currentApparatus: Apparatus | null;
  types: ApparatusType[];
  statuses: ApparatusStatus[];
  fleetSummary: ApparatusFleetSummary | null;
  maintenanceDue: ApparatusMaintenanceDue[];

  // Pagination
  totalApparatus: number;
  currentPage: number;
  pageSize: number;
  totalPages: number;

  // Filters
  filters: ApparatusListFilters;

  // Loading states
  isLoading: boolean;
  isLoadingTypes: boolean;
  isLoadingStatuses: boolean;
  isLoadingSummary: boolean;
  error: string | null;
  /** The list could not be loaded, which an empty list does not say. */
  listFailed: boolean;

  // Actions
  fetchApparatusList: (page?: number) => Promise<void>;
  fetchApparatus: (id: string) => Promise<void>;
  reloadApparatus: (id: string) => Promise<void>;
  fetchTypes: () => Promise<void>;
  fetchStatuses: () => Promise<void>;
  fetchFleetSummary: () => Promise<void>;
  fetchMaintenanceDue: (daysAhead?: number) => Promise<void>;
  setFilters: (filters: ApparatusListFilters) => void;
  clearFilters: () => void;
  setCurrentApparatus: (apparatus: Apparatus | null) => void;
  clearError: () => void;
}

const defaultFilters: ApparatusListFilters = {
  isArchived: false,
};

// The newest request of each kind decides what the store holds. An older one
// answering late put a previous search's rows under the current search box, or
// left the page on "Loading apparatus..." with another unit in the store.
let listRequest = 0;
let detailRequest = 0;

export const useApparatusStore = create<ApparatusState>((set, get) => ({
  // Initial state
  apparatusList: [],
  currentApparatus: null,
  types: [],
  statuses: [],
  fleetSummary: null,
  maintenanceDue: [],

  totalApparatus: 0,
  currentPage: 1,
  pageSize: 25,
  totalPages: 0,

  filters: defaultFilters,

  isLoading: false,
  isLoadingTypes: false,
  isLoadingStatuses: false,
  isLoadingSummary: false,
  error: null,
  listFailed: false,

  // Actions
  fetchApparatusList: async (page?: number) => {
    const state = get();
    const pageToFetch = page ?? state.currentPage;
    const request = ++listRequest;

    set({ isLoading: true, error: null, listFailed: false });

    try {
      const response = await apparatusService.getApparatusList({
        filters: state.filters,
        page: pageToFetch,
        pageSize: state.pageSize,
      });
      if (request !== listRequest) return;

      set({
        // Paginated envelope: the array sits below the top level, out of reach
        // of the service-boundary asArray guard, and the list is filtered and
        // measured without a check.
        apparatusList: asArray(response.items),
        totalApparatus: response.total ?? 0,
        currentPage: response.page,
        totalPages: response.totalPages,
        isLoading: false,
      });
    } catch (error) {
      if (request !== listRequest) return;
      set({
        error: handleStoreError(error, 'Failed to fetch apparatus list'),
        // Left in place, the last search's rows would sit under this one.
        apparatusList: [],
        listFailed: true,
        isLoading: false,
      });
    }
  },

  fetchApparatus: async (id: string) => {
    // Drop a different apparatus before fetching this one, so a failed fetch
    // leaves nothing rather than the last record opened, which the edit page
    // would otherwise fill its form from and save onto this id (AP2-9).
    const request = ++detailRequest;
    set({
      isLoading: true,
      error: null,
      ...(get().currentApparatus?.id === id ? {} : { currentApparatus: null }),
    });

    try {
      const apparatus = await apparatusService.getApparatus(id);
      if (request !== detailRequest) return;
      set({ currentApparatus: apparatus, isLoading: false });
    } catch (error) {
      if (request !== detailRequest) return;
      set({
        error: handleStoreError(error, 'Failed to fetch apparatus'),
        isLoading: false,
      });
    }
  },

  // Re-reads the open apparatus after a change elsewhere on the server, such
  // as a fuel log raising its mileage. No loading state: the detail page
  // swaps itself for a skeleton while isLoading is set, which would close the
  // tab the member is working in. A failure rejects, for the caller to say so,
  // and leaves the record on screen as it was rather than putting the page
  // into its error state.
  reloadApparatus: async (id: string) => {
    const apparatus = await apparatusService.getApparatus(id);
    if (get().currentApparatus?.id === id) {
      set({ currentApparatus: apparatus });
    }
  },

  fetchTypes: async () => {
    set({ isLoadingTypes: true });

    try {
      const types = await apparatusTypeService.getTypes({ isActive: true });
      set({ types, isLoadingTypes: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to fetch apparatus types'),
        isLoadingTypes: false,
      });
    }
  },

  fetchStatuses: async () => {
    set({ isLoadingStatuses: true });

    try {
      const statuses = await apparatusStatusService.getStatuses({ isActive: true });
      set({ statuses, isLoadingStatuses: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to fetch apparatus statuses'),
        isLoadingStatuses: false,
      });
    }
  },

  fetchFleetSummary: async () => {
    set({ isLoadingSummary: true });

    try {
      const summary = await apparatusService.getFleetSummary();
      set({ fleetSummary: summary, isLoadingSummary: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to fetch fleet summary'),
        isLoadingSummary: false,
      });
    }
  },

  fetchMaintenanceDue: async (daysAhead = 30) => {
    try {
      const maintenanceDue = await apparatusMaintenanceService.getMaintenanceDue({ daysAhead });
      set({ maintenanceDue });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to fetch maintenance due'),
      });
    }
  },

  setFilters: (filters: ApparatusListFilters) => {
    set({ filters: { ...get().filters, ...filters }, currentPage: 1 });
    void get().fetchApparatusList(1);
  },

  clearFilters: () => {
    set({ filters: defaultFilters, currentPage: 1 });
    void get().fetchApparatusList(1);
  },

  setCurrentApparatus: (apparatus: Apparatus | null) => {
    set({ currentApparatus: apparatus });
  },

  clearError: () => {
    set({ error: null });
  },
}));

export default useApparatusStore;
