/**
 * A member who reaches an applicant only through an assignment (My
 * Applicants) works the same drawer as a coordinator, so the same store
 * mutations run for them. The pipeline list and its Withdrawn tab come from
 * `GET /prospects`, which takes view, manage or view_all -- none of which such
 * a member holds -- so refreshing them after the mutation only answered 403
 * twice and filed both with the error log.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockWithdraw = vi.fn();
const mockAdvance = vi.fn();
const mockGetApplicant = vi.fn();
const mockGetApplicants = vi.fn();
const mockGetWithdrawn = vi.fn();
const mockGetPipelineStats = vi.fn();
const mockCheckPermission = vi.fn();

vi.mock('../../../stores/authStore', () => {
  const state = {
    user: { id: 'trustee-1' },
    checkPermission: (permission: string) => mockCheckPermission(permission) as boolean,
  };
  return {
    useAuthStore: Object.assign((select?: (s: typeof state) => unknown) => (select ? select(state) : state), {
      getState: () => state,
    }),
  };
});

vi.mock('../services/api', () => ({
  applicantService: {
    withdrawApplicant: (...args: unknown[]) => mockWithdraw(...args) as unknown,
    advanceStage: (...args: unknown[]) => mockAdvance(...args) as unknown,
    getApplicant: (...args: unknown[]) => mockGetApplicant(...args) as unknown,
    getApplicants: (...args: unknown[]) => mockGetApplicants(...args) as unknown,
    getWithdrawnApplicants: (...args: unknown[]) => mockGetWithdrawn(...args) as unknown,
  },
  pipelineService: {
    getPipelineStats: (...args: unknown[]) => mockGetPipelineStats(...args) as unknown,
  },
  interviewService: {},
}));

import { useProspectiveMembersStore } from './prospectiveMembersStore';

const store = () => useProspectiveMembersStore.getState();
const emptyPage = { items: [], total: 0, page: 1, total_pages: 1 };

beforeEach(() => {
  for (const mock of [
    mockWithdraw,
    mockAdvance,
    mockGetApplicant,
    mockGetApplicants,
    mockGetWithdrawn,
    mockGetPipelineStats,
    mockCheckPermission,
  ]) {
    mock.mockReset();
  }
  mockWithdraw.mockResolvedValue(undefined);
  mockAdvance.mockResolvedValue(undefined);
  mockGetApplicant.mockResolvedValue({ id: 'a1', status: 'withdrawn' });
  mockGetApplicants.mockResolvedValue(emptyPage);
  mockGetWithdrawn.mockResolvedValue(emptyPage);
  mockGetPipelineStats.mockResolvedValue({ pipeline_id: 'pipe-1', total_prospects: 1 });
  mockCheckPermission.mockReturnValue(false);
  localStorage.clear();
  useProspectiveMembersStore.setState({
    filters: { pipeline_id: 'pipe-1' },
    currentPipeline: null,
    currentApplicant: { id: 'a1' } as never,
    pipelineStats: null,
    error: null,
  });
});

describe('a member with only an assignment', () => {
  it('withdraws without asking for the pipeline list or its Withdrawn tab', async () => {
    await store().withdrawApplicant('a1');

    expect(mockWithdraw).toHaveBeenCalledWith('a1', undefined);
    expect(mockGetApplicants).not.toHaveBeenCalled();
    expect(mockGetWithdrawn).not.toHaveBeenCalled();
    expect(mockGetApplicant).toHaveBeenCalledWith('a1');
    expect(store().error).toBeNull();
  });

  it('advances without asking for the pipeline list', async () => {
    await store().advanceApplicant('a1');

    expect(mockAdvance).toHaveBeenCalled();
    expect(mockGetApplicants).not.toHaveBeenCalled();
    expect(mockGetApplicant).toHaveBeenCalledWith('a1');
  });
});

describe('a coordinator who can read the list', () => {
  it('still refreshes the list and the Withdrawn tab after a withdraw', async () => {
    mockCheckPermission.mockImplementation((permission: string) => permission === 'prospective_members.view');

    await store().withdrawApplicant('a1');

    expect(mockGetApplicants).toHaveBeenCalled();
    expect(mockGetWithdrawn).toHaveBeenCalled();
  });
});
