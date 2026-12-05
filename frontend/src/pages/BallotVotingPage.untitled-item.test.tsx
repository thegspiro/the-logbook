/**
 * App review (elections, pass 7): a ballot item saved without a title was
 * named by its raw id wherever the emailed ballot had to name it — the
 * "still needs a selection" hint and the missing write-in error. A voter
 * reading "item-7f3a9c" has nothing to find on the page; it is named
 * "Untitled item" instead, as every other place that names a contest does.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockLookupBallot = vi.fn();
const mockSubmitBallot = vi.fn();
vi.mock('../services/api', () => ({
  electionService: {
    lookupBallot: (...args: unknown[]) => mockLookupBallot(...args) as unknown,
    submitBallot: (...args: unknown[]) => mockSubmitBallot(...args) as unknown,
  },
}));

import { BallotVotingPage } from './BallotVotingPage';

const UNTITLED_ID = 'item-7f3a9c';

const election = {
  id: 'el1',
  title: 'Spring Meeting',
  election_type: 'general',
  start_date: '2026-07-01T00:00:00Z',
  end_date: '2026-08-01T00:00:00Z',
  status: 'open',
  allow_write_ins: true,
  voting_method: 'simple_majority',
  max_votes_per_position: 1,
  ballot_items: [
    {
      id: UNTITLED_ID,
      type: 'officer_election',
      title: '',
      position: 'Chief',
      eligible_voter_types: ['all'],
      vote_type: 'candidate_selection',
    },
  ],
};
const candidates = [{ id: 'c1', name: 'Alice Anderson', position: 'Chief', is_write_in: false }];

describe('BallotVotingPage — an item with no title', () => {
  beforeEach(() => {
    mockLookupBallot.mockReset();
    mockSubmitBallot.mockReset();
    mockLookupBallot.mockResolvedValue({ election, candidates });
    window.history.replaceState(null, '', '/ballot#token=tok');
  });

  it('names it "Untitled item" in the unanswered hint, not by its id', async () => {
    render(<BallotVotingPage />);

    expect(await screen.findByText(/1 item still needs a selection or Abstain: Untitled item\./)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(UNTITLED_ID))).not.toBeInTheDocument();
  });

  it('names it "Untitled item" in the missing write-in error, not by its id', async () => {
    const user = userEvent.setup();
    render(<BallotVotingPage />);

    await user.click(await screen.findByRole('radio', { name: 'Write-in' }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));

    expect(await screen.findByText('Enter a name for your write-in on: Untitled item')).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(UNTITLED_ID))).not.toBeInTheDocument();
  });
});
