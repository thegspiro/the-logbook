/**
 * Medical Screening Zustand Store
 */

import { create } from 'zustand';
import { medicalScreeningService } from '../services/api';
import {
  createCreateAction,
  createUpdateAction,
  createDeleteAction,
  handleStoreError,
} from '../../../utils/storeHelpers';
import type {
  ScreeningRequirement,
  ScreeningRequirementCreate,
  ScreeningRequirementUpdate,
  ScreeningRecord,
  ScreeningRecordCreate,
  ScreeningRecordUpdate,
  ComplianceSummary,
  ExpiringScreening,
} from '../types';

interface MedicalScreeningState {
  requirements: ScreeningRequirement[];
  /** The page of records last asked for, not every record. */
  records: ScreeningRecord[];
  /** How many records match the last request's filters. */
  recordsTotal: number;
  /** Moves on each create, edit and delete, so an open list asks for its page again. */
  recordsVersion: number;
  compliance: ComplianceSummary | null;
  expiringScreenings: ExpiringScreening[];
  // One flag and one error per list. A shared pair let any later fetch clear a
  // tab's load error (so the tab read as empty), and let the Records tab show
  // as loaded while only the Requirements request had finished.
  requirementsLoading: boolean;
  recordsLoading: boolean;
  expiringLoading: boolean;
  complianceLoading: boolean;
  requirementsError: string | null;
  recordsError: string | null;
  expiringError: string | null;
  complianceError: string | null;

  // Requirements
  fetchRequirements: (params?: { is_active?: boolean; screening_type?: string }) => Promise<void>;
  createRequirement: (data: ScreeningRequirementCreate) => Promise<ScreeningRequirement>;
  updateRequirement: (id: string, data: ScreeningRequirementUpdate) => Promise<ScreeningRequirement>;
  deleteRequirement: (id: string) => Promise<void>;

  // Records
  fetchRecords: (params?: {
    user_id?: string;
    prospect_id?: string;
    screening_type?: string;
    status?: string;
    skip?: number;
    limit?: number;
  }) => Promise<void>;
  createRecord: (data: ScreeningRecordCreate) => Promise<ScreeningRecord>;
  updateRecord: (id: string, data: ScreeningRecordUpdate) => Promise<ScreeningRecord>;
  deleteRecord: (id: string) => Promise<void>;

  // Compliance
  fetchUserCompliance: (userId: string) => Promise<void>;
  fetchProspectCompliance: (prospectId: string) => Promise<void>;
  clearCompliance: () => void;
  fetchExpiringScreenings: (days?: number) => Promise<void>;
}

// One summary is on screen at a time. An officer who opens one subject and
// then another has two reads in flight; whichever lands last would otherwise
// win the shared `compliance` field (and clear the loading flag) even when it
// is the earlier pick, leaving the selected subject's panel blank.
let latestComplianceRequest = 0;

type StoreSet = (partial: Partial<MedicalScreeningState>) => void;

/**
 * A list read where only the most recent request may write the result, its
 * loading flag or its error. The expiring list needs this most: the page asks
 * for 30 days and the Compliance tab for 60, and a 30-day answer landing last
 * replaced the 60-day list under the 60-day heading.
 */
const latestOnlyFetch = <P extends unknown[], R>(
  set: StoreSet,
  read: (...args: P) => Promise<R>,
  write: (result: R) => Partial<MedicalScreeningState>,
  loadingKey: 'requirementsLoading' | 'recordsLoading' | 'expiringLoading',
  errorKey: 'requirementsError' | 'recordsError' | 'expiringError',
  fallbackMessage: string
) => {
  let latest = 0;
  return async (...args: P): Promise<void> => {
    const request = ++latest;
    set({ [loadingKey]: true, [errorKey]: null });
    try {
      const result = await read(...args);
      if (request === latest) set({ ...write(result), [loadingKey]: false });
    } catch (err: unknown) {
      if (request === latest) set({ [loadingKey]: false, [errorKey]: handleStoreError(err, fallbackMessage) });
    }
  };
};

const fetchComplianceFor =
  (set: StoreSet, read: (id: string) => Promise<ComplianceSummary>) =>
  async (id: string): Promise<void> => {
    const request = ++latestComplianceRequest;
    set({ complianceLoading: true, complianceError: null });
    try {
      const compliance = await read(id);
      if (request === latestComplianceRequest) set({ compliance, complianceLoading: false });
    } catch (err: unknown) {
      if (request === latestComplianceRequest) {
        set({ complianceLoading: false, complianceError: handleStoreError(err, 'Failed to load compliance') });
      }
    }
  };

export const useMedicalScreeningStore = create<MedicalScreeningState>((set) => ({
  requirements: [],
  records: [],
  recordsTotal: 0,
  recordsVersion: 0,
  compliance: null,
  expiringScreenings: [],
  requirementsLoading: false,
  recordsLoading: false,
  expiringLoading: false,
  complianceLoading: false,
  requirementsError: null,
  recordsError: null,
  expiringError: null,
  complianceError: null,

  // Requirements — fetch / CRUD
  fetchRequirements: latestOnlyFetch(
    set,
    (params?: { is_active?: boolean; screening_type?: string }) => medicalScreeningService.listRequirements(params),
    (requirements) => ({ requirements }),
    'requirementsLoading',
    'requirementsError',
    'Failed to load requirements'
  ),

  createRequirement: createCreateAction<MedicalScreeningState, ScreeningRequirementCreate, ScreeningRequirement>(
    set,
    (data) => medicalScreeningService.createRequirement(data),
    'requirements'
  ),

  updateRequirement: async (id, data) => {
    const requirement = await medicalScreeningService.updateRequirement(id, data);
    set((state) => ({
      requirements: state.requirements.map((existing) => (existing.id === id ? requirement : existing)),
      // Records carry the requirement's name, so a rename shows on them too.
      records: state.records.map((record) =>
        record.requirement_id === id ? { ...record, requirement_name: requirement.name } : record
      ),
    }));
    return requirement;
  },

  deleteRequirement: createDeleteAction<MedicalScreeningState, ScreeningRequirement>(
    set,
    (id) => medicalScreeningService.deleteRequirement(id),
    'requirements'
  ),

  // Records — fetch / CRUD
  fetchRecords: latestOnlyFetch(
    set,
    (params?: {
      user_id?: string;
      prospect_id?: string;
      screening_type?: string;
      status?: string;
      skip?: number;
      limit?: number;
    }) => medicalScreeningService.listRecords(params),
    ({ records, total }) => ({ records, recordsTotal: total }),
    'recordsLoading',
    'recordsError',
    'Failed to load records'
  ),

  // `records` is one filtered page, so a write says the page is out of date
  // rather than editing it: a new record belongs on page one, and only the
  // server knows whether an edited one still matches the filters.
  createRecord: async (data) => {
    const record = await medicalScreeningService.createRecord(data);
    set((state) => ({ recordsVersion: state.recordsVersion + 1 }));
    return record;
  },

  updateRecord: async (id, data) => {
    const record = await medicalScreeningService.updateRecord(id, data);
    set((state) => ({
      records: state.records.map((existing) => (existing.id === id ? record : existing)),
      recordsVersion: state.recordsVersion + 1,
    }));
    return record;
  },

  deleteRecord: async (id) => {
    await medicalScreeningService.deleteRecord(id);
    set((state) => ({
      records: state.records.filter((existing) => existing.id !== id),
      recordsVersion: state.recordsVersion + 1,
    }));
  },

  // Compliance
  fetchUserCompliance: fetchComplianceFor(set, (userId) => medicalScreeningService.getUserCompliance(userId)),

  fetchProspectCompliance: fetchComplianceFor(set, (prospectId) =>
    medicalScreeningService.getProspectCompliance(prospectId)
  ),

  // Retires any read still in flight, so it cannot repopulate a closed panel.
  clearCompliance: () => {
    latestComplianceRequest += 1;
    set({ compliance: null, complianceLoading: false });
  },

  fetchExpiringScreenings: latestOnlyFetch(
    set,
    (days?: number) => medicalScreeningService.getExpiringScreenings(days),
    (expiringScreenings) => ({ expiringScreenings }),
    'expiringLoading',
    'expiringError',
    'Failed to load expiring screenings'
  ),
}));
