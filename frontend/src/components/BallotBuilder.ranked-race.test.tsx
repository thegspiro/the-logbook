/**
 * A candidate race counted by instant runoff ignores any victory condition:
 * the runoff elects whoever holds a majority of the ballots still counted,
 * and the server refuses a bar on such a race. The builder says so instead
 * of offering the override.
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

const race = (overrides: Record<string, unknown> = {}) => ({
  id: 'chief',
  type: 'officer_election',
  title: 'Chief',
  position: 'Chief',
  vote_type: 'candidate_selection',
  eligible_voter_types: ['all'],
  require_attendance: false,
  ...overrides,
});

const electionWith = (votingMethod: string, item: Record<string, unknown>) =>
  ({
    id: 'elec-1',
    status: 'draft',
    positions: ['Chief'],
    voting_method: votingMethod,
    victory_condition: 'most_votes',
    ballot_items: [item],
    total_votes: 0,
  }) as unknown as Election;

describe('a ranked-choice candidate race', () => {
  beforeEach(() => {
    getBallotTemplates.mockReset();
    getSavedBallotTemplates.mockReset();
    updateElection.mockReset();
    getBallotTemplates.mockResolvedValue([]);
    getSavedBallotTemplates.mockResolvedValue([]);
  });

  it('explains the runoff instead of offering a victory condition', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <BallotBuilder electionId="elec-1" election={electionWith('ranked_choice', race())} onUpdate={vi.fn()} />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));

    expect(screen.queryByLabelText('Override election default')).toBeNull();
    expect(screen.getByText(/decided by instant runoff/i)).toBeInTheDocument();
  });

  it('still offers the override when the race is not ranked', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('ranked_choice', race({ voting_method: 'simple_majority' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));

    expect(screen.getByLabelText('Override election default')).toBeInTheDocument();
    expect(screen.queryByText(/decided by instant runoff/i)).toBeNull();
  });
});
