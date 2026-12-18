/**
 * A nominee accepted on their behalf is emailed "sign in and decline from the
 * election's Nominations tab before nominations close", and the server takes
 * that decline. The panel offered Decline only on a pending nomination, so the
 * instruction led to a row with nothing to press; a self-nomination, accepted
 * the moment it is made, had no way back either.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetCandidates = vi.fn();
const mockGetUsers = vi.fn();
const mockDeclineNomination = vi.fn();
vi.mock('../../services/api', () => ({
  electionService: {
    getCandidates: (...a: unknown[]) => mockGetCandidates(...a) as unknown,
    createNomination: vi.fn(),
    declineNomination: (...a: unknown[]) => mockDeclineNomination(...a) as unknown,
    acceptNomination: vi.fn(),
  },
  userService: {
    getUsers: (...a: unknown[]) => mockGetUsers(...a) as unknown,
  },
}));

const mockConfirm = vi.fn();
vi.mock('../../contexts/ConfirmContext', () => ({
  useConfirm: () => ({ confirm: (...a: unknown[]) => mockConfirm(...a) as unknown }),
}));

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import NominationsPanel from './NominationsPanel';
import type { Candidate, Election } from '../../types/election';

const ME = 'user-me';

const election: Election = {
  id: 'el1',
  organization_id: 'org1',
  title: 'Annual Officer Election',
  election_type: 'general',
  start_date: '2027-01-12T23:00:00Z',
  end_date: '2027-01-13T02:00:00Z',
  status: 'nominations',
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  is_runoff: false,
  runoff_round: 0,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  positions: ['Chief', 'Captain'],
};

const nomination = (over: Partial<Candidate>): Candidate => ({
  id: 'cand-1',
  election_id: 'el1',
  name: 'Me Myself',
  nomination_date: '2026-12-02T00:00:00Z',
  accepted: true,
  is_write_in: false,
  display_order: 0,
  created_at: '2026-12-02T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
  user_id: ME,
  position: 'Captain',
  ...over,
});

const renderPanel = (nominationsOpen = true) =>
  render(
    <NominationsPanel electionId="el1" election={election} currentUserId={ME} nominationsOpen={nominationsOpen} />
  );

describe('NominationsPanel — withdrawing an accepted nomination', () => {
  beforeEach(() => {
    mockGetCandidates.mockReset();
    mockGetUsers.mockReset();
    mockDeclineNomination.mockReset();
    mockConfirm.mockReset();
    mockGetUsers.mockResolvedValue([{ id: ME, status: 'active', full_name: 'Me Myself' }]);
    mockDeclineNomination.mockResolvedValue({ success: true, message: 'ok' });
    mockConfirm.mockResolvedValue(true);
  });

  it('lets the nominee decline a nomination already accepted for them', async () => {
    mockGetCandidates.mockResolvedValue([nomination({ accepted_on_behalf_by: 'user-sec' })]);
    renderPanel();

    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));

    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: 'Decline nomination' }));
    expect(mockDeclineNomination).toHaveBeenCalledWith('el1', 'cand-1');
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
  });

  it("offers nothing on someone else's accepted nomination", async () => {
    mockGetCandidates.mockResolvedValue([nomination({ user_id: 'user-pat', name: 'Pat Probie' })]);
    renderPanel();

    expect(await screen.findByText('Pat Probie')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });

  it('offers no withdrawal once nominations have closed', async () => {
    mockGetCandidates.mockResolvedValue([nomination({})]);
    renderPanel(false);

    expect(await screen.findByText('Me Myself')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });
});
