/**
 * App review (elections): a rejected in-app vote left the stale ballot on
 * screen. When the server refuses a cast because the ballot moved under the
 * member — an item they had already voted on from another tab or through a
 * proxy, an item that closed — the screen kept offering the same items, so
 * every retry sent the same refused vote until a reload. After a refusal the
 * ballot is re-read, so a retry sends only what is still open; the refusal
 * itself stays on screen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockGetMemberBallot = vi.fn();
const mockSubmitMemberBallot = vi.fn();
const mockGetMyProxies = vi.fn();
vi.mock('../services/api', () => ({
  electionService: {
    getMemberBallot: (...args: unknown[]) => mockGetMemberBallot(...args) as unknown,
    submitMemberBallot: (...args: unknown[]) => mockSubmitMemberBallot(...args) as unknown,
    getMyProxies: (...args: unknown[]) => mockGetMyProxies(...args) as unknown,
    verifyReceipt: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ElectionBallot } from './ElectionBallot';
import type { Election } from '../types/election';

const ballot = (budgetVoted: boolean) => ({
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
      {
        id: 'bylaws',
        type: 'general_vote',
        title: 'Amend the bylaws',
        vote_type: 'approval',
        eligible_voter_types: ['all'],
      },
    ],
  },
  candidates: [],
  items: [
    { ballot_item_id: 'budget', eligible: true, voted: budgetVoted },
    { ballot_item_id: 'bylaws', eligible: true, voted: false },
  ],
  proxy: null,
});

const election = { id: 'el1', title: 'Spring Meeting' } as unknown as Election;

const castBallot = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Cast Ballot' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cast ballot' }));
};

const refusal = Object.assign(new Error('Request failed with status code 409'), {
  isAxiosError: true,
  response: { status: 409, data: { detail: 'You have already voted on: Approve the budget' } },
});

describe('ElectionBallot — after the server refuses a cast', () => {
  beforeEach(() => {
    mockGetMemberBallot.mockReset();
    mockSubmitMemberBallot.mockReset();
    mockGetMyProxies.mockReset();
    // The first read is the stale ballot; every read after the refusal is the
    // server's truth, with the budget already voted on.
    mockGetMemberBallot.mockResolvedValueOnce(ballot(false));
    mockGetMemberBallot.mockResolvedValue(ballot(true));
    mockGetMyProxies.mockResolvedValue({ proxies: [], unavailable_reason: null });
  });

  it('re-reads the ballot and keeps the refusal on screen', async () => {
    mockSubmitMemberBallot.mockRejectedValueOnce(refusal);
    const user = userEvent.setup();
    renderWithRouter(<ElectionBallot electionId="el1" election={election} />);

    const budget = await screen.findByRole('group', { name: 'Voting options for Approve the budget' });
    await user.click(within(budget).getByRole('radio', { name: 'Approve' }));
    const bylaws = screen.getByRole('group', { name: 'Voting options for Amend the bylaws' });
    await user.click(within(bylaws).getByRole('radio', { name: 'Approve' }));
    await castBallot(user);

    expect(await screen.findByText('You have already voted on this item.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('You have already voted on: Approve the budget');
    expect(mockGetMemberBallot).toHaveBeenCalledTimes(2);
  });

  it('says to reload when the re-read after a refusal fails too', async () => {
    mockGetMemberBallot.mockReset();
    mockGetMemberBallot.mockResolvedValueOnce(ballot(false));
    mockGetMemberBallot.mockRejectedValue(new Error('Network Error'));
    mockSubmitMemberBallot.mockRejectedValueOnce(refusal);
    const user = userEvent.setup();
    renderWithRouter(<ElectionBallot electionId="el1" election={election} />);

    const budget = await screen.findByRole('group', { name: 'Voting options for Approve the budget' });
    await user.click(within(budget).getByRole('radio', { name: 'Approve' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Voting options for Amend the bylaws' })).getByRole('radio', {
        name: 'Approve',
      })
    );
    await castBallot(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You have already voted on: Approve the budget The ballot could not be refreshed; reload the page before trying again.'
    );
  });

  it('lets a retry send only what is still open, and succeed', async () => {
    mockSubmitMemberBallot.mockRejectedValueOnce(refusal);
    mockSubmitMemberBallot.mockResolvedValueOnce({
      success: true,
      votes_cast: 1,
      abstentions: 0,
      message: 'Ballot recorded.',
      receipt_hashes: ['hash-bylaws'],
    });
    const user = userEvent.setup();
    renderWithRouter(<ElectionBallot electionId="el1" election={election} />);

    const budget = await screen.findByRole('group', { name: 'Voting options for Approve the budget' });
    await user.click(within(budget).getByRole('radio', { name: 'Approve' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Voting options for Amend the bylaws' })).getByRole('radio', {
        name: 'Approve',
      })
    );
    await castBallot(user);
    await screen.findByText('You have already voted on this item.');

    // The bylaws choice survives the re-read, so the member need not re-enter it.
    await castBallot(user);

    expect(mockSubmitMemberBallot).toHaveBeenCalledTimes(2);
    expect(mockSubmitMemberBallot).toHaveBeenLastCalledWith(
      'el1',
      [{ ballot_item_id: 'bylaws', choice: 'approve', write_in_name: undefined }],
      undefined
    );
    expect(await screen.findByText('hash-bylaws')).toBeInTheDocument();
  });
});
