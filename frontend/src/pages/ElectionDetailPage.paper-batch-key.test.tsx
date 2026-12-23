/**
 * ELEC2-31: a paper stack whose answer was lost is sent again under the same
 * key, which the server counts once. Opening the form again starts a new stack.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getElection = vi.fn();
const recordManualBallots = vi.fn();
vi.mock('../services/api', () => ({
  // Read by the Governance section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  electionService: {
    getElection: (...a: unknown[]) => getElection(...a) as unknown,
    getSettings: vi.fn().mockResolvedValue({}),
    getCandidates: vi.fn().mockResolvedValue([]),
    getManualBallotBatches: vi.fn().mockResolvedValue({ batches: [] }),
    recordManualBallots: (...a: unknown[]) => recordManualBallots(...a) as unknown,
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
  return { ...actual, useParams: () => ({ electionId: 'e-1' }) };
});
vi.mock('../stores/authStore', () => {
  const state = { checkPermission: () => true, user: { id: 'u-1' } };
  return { useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

vi.mock('../components/ElectionResults', () => ({ ElectionResults: () => null, default: () => null }));
vi.mock('../components/ElectionBallot', () => ({ ElectionBallot: () => null, default: () => null }));
vi.mock('../components/CandidateManagement', () => ({ CandidateManagement: () => null, default: () => null }));
vi.mock('../components/BallotBuilder', () => ({ BallotBuilder: () => null, default: () => null }));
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

vi.mock('../components/election-detail/RecordPaperBallotsModal', () => ({
  default: ({ onSubmit, onClose }: { onSubmit: (...a: unknown[]) => void; onClose: () => void }) => (
    <div role="dialog" aria-label="Paper ballots">
      <button onClick={() => onSubmit([{ candidate_id: 'c-1', count: 3 }], [], '', false, undefined)}>
        Send stack
      </button>
      <button onClick={onClose}>Close stack</button>
    </div>
  ),
}));

import ElectionDetailPage from './ElectionDetailPage';

const open = {
  id: 'e-1',
  organization_id: 'o-1',
  title: 'Officer Election',
  election_type: 'officer',
  positions: ['Chief'],
  start_date: '2026-09-29T00:00:00Z',
  end_date: '2026-10-02T05:45:00Z',
  status: 'open',
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'plurality',
};

describe('ElectionDetailPage recording paper ballots', () => {
  const keys = () =>
    recordManualBallots.mock.calls.map(([, body]) => (body as { client_batch_key: string }).client_batch_key);

  beforeEach(() => {
    getElection.mockReset();
    getElection.mockResolvedValue(open);
    recordManualBallots.mockReset();
    recordManualBallots.mockRejectedValue(new Error('Network Error'));
  });

  it('repeats the key while the form is open and takes a new one next time', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ElectionDetailPage />);
    const openForm = async () => {
      await user.click((await screen.findAllByRole('button', { name: /Record paper ballots/i }))[0] as HTMLElement);
      return screen.findByRole('dialog', { name: 'Paper ballots' });
    };

    await openForm();
    await user.click(screen.getByRole('button', { name: 'Send stack' }));
    await user.click(screen.getByRole('button', { name: 'Send stack' }));
    await user.click(screen.getByRole('button', { name: 'Close stack' }));
    await openForm();
    await user.click(screen.getByRole('button', { name: 'Send stack' }));

    await waitFor(() => expect(recordManualBallots).toHaveBeenCalledTimes(3));
    const [first, again, next] = keys();
    expect(first).toMatch(/^[A-Za-z0-9-]{32,}$/);
    expect(again).toBe(first);
    expect(next).not.toBe(first);
  });
});
