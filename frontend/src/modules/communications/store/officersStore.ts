/**
 * Officers Store
 *
 * Zustand store for the department office directory that supplies email
 * templates with their signature variables ({{president_name}}, ...).
 */

import { create } from 'zustand';
import { officersService } from '../../../services/api';
import { handleStoreError } from '../../../utils/storeHelpers';
import type { DepartmentOfficer, OfficerUpdate, OfficerVariable } from '../types';

interface OfficersState {
  offices: DepartmentOfficer[];
  variables: OfficerVariable[];

  isLoading: boolean;
  /** Office key currently being written, so only that row shows a spinner. */
  savingOfficeKey: string | null;
  error: string | null;
  hasLoaded: boolean;

  fetchOfficers: () => Promise<void>;
  setOfficer: (officeKey: string, data: OfficerUpdate) => Promise<void>;
  clearOfficer: (officeKey: string) => Promise<void>;
  clearError: () => void;
}

// Each answer is the whole directory as of that write. Two saves can be in
// flight at once (one per row), and they need not answer in order: an answer
// is applied only if no later write's answer already has been, and only the
// latest write clears the saving state, so an older snapshot cannot replace a
// newer one or end the newer one's spinner.
let latestWrite = 0;
let appliedWrite = 0;

export const useOfficersStore = create<OfficersState>((set) => ({
  offices: [],
  variables: [],
  isLoading: false,
  savingOfficeKey: null,
  error: null,
  hasLoaded: false,

  fetchOfficers: async () => {
    set({ isLoading: true, error: null });
    try {
      const directory = await officersService.getOfficers();
      set({
        offices: directory.offices,
        variables: directory.variables,
        isLoading: false,
        hasLoaded: true,
      });
    } catch (err: unknown) {
      set({
        error: handleStoreError(err, 'Failed to load department officers'),
        isLoading: false,
      });
    }
  },

  setOfficer: async (officeKey, data) => {
    const write = ++latestWrite;
    set({ savingOfficeKey: officeKey, error: null });
    try {
      const directory = await officersService.setOfficer(officeKey, data);
      if (write > appliedWrite) {
        appliedWrite = write;
        set({ offices: directory.offices, variables: directory.variables });
      }
      if (write === latestWrite) set({ savingOfficeKey: null });
    } catch (err: unknown) {
      const message = handleStoreError(err, 'Failed to save officer');
      if (write === latestWrite) set({ error: message, savingOfficeKey: null });
      throw err;
    }
  },

  clearOfficer: async (officeKey) => {
    const write = ++latestWrite;
    set({ savingOfficeKey: officeKey, error: null });
    try {
      const directory = await officersService.clearOfficer(officeKey);
      if (write > appliedWrite) {
        appliedWrite = write;
        set({ offices: directory.offices, variables: directory.variables });
      }
      if (write === latestWrite) set({ savingOfficeKey: null });
    } catch (err: unknown) {
      const message = handleStoreError(err, 'Failed to clear officer');
      if (write === latestWrite) set({ error: message, savingOfficeKey: null });
      throw err;
    }
  },

  clearError: () => set({ error: null }),
}));
