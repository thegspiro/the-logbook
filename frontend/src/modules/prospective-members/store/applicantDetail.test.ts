/**
 * The detail drawer is filled by `fetchApplicant`, and every action taken from
 * it re-reads the applicant afterwards. Two things went wrong with one action
 * doing both jobs: a slow answer for the applicant the coordinator had just
 * left replaced the one they opened next, and a re-read that landed after the
 * drawer was closed opened it again on the applicant they had closed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetApplicant = vi.fn();
const mockAdvanceStage = vi.fn();
const mockGetApplicants = vi.fn();

vi.mock('../../../stores/authStore', () => {
  const state = { user: { id: 'coordinator-1' }, checkPermission: () => true };
  return {
    useAuthStore: Object.assign((select?: (s: typeof state) => unknown) => (select ? select(state) : state), {
      getState: () => state,
    }),
  };
});

vi.mock('../services/api', () => ({
  applicantService: {
    getApplicant: (...args: unknown[]) => mockGetApplicant(...args) as unknown,
    advanceStage: (...args: unknown[]) => mockAdvanceStage(...args) as unknown,
    getApplicants: (...args: unknown[]) => mockGetApplicants(...args) as unknown,
  },
  pipelineService: { getPipelineStats: vi.fn() },
  interviewService: {},
  eventLinkService: {},
}));

import { useProspectiveMembersStore } from './prospectiveMembersStore';
import type { Applicant } from '../types';

const store = () => useProspectiveMembersStore.getState();
const applicant = (id: string) => ({ id, first_name: id, pipeline_id: 'pipe-1' }) as unknown as Applicant;

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

beforeEach(() => {
  for (const mock of [mockGetApplicant, mockAdvanceStage, mockGetApplicants]) mock.mockReset();
  mockAdvanceStage.mockResolvedValue(undefined);
  mockGetApplicants.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 25, total_pages: 0 });
  useProspectiveMembersStore.setState({
    currentApplicant: null,
    detailDrawerOpen: false,
    currentPipeline: null,
    filters: {},
  });
});

describe('opening an applicant', () => {
  it("keeps the applicant opened last when the previous one's answer arrives after it", async () => {
    const first = deferred<Applicant>();
    mockGetApplicant.mockImplementation((id: string) =>
      id === 'a1' ? first.promise : Promise.resolve(applicant('a2'))
    );

    const openingFirst = store().fetchApplicant('a1');
    await store().fetchApplicant('a2');
    first.resolve(applicant('a1'));
    await openingFirst;

    expect(store().currentApplicant?.id).toBe('a2');
    expect(store().detailDrawerOpen).toBe(true);
  });
});

describe('re-reading after an action', () => {
  it('does not reopen a drawer that was closed while the re-read was in flight', async () => {
    useProspectiveMembersStore.setState({ currentApplicant: applicant('a1'), detailDrawerOpen: true });
    const reread = deferred<Applicant>();
    mockGetApplicant.mockReturnValue(reread.promise);

    const advancing = store().advanceApplicant('a1');
    await vi.waitFor(() => expect(mockGetApplicant).toHaveBeenCalledWith('a1'));
    store().setDetailDrawerOpen(false);
    reread.resolve(applicant('a1'));
    await advancing;

    expect(store().detailDrawerOpen).toBe(false);
    expect(store().currentApplicant).toBeNull();
  });

  it('does not replace an applicant opened while the re-read was in flight', async () => {
    useProspectiveMembersStore.setState({ currentApplicant: applicant('a1'), detailDrawerOpen: true });
    const reread = deferred<Applicant>();
    mockGetApplicant.mockImplementation((id: string) =>
      id === 'a1' ? reread.promise : Promise.resolve(applicant('a2'))
    );

    const advancing = store().advanceApplicant('a1');
    await vi.waitFor(() => expect(mockGetApplicant).toHaveBeenCalledWith('a1'));
    await store().fetchApplicant('a2');
    reread.resolve(applicant('a1'));
    await advancing;

    expect(store().currentApplicant?.id).toBe('a2');
  });

  it('shows the fresh record when the drawer is still on that applicant', async () => {
    useProspectiveMembersStore.setState({ currentApplicant: applicant('a1'), detailDrawerOpen: true });
    mockGetApplicant.mockResolvedValue({ ...applicant('a1'), first_name: 'Updated' });

    await store().advanceApplicant('a1');

    expect(store().currentApplicant?.first_name).toBe('Updated');
    expect(store().detailDrawerOpen).toBe(true);
  });
});
