/**
 * A candidate race counted by instant runoff ignores any victory condition:
 * the runoff elects whoever holds a majority of the ballots still counted,
 * and the server refuses a bar on such a race. The builder says so instead
 * of offering the override.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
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

  it('sends one write at a time and keeps text typed after a refused one', async () => {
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
    expect(updateElection).toHaveBeenCalledTimes(1);

    rejectFirst(new Error('refused'));
    await waitFor(() => expect(updateElection).toHaveBeenCalledTimes(2));
    const payload = updateElection.mock.calls[1]?.[1] as { ballot_items: Record<string, unknown>[] };
    expect(payload.ballot_items[0]?.title).toBe('ChiefXY');
    expect(title).toHaveValue('ChiefXY');
  });

  it('keeps an added item when an edit queued behind it is refused', async () => {
    const user = userEvent.setup();
    let finishAdd: (value: unknown) => void = () => undefined;
    updateElection
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishAdd = resolve;
          })
      )
      .mockRejectedValueOnce(new Error('A title is required'))
      .mockImplementation(() => new Promise(() => undefined));
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('simple_majority', race({ vote_type: 'approval', title: 'Bylaw change' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: /custom item/i }));
    await user.type(screen.getByLabelText(/^title/i, { selector: '#ballot-custom-title' }), 'Budget');
    await user.click(screen.getByRole('button', { name: 'Add to Ballot' }));
    const [firstExpander] = await screen.findAllByRole('button', { name: 'Expand' });
    await user.click(firstExpander as HTMLElement);
    const title = screen.getByLabelText('Title', { selector: '#ballot-item-title-chief' });
    await user.clear(title);
    expect(updateElection).toHaveBeenCalledTimes(1);

    finishAdd(electionWith('simple_majority', race()));
    expect(await screen.findByText('Budget')).toBeInTheDocument();
    await waitFor(() => expect(title).toHaveValue('Bylaw change'));

    await user.type(title, '!');
    await waitFor(() => expect(updateElection).toHaveBeenCalledTimes(3));
    const payload = updateElection.mock.calls[2]?.[1] as { ballot_items: Record<string, unknown>[] };
    expect(payload.ballot_items.map((i) => i.title)).toEqual(['Bylaw change!', 'Budget']);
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

    const [firstExpander] = await screen.findAllByRole('button', { name: 'Expand' });
    await user.click(firstExpander as HTMLElement);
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
    updateElection.mockImplementation(() => Promise.resolve(electionWith('simple_majority', race())));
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

    await waitFor(() => expect(updateElection).toHaveBeenCalledTimes(2));
    const payload = updateElection.mock.calls[updateElection.mock.calls.length - 1]?.[1] as {
      ballot_items: Record<string, unknown>[];
    };
    expect(payload.ballot_items[0]?.position).toBe('Chief');
    expect(payload.ballot_items[0]?.vote_type).toBe('candidate_selection');
  });

  it('does not offer a position a race already takes by its title', async () => {
    const user = userEvent.setup();
    const chiefRace = race({ id: 'chief-race', title: 'Chief', position: undefined });
    const question = race({ id: 'bylaw', vote_type: 'approval', title: 'Bylaw change', position: undefined });
    const election = {
      ...electionWith('simple_majority', chiefRace),
      positions: ['Chief', 'Secretary'],
      ballot_items: [chiefRace, question],
    } as unknown as Election;
    renderWithRouter(<BallotBuilder electionId="elec-1" election={election} onUpdate={vi.fn()} />);
    const expanders = await screen.findAllByRole('button', { name: 'Expand' });
    await user.click(expanders[1] as HTMLElement);
    await user.selectOptions(
      screen.getByLabelText('Vote Type', { selector: '#ballot-item-vote-type-bylaw' }),
      'candidate_selection'
    );

    const picker = screen.getByLabelText('Position', { selector: '#ballot-item-position-bylaw' });
    const offered = within(picker)
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value);
    expect(offered).toEqual(['', 'Secretary']);
  });
});

describe('ballot writes', () => {
  beforeEach(() => {
    getBallotTemplates.mockReset();
    getSavedBallotTemplates.mockReset();
    updateElection.mockReset();
    getBallotTemplates.mockResolvedValue([]);
    getSavedBallotTemplates.mockResolvedValue([]);
  });

  it('a refused edit does not take a separate queued edit down with it', async () => {
    const user = userEvent.setup();
    let finishFirst: (value: unknown) => void = () => undefined;
    updateElection
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          })
      )
      .mockImplementation((_id: string, body: { ballot_items: { title: string }[] }) =>
        body.ballot_items.some((i) => !i.title)
          ? Promise.reject(new Error('A title is required'))
          : Promise.resolve(electionWith('simple_majority', race()))
      );
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('simple_majority', race({ vote_type: 'approval', title: 'Chief' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    await user.click(screen.getByLabelText('Require meeting attendance'));
    await user.type(screen.getByLabelText('Description'), 'D');
    await user.clear(screen.getByLabelText('Title'));
    expect(updateElection).toHaveBeenCalledTimes(1);

    finishFirst(electionWith('simple_majority', race()));
    await waitFor(() => expect(updateElection).toHaveBeenCalledTimes(3));
    const second = updateElection.mock.calls[1]?.[1] as { ballot_items: Record<string, unknown>[] };
    expect(second.ballot_items[0]?.description).toBe('D');
    expect(second.ballot_items[0]?.title).toBe('Chief');
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue('Chief'));
    expect(screen.getByLabelText('Description')).toHaveValue('D');
  });

  it('tells the page while changes are still being written', async () => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => undefined;
    updateElection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const onPendingSavesChange = vi.fn();
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('simple_majority', race({ vote_type: 'approval' }))}
        onUpdate={vi.fn()}
        onPendingSavesChange={onPendingSavesChange}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    await user.click(screen.getByLabelText('Require meeting attendance'));
    expect(onPendingSavesChange).toHaveBeenLastCalledWith(true);

    finish(electionWith('simple_majority', race()));
    await waitFor(() => expect(onPendingSavesChange).toHaveBeenLastCalledWith(false));
  });

  it('locks the outgoing cards while a saved template replaces the ballot', async () => {
    const user = userEvent.setup();
    getSavedBallotTemplates.mockResolvedValue([
      {
        id: 'tpl-1',
        name: 'Annual meeting',
        voting_method: 'simple_majority',
        allow_write_ins: false,
        ballot_items: [race({ id: 'x', title: 'Treasurer', position: 'Treasurer' })],
      },
    ]);
    updateElection.mockImplementation(() => new Promise(() => undefined));
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('simple_majority', race({ vote_type: 'approval', title: 'Budget' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Expand' }));
    expect(screen.getByLabelText('Title')).toBeEnabled();

    await user.click(screen.getByRole('button', { name: /use template/i }));
    const [savedTemplate] = await screen.findAllByRole('button', { name: /annual meeting/i });
    await user.click(savedTemplate as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Replace' }));

    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Replace' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Replace' }));
    expect(updateElection).toHaveBeenCalledTimes(1);
  });

  it('does not offer a position an add still saving has taken', async () => {
    const user = userEvent.setup();
    updateElection.mockImplementation(() => new Promise(() => undefined));
    const question = race({ id: 'bylaw', vote_type: 'approval', title: 'Bylaw change', position: undefined });
    const election = {
      ...electionWith('simple_majority', question),
      positions: ['Chief', 'Secretary'],
    } as unknown as Election;
    renderWithRouter(<BallotBuilder electionId="elec-1" election={election} onUpdate={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /custom item/i }));
    await user.type(screen.getByLabelText(/^title/i, { selector: '#ballot-custom-title' }), 'Chief race');
    await user.selectOptions(
      screen.getByLabelText(/vote type/i, { selector: '#ballot-custom-vote-type' }),
      'candidate_selection'
    );
    await user.selectOptions(screen.getByLabelText(/position/i, { selector: '#ballot-custom-position' }), 'Chief');
    await user.click(screen.getByRole('button', { name: 'Add to Ballot' }));

    const [bylawExpander] = await screen.findAllByRole('button', { name: 'Expand' });
    await user.click(bylawExpander as HTMLElement);
    await user.selectOptions(
      screen.getByLabelText('Vote Type', { selector: '#ballot-item-vote-type-bylaw' }),
      'candidate_selection'
    );

    const picker = screen.getByLabelText('Position', { selector: '#ballot-item-position-bylaw' });
    const offered = within(picker)
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value);
    expect(offered).toEqual(['', 'Secretary']);
  });

  it('keeps a card read-only while its add is saving', async () => {
    const user = userEvent.setup();
    let finishAdd: (value: unknown) => void = () => undefined;
    updateElection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishAdd = resolve;
        })
    );
    renderWithRouter(
      <BallotBuilder
        electionId="elec-1"
        election={electionWith('simple_majority', race({ vote_type: 'approval', title: 'Bylaw change' }))}
        onUpdate={vi.fn()}
      />
    );
    await user.click(await screen.findByRole('button', { name: /custom item/i }));
    await user.type(screen.getByLabelText(/^title/i, { selector: '#ballot-custom-title' }), 'Budget');
    await user.click(screen.getByRole('button', { name: 'Add to Ballot' }));

    const expanders = await screen.findAllByRole('button', { name: 'Expand' });
    await user.click(expanders[1] as HTMLElement);
    const added = screen
      .getAllByRole('textbox', { name: 'Title' })
      .find((el) => (el as HTMLInputElement).value === 'Budget');
    expect(added).toBeDisabled();

    finishAdd(electionWith('simple_majority', race()));
    await waitFor(() => expect(added).toBeEnabled());
  });
});
