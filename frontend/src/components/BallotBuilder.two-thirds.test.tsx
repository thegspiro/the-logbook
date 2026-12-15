/**
 * A ballot item can require an exact two-thirds (owner decision 2026-12-14).
 * Two-thirds carries no percentage, so switching to it must drop the one a
 * supermajority left behind: the pre-meeting package would print it beside
 * the condition as though it were the bar.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { Election } from '../types/election';

const getBallotTemplates = vi.fn();
const getSavedBallotTemplates = vi.fn();
const updateElection = vi.fn();

vi.mock('../services/api', () => ({
  electionService: {
    getBallotTemplates: (...args: unknown[]) => getBallotTemplates(...args) as unknown,
    getSavedBallotTemplates: (...args: unknown[]) => getSavedBallotTemplates(...args) as unknown,
    updateElection: (...args: unknown[]) => updateElection(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import { BallotBuilder } from './BallotBuilder';

const election = {
  id: 'elec-1',
  status: 'draft',
  positions: ['Chief'],
  victory_condition: 'most_votes',
  ballot_items: [
    {
      id: 'bylaws',
      type: 'general_vote',
      title: 'Amend Article IV',
      vote_type: 'approval',
      eligible_voter_types: ['all'],
      require_attendance: false,
      victory_condition: 'supermajority',
      victory_percentage: 67,
    },
  ],
  total_votes: 0,
} as unknown as Election;

describe('a ballot item requiring two-thirds', () => {
  beforeEach(() => {
    getBallotTemplates.mockReset();
    getSavedBallotTemplates.mockReset();
    updateElection.mockReset();
    getBallotTemplates.mockResolvedValue([]);
    getSavedBallotTemplates.mockResolvedValue([]);
    updateElection.mockImplementation((_id: string, payload: Partial<Election>) =>
      Promise.resolve({ ...election, ...payload })
    );
  });

  it('is offered, and drops the leftover supermajority percentage', async () => {
    const user = userEvent.setup();
    renderWithRouter(<BallotBuilder electionId="elec-1" election={election} onUpdate={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Expand' }));

    await user.selectOptions(screen.getByLabelText('Victory Condition'), 'two_thirds');

    expect(updateElection).toHaveBeenCalledTimes(1);
    const [, payload] = updateElection.mock.calls[0] as [string, Partial<Election>];
    const [item] = payload.ballot_items ?? [];
    expect(item?.victory_condition).toBe('two_thirds');
    expect(item?.victory_percentage).toBeUndefined();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });
});
