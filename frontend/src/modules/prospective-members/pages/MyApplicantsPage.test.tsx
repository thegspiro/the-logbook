/**
 * MyApplicantsPage — the applicants the signed-in member is assigned to.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { Applicant, ApplicantListItem } from '../types';

const mocks = vi.hoisted(() => ({
  getMyApplicants: vi.fn(),
  getPipeline: vi.fn(),
  fetchApplicant: vi.fn(),
  remember: vi.fn(),
  dialogProps: [] as Array<{
    applicant?: Applicant | null;
    isOpen: boolean;
    isLastStage?: boolean;
    isFirstStage?: boolean;
    stagesKnown?: boolean | undefined;
  }>,
  store: { currentApplicant: null as Applicant | null, error: null as string | null, isLoadingApplicant: false },
}));

vi.mock('../services/api', () => ({
  applicantService: { getMyApplicants: (...a: unknown[]) => mocks.getMyApplicants(...a) as unknown },
  pipelineService: { getPipeline: (...a: unknown[]) => mocks.getPipeline(...a) as unknown },
}));

vi.mock('../store/prospectiveMembersStore', () => {
  const fetchApplicant = (...a: unknown[]) => mocks.fetchApplicant(...a) as unknown;
  return {
    useProspectiveMembersStore: (
      select: (s: typeof mocks.store & { fetchApplicant: typeof fetchApplicant }) => unknown
    ) => select({ ...mocks.store, fetchApplicant }),
  };
});

vi.mock('../hooks/useHasAssignedApplicants', () => ({
  useAssignedApplicantsStore: (select: (s: { remember: typeof mocks.remember }) => unknown) =>
    select({ remember: mocks.remember }),
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (select: (s: { user: { id: string } }) => unknown) => select({ user: { id: 'board-1' } }),
}));

vi.mock('../components/ApplicantDetailDialog', () => ({
  ApplicantDetailDialog: (props: (typeof mocks.dialogProps)[number]) => {
    mocks.dialogProps.push(props);
    return props.isOpen ? <div role="dialog" aria-label="Applicant details" /> : null;
  },
}));
vi.mock('../components/ConversionModal', () => ({ ConversionModal: () => null }));

import MyApplicantsPage from './MyApplicantsPage';

const item = (overrides: Partial<ApplicantListItem> = {}): ApplicantListItem =>
  ({
    id: 'app-1',
    pipeline_id: 'pipe-1',
    first_name: 'Riley',
    last_name: 'Bishop',
    email: 'riley@example.org',
    current_stage_id: 'step-2',
    current_stage_name: 'Interview',
    status: 'active',
    my_roles: ['interviewer'],
    ...overrides,
  }) as ApplicantListItem;

const renderAt = (url = '/prospective-members/my-applicants') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/prospective-members/my-applicants" element={<MyApplicantsPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('MyApplicantsPage', () => {
  beforeEach(() => {
    mocks.getMyApplicants.mockReset();
    mocks.getPipeline.mockReset();
    mocks.fetchApplicant.mockReset();
    mocks.remember.mockReset();
    mocks.dialogProps.length = 0;
    mocks.store.currentApplicant = null;
    mocks.store.error = null;
    mocks.getMyApplicants.mockResolvedValue([item()]);
    mocks.getPipeline.mockResolvedValue({ id: 'pipe-1', stages: [] });
  });

  it('never shows the applicant opened before under another one, and says when a file cannot be read', async () => {
    mocks.store.currentApplicant = { id: 'someone-else' } as Applicant;
    mocks.store.error = 'Failed to load applicant';
    const user = userEvent.setup();
    renderAt();
    await user.click(await screen.findByRole('button', { name: 'Open' }));

    expect(mocks.dialogProps[mocks.dialogProps.length - 1]?.applicant ?? null).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load applicant');
  });

  it('lists each applicant with the member’s roles and a way to the interview', async () => {
    renderAt();

    expect(await screen.findByRole('heading', { name: 'Riley Bishop' })).toBeInTheDocument();
    expect(screen.getByText('Interviewer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Interview/ })).toHaveAttribute(
      'href',
      '/prospective-members/app-1/interview'
    );
  });

  it('opens an applicant', async () => {
    const user = userEvent.setup();
    renderAt();

    await user.click(await screen.findByRole('button', { name: 'Open' }));

    expect(mocks.fetchApplicant).toHaveBeenCalledWith('app-1', { openDrawer: false });
    expect(screen.getByRole('dialog', { name: 'Applicant details' })).toBeInTheDocument();
  });

  it('opens the applicant an assignment email links to', async () => {
    renderAt('/prospective-members/my-applicants?applicant=app-1');

    await waitFor(() => expect(mocks.fetchApplicant).toHaveBeenCalledWith('app-1', { openDrawer: false }));
    expect(screen.getByRole('dialog', { name: 'Applicant details' })).toBeInTheDocument();
  });

  it('says so when the member is assigned to nobody, and tells the menu', async () => {
    mocks.getMyApplicants.mockResolvedValue([]);
    renderAt();

    expect(await screen.findByText('You are not assigned to any applicants')).toBeInTheDocument();
    expect(mocks.remember).toHaveBeenCalledWith('board-1', false);
  });

  it('tells the menu when the member has applicants', async () => {
    renderAt();

    await screen.findByRole('heading', { name: 'Riley Bishop' });
    expect(mocks.remember).toHaveBeenCalledWith('board-1', true);
  });

  // The pipeline loaded for the applicant opened before stayed in place until
  // the next one's arrived, so an applicant from another pipeline was briefly
  // judged against the wrong stages — or for good, if that load failed.
  it('offers no stage move until the shown applicant’s own pipeline has loaded', async () => {
    const stage = (id: string, pipelineId: string, sortOrder: number) => ({
      id,
      pipeline_id: pipelineId,
      sort_order: sortOrder,
    });
    let releaseSecond: (value: unknown) => void = () => undefined;
    mocks.getPipeline.mockImplementation((id: string) =>
      id === 'pipe-1'
        ? Promise.resolve({ id: 'pipe-1', stages: [stage('a1', 'pipe-1', 0), stage('a2', 'pipe-1', 1)] })
        : new Promise((resolve) => {
            releaseSecond = resolve;
          })
    );
    mocks.store.currentApplicant = { id: 'app-1', pipeline_id: 'pipe-1', current_stage_id: 'a2' } as Applicant;
    mocks.getMyApplicants.mockResolvedValue([item({ id: 'app-2', pipeline_id: 'pipe-2' })]);
    renderAt('/prospective-members/my-applicants?applicant=app-1');
    await waitFor(() => expect(mocks.dialogProps[mocks.dialogProps.length - 1]?.isLastStage).toBe(true));

    mocks.store.currentApplicant = { id: 'app-2', pipeline_id: 'pipe-2', current_stage_id: 'b2' } as Applicant;
    await userEvent.click(screen.getByRole('button', { name: 'Open', hidden: true }));
    await waitFor(() => expect(mocks.getPipeline).toHaveBeenCalledWith('pipe-2'));
    expect(mocks.dialogProps[mocks.dialogProps.length - 1]?.stagesKnown).toBe(false);

    releaseSecond({ id: 'pipe-2', stages: [stage('b1', 'pipe-2', 0), stage('b2', 'pipe-2', 1)] });
    await waitFor(() => expect(mocks.dialogProps[mocks.dialogProps.length - 1]?.stagesKnown).toBe(true));
    expect(mocks.dialogProps[mocks.dialogProps.length - 1]?.isLastStage).toBe(true);
  });
});
