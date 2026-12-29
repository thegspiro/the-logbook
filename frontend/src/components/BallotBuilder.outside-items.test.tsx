/**
 * The secretary adds an applicant to the ballot from the panel below the
 * builder, so the item arrives in the election and not through an edit. Every
 * builder save replaces the whole ballot: an item it had not taken in was
 * missing from the list on screen, and the next edit removed it.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { BallotItem, Election } from '../types/election';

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

const item = (id: string, title: string): BallotItem => ({
  id,
  type: 'general_vote',
  title,
  vote_type: 'approval',
  eligible_voter_types: ['all'],
  require_attendance: false,
});

const budget = item('budget', 'Approve the budget');
const applicant = item('applicant', 'Membership Vote: Maya Brooks');

const electionWith = (items: BallotItem[]) =>
  ({
    id: 'elec-1',
    status: 'draft',
    positions: [],
    voting_method: 'simple_majority',
    victory_condition: 'majority',
    ballot_items: items,
    total_votes: 0,
  }) as unknown as Election;

const builder = (items: BallotItem[]) => (
  <BallotBuilder electionId="elec-1" election={electionWith(items)} onUpdate={vi.fn()} />
);

const savedIds = () => {
  const calls = updateElection.mock.calls as [string, { ballot_items: BallotItem[] }][];
  return calls[calls.length - 1]?.[1].ballot_items.map((i) => i.id);
};

describe('a ballot item added outside the builder', () => {
  beforeEach(() => {
    getBallotTemplates.mockReset();
    getSavedBallotTemplates.mockReset();
    updateElection.mockReset();
    getBallotTemplates.mockResolvedValue([]);
    getSavedBallotTemplates.mockResolvedValue([]);
    updateElection.mockImplementation((_id: string, changes: { ballot_items: BallotItem[] }) =>
      Promise.resolve(electionWith(changes.ballot_items))
    );
  });

  it('is listed, and stays on the ballot through the next edit', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithRouter(builder([budget]));
    await screen.findByText('Approve the budget');

    rerender(builder([budget, applicant]));

    expect(await screen.findByText('Membership Vote: Maya Brooks')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Expand' })[0] as HTMLElement);
    await user.type(await screen.findByDisplayValue('Approve the budget'), '!');
    await waitFor(() => expect(updateElection).toHaveBeenCalled());
    expect(savedIds()).toEqual(['budget', 'applicant']);
  });

  it('does not bring back an item the officer deleted when an older copy arrives', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithRouter(builder([budget, applicant]));
    await screen.findByText('Membership Vote: Maya Brooks');
    await user.click(screen.getAllByRole('button', { name: 'Delete item' })[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Confirm?' }));
    await waitFor(() => expect(savedIds()).toEqual(['applicant']));

    rerender(builder([budget, applicant]));

    await waitFor(() => expect(screen.queryByText('Approve the budget')).not.toBeInTheDocument());
  });
});
