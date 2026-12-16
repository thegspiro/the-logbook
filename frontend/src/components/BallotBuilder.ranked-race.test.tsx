/**
 * A candidate race counted by instant runoff ignores any victory condition:
 * the runoff elects whoever holds a majority of the ballots still counted,
 * and the server refuses a bar on such a race. The builder says so instead
 * of offering the override.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { Election } from '../types/election';

const getBallotTemplates = vi.fn();
const getSavedBallotTemplates = vi.fn();
const updateElection = vi.fn();

vi.mock('../services/api', () => ({
  electionService: {
    getBallotTemplates: (...args: unknown[]) => getBallotTemplates(...args) as unknown,
    getSavedBallotTemplates: (...args: unknown[]) => getSavedBallotTemplates(...args) as unknown,
    updateElection: (...args: unknown[]) => updateElection(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import { BallotBuilder } from './BallotBuilder';

const race = (overrides: Record<string, unknown> = {}) => ({
  id: 'chief',
  type: 'officer_election',
  title: 'Chief',
  position: 'Chief',
  vote_type: 'candidate_selection',
  eligible_voter_types: ['all'],
  require_attendance: false,
  ...overrides,
});

const electionWith = (votingMethod: string, item: Record<string, unknown>) =>
  ({
    id: 'elec-1',
    status: 'draft',
    positions: ['Chief'],
    voting_method: votingMethod,
    victory_condition: 'most_votes',
    ballot_items: [item],
    total_votes: 0,
  }) as unknown as Election;

describe('a ranked-choice candidate race', () => {
  beforeEach(() => {
    getBallotTemplates.mockReset();
    getSavedBallotTemplates.mockReset();
    updateElection.mockReset();
    getBallotTemplates.mockResolvedValue([]);
    getSavedBallotTemplates.mockResolvedValue([]);
  });

  it('explains the runoff instead of offering a victory condition', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <BallotBuilder electionId="elec-1" election={electionWith('ranked_choice', race())} onUpdate={vi.fn()} />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));

    expect(screen.queryByLabelText('Override election default')).toBeNull();
    expect(screen.getByText(/decided by instant runoff/i)).toBeInTheDocument();
  });

  it('still offers the override when the race is not ranked', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('ranked_choice', race({ voting_method: 'simple_majority' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));

    expect(screen.getByLabelText('Override election default')).toBeInTheDocument();
    expect(screen.queryByText(/decided by instant runoff/i)).toBeNull();
  });
});

describe('turning a motion with its own rule into a ranked race', () => {
  const motion = () =>
    race({ vote_type: 'approval', victory_condition: 'two_thirds', title: 'Bylaw change', position: undefined });

  beforeEach(() => {
    getBallotTemplates.mockReset();
    getSavedBallotTemplates.mockReset();
    updateElection.mockReset();
    getBallotTemplates.mockResolvedValue([]);
    getSavedBallotTemplates.mockResolvedValue([]);
  });

  it('asks first, then saves the new type with the rule removed', async () => {
    const user = userEvent.setup();
    updateElection.mockResolvedValue(electionWith('ranked_choice', motion()));
    renderWithRouter(
      <BallotBuilder electionId="elec-1" election={electionWith('ranked_choice', motion())} onUpdate={vi.fn()} />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    await user.selectOptions(screen.getByLabelText('Vote Type'), 'candidate_selection');

    expect(updateElection).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Switch and remove it' }));

    expect(updateElection).toHaveBeenCalledTimes(1);
    const payload = updateElection.mock.calls[0]?.[1] as { ballot_items: Record<string, unknown>[] };
    const saved = payload.ballot_items[0] ?? {};
    expect(saved.vote_type).toBe('candidate_selection');
    expect(saved.victory_condition).toBeUndefined();
    expect(saved.victory_percentage).toBeUndefined();
  });

  it('changes nothing when the officer keeps the question', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <BallotBuilder electionId="elec-1" election={electionWith('ranked_choice', motion())} onUpdate={vi.fn()} />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    await user.selectOptions(screen.getByLabelText('Vote Type'), 'candidate_selection');
    await user.click(await screen.findByRole('button', { name: 'Keep Approve / Deny' }));

    expect(updateElection).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Vote Type')).toHaveValue('approval');
  });

  it('puts the saved ballot back when the server refuses the save', async () => {
    const user = userEvent.setup();
    updateElection.mockRejectedValue(new Error('refused'));
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('simple_majority', race({ vote_type: 'approval' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    await user.selectOptions(screen.getByLabelText('Vote Type'), 'candidate_selection');

    expect(updateElection).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByLabelText('Vote Type')).toHaveValue('approval'));
  });

  it('keeps newer typing when an older save is refused', async () => {
    const user = userEvent.setup();
    let rejectFirst: (err: Error) => void = () => undefined;
    updateElection
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          })
      )
      .mockImplementation(() => new Promise(() => undefined));
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('simple_majority', race({ vote_type: 'approval', title: 'Chief' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    const title = screen.getByLabelText('Title');
    await user.type(title, 'XY');
    expect(updateElection).toHaveBeenCalledTimes(2);

    const toast = (await import('react-hot-toast')).default;
    vi.mocked(toast.error).mockClear();
    rejectFirst(new Error('refused'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(title).toHaveValue('ChiefXY');
  });

  it('shows an older save that succeeds after a newer one was refused', async () => {
    const user = userEvent.setup();
    let finishFirst: (value: unknown) => void = () => undefined;
    let rejectSecond: (err: Error) => void = () => undefined;
    updateElection
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectSecond = reject;
          })
      );
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('simple_majority', race({ vote_type: 'approval', title: 'Chief' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    const title = screen.getByLabelText('Title');
    await user.type(title, 'XY');
    expect(updateElection).toHaveBeenCalledTimes(2);

    const toast = (await import('react-hot-toast')).default;
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
    rejectSecond(new Error('refused'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    finishFirst(electionWith('simple_majority', race({ vote_type: 'approval', title: 'ChiefX' })));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(title).toHaveValue('ChiefX');
  });

  it('keeps an item added while the switch was being confirmed', async () => {
    const user = userEvent.setup();
    let finishAdd: (value: unknown) => void = () => undefined;
    updateElection
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishAdd = resolve;
          })
      )
      .mockResolvedValue(electionWith('ranked_choice', motion()));
    renderWithRouter(
      <BallotBuilder electionId="elec-1" election={electionWith('ranked_choice', motion())} onUpdate={vi.fn()} />
    );
    await user.click(await screen.findByRole('button', { name: /custom item/i }));
    await user.type(screen.getByLabelText(/^title/i, { selector: '#ballot-custom-title' }), 'Budget');
    await user.click(screen.getByRole('button', { name: 'Add to Ballot' }));

    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    await user.selectOptions(
      screen.getByLabelText('Vote Type', { selector: '#ballot-item-vote-type-chief' }),
      'candidate_selection'
    );
    const confirmButton = await screen.findByRole('button', { name: 'Switch and remove it' });

    finishAdd(electionWith('ranked_choice', motion()));
    expect(await screen.findByText('Budget')).toBeInTheDocument();
    await user.click(confirmButton);

    expect(updateElection).toHaveBeenCalledTimes(2);
    const payload = updateElection.mock.calls[1]?.[1] as { ballot_items: Record<string, unknown>[] };
    expect(payload.ballot_items.map((i) => i.title)).toEqual(['Bylaw change', 'Budget']);
    expect(payload.ballot_items[0]?.vote_type).toBe('candidate_selection');
  });
});

describe('a question turned into a race', () => {
  beforeEach(() => {
    getBallotTemplates.mockReset();
    getSavedBallotTemplates.mockReset();
    updateElection.mockReset();
    getBallotTemplates.mockResolvedValue([]);
    getSavedBallotTemplates.mockResolvedValue([]);
    updateElection.mockImplementation(() => new Promise(() => undefined));
  });

  it('offers the configured positions so the race can take nominees', async () => {
    const user = userEvent.setup();
    const question = race({ vote_type: 'approval', title: 'Bylaw change', position: undefined });
    renderWithRouter(
      <BallotBuilder electionId="elec-1" election={electionWith('simple_majority', question)} onUpdate={vi.fn()} />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    expect(screen.queryByLabelText('Position')).toBeNull();

    await user.selectOptions(screen.getByLabelText('Vote Type'), 'candidate_selection');
    const picker = screen.getByLabelText('Position');
    expect(screen.getByText(/pick the one this race fills/i)).toBeInTheDocument();
    await user.selectOptions(picker, 'Chief');

    const payload = updateElection.mock.calls[updateElection.mock.calls.length - 1]?.[1] as {
      ballot_items: Record<string, unknown>[];
    };
    expect(payload.ballot_items[0]?.position).toBe('Chief');
    expect(payload.ballot_items[0]?.vote_type).toBe('candidate_selection');
  });
});
