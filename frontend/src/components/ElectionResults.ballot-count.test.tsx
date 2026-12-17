/**
 * An approval or multi-seat contest graded on a share bar has paper batches
 * with no ballot count entered: the backend declares no winner and says so
 * (`awaiting_ballot_count`), and the screen tells the officer what to enter.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const mockGetResults = vi.fn();
vi.mock('../services/electionService', () => ({
  electionService: {
    getResults: (...args: unknown[]) => mockGetResults(...args) as unknown,
  },
}));

import { ElectionResults } from './ElectionResults';
import type { Election } from '../types/election';

const election = {
  id: 'e1',
  title: 'Officer Election',
  status: 'closed',
  voting_method: 'single_choice',
  victory_condition: 'plurality',
  quorum_type: 'none',
  quorum_value: null,
} as unknown as Election;

describe('a contest waiting for the paper ballot count', () => {
  beforeEach(() => {
    mockGetResults.mockReset();
  });

  it('says what the officer must enter', async () => {
    mockGetResults.mockResolvedValue({
      election_id: 'e1',
      election_title: 'Officer Election',
      status: 'closed',
      total_votes: 11,
      total_eligible_voters: 40,
      voter_turnout_percentage: 15,
      overall_results: [],
      quorum_met: null,
      quorum_detail: null,
      tie_policy: 'co_winners',
      results_by_position: [
        {
          position: 'Board',
          total_votes: 11,
          is_tie: false,
          awaiting_ballot_count: true,
          candidates: [
            {
              candidate_id: 'c1',
              candidate_name: 'Alex',
              vote_count: 6,
              percentage: 0,
              is_winner: false,
              is_tied: false,
            },
            {
              candidate_id: 'c2',
              candidate_name: 'Blair',
              vote_count: 5,
              percentage: 0,
              is_winner: false,
              is_tied: false,
            },
          ],
        },
      ],
    });
    render(<ElectionResults electionId="e1" election={election} />);
    expect(await screen.findByText(/paper ballots cast has not been entered/i)).toBeInTheDocument();
  });
});
