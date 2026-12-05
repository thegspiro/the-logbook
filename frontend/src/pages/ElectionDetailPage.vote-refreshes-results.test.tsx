/**
 * App review (elections, pass 7): a member's results did not refresh after
 * they voted. On an open election whose results are visible immediately, a
 * member sees the Cast Vote ballot and the results on one screen; the cast
 * re-read the election but not the results, so the tally the member was
 * looking at left out the vote they had just cast until a reload.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getElection = vi.fn();
const getResults = vi.fn();
vi.mock('../services/api', () => ({
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  electionService: {
    getElection: (...a: unknown[]) => getElection(...a) as unknown,
    getResults: (...a: unknown[]) => getResults(...a) as unknown,
    getSettings: vi.fn().mockResolvedValue({}),
    getCandidates: vi.fn().mockResolvedValue([]),
    getManualBallotBatches: vi.fn().mockResolvedValue({ batches: [] }),
  },
  eventService: { getEvents: vi.fn().mockResolvedValue([]) },
  meetingsService: { getMeetings: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../modules/prospective-members/services/api', () => ({
  electionPackageService: {
    getPackages: vi.fn().mockResolvedValue([]),
    getPendingPackages: vi.fn().mockResolvedValue([]),
  },
  applicantService: { getApplicants: vi.fn().mockResolvedValue([]) },
}));
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useParams: () => ({ electionId: 'e-1', '*': '' }) };
});
vi.mock('../stores/authStore', () => {
  const state = { checkPermission: () => false, user: { id: 'u-1' } };
  return { useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});

// The ballot itself is covered by its own tests; this one only needs the
// cast to report back to the page.
vi.mock('../components/ElectionBallot', () => {
  const Ballot = ({ onVoteCast }: { onVoteCast?: () => void }) =>
    React.createElement('button', { type: 'button', onClick: () => onVoteCast?.() }, 'Stub cast');
  return { ElectionBallot: Ballot, default: Ballot };
});

const { stub } = vi.hoisted(() => ({
  stub: (name: string) => ({ [name]: () => null, default: () => null }),
}));
vi.mock('../components/VerifyReceipt', () => stub('VerifyReceipt'));
vi.mock('../modules/elections/components/RunoffChain', () => stub('RunoffChain'));
vi.mock('../modules/elections/components/PublishResultsPanel', () => stub('PublishResultsPanel'));

import ElectionDetailPage from './ElectionDetailPage';

const election = {
  id: 'e-1',
  organization_id: 'org-1',
  title: 'Officer Election',
  election_type: 'general',
  status: 'open',
  start_date: '2026-09-30T14:00:00Z',
  end_date: '2026-12-30T02:00:00Z',
  positions: ['Captain'],
  ballot_items: [],
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: true,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  is_runoff: false,
  runoff_round: 0,
  created_at: '2026-09-30T00:00:00Z',
  updated_at: '2026-09-30T00:00:00Z',
};

const results = (totalVotes: number) => ({
  election_id: 'e-1',
  election_title: 'Officer Election',
  status: 'open',
  total_votes: totalVotes,
  total_eligible_voters: 10,
  voter_turnout_percentage: totalVotes * 10,
  results_by_position: [],
  overall_results: [],
  quorum_met: null,
  quorum_detail: null,
});

describe('ElectionDetailPage — a member casting a vote', () => {
  beforeEach(() => {
    getElection.mockReset();
    getElection.mockResolvedValue(election);
    getResults.mockReset();
    getResults.mockResolvedValueOnce(results(3));
    getResults.mockResolvedValue(results(4));
  });

  it('re-reads the results, so the tally includes the vote just cast', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/elections/e-1');
    renderWithRouter(<ElectionDetailPage />);
    expect(await screen.findByLabelText('Total votes: 3')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Stub cast' }));

    expect(await screen.findByLabelText('Total votes: 4')).toBeInTheDocument();
    await waitFor(() => expect(getResults).toHaveBeenCalledTimes(2));
  });
});
