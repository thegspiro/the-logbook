/**
 * The preview shows every race the voter's ballot will carry. A plain
 * position that no ballot item claims is served to voters as a race of its
 * own (backend `position_ballot_items`), so the preview lists it after the
 * items rather than leaving it out.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Election, Candidate } from '../../types/election';

import BallotPreviewModal from './BallotPreviewModal';

const election: Election = {
  id: 'elec-1',
  organization_id: 'org-1',
  title: 'Officer Election',
  election_type: 'general',
  start_date: '2099-12-10T19:00:00Z',
  end_date: '2099-12-10T21:00:00Z',
  status: 'draft',
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  is_runoff: false,
  runoff_round: 0,
  created_at: '2099-12-01T00:00:00Z',
  updated_at: '2099-12-01T00:00:00Z',
  ballot_items: [
    {
      id: 'item-president',
      type: 'officer_election',
      title: 'Election for President',
      position: 'President',
      eligible_voter_types: ['all'],
      vote_type: 'candidate_selection',
    },
  ],
  positions: ['President', 'Treasurer'],
};

const candidate = (id: string, name: string, position: string): Candidate => ({
  id,
  election_id: 'elec-1',
  name,
  position,
  nomination_date: '2099-12-01T00:00:00Z',
  accepted: true,
  is_write_in: false,
  display_order: 0,
  created_at: '2099-12-01T00:00:00Z',
  updated_at: '2099-12-01T00:00:00Z',
});

const candidates = [candidate('c1', 'Dana Morales', 'President'), candidate('c2', 'Kai Brennan', 'Treasurer')];

describe('BallotPreviewModal plain positions', () => {
  it('lists a position no ballot item claims as a race after the items', () => {
    render(<BallotPreviewModal election={election} candidates={candidates} onClose={() => undefined} timezone="UTC" />);

    const headings = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(headings.slice(0, 2)).toEqual(['Election for President', 'Treasurer']);
    expect(screen.getByText('Kai Brennan')).toBeInTheDocument();
  });

  it('does not repeat a position a ballot item already claims', () => {
    render(<BallotPreviewModal election={election} candidates={candidates} onClose={() => undefined} timezone="UTC" />);
    expect(screen.queryByRole('heading', { level: 4, name: 'President' })).not.toBeInTheDocument();
  });
});
