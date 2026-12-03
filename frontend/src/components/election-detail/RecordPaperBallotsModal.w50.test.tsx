/**
 * W50-30: a ballot item's Approve/Deny rows carry `position = <item id>`.
 * The paper-ballot tally must name that contest by the item's title —
 * "Approve (Adopt the 2027 budget)", not "Approve (item_1790747487501_k8vrul)".
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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
    id: 'item_1790747487501_k8vrul',
    type: 'general_vote',
    title: 'Adopt the 2027 budget',
    eligible_voter_types: ['all'],
    vote_type: 'approval',
  },
];

const candidates: Candidate[] = [
  makeCandidate({ id: 'chief', name: 'Casey Chief', position: 'Chief' }),
  makeCandidate({ id: 'approve', name: 'Approve', position: 'item_1790747487501_k8vrul' }),
  makeCandidate({ id: 'deny', name: 'Deny', position: 'item_1790747487501_k8vrul' }),
];

const onSubmit = vi.fn();
const onClose = vi.fn();

describe('RecordPaperBallotsModal contest labels (W50-30)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('labels an item option by the item title and a position row by its position', () => {
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording={false}
        error={null}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    expect(screen.getByLabelText('Approve (Adopt the 2027 budget)')).toBeInTheDocument();
    expect(screen.getByLabelText('Deny (Adopt the 2027 budget)')).toBeInTheDocument();
    expect(screen.getByLabelText('Casey Chief (Chief)')).toBeInTheDocument();
    expect(screen.queryByText(/item_1790747487501_k8vrul/)).not.toBeInTheDocument();
  });

  it('falls back to the raw position when no ballot items are supplied', () => {
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        recording={false}
        error={null}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    expect(screen.getByLabelText('Approve (item_1790747487501_k8vrul)')).toBeInTheDocument();
  });
});

// App review B5 pass 8, ELEC2-25: parseInt read "2.5" as 2 and recorded it
// without a word, and Escape closed the dialog while the batch was recording,
// so its outcome landed in a closed dialog.
describe('RecordPaperBallotsModal counts and closing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('refuses a count that is not a whole number instead of truncating it', async () => {
    const user = userEvent.setup();
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording={false}
        error={null}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    await user.type(screen.getByLabelText('Casey Chief (Chief)'), '2.5');

    expect(screen.getByRole('alert')).toHaveTextContent('whole number');
    expect(screen.getByRole('button', { name: /^Record/ })).toBeDisabled();
  });

  it('refuses exponent notation, which Number() reads as a whole number', async () => {
    const user = userEvent.setup();
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording={false}
        error={null}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    await user.type(screen.getByLabelText('Casey Chief (Chief)'), '1e2');

    expect(screen.getByRole('alert')).toHaveTextContent('whole number');
    expect(screen.getByRole('button', { name: /^Record/ })).toBeDisabled();
  });

  it('refuses a ballots-cast figure that is not a whole number', async () => {
    const user = userEvent.setup();
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording={false}
        error={null}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    await user.type(screen.getByLabelText('Casey Chief (Chief)'), '3');
    await user.type(screen.getByLabelText(/Physical ballots in this stack/), '2.5');

    expect(screen.getByRole('alert')).toHaveTextContent('whole number');
    expect(screen.getByRole('button', { name: /^Record/ })).toBeDisabled();
  });

  it('refuses a ballots-cast figure of 0 instead of quietly dropping it', async () => {
    const user = userEvent.setup();
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording={false}
        error={null}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    await user.type(screen.getByLabelText('Casey Chief (Chief)'), '3');
    await user.type(screen.getByLabelText(/Physical ballots in this stack/), '0');

    expect(screen.getByRole('alert')).toHaveTextContent('must be at least 1, or left blank');
    expect(screen.getByRole('button', { name: /^Record/ })).toBeDisabled();
  });

  it('records a whole-number count', async () => {
    const user = userEvent.setup();
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording={false}
        error={null}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    await user.type(screen.getByLabelText('Casey Chief (Chief)'), '3');
    await user.click(screen.getByRole('button', { name: 'Record 3 Ballots' }));

    expect(onSubmit).toHaveBeenCalledWith([{ candidate_id: 'chief', count: 3 }], [], '', false, undefined);
  });

  it('does not close on Escape while the batch is recording', () => {
    render(
      <RecordPaperBallotsModal
        candidates={candidates}
        ballotItems={ballotItems}
        recording
        error={null}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
  });
});
