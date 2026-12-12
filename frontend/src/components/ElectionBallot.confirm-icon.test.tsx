/**
 * The cast confirmation used the confirm dialog's default style, which is the
 * one for a deletion: a red trash can over "Cast your ballot". Casting cannot
 * be undone, but nothing is deleted, so it uses the warning style instead.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockConfirm = vi.fn();
vi.mock('../contexts/ConfirmContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../contexts/ConfirmContext')>()),
  useConfirm: () => ({ confirm: mockConfirm }),
}));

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
      {
        id: 'budget',
        type: 'general_vote',
        title: 'Approve the budget',
        vote_type: 'approval',
        eligible_voter_types: ['all'],
      },
    ],
  },
  candidates: [],
  items: [{ ballot_item_id: 'budget', eligible: true, voted: false }],
  proxy: null,
};

// The component reads the ballot from the service; the prop is only its frame.
const election = { id: 'el1', title: 'Spring Meeting' } as unknown as Election;

describe('ElectionBallot — the cast confirmation', () => {
  beforeEach(() => {
    mockGetMemberBallot.mockReset();
    mockGetMemberBallot.mockResolvedValue(ballot);
    mockGetMyProxies.mockReset();
    mockGetMyProxies.mockResolvedValue({ proxies: [], unavailable_reason: null });
    mockConfirm.mockReset();
    mockConfirm.mockResolvedValue(false);
  });

  it('asks in the warning style, not the delete one', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ElectionBallot electionId="el1" election={election} />);

    const budget = await screen.findByRole('group', { name: 'Voting options for Approve the budget' });
    await user.click(within(budget).getByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Cast Ballot' }));

    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Cast your ballot', confirmLabel: 'Cast ballot', variant: 'warning' })
    );
  });
});
