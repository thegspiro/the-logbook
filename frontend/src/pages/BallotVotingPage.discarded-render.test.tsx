/**
 * BallotVotingPage — the token survives a render React throws away.
 *
 * The page takes the token out of the address bar as it captures it. It did
 * both inside a `useState` initializer, and React keeps no state for a
 * component that has not committed: when the first render was discarded (here,
 * because a sibling under the same Suspense boundary was not ready) the second
 * one found a scrubbed address and told the voter "This link has no voting
 * token". Mobile Safari hit this in about one page load in seven.
 */
import React, { Suspense } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const mockLookupBallot = vi.fn();
const mockSubmitBallot = vi.fn();
vi.mock('../services/api', () => ({
  electionService: {
    lookupBallot: (...args: unknown[]) => mockLookupBallot(...args) as unknown,
    submitBallot: (...args: unknown[]) => mockSubmitBallot(...args) as unknown,
  },
}));

import { BallotVotingPage } from './BallotVotingPage';

const ballot = (title: string) => ({
  election: {
    id: 'el1',
    title,
    election_type: 'officer',
    start_date: '2026-07-01T00:00:00Z',
    end_date: '2026-08-01T00:00:00Z',
    status: 'open',
    allow_write_ins: false,
    voting_method: 'simple_majority',
    max_votes_per_position: 1,
    ballot_items: [],
  },
  candidates: [],
  is_test: false,
});

/** A sibling that is not ready on its first render, so React discards the pass. */
const suspendOnce = () => {
  let release: () => void = () => undefined;
  const Sibling = React.lazy(
    () =>
      new Promise<{ default: React.FC }>((resolve) => {
        release = () => resolve({ default: () => null });
      })
  );
  return { Sibling, release: () => release() };
};

describe('BallotVotingPage keeps its token across a discarded render', () => {
  beforeEach(() => {
    mockLookupBallot.mockReset();
    mockSubmitBallot.mockReset();
    mockLookupBallot.mockResolvedValue(ballot('Board Election'));
    window.history.replaceState(null, '', '/ballot#token=tok');
  });

  it('loads the ballot when the first render is thrown away before it commits', async () => {
    const { Sibling, release } = suspendOnce();
    render(
      <Suspense fallback={null}>
        <BallotVotingPage />
        <Sibling />
      </Suspense>
    );
    await act(async () => {
      release();
      await Promise.resolve();
    });

    await screen.findByText('Board Election');
    expect(screen.queryByText(/no voting token/)).toBeNull();
    expect(mockLookupBallot).toHaveBeenCalledTimes(1);
    expect(mockLookupBallot).toHaveBeenCalledWith('tok');
    expect(window.location.hash).toBe('');
  });

  it('does not hand the token to a later visit that arrives without one', async () => {
    const view = render(<BallotVotingPage />);
    await screen.findByText('Board Election');
    view.unmount();

    render(<BallotVotingPage />);

    await screen.findByText(/no voting token/);
    expect(mockLookupBallot).toHaveBeenCalledTimes(1);
  });
});
