/**
 * A member's voting waiting period on their profile, and the secretary's
 * override: correct the start date or waive the wait, with a reason.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { MemberVotingEligibility } from '../../types/election';
import { getTodayLocalDate } from '../../utils/dateFormatting';

const getMemberVotingEligibility = vi.fn();
const updateMemberVotingEligibility = vi.fn();

vi.mock('../../services/api', () => ({
  electionService: {
    getMemberVotingEligibility: (...a: unknown[]) => getMemberVotingEligibility(...a) as unknown,
    updateMemberVotingEligibility: (...a: unknown[]) => updateMemberVotingEligibility(...a) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { VotingEligibilitySection } from './VotingEligibilitySection';

// As `row_wait_reason` words it on the server.
const WAITING_REASON =
  'Administrative members may vote 12 months after becoming administrative; eligible from Jun 1, 2027';

const waiting: MemberVotingEligibility = {
  user_id: 'u1',
  member_type: 'administrative',
  member_type_label: 'Administrative',
  type_since: '2026-06-01',
  wait_starts: '2026-06-01',
  voting_wait_from: null,
  voting_wait_waived: false,
  voting_wait_override_reason: null,
  outcomes: [
    { meeting_kind: 'regular', state: 'waiting', months: 12, eligible_from: '2027-06-01', reason: WAITING_REASON },
    { meeting_kind: 'annual', state: 'never', reason: 'Administrative members may not vote' },
  ],
};

describe('VotingEligibilitySection', () => {
  beforeEach(() => {
    getMemberVotingEligibility.mockReset();
    updateMemberVotingEligibility.mockReset();
    getMemberVotingEligibility.mockResolvedValue(structuredClone(waiting));
  });

  it('shows the member type, when they became it, and where they stand with the reason', async () => {
    renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);

    expect(await screen.findByText('Member type: Administrative, since Jun 1, 2026')).toBeInTheDocument();
    const regular = screen.getByTestId('wait-outcome-regular');
    expect(within(regular).getByText('Waiting')).toBeInTheDocument();
    expect(within(regular).getByText(WAITING_REASON)).toBeInTheDocument();
    const annual = screen.getByTestId('wait-outcome-annual');
    expect(within(annual).getByText('Cannot vote')).toBeInTheDocument();
    expect(within(annual).getByText('Administrative members may not vote')).toBeInTheDocument();
  });

  it('labels a finished wait and no wait without promising a vote', async () => {
    getMemberVotingEligibility.mockResolvedValue({
      ...waiting,
      outcomes: [
        { meeting_kind: 'regular', state: 'eligible', months: 12, eligible_from: '2025-06-01' },
        { meeting_kind: 'annual', state: 'no_rule' },
      ],
    });
    renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);

    const regular = await screen.findByTestId('wait-outcome-regular');
    expect(within(regular).getByText('Wait over')).toBeInTheDocument();
    expect(within(regular).getByText('Waiting period over since Jun 1, 2025')).toBeInTheDocument();
    expect(within(screen.getByTestId('wait-outcome-annual')).getByText('No wait')).toBeInTheDocument();
  });

  it('says when the type is unknown or its start date was never recorded', async () => {
    getMemberVotingEligibility.mockResolvedValue({ ...waiting, type_since: null });
    const { unmount } = renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);
    expect(await screen.findByText('Member type: Administrative (start date not recorded)')).toBeInTheDocument();
    unmount();

    getMemberVotingEligibility.mockResolvedValue({ ...waiting, member_type: null, member_type_label: null });
    const view = renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);
    // Still dated: a tier the department added can count its wait from it.
    expect(
      await screen.findByText('Not a voting member type (membership status recorded since Jun 1, 2026)')
    ).toBeInTheDocument();
    view.unmount();

    getMemberVotingEligibility.mockResolvedValue({ ...waiting, member_type_label: null, type_since: null });
    renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);
    expect(await screen.findByText('Not a voting member type')).toBeInTheDocument();
  });

  it('opens the voter rules in a new tab, so an unsaved override is not lost', async () => {
    renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);
    const link = await screen.findByRole('link', { name: 'Election Settings (opens in a new tab)' });
    expect(link).toHaveAttribute('href', '/elections/settings?tab=eligibility');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('reads the outcome again when the class or status changes, keeping what is typed', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithRouter(
      <VotingEligibilitySection userId="u1" memberName="Sam Admin" refreshKey="administrative:regular" />
    );
    await user.type(await screen.findByLabelText('Reason'), 'Board approved');

    getMemberVotingEligibility.mockResolvedValue({
      ...structuredClone(waiting),
      outcomes: [{ meeting_kind: 'regular', state: 'none' }],
    });
    rerender(<VotingEligibilitySection userId="u1" memberName="Sam Admin" refreshKey="administrative:life" />);

    await waitFor(() => expect(screen.getByTestId('wait-outcome-regular')).toHaveTextContent('No waiting period'));
    expect(screen.getByLabelText('Reason')).toHaveValue('Board approved');
  });

  it('drops the old date when a new standing has cleared it', async () => {
    const overridden = { ...waiting, voting_wait_from: '2019-01-01', voting_wait_override_reason: 'Transferred in' };
    getMemberVotingEligibility.mockResolvedValue(overridden);
    const { rerender } = renderWithRouter(
      <VotingEligibilitySection userId="u1" memberName="Sam Admin" refreshKey="regular" />
    );
    expect(await screen.findByLabelText(/^Count the wait from/)).toHaveValue('2019-01-01');

    getMemberVotingEligibility.mockResolvedValue(waiting);
    rerender(<VotingEligibilitySection userId="u1" memberName="Sam Admin" refreshKey="life" />);
    await waitFor(() => expect(screen.getByLabelText(/^Count the wait from/)).toHaveValue(''));
  });

  it('keeps an unsaved reason when only the service dates changed', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithRouter(
      <VotingEligibilitySection userId="u1" memberName="Sam Admin" refreshKey="2010" />
    );
    await user.type(await screen.findByLabelText(/^Reason/), 'Board vote');

    getMemberVotingEligibility.mockResolvedValue({ ...waiting, type_since: '2024-02-03' });
    rerender(<VotingEligibilitySection userId="u1" memberName="Sam Admin" refreshKey="2011" />);
    expect(await screen.findByText(/since Feb 3, 2024$/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Reason/)).toHaveValue('Board vote');
  });

  it('requires a reason before waiving the wait', async () => {
    const user = userEvent.setup();
    renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);

    await user.click(await screen.findByLabelText('Waive the waiting period'));
    await user.click(screen.getByRole('button', { name: 'Save override' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give a reason for the override.');
    expect(updateMemberVotingEligibility).not.toHaveBeenCalled();

    updateMemberVotingEligibility.mockResolvedValue({
      ...waiting,
      voting_wait_waived: true,
      voting_wait_override_reason: 'Board approved',
      outcomes: [{ meeting_kind: 'regular', state: 'waived', months: 12 }],
    });
    await user.type(screen.getByLabelText('Reason'), 'Board approved');
    await user.click(screen.getByRole('button', { name: 'Save override' }));

    await waitFor(() =>
      expect(updateMemberVotingEligibility).toHaveBeenCalledWith('u1', {
        voting_wait_from: null,
        voting_wait_waived: true,
        reason: 'Board approved',
      })
    );
    expect(await screen.findByTestId('wait-outcome-regular')).toHaveTextContent('Waiting period waived');
  });

  // A secretary on their own profile has the member's eligibility card beside
  // this one; the page uses this to re-read it, so a waiver just saved is not
  // contradicted by a stale "Not eligible" next to it.
  it('tells the page when an override was saved, and not when the save fails', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" onSaved={onSaved} />);

    await user.click(await screen.findByLabelText('Waive the waiting period'));
    await user.type(screen.getByLabelText('Reason'), 'Board approved');
    updateMemberVotingEligibility.mockRejectedValueOnce(new Error('nope'));
    await user.click(screen.getByRole('button', { name: 'Save override' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();

    updateMemberVotingEligibility.mockResolvedValue({
      ...waiting,
      voting_wait_waived: true,
      voting_wait_override_reason: 'Board approved',
      outcomes: [{ meeting_kind: 'regular', state: 'waived', months: 12 }],
    });
    await user.click(screen.getByRole('button', { name: 'Save override' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('refuses a start date after today, which would bar the member until it passed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);

    const dateInput = await screen.findByLabelText('Count the wait from');
    const today = getTodayLocalDate();
    expect(dateInput).toHaveAttribute('max', today);

    await user.type(dateInput, '2099-01-01');
    await user.type(screen.getByLabelText('Reason'), 'Typo');
    await user.click(screen.getByRole('button', { name: 'Save override' }));

    expect(screen.getByRole('alert')).toHaveTextContent('The date the wait counts from cannot be after today.');
    expect(updateMemberVotingEligibility).not.toHaveBeenCalled();
  });

  it('asks before removing an override', async () => {
    const user = userEvent.setup();
    getMemberVotingEligibility.mockResolvedValue({
      ...waiting,
      voting_wait_from: '2019-03-01',
      voting_wait_override_reason: 'Administrative since 2019',
    });
    updateMemberVotingEligibility.mockResolvedValue(structuredClone(waiting));
    renderWithRouter(<VotingEligibilitySection userId="u1" memberName="Sam Admin" />);

    await user.click(await screen.findByRole('button', { name: 'Remove override' }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));
    expect(updateMemberVotingEligibility).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Remove override' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove override' }));
    await waitFor(() =>
      expect(updateMemberVotingEligibility).toHaveBeenCalledWith('u1', {
        voting_wait_from: null,
        voting_wait_waived: false,
      })
    );
  });
});
