/**
 * BallotVotingPage — public error states and tap targets (W50-44, W50-52).
 *
 * The lookup's backend `detail` used to be rendered with the "(Error code:
 * LB-API-400)" suffix, which broke the equality that picks the friendly
 * "already submitted" sentence; a dead token after close or reopen and a
 * superseded link now carry their own sentences from the service, and the
 * "contact your secretary" footer is wrong under them. A fragment-only
 * navigation onto /ballot was ignored and left the token in the URL.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockLookupBallot = vi.fn();
const mockSubmitBallot = vi.fn();
vi.mock('../services/api', () => ({
  electionService: {
    lookupBallot: (...args: unknown[]) => mockLookupBallot(...args) as unknown,
    submitBallot: (...args: unknown[]) => mockSubmitBallot(...args) as unknown,
  },
}));

import { BallotVotingPage } from './BallotVotingPage';

const apiError = (detail: string, code = 'LB-API-400') => ({
  response: { status: 400, statusText: 'Bad Request', data: { detail, code } },
});

const election = () => ({
  id: 'el1',
  title: 'Board Election',
  election_type: 'officer',
  start_date: '2026-07-01T00:00:00Z',
  end_date: '2026-08-01T00:00:00Z',
  status: 'open',
  allow_write_ins: true,
  voting_method: 'simple_majority',
  max_votes_per_position: 1,
  ballot_items: [
    {
      id: 'bylaw',
      type: 'bylaw_change',
      title: 'Adopt the new bylaws',
      eligible_voter_types: ['all'],
      vote_type: 'approval',
    },
  ],
});

const SECRETARY_HINT = /contact your organization's secretary/;

describe('BallotVotingPage public error states (W50-44, W50-52)', () => {
  beforeEach(() => {
    mockLookupBallot.mockReset();
    mockSubmitBallot.mockReset();
    window.history.replaceState(null, '', '/ballot#token=tok');
  });

  // W50-13: a spent link is the voter having voted, not a failure, so it is
  // neither headed "Unable to Load Ballot" nor told it may be a mistake.
  it('greets a spent link as a vote already recorded, not as a failure', async () => {
    mockLookupBallot.mockRejectedValue(apiError('This ballot has already been fully submitted'));

    render(<BallotVotingPage />);

    expect(await screen.findByRole('heading', { name: "You've already voted" })).toBeInTheDocument();
    expect(
      screen.getByText(
        'This ballot has already been submitted, so your vote is recorded. Each voting link can only be used once.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Unable to Load Ballot' })).not.toBeInTheDocument();
    expect(screen.queryByText(SECRETARY_HINT)).not.toBeInTheDocument();
    expect(
      screen.getByText(/open this election under Elections, then use "Verify a vote receipt"/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Error code/)).not.toBeInTheDocument();
  });

  // W50-92: a receipt saved while voting stays checkable after close, from
  // the signed-in election page; this page says where.
  it('says voting has closed, where results come from, and where to check a receipt', async () => {
    mockLookupBallot.mockRejectedValue(apiError('Voting has closed'));

    render(<BallotVotingPage />);

    expect(await screen.findByRole('heading', { name: 'Voting has closed' })).toBeInTheDocument();
    expect(
      screen.getByText('Voting has closed for this election. Results will be shared by your organization.')
    ).toBeInTheDocument();
    expect(
      screen.getByText(/open this election under Elections, then use "Verify a vote receipt"/)
    ).toBeInTheDocument();
    expect(screen.queryByText(SECRETARY_HINT)).not.toBeInTheDocument();
    expect(screen.queryByText(/Error code/)).not.toBeInTheDocument();
  });

  it('explains a link invalidated by a close-and-reopen without the "mistake" footer', async () => {
    mockLookupBallot.mockRejectedValue(
      apiError(
        'This election was closed and reopened, so this ballot link is no longer valid. Ask your secretary for a new ballot link.'
      )
    );

    render(<BallotVotingPage />);

    await screen.findByText(/closed and reopened, so this ballot link no longer works/);
    expect(screen.getByText(/Ask your secretary for a new ballot link/)).toBeInTheDocument();
    expect(screen.queryByText(SECRETARY_HINT)).not.toBeInTheDocument();
  });

  it('points a superseded link at the newer ballot email', async () => {
    mockLookupBallot.mockRejectedValue(apiError('This link was replaced by a newer ballot email'));

    render(<BallotVotingPage />);

    await screen.findByText(/replaced by a newer ballot email/);
    expect(screen.getByText(/use the link there/)).toBeInTheDocument();
    expect(screen.queryByText(SECRETARY_HINT)).not.toBeInTheDocument();
    expect(screen.queryByText(/Error code/)).not.toBeInTheDocument();
  });

  it('shows an unrecognised detail verbatim, without the code suffix, and keeps the secretary footer', async () => {
    mockLookupBallot.mockRejectedValue(apiError('Voting token has expired'));

    render(<BallotVotingPage />);

    await screen.findByText('Voting token has expired');
    expect(screen.queryByText(/Error code/)).not.toBeInTheDocument();
    expect(screen.getByText(SECRETARY_HINT)).toBeInTheDocument();
  });

  it('looks up a token that arrives by a fragment-only navigation and scrubs it from the URL', async () => {
    window.history.replaceState(null, '', '/ballot');
    mockLookupBallot.mockResolvedValue({ election: election(), candidates: [], is_test: false });

    render(<BallotVotingPage />);
    await screen.findByText(/This link has no voting token/);
    expect(mockLookupBallot).not.toHaveBeenCalled();

    await act(async () => {
      window.location.hash = '#token=late-token';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await waitFor(() => expect(mockLookupBallot).toHaveBeenCalledWith('late-token'));
    await screen.findByText('Adopt the new bylaws');
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain('late-token');
  });

  // App review B5 pass 8, ELEC2-23: a submit whose response was lost, repeated,
  // finds the ballot already cast. The vote is recorded, but the voter was
  // left on the open form under a red error with Submit still enabled.
  it('treats a repeated submit that finds the ballot cast as a recorded vote', async () => {
    mockLookupBallot.mockResolvedValue({ election: election(), candidates: [], is_test: false });
    mockSubmitBallot.mockRejectedValue(apiError('This ballot has already been submitted'));
    const user = userEvent.setup();

    render(<BallotVotingPage />);

    await user.click(await screen.findByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));
    await user.click(screen.getByRole('button', { name: 'Cast Ballot' }));

    expect(await screen.findByRole('heading', { name: "You've already voted" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit Ballot' })).not.toBeInTheDocument();
  });

  it('starts a new token clean after an earlier ballot was found cast', async () => {
    // A second link pasted into the same tab loads its own ballot; a
    // retryable error on it must not be shown under the first ballot's
    // "already voted" card.
    mockLookupBallot.mockResolvedValue({ election: election(), candidates: [], is_test: false });
    mockSubmitBallot.mockRejectedValueOnce(apiError('This ballot has already been submitted'));
    const user = userEvent.setup();

    render(<BallotVotingPage />);
    await user.click(await screen.findByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));
    await user.click(screen.getByRole('button', { name: 'Cast Ballot' }));
    expect(await screen.findByRole('heading', { name: "You've already voted" })).toBeInTheDocument();

    await act(async () => {
      window.location.hash = '#token=second-token';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => expect(mockLookupBallot).toHaveBeenCalledWith('second-token'));

    mockSubmitBallot.mockRejectedValueOnce(apiError('Something else went wrong'));
    await user.click(await screen.findByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));
    await user.click(screen.getByRole('button', { name: 'Cast Ballot' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Something else went wrong');
    expect(screen.queryByRole('heading', { name: "You've already voted" })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit Ballot' })).toBeInTheDocument();
  });

  it('shows only the load error when a second token fails to load', async () => {
    // The first ballot's form must not come back under the second token:
    // its selections would be submitted with a token they were never for.
    mockLookupBallot.mockResolvedValueOnce({ election: election(), candidates: [], is_test: false });
    render(<BallotVotingPage />);
    await screen.findByText('Adopt the new bylaws');

    mockLookupBallot.mockRejectedValueOnce(apiError('This voting link is not valid'));
    await act(async () => {
      window.location.hash = '#token=broken-token';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => expect(mockLookupBallot).toHaveBeenCalledWith('broken-token'));

    expect(await screen.findByText('This voting link is not valid')).toBeInTheDocument();
    expect(screen.queryByText('Adopt the new bylaws')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit Ballot' })).not.toBeInTheDocument();
  });

  it('does not carry an open confirmation over to a new token', async () => {
    mockLookupBallot.mockResolvedValue({ election: election(), candidates: [], is_test: false });
    const user = userEvent.setup();
    render(<BallotVotingPage />);
    await user.click(await screen.findByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));
    expect(screen.getByRole('button', { name: 'Cast Ballot' })).toBeInTheDocument();

    await act(async () => {
      window.location.hash = '#token=next-token';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => expect(mockLookupBallot).toHaveBeenCalledWith('next-token'));
    await screen.findByRole('radio', { name: 'Approve' });

    expect(screen.queryByRole('button', { name: 'Cast Ballot' })).not.toBeInTheDocument();
  });

  // App review B5 pass 7: a cast still in flight for the old token held the
  // new token's confirm buttons disabled, and its answer, when it came,
  // marked the new token's ballot as submitted.
  it("does not let an earlier token's cast settle the next token's ballot", async () => {
    mockLookupBallot.mockResolvedValue({ election: election(), candidates: [], is_test: false });
    let answerCast: (v: unknown) => void = () => undefined;
    mockSubmitBallot.mockImplementationOnce(() => new Promise((resolve) => (answerCast = resolve)));
    const user = userEvent.setup();
    render(<BallotVotingPage />);
    await user.click(await screen.findByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));
    await user.click(screen.getByRole('button', { name: 'Cast Ballot' }));

    await act(async () => {
      window.location.hash = '#token=next-token';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => expect(mockLookupBallot).toHaveBeenCalledWith('next-token'));
    await user.click(await screen.findByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));
    expect(screen.getByRole('button', { name: 'Cast Ballot' })).toBeEnabled();

    await act(async () => answerCast({ success: true, votes_cast: 1, message: 'Recorded' }));

    expect(screen.getByRole('button', { name: 'Cast Ballot' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Approve' })).toBeInTheDocument();
  });

  it('shows the ballot of the token sent last, whatever answers first', async () => {
    // Two links pasted in quick succession: the first lookup answering late
    // must not put its ballot under the second token.
    window.history.replaceState(null, '', '/ballot');
    let answerFirst: (v: unknown) => void = () => undefined;
    const second = { ...election(), title: 'Second Election' };
    mockLookupBallot
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ election: second, candidates: [], is_test: false });
    render(<BallotVotingPage />);
    await screen.findByText(/This link has no voting token/);

    await act(async () => {
      window.location.hash = '#token=first-token';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await act(async () => {
      window.location.hash = '#token=second-token';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByText('Second Election')).toBeInTheDocument();

    await act(async () =>
      answerFirst({ election: { ...election(), title: 'First Election' }, candidates: [], is_test: false })
    );

    expect(screen.queryByText('First Election')).not.toBeInTheDocument();
    expect(screen.getByText('Second Election')).toBeInTheDocument();
  });

  it('keeps the voter on the form, with the error announced, for any other refusal', async () => {
    mockLookupBallot.mockResolvedValue({ election: election(), candidates: [], is_test: false });
    mockSubmitBallot.mockRejectedValue(apiError('Something else went wrong'));
    const user = userEvent.setup();

    render(<BallotVotingPage />);

    await user.click(await screen.findByRole('radio', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));
    await user.click(screen.getByRole('button', { name: 'Cast Ballot' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Something else went wrong');
    expect(screen.getByRole('button', { name: 'Submit Ballot' })).toBeInTheDocument();
  });

  it('makes the bordered write-in card the label and gives the confirm buttons a 44px target', async () => {
    // A write-in belongs to a candidate race; an Approve/Deny item never offers one.
    mockLookupBallot.mockResolvedValue({
      election: {
        ...election(),
        ballot_items: [
          {
            id: 'chair',
            type: 'officer_election',
            title: 'Board Chair',
            position: 'Chair',
            eligible_voter_types: ['all'],
            vote_type: 'candidate_selection',
          },
        ],
      },
      candidates: [{ id: 'cand-1', name: 'Alex Rivera', position: 'Chair', accepted: true, is_write_in: false }],
      is_test: false,
    });
    const user = userEvent.setup();

    render(<BallotVotingPage />);

    await screen.findByRole('radio', { name: 'Write-in' });
    const label = screen.getByText((_, el) => el?.tagName === 'LABEL' && el.textContent === 'Write-in');
    expect(label.className).toContain('border');
    expect(label.className).toContain('mobile-touch-row');

    await user.click(screen.getByRole('radio', { name: /Alex Rivera/ }));
    await user.click(screen.getByRole('button', { name: 'Submit Ballot' }));

    expect(screen.getByRole('button', { name: 'Change Ballot' }).className).toContain('mobile-touch-target');
    expect(screen.getByRole('button', { name: 'Cast Ballot' }).className).toContain('mobile-touch-target');
  });
});
