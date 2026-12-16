/**
 * Opening voting locks the ballot. While the Ballot Builder is still writing
 * a change, Open Election says so and does nothing, rather than opening on
 * the older ballot and leaving the change to be refused.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter, mockNavigate } from '../test/utils';

const getElection = vi.fn();
const openElection = vi.fn();
const openNominations = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();
let pendingSaves = false;
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]) => toastSuccess(...a) as unknown,
    error: (...a: unknown[]) => toastError(...a) as unknown,
  },
}));
vi.mock('../services/api', () => ({
  // Read by the Governance section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  electionService: {
    getElection: (...a: unknown[]) => getElection(...a) as unknown,
    openElection: (...a: unknown[]) => openElection(...a) as unknown,
    openNominations: (...a: unknown[]) => openNominations(...a) as unknown,
    getSettings: vi.fn().mockResolvedValue({ nominations_enabled: true }),
    getCandidates: vi.fn().mockResolvedValue([]),
  },
  eventService: { getEvents: vi.fn().mockResolvedValue([]) },
  meetingsService: { getMeetings: vi.fn().mockResolvedValue({ meetings: [] }) },
}));
vi.mock('../modules/prospective-members/services/api', () => ({
  electionPackageService: { getPendingPackages: vi.fn().mockResolvedValue([]) },
  applicantService: { assignToElection: vi.fn() },
}));
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useParams: () => ({ electionId: 'e-1', '*': 'ballot' }), useNavigate: () => mockNavigate };
});
vi.mock('../stores/authStore', () => {
  const state = { checkPermission: () => true, user: { id: 'u-1', timezone: 'UTC' } };
  return { useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});

// Panels are not under test; stub every one the loaded branch can mount.
vi.mock('../components/ElectionResults', () => ({ ElectionResults: () => null, default: () => null }));
vi.mock('../components/ElectionBallot', () => ({ ElectionBallot: () => null, default: () => null }));
vi.mock('../components/CandidateManagement', () => ({ CandidateManagement: () => null, default: () => null }));
vi.mock('../components/BallotBuilder', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  const BallotBuilder = ({ onPendingSavesChange }: { onPendingSavesChange?: (pending: boolean) => void }) => {
    useEffect(() => {
      onPendingSavesChange?.(pendingSaves);
    }, [onPendingSavesChange]);
    return null;
  };
  return { BallotBuilder, default: BallotBuilder };
});
vi.mock('../components/MeetingAttendance', () => ({ MeetingAttendance: () => null, default: () => null }));
vi.mock('../components/VoterOverrideManagement', () => ({ VoterOverrideManagement: () => null, default: () => null }));
vi.mock('../components/ProxyVotingManagement', () => ({ ProxyVotingManagement: () => null, default: () => null }));
vi.mock('../modules/elections/components/EligibilityRoster', () => ({
  EligibilityRoster: () => null,
  default: () => null,
}));
vi.mock('../modules/elections/components/RunoffChain', () => ({ RunoffChain: () => null, default: () => null }));
vi.mock('../modules/elections/components/PublishResultsPanel', () => ({
  PublishResultsPanel: () => null,
  default: () => null,
}));
vi.mock('../components/election-detail/PaperBallotBatchesPanel', () => ({
  PaperBallotBatchesPanel: () => null,
  default: () => null,
}));
vi.mock('../components/election-detail/LiveTurnoutPanel', () => ({
  LiveTurnoutPanel: () => null,
  default: () => null,
}));
vi.mock('../components/election-detail/NominationsPanel', () => ({
  NominationsPanel: () => null,
  default: () => null,
}));

import ElectionDetailPage from './ElectionDetailPage';

const draftElection = {
  id: 'e-1',
  organization_id: 'o-1',
  title: 'Officer Election',
  election_type: 'officer',
  positions: ['Chief'],
  start_date: '2099-06-01T09:00:00Z',
  end_date: '2099-06-02T09:00:00Z',
  status: 'draft',
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'plurality',
  ballot_items: [],
};

describe('Open Election while the ballot is still saving', () => {
  beforeEach(() => {
    getElection.mockReset();
    openElection.mockReset();
    toastError.mockReset();
    getElection.mockResolvedValue(draftElection);
    openElection.mockResolvedValue({ ...draftElection, status: 'open' });
  });

  it('refuses to open and says why', async () => {
    pendingSaves = true;
    const user = userEvent.setup();
    renderWithRouter(<ElectionDetailPage />);

    await user.click(await screen.findByRole('button', { name: 'Open Election' }));

    expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/still saving/));
    expect(screen.queryByRole('dialog', { name: 'Open election' })).toBeNull();
    expect(openElection).not.toHaveBeenCalled();
  });

  it('asks as usual once nothing is being written', async () => {
    pendingSaves = false;
    const user = userEvent.setup();
    renderWithRouter(<ElectionDetailPage />);

    await user.click(await screen.findByRole('button', { name: 'Open Election' }));

    expect(await screen.findByRole('dialog', { name: 'Open election' })).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });
});
