/**
 * The record button summed every candidate's count and called the sum
 * ballots, so four sheets marked for a chief and a budget item read
 * "Record 8 Ballots". The sum is votes; the sheet count has its own field.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RecordPaperBallotsModal from './RecordPaperBallotsModal';
import type { BallotItem, Candidate } from '../../types/election';

const makeCandidate = (overrides: Partial<Candidate>): Candidate => ({
  id: 'c1',
  election_id: 'e1',
  name: 'Candidate',
  accepted: true,
  is_write_in: false,
  display_order: 0,
  nomination_date: '2026-07-01T00:00:00Z',
  created_at: '2026-07-01T00:00:00Z',
  updated_at: '2026-07-01T00:00:00Z',
  ...overrides,
});

const ballotItems: BallotItem[] = [
  {
    id: 'item_budget',
    type: 'general_vote',
    title: 'Adopt the 2027 budget',
    eligible_voter_types: ['all'],
    vote_type: 'approval',
  },
];

const candidates: Candidate[] = [
  makeCandidate({ id: 'chief', name: 'Casey Chief', position: 'Chief' }),
  makeCandidate({ id: 'approve', name: 'Approve', position: 'item_budget' }),
];

describe('RecordPaperBallotsModal record button', () => {
  it('counts the marks entered as votes, not ballots', async () => {
    const user = userEvent.setup();
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording={false}
        error={null}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />
    );

    await user.type(screen.getByLabelText('Casey Chief (Chief)'), '4');
    await user.type(screen.getByLabelText('Approve (Adopt the 2027 budget)'), '4');

    expect(screen.getByRole('button', { name: 'Record 8 Votes' })).toBeEnabled();
    expect(screen.getByText('Total: 8 votes')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ballots$/ })).not.toBeInTheDocument();
  });

  it('uses the singular for one vote', async () => {
    const user = userEvent.setup();
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording={false}
        error={null}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />
    );

    await user.type(screen.getByLabelText('Casey Chief (Chief)'), '1');
    expect(screen.getByRole('button', { name: 'Record 1 Vote' })).toBeEnabled();
    expect(screen.getByText('Total: 1 vote')).toBeInTheDocument();
  });
});
