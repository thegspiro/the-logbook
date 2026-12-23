/**
 * App review (elections, pass 7) — two things the results screen said that
 * the rest of the response contradicted:
 *
 * - A ballot item saved without a title or a position is keyed by its id, so
 *   the contest heading and the tie banner named it by that id.
 * - When quorum is not met the backend clears every winner, yet a tied
 *   contest's banner still said the tied candidates "are declared
 *   co-winners", or offered the tie policy as the way to resolve it, right
 *   under "Results are not valid until quorum is reached". The banner now
 *   reads `quorum_met` from the response rather than describing a tie that no
 *   result stands behind.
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
  quorum_type: 'count',
  quorum_value: 8,
} as unknown as Election;

const tiedResults = (overrides: Record<string, unknown> = {}) => ({
  election_id: 'e1',
  election_title: 'Officer Election',
  status: 'closed',
  total_votes: 2,
  total_eligible_voters: 10,
  voter_turnout_percentage: 20,
  overall_results: [],
  quorum_met: false,
  quorum_detail: 'Quorum requires 8 voters. Actual: 2. Quorum NOT met — results are advisory only.',
  tie_policy: 'co_winners',
  results_by_position: [
    {
      position: 'Chief',
      label: 'Chief',
      total_votes: 2,
      is_tie: true,
      candidates: [
        {
          candidate_id: 'c1',
          candidate_name: 'Blair Carter',
          vote_count: 1,
          percentage: 50,
          is_winner: false,
          is_tied: true,
        },
        {
          candidate_id: 'c2',
          candidate_name: 'Devon Reyes',
          vote_count: 1,
          percentage: 50,
          is_winner: false,
          is_tied: true,
        },
      ],
    },
  ],
  ...overrides,
});

describe('ElectionResults — tie banner under a failed quorum', () => {
  beforeEach(() => {
    mockGetResults.mockReset();
  });

  it('does not declare co-winners when quorum was not met', async () => {
    mockGetResults.mockResolvedValue(tiedResults());
    render(<ElectionResults electionId="e1" election={election} />);

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(
      'Tie for Chief — quorum was not met, so no winner is declared and the tie is not resolved.'
    );
    expect(banner).not.toHaveTextContent(/co-winners/);
  });

  it('does not offer the tie policy as the resolution when quorum was not met', async () => {
    mockGetResults.mockResolvedValue(tiedResults({ tie_policy: 'chair_decides' }));
    render(<ElectionResults electionId="e1" election={election} />);

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(
      'Tie for Chief — quorum was not met, so no winner is declared and the tie is not resolved.'
    );
    expect(banner).not.toHaveTextContent(/chair decides/);
  });

  it('still explains the tie policy when quorum was met', async () => {
    mockGetResults.mockResolvedValue(tiedResults({ quorum_met: true, quorum_detail: null }));
    render(<ElectionResults electionId="e1" election={election} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Tie for Chief — the tied candidates are declared co-winners per the election's tie policy."
    );
  });
});

describe('ElectionResults — a tied motion', () => {
  beforeEach(() => {
    mockGetResults.mockReset();
  });

  it.each(['co_winners', 'runoff', 'revote', 'chair_decides'])('fails under the %s tie policy', async (tie_policy) => {
    const tied = tiedResults({ quorum_met: true, quorum_detail: null, tie_policy });
    mockGetResults.mockResolvedValue({
      ...tied,
      results_by_position: tied.results_by_position.map((r) => ({ ...r, vote_type: 'approval' })),
    });
    render(<ElectionResults electionId="e1" election={election} />);

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Tie for Chief — the motion fails; a tied question does not carry.');
    expect(banner).not.toHaveTextContent(/Resolution/);
  });
});

describe('ElectionResults — a ballot item with no title', () => {
  beforeEach(() => {
    mockGetResults.mockReset();
  });

  it('names the contest "Untitled item" in its heading and tie banner, not by its id', async () => {
    mockGetResults.mockResolvedValue(
      tiedResults({
        quorum_met: true,
        quorum_detail: null,
        results_by_position: [
          {
            ...tiedResults().results_by_position[0],
            position: 'item-7f3a9c',
            label: null,
            ballot_item_id: 'item-7f3a9c',
          },
        ],
      })
    );
    render(<ElectionResults electionId="e1" election={election} />);

    expect(await screen.findByRole('heading', { name: 'Untitled item' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Tie for Untitled item —/);
    expect(screen.queryByText(/item-7f3a9c/)).not.toBeInTheDocument();
  });

  it('keeps naming a plain position by its name', async () => {
    mockGetResults.mockResolvedValue(
      tiedResults({
        quorum_met: true,
        quorum_detail: null,
        results_by_position: [{ ...tiedResults().results_by_position[0], label: null }],
      })
    );
    render(<ElectionResults electionId="e1" election={election} />);

    expect(await screen.findByRole('heading', { name: 'Chief' })).toBeInTheDocument();
  });
});
