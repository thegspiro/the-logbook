/**
 * Reads that answer out of turn, and pages that only borrow the store.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ getApplicant: vi.fn(), getPipeline: vi.fn(), getInterviews: vi.fn() }));

vi.mock('../../../stores/authStore', () => {
  const state = { user: { id: 'coordinator-1' }, checkPermission: () => true };
  return {
    useAuthStore: Object.assign((select?: (s: typeof state) => unknown) => (select ? select(state) : state), {
      getState: () => state,
    }),
  };
});

vi.mock('../services/api', () => ({
  applicantService: { getApplicant: (...a: unknown[]) => mocks.getApplicant(...a) as unknown },
  pipelineService: { getPipeline: (...a: unknown[]) => mocks.getPipeline(...a) as unknown },
  interviewService: { getInterviews: (...a: unknown[]) => mocks.getInterviews(...a) as unknown },
}));

import { useProspectiveMembersStore } from './prospectiveMembersStore';
import type { Interview } from '../types';

const store = () => useProspectiveMembersStore.getState();

const deferred = () => {
  let resolve: (value: unknown) => void = () => undefined;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const interviewOf = (applicantId: string) => ({ id: `iv-${applicantId}`, prospect_id: applicantId }) as Interview;

beforeEach(() => {
  mocks.getApplicant.mockReset();
  mocks.getPipeline.mockReset();
  mocks.getInterviews.mockReset();
  localStorage.clear();
  useProspectiveMembersStore.setState({
    currentPipeline: null,
    currentApplicant: null,
    detailDrawerOpen: false,
    interviews: [],
    error: null,
  });
});

describe('fetchApplicant', () => {
  it("leaves the pipeline page's drawer shut for a page that only reads the applicant", async () => {
    mocks.getApplicant.mockResolvedValue({ id: 'app-1' });
    await store().fetchApplicant('app-1', { openDrawer: false });

    expect(store().currentApplicant?.id).toBe('app-1');
    expect(store().detailDrawerOpen).toBe(false);

    await store().fetchApplicant('app-1');
    expect(store().detailDrawerOpen).toBe(true);
  });
});

describe('fetchPipeline', () => {
  it('keeps the pipeline picked last when an earlier one answers late', async () => {
    const slow = deferred();
    mocks.getPipeline.mockReturnValueOnce(slow.promise);
    mocks.getPipeline.mockResolvedValueOnce({ id: 'pipe-2', stages: [] });

    const first = store().fetchPipeline('pipe-1');
    await store().fetchPipeline('pipe-2');
    slow.resolve({ id: 'pipe-1', stages: [] });
    await first;

    expect(store().currentPipeline?.id).toBe('pipe-2');
  });
});

describe('fetchInterviews', () => {
  it("clears another applicant's interviews while the read runs, and keeps them cleared if it fails", async () => {
    useProspectiveMembersStore.setState({ interviews: [interviewOf('app-1')] });
    mocks.getInterviews.mockRejectedValue(new Error('down'));

    const read = store().fetchInterviews('app-2');
    expect(store().interviews).toEqual([]);
    await read;
    expect(store().interviews).toEqual([]);
  });

  it('ignores a late answer for the applicant opened before', async () => {
    const slow = deferred();
    mocks.getInterviews.mockReturnValueOnce(slow.promise);
    mocks.getInterviews.mockResolvedValueOnce([interviewOf('app-2')]);

    const first = store().fetchInterviews('app-1');
    await store().fetchInterviews('app-2');
    slow.resolve([interviewOf('app-1')]);
    await first;

    expect(store().interviews.map((i) => i.prospect_id)).toEqual(['app-2']);
  });
});
