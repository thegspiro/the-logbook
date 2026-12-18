/**
 * A ranked-choice tie for last place in a middle round, under the "runoff"
 * last-place rule, stops the count (owner decision 2026-12-14). It is not a
 * tie for the seat, so the panel must not describe co-winners even when the
 * election's tie policy is co_winners.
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
  voting_method: 'ranked_choice',
  victory_condition: 'majority',
  quorum_type: 'none',
  quorum_value: null,
} as unknown as Election;

const candidate = (id: string, name: string, votes: number, tied: boolean) => ({
  candidate_id: id,
  candidate_name: name,
  vote_count: votes,
  percentage: votes * 10,
  is_winner: false,
  is_tied: tied,
  tied_for_last: tied,
});

const results = {
  election_id: 'e1',
  election_title: 'Officer Election',
  status: 'closed',
  total_votes: 10,
  total_eligible_voters: 10,
  voter_turnout_percentage: 100,
  overall_results: [],
  quorum_met: null,
  quorum_detail: null,
  tie_policy: 'co_winners',
  runoff_allowed: true,
  results_by_position: [
    {
      position: 'Chief',
      total_votes: 10,
      is_tie: true,
      is_last_place_tie: true,
      candidates: [
        candidate('a', 'Avery', 4, false),
        candidate('b', 'Blair', 3, true),
        candidate('c', 'Casey', 3, true),
      ],
    },
  ],
};

describe('ElectionResults ranked-choice tie for last place', () => {
  beforeEach(() => {
    mockGetResults.mockReset();
    mockGetResults.mockResolvedValue(results);
  });

  it('says the count stopped for a runoff, not that co-winners were declared', async () => {
    render(<ElectionResults electionId="e1" election={election} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Tie for last place in Chief — the count stopped with no winner, and the remaining candidates go to a runoff.'
    );
    expect(alert).not.toHaveTextContent('co-winners');
  });

  it('does not promise a runoff the election cannot hold', async () => {
    mockGetResults.mockResolvedValue({ ...results, runoff_allowed: false });
    render(<ElectionResults electionId="e1" election={election} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Tie for last place in Chief — the count stopped with no winner.');
    expect(alert).toHaveTextContent('none was created');
    expect(alert).not.toHaveTextContent('go to a runoff');
  });

  it('explains a stopped count among candidates outside any position', async () => {
    mockGetResults.mockResolvedValue({
      ...results,
      results_by_position: [],
      overall_results: results.results_by_position[0]?.candidates ?? [],
      overall_runoff_allowed: true,
    });
    render(<ElectionResults electionId="e1" election={election} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Tie for last place in this election — the count stopped with no winner, and the remaining candidates go to a runoff.'
    );
  });

  it('does not promise a runoff to candidates the runoff will not cover', async () => {
    // Runoffs are on, but the election runs off by position, and candidates
    // outside every position are not part of any runoff it creates.
    mockGetResults.mockResolvedValue({
      ...results,
      results_by_position: [],
      overall_results: results.results_by_position[0]?.candidates ?? [],
      overall_runoff_allowed: false,
    });
    render(<ElectionResults electionId="e1" election={election} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('none was created');
    expect(alert).not.toHaveTextContent('go to a runoff');
  });
});
