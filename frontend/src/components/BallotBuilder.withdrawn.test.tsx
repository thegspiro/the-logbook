/**
 * An applicant's vote is called off when their application closes while
 * voting is open (MP2-23). The builder marks the item rather than showing it
 * as an ordinary application vote.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../test/utils';
import type { BallotItem, Election } from '../types/election';

const getBallotTemplates = vi.fn();
const getSavedBallotTemplates = vi.fn();

vi.mock('../services/api', () => ({
  electionService: {
    getBallotTemplates: (...args: unknown[]) => getBallotTemplates(...args) as unknown,
    getSavedBallotTemplates: (...args: unknown[]) => getSavedBallotTemplates(...args) as unknown,
  },
}));

import { BallotBuilder } from './BallotBuilder';

const item: BallotItem = {
  id: 'item-1',
  type: 'membership_approval',
  title: 'Admit Devon Marsh',
  eligible_voter_types: ['all'],
  vote_type: 'approval',
  prospect_package_id: 'pkg-1',
};

const show = (ballotItem: BallotItem) =>
  renderWithRouter(
    <BallotBuilder
      electionId="elec-1"
      election={
        {
          id: 'elec-1',
          status: 'open',
          positions: [],
          ballot_items: [ballotItem],
          total_votes: 1,
        } as unknown as Election
      }
      onUpdate={vi.fn()}
    />
  );

describe('BallotBuilder withdrawn application votes', () => {
  beforeEach(() => {
    getBallotTemplates.mockReset();
    getSavedBallotTemplates.mockReset();
    getBallotTemplates.mockResolvedValue([]);
    getSavedBallotTemplates.mockResolvedValue([]);
  });

  it('marks a vote that was called off', async () => {
    show({ ...item, withdrawn_at: '2026-12-20T15:00:00Z' });

    expect(await screen.findByText('Vote called off')).toBeInTheDocument();
  });

  it('does not mark one that is still being voted on', async () => {
    show(item);

    expect(await screen.findByText('Admit Devon Marsh')).toBeInTheDocument();
    expect(screen.queryByText('Vote called off')).not.toBeInTheDocument();
  });
});
