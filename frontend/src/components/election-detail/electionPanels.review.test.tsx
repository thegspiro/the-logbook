/**
 * Screens that said or offered something the server does not do, found by the
 * full review of the elections area.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BallotItem, Candidate, Election, ManualBallotBatch } from '../../types/election';

const getCandidates = vi.fn();
const getUsers = vi.fn();
const getStats = vi.fn();
vi.mock('../../services/api', () => ({
  electionService: { getCandidates: (...a: unknown[]) => getCandidates(...a) as unknown },
  userService: { getUsers: (...a: unknown[]) => getUsers(...a) as unknown },
}));
vi.mock('../../services/electionService', () => ({
  electionService: { getStats: (...a: unknown[]) => getStats(...a) as unknown },
}));
vi.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import BallotPreviewModal from './BallotPreviewModal';
import LiveTurnoutPanel from './LiveTurnoutPanel';
import NominationsPanel from './NominationsPanel';
import PaperBallotBatchesPanel from './PaperBallotBatchesPanel';
import RecordPaperBallotsModal from './RecordPaperBallotsModal';
import RollbackElectionModal from './RollbackElectionModal';

const candidate = (id: string, name: string, extra: Partial<Candidate> = {}): Candidate => ({
  id,
  election_id: 'e1',
  name,
  position: 'Chief',
  accepted: true,
  is_write_in: false,
  display_order: 0,
  nomination_date: '2026-07-01T00:00:00Z',
  created_at: '2026-07-01T00:00:00Z',
  updated_at: '2026-07-01T00:00:00Z',
  ...extra,
});

const chiefRace: BallotItem = {
  id: 'item-chief',
  type: 'officer_election',
  title: 'Election for Chief',
  position: 'Chief',
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
};

const election = {
  id: 'e1',
  title: 'Officer Election',
  status: 'draft',
  allow_write_ins: false,
  max_votes_per_position: 1,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  ballot_items: [chiefRace],
  positions: [],
} as unknown as Election;

describe('BallotPreviewModal draws the ballot voters get', () => {
  const candidates = [candidate('c1', 'Alex'), candidate('c2', 'Blair')];
  const preview = (extra: Partial<Election>) =>
    render(
      <BallotPreviewModal
        election={{ ...election, ...extra }}
        candidates={candidates}
        onClose={vi.fn()}
        timezone="UTC"
      />
    );

  it('shows ranks, not one-choice buttons, for a ranked race', () => {
    preview({ voting_method: 'ranked_choice' });
    expect(screen.queryAllByRole('radio', { name: /Alex|Blair/ })).toHaveLength(0);
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
  });

  it('shows checkboxes where a voter may choose several', () => {
    preview({ max_votes_per_position: 2 });
    expect(screen.getAllByRole('checkbox', { name: /Alex|Blair/ })).toHaveLength(2);
  });

  it('leaves out a vote that was called off', () => {
    preview({ ballot_items: [{ ...chiefRace, withdrawn_at: '2026-09-01T00:00:00Z' }] });
    expect(screen.queryByText(/Election for Chief/)).not.toBeInTheDocument();
  });

  it('lets nothing in it be chosen', () => {
    preview({});
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
  });

  it('words the rules instead of printing stored values', () => {
    preview({ voting_method: 'supermajority' });
    expect(screen.getByText(/One choice per voter/)).toBeInTheDocument();
    expect(screen.queryByText(/supermajority/)).not.toBeInTheDocument();
  });
});

describe('RollbackElectionModal', () => {
  const onSubmit = vi.fn();
  beforeEach(() => onSubmit.mockReset());

  const open = (extra: Partial<React.ComponentProps<typeof RollbackElectionModal>> = {}) =>
    render(
      <RollbackElectionModal
        currentStatus="closed"
        targetStatus="open"
        rolling={false}
        error={null}
        endDate="2020-01-01T00:00:00Z"
        linksRetired={false}
        timezone="UTC"
        onSubmit={onSubmit}
        onClose={vi.fn()}
        {...extra}
      />
    );

  it('asks for a new end when reopening after voting was due to end', async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Reason for Rollback/), 'Counting error found');
    expect(screen.getByLabelText(/^New End Time/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Roll Back Election' })).toBeDisabled();
  });

  it('sends the new end that was picked', async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Reason for Rollback/), 'Counting error found');
    fireEvent.change(screen.getByLabelText(/^New End Time/), { target: { value: '2099-03-04' } });
    await user.selectOptions(screen.getByRole('combobox', { name: 'New end time hour' }), '9');
    await user.selectOptions(screen.getByRole('combobox', { name: 'New end time minute' }), '30');
    await user.selectOptions(screen.getByRole('combobox', { name: 'New end time AM/PM' }), 'PM');
    await user.click(screen.getByRole('button', { name: 'Roll Back Election' }));
    expect(onSubmit).toHaveBeenCalledWith('Counting error found', '2099-03-04T21:30');
  });

  it('asks for no end time while voting still has time left', async () => {
    const user = userEvent.setup();
    open({ endDate: '2099-01-01T00:00:00Z' });
    await user.type(screen.getByLabelText(/Reason for Rollback/), 'Counting error found');
    expect(screen.queryByLabelText(/^New End Time/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Roll Back Election' }));
    expect(onSubmit).toHaveBeenCalledWith('Counting error found', undefined);
  });

  it('says whether the links already emailed keep working', () => {
    const { unmount } = open({ linksRetired: true });
    expect(screen.getByText(/Every ballot link already emailed stops working/)).toBeInTheDocument();
    unmount();
    open();
    expect(screen.getByText(/have not voted work until voting ends/)).toBeInTheDocument();
  });
});

describe('NominationsPanel after nominations close', () => {
  beforeEach(() => {
    getCandidates.mockReset();
    getUsers.mockReset();
    getUsers.mockResolvedValue([]);
    getCandidates.mockResolvedValue([candidate('c1', 'Me', { user_id: 'me', accepted: false })]);
  });

  it('offers no answer the server would refuse', async () => {
    render(
      <NominationsPanel
        electionId="e1"
        election={{ ...election, nominations_closed_at: '2026-07-02T00:00:00Z' }}
        currentUserId="me"
        nominationsOpen={false}
      />
    );
    expect(await screen.findByText('Pending')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });
});

describe('LiveTurnoutPanel', () => {
  it('does not call tallies sealed when the election shows them live', async () => {
    getStats.mockReset();
    getStats.mockResolvedValue({ total_voters: 1, total_eligible_voters: 2, voter_turnout_percentage: 50 });
    render(
      <LiveTurnoutPanel electionId="e1" election={{ ...election, status: 'open', results_visible_immediately: true }} />
    );
    expect(await screen.findByText(/shows its live results on its Results section/)).toBeInTheDocument();
    expect(screen.queryByText(/stay sealed/)).not.toBeInTheDocument();
  });
});

describe('PaperBallotBatchesPanel', () => {
  it('names a motion by its title, not by its stored id', () => {
    const motion: BallotItem = {
      id: 'item_1790_abc',
      type: 'general_vote',
      title: 'Adopt the budget',
      eligible_voter_types: ['all'],
      vote_type: 'approval',
    };
    const batch = {
      batch_id: 'b1',
      status: 'pending',
      recorded_by: 'u1',
      recorded_at: '2026-09-30T06:00:00Z',
      ballots_cast: 3,
      over_count_override: false,
      required_attestations: 2,
      attestations: [],
      totals: [{ candidate_id: 'c1', candidate_name: 'Approve', position: motion.id, count: 3 }],
      total_ballots: 3,
    } as unknown as ManualBallotBatch;
    render(
      <PaperBallotBatchesPanel
        batches={[batch]}
        ballotItems={[motion]}
        currentUserId="u2"
        electionOpen
        attestingBatchId={null}
        onAttest={vi.fn()}
        onVoid={vi.fn()}
      />
    );
    expect(screen.getByText(/Adopt the budget/)).toBeInTheDocument();
    expect(screen.queryByText(/item_1790_abc/)).not.toBeInTheDocument();
  });
});

describe('RecordPaperBallotsModal', () => {
  it('does not record while a ranked ballot is filled in but not added', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <RecordPaperBallotsModal
        candidates={[candidate('alex', 'Alex'), candidate('blair', 'Blair')]}
        votingMethod="ranked_choice"
        ballotItems={[]}
        recording={false}
        error={null}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    await user.selectOptions(screen.getByLabelText('1st choice for Chief'), 'alex');
    await user.click(screen.getByRole('button', { name: 'Add ballot for Chief' }));
    await user.selectOptions(screen.getByLabelText('1st choice for Chief'), 'blair');

    const record = screen.getByRole('button', { name: /^Record 1 Vote/ });
    await user.click(record);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Chief/));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
