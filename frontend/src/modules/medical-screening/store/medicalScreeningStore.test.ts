import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockListRequirements = vi.fn();
const mockCreateRequirement = vi.fn();
const mockUpdateRequirement = vi.fn();
const mockDeleteRequirement = vi.fn();
const mockListRecords = vi.fn();
const mockCreateRecord = vi.fn();
const mockUpdateRecord = vi.fn();
const mockDeleteRecord = vi.fn();
const mockGetUserCompliance = vi.fn();
const mockGetExpiringScreenings = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listRequirements: (...args: unknown[]) => mockListRequirements(...args) as unknown,
    createRequirement: (...args: unknown[]) => mockCreateRequirement(...args) as unknown,
    updateRequirement: (...args: unknown[]) => mockUpdateRequirement(...args) as unknown,
    deleteRequirement: (...args: unknown[]) => mockDeleteRequirement(...args) as unknown,
    listRecords: (...args: unknown[]) => mockListRecords(...args) as unknown,
    createRecord: (...args: unknown[]) => mockCreateRecord(...args) as unknown,
    updateRecord: (...args: unknown[]) => mockUpdateRecord(...args) as unknown,
    deleteRecord: (...args: unknown[]) => mockDeleteRecord(...args) as unknown,
    getUserCompliance: (...args: unknown[]) => mockGetUserCompliance(...args) as unknown,
    getExpiringScreenings: (...args: unknown[]) => mockGetExpiringScreenings(...args) as unknown,
  },
}));

import { useMedicalScreeningStore } from './medicalScreeningStore';

describe('medicalScreeningStore', () => {
  beforeEach(() => {
    useMedicalScreeningStore.setState({
      requirements: [],
      records: [],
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
    });
    vi.clearAllMocks();
  });

  // =========================================================================
  // Requirements
  // =========================================================================

  describe('fetchRequirements', () => {
    it('loads requirements into state', async () => {
      const mockData = [{ id: 'req-1', name: 'Annual Physical', screening_type: 'physical_exam', is_active: true }];
      mockListRequirements.mockResolvedValue(mockData);

      await useMedicalScreeningStore.getState().fetchRequirements();

      expect(mockListRequirements).toHaveBeenCalledWith(undefined);
      expect(useMedicalScreeningStore.getState().requirements).toEqual(mockData);
      expect(useMedicalScreeningStore.getState().requirementsLoading).toBe(false);
      expect(useMedicalScreeningStore.getState().requirementsError).toBeNull();
    });

    it('sets error on failure', async () => {
      mockListRequirements.mockRejectedValue(new Error('Network error'));

      await useMedicalScreeningStore.getState().fetchRequirements();

      expect(useMedicalScreeningStore.getState().requirements).toEqual([]);
      expect(useMedicalScreeningStore.getState().requirementsError).toBe('Network error');
      expect(useMedicalScreeningStore.getState().requirementsLoading).toBe(false);
    });

    it('passes filter params to service', async () => {
      mockListRequirements.mockResolvedValue([]);

      await useMedicalScreeningStore.getState().fetchRequirements({
        is_active: true,
        screening_type: 'drug_screening',
      });

      expect(mockListRequirements).toHaveBeenCalledWith({
        is_active: true,
        screening_type: 'drug_screening',
      });
    });
  });

  describe('createRequirement', () => {
    it('adds new requirement to state', async () => {
      const newReq = { id: 'req-new', name: 'Drug Test', screening_type: 'drug_screening' };
      mockCreateRequirement.mockResolvedValue(newReq);

      const result = await useMedicalScreeningStore.getState().createRequirement({
        name: 'Drug Test',
        screening_type: 'drug_screening',
        is_active: true,
        grace_period_days: 30,
      });

      expect(result).toEqual(newReq);
      expect(useMedicalScreeningStore.getState().requirements).toContainEqual(newReq);
    });
  });

  describe('updateRequirement', () => {
    it('replaces updated requirement in state', async () => {
      useMedicalScreeningStore.setState({
        requirements: [{ id: 'req-1', name: 'Old Name', screening_type: 'physical_exam', is_active: true } as never],
      });
      const updated = { id: 'req-1', name: 'New Name', screening_type: 'physical_exam', is_active: true };
      mockUpdateRequirement.mockResolvedValue(updated);

      await useMedicalScreeningStore.getState().updateRequirement('req-1', { name: 'New Name' });

      expect(useMedicalScreeningStore.getState().requirements[0]).toEqual(updated);
    });
  });

  describe('deleteRequirement', () => {
    it('removes requirement from state', async () => {
      useMedicalScreeningStore.setState({
        requirements: [
          { id: 'req-1', name: 'Physical', screening_type: 'physical_exam', is_active: true } as never,
          { id: 'req-2', name: 'Drug Test', screening_type: 'drug_screening', is_active: true } as never,
        ],
      });
      mockDeleteRequirement.mockResolvedValue(undefined);

      await useMedicalScreeningStore.getState().deleteRequirement('req-1');

      expect(useMedicalScreeningStore.getState().requirements).toHaveLength(1);
      expect(useMedicalScreeningStore.getState().requirements[0]?.id).toBe('req-2');
    });
  });

  // =========================================================================
  // Records
  // =========================================================================

  describe('fetchRecords', () => {
    it('loads records into state', async () => {
      const mockData = [{ id: 'rec-1', screening_type: 'physical_exam', status: 'passed' }];
      mockListRecords.mockResolvedValue({ records: mockData, total: 41 });

      await useMedicalScreeningStore.getState().fetchRecords();

      expect(useMedicalScreeningStore.getState().records).toEqual(mockData);
      expect(useMedicalScreeningStore.getState().recordsTotal).toBe(41);
      expect(useMedicalScreeningStore.getState().recordsLoading).toBe(false);
    });

    it('sets error on failure', async () => {
      mockListRecords.mockRejectedValue(new Error('Server error'));

      await useMedicalScreeningStore.getState().fetchRecords();

      expect(useMedicalScreeningStore.getState().recordsError).toBe('Server error');
    });
  });

  describe('createRecord', () => {
    it('returns the record and marks the open page out of date', async () => {
      const version = useMedicalScreeningStore.getState().recordsVersion;
      const newRec = { id: 'rec-new', screening_type: 'drug_screening', status: 'scheduled' };
      mockCreateRecord.mockResolvedValue(newRec);

      const result = await useMedicalScreeningStore.getState().createRecord({
        screening_type: 'drug_screening',
        status: 'scheduled',
      });

      expect(result).toEqual(newRec);
      expect(useMedicalScreeningStore.getState().recordsVersion).toBe(version + 1);
    });
  });

  describe('deleteRecord', () => {
    it('removes record from state', async () => {
      useMedicalScreeningStore.setState({
        records: [{ id: 'rec-1', screening_type: 'physical_exam', status: 'passed' } as never],
      });
      mockDeleteRecord.mockResolvedValue(undefined);

      await useMedicalScreeningStore.getState().deleteRecord('rec-1');

      expect(useMedicalScreeningStore.getState().records).toHaveLength(0);
    });
  });

  // =========================================================================
  // Compliance & Expiring
  // =========================================================================

  describe('fetchUserCompliance', () => {
    it('loads compliance data into state', async () => {
      const mockCompliance = {
        subject_id: 'user-1',
        subject_name: '',
        subject_type: 'user',
        total_requirements: 2,
        compliant_count: 1,
        non_compliant_count: 1,
        expiring_soon_count: 0,
        is_fully_compliant: false,
        items: [],
      };
      mockGetUserCompliance.mockResolvedValue(mockCompliance);

      await useMedicalScreeningStore.getState().fetchUserCompliance('user-1');

      expect(useMedicalScreeningStore.getState().compliance).toEqual(mockCompliance);
      expect(useMedicalScreeningStore.getState().complianceLoading).toBe(false);
    });

    it('keeps the later pick when an earlier read lands last', async () => {
      const summary = (id: string) => ({ subject_id: id, subject_type: 'user', items: [] });
      let resolveFirst: (value: unknown) => void = () => undefined;
      mockGetUserCompliance.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      );
      mockGetUserCompliance.mockResolvedValueOnce(summary('user-2'));

      const first = useMedicalScreeningStore.getState().fetchUserCompliance('user-1');
      await useMedicalScreeningStore.getState().fetchUserCompliance('user-2');
      resolveFirst(summary('user-1'));
      await first;

      expect(useMedicalScreeningStore.getState().compliance).toEqual(summary('user-2'));
      expect(useMedicalScreeningStore.getState().complianceLoading).toBe(false);
    });

    // The page hides a list tab while that list loads; a compliance read must
    // not raise either list's flag, or it would blank the tab it was opened from.
    it('does not raise a list loading flag', async () => {
      let observed: boolean | null = null;
      mockGetUserCompliance.mockImplementation(() => {
        const state = useMedicalScreeningStore.getState();
        observed = state.requirementsLoading || state.recordsLoading;
        return Promise.resolve(null);
      });

      await useMedicalScreeningStore.getState().fetchUserCompliance('user-1');

      expect(observed).toBe(false);
    });
  });

  describe('fetchExpiringScreenings', () => {
    it('loads expiring screenings into state', async () => {
      const mockExpiring = [
        {
          record_id: 'rec-1',
          screening_type: 'physical_exam',
          days_until_expiration: 15,
          expiration_date: '2026-04-01',
        },
      ];
      mockGetExpiringScreenings.mockResolvedValue(mockExpiring);

      await useMedicalScreeningStore.getState().fetchExpiringScreenings(60);

      expect(mockGetExpiringScreenings).toHaveBeenCalledWith(60);
      expect(useMedicalScreeningStore.getState().expiringScreenings).toEqual(mockExpiring);
    });

    it('sets error on failure', async () => {
      mockGetExpiringScreenings.mockRejectedValue(new Error('fail'));

      await useMedicalScreeningStore.getState().fetchExpiringScreenings();

      expect(useMedicalScreeningStore.getState().expiringError).toBe('fail');
    });
  });

  // Pass 8: each list owns its loading flag and its error, and only the most
  // recent request for a list may write it.
  describe('per-list state', () => {
    beforeEach(() => {
      mockListRequirements.mockReset();
      mockListRecords.mockReset();
      mockGetExpiringScreenings.mockReset();
      mockGetUserCompliance.mockReset();
      useMedicalScreeningStore.setState({
        requirementsLoading: false,
        recordsLoading: false,
        requirementsError: null,
        recordsError: null,
        expiringError: null,
        complianceError: null,
      });
    });

    it('keeps the Requirements load error when the Records fetch succeeds after it', async () => {
      mockListRequirements.mockRejectedValue(new Error('requirements down'));
      mockListRecords.mockResolvedValue([]);

      await useMedicalScreeningStore.getState().fetchRequirements();
      await useMedicalScreeningStore.getState().fetchRecords();

      const state = useMedicalScreeningStore.getState();
      expect(state.requirementsError).toBe('requirements down');
      expect(state.recordsError).toBeNull();
    });

    it('keeps the Records load error when an expiring-list fetch succeeds after it', async () => {
      mockListRecords.mockRejectedValue(new Error('records down'));
      mockGetExpiringScreenings.mockResolvedValue([]);

      await useMedicalScreeningStore.getState().fetchRecords();
      await useMedicalScreeningStore.getState().fetchExpiringScreenings(60);

      expect(useMedicalScreeningStore.getState().recordsError).toBe('records down');
    });

    it('reports Records as still loading after Requirements has finished', async () => {
      let resolveRecords: (value: unknown) => void = () => undefined;
      mockListRecords.mockReturnValue(
        new Promise((resolve) => {
          resolveRecords = resolve;
        })
      );
      mockListRequirements.mockResolvedValue([]);

      const records = useMedicalScreeningStore.getState().fetchRecords();
      await useMedicalScreeningStore.getState().fetchRequirements();

      expect(useMedicalScreeningStore.getState().requirementsLoading).toBe(false);
      expect(useMedicalScreeningStore.getState().recordsLoading).toBe(true);

      resolveRecords([]);
      await records;
      expect(useMedicalScreeningStore.getState().recordsLoading).toBe(false);
    });

    it('does not let an older expiring-list response replace a newer one', async () => {
      const thirty = [{ record_id: 'r30', days_until_expiration: 10 }];
      const sixty = [
        { record_id: 'r30', days_until_expiration: 10 },
        { record_id: 'r55', days_until_expiration: 55 },
      ];
      let resolveThirty: (value: unknown) => void = () => undefined;
      mockGetExpiringScreenings.mockImplementation((days?: number) =>
        days === 30
          ? new Promise((resolve) => {
              resolveThirty = resolve;
            })
          : Promise.resolve(sixty)
      );

      const page = useMedicalScreeningStore.getState().fetchExpiringScreenings(30);
      await useMedicalScreeningStore.getState().fetchExpiringScreenings(60);
      resolveThirty(thirty);
      await page;

      expect(useMedicalScreeningStore.getState().expiringScreenings).toEqual(sixty);
      expect(useMedicalScreeningStore.getState().expiringLoading).toBe(false);
    });

    it('does not let an older expiring-list failure overwrite a newer success', async () => {
      let rejectThirty: (reason: unknown) => void = () => undefined;
      mockGetExpiringScreenings.mockImplementation((days?: number) =>
        days === 30
          ? new Promise((_resolve, reject) => {
              rejectThirty = reject;
            })
          : Promise.resolve([])
      );

      const page = useMedicalScreeningStore.getState().fetchExpiringScreenings(30);
      await useMedicalScreeningStore.getState().fetchExpiringScreenings(60);
      rejectThirty(new Error('stale failure'));
      await page;

      expect(useMedicalScreeningStore.getState().expiringError).toBeNull();
    });

    it('keeps the compliance error when a list fetch succeeds after it', async () => {
      mockGetUserCompliance.mockRejectedValue(new Error('compliance down'));
      mockListRecords.mockResolvedValue([]);

      await useMedicalScreeningStore.getState().fetchUserCompliance('user-1');
      await useMedicalScreeningStore.getState().fetchRecords();

      expect(useMedicalScreeningStore.getState().complianceError).toBe('compliance down');
    });
  });
});
