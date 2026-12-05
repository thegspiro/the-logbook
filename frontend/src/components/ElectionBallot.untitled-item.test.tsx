/**
 * App review (elections): the in-app ballot named an item saved without a
 * title by an empty string — a blank in the "still needs a selection" hint
 * and a summary line beginning ": Approve" in the cast confirmation. It is
 * named "Untitled item", as the emailed ballot and the results now do.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockGetMemberBallot = vi.fn();
const mockGetMyProxies = vi.fn();
vi.mock('../services/api', () => ({
  electionService: {
    getMemberBallot: (...args: unknown[]) => mockGetMemberBallot(...args) as unknown,
    submitMemberBallot: vi.fn(),
    getMyProxies: (...args: unknown[]) => mockGetMyProxies(...args) as unknown,
    verifyReceipt: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ElectionBallot } from './ElectionBallot';
import type { Election } from '../types/election';

const ballot = {
  election: {
    id: 'el1',
    title: 'Spring Meeting',
    election_type: 'general',
    start_date: '2026-07-01T00:00:00Z',
    end_date: '2026-08-01T00:00:00Z',
    status: 'open',
    voting_method: 'simple_majority',
    max_votes_per_position: 1,
    allow_write_ins: false,
    positions: [],
    ballot_items: [
      { id: 'item-7f3a9c', type: 'general_vote', title: '', vote_type: 'approval', eligible_voter_types: ['all'] },
    ],
  },
  candidates: [],
  items: [{ ballot_item_id: 'item-7f3a9c', eligible: true, voted: false }],
  proxy: null,
};

const election = { id: 'el1', title: 'Spring Meeting' } as unknown as Election;

describe('ElectionBallot — an item with no title', () => {
  beforeEach(() => {
    mockGetMemberBallot.mockReset();
    mockGetMyProxies.mockReset();
    mockGetMemberBallot.mockResolvedValue(ballot);
    mockGetMyProxies.mockResolvedValue({ proxies: [], unavailable_reason: null });
  });

  it('names it "Untitled item" in the still-needs hint', async () => {
    renderWithRouter(<ElectionBallot electionId="el1" election={election} />);

    expect(await screen.findByText('1 item still needs a selection or Abstain: Untitled item.')).toBeInTheDocument();
  });

  it('names it "Untitled item" in the cast confirmation summary', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ElectionBallot electionId="el1" election={election} />);

    await user.click(await screen.findByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Cast Ballot' }));

    expect(within(await screen.findByRole('dialog')).getByText(/^Untitled item: Approve\./)).toBeInTheDocument();
  });
});
